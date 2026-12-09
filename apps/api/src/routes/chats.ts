import { and, asc, desc, eq, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { usageOf, type RagEvent } from '@application-bot/bdfd-core/ai/rag.service.js';
import {
  classifyFailure,
  historyFrom,
  QUESTION_MAX,
  REFS_MAX,
  REFS_MAX_CHARS,
  RESTRICTED_MESSAGE,
  titleFrom,
  withCodeRefs
} from '../chat-utils.js';
import { chats, messages } from '@application-bot/db/web-schema.js';
import { importExchanges } from '../exchanges.js';
import { currentUser, HttpError, openEventStream, parse } from '../http.js';
import { billedCost, checkLimits } from '../limits.js';
import type { Deps } from '../server.js';
import { loadCodeRefs } from './artifacts.js';
import { feedbackFor } from './feedback.js';

const id = z.object({ id: z.uuid() });
const title = z.string().trim().min(1).max(120);
const modelId = z.string().min(1).max(200);

/** Answers in progress, per user (one at a time). The API runs as a single instance. */
const running = new Map<string, AbortController>();

export const chatRoutes =
  (deps: Deps): FastifyPluginAsync =>
  async (app) => {
    const { db, config } = deps;

    const owned = async (userId: bigint, chatId: string) => {
      const [chat] = await db
        .select()
        .from(chats)
        .where(and(eq(chats.id, chatId), eq(chats.user, userId)));
      if (!chat) throw new HttpError(404, 'not_found', 'Chat not found.');
      return chat;
    };

    /** The user's chats, newest first. Imports their new support-post and ticket answers first. */
    app.get('/api/chats', async (request) => {
      const user = currentUser(request);
      await importExchanges(db, user.id.toString()).catch((err: unknown) =>
        request.log.error({ err }, 'importing Discord exchanges failed')
      );
      const rows = await db
        .select({
          id: chats.id,
          title: chats.title,
          model: chats.model,
          source: chats.source,
          discordKind: chats.discordKind,
          pinnedAt: chats.pinnedAt,
          updatedAt: chats.updatedAt
        })
        .from(chats)
        .where(eq(chats.user, user.id))
        // Pinned first (newest pin on top), then the rest by last activity.
        .orderBy(sql`${chats.pinnedAt} desc nulls last`, desc(chats.updatedAt))
        .limit(500);
      return { chats: rows };
    });

    app.post('/api/chats', async (request, reply) => {
      const user = currentUser(request);
      const body = parse(z.object({ model: modelId.optional() }), request.body ?? {});
      const [chat] = await db
        .insert(chats)
        .values({ user: user.id, model: body.model ?? null })
        .returning();
      return reply.status(201).send({ chat });
    });

    app.get('/api/chats/:id', async (request) => {
      const user = currentUser(request);
      const chat = await owned(user.id, parse(id, request.params).id);
      const rows = await db.select().from(messages).where(eq(messages.chat, chat.id)).orderBy(asc(messages.createdAt));
      const ratings = await feedbackFor(
        db,
        user.id,
        rows.filter((m) => m.role === 'assistant').map((m) => m.id)
      );
      return {
        chat,
        messages: rows.map((m) => (m.role === 'assistant' ? { ...m, feedback: ratings.get(m.id) ?? null } : m)),
        running: running.has(user.id.toString())
      };
    });

    app.patch('/api/chats/:id', async (request) => {
      const user = currentUser(request);
      const chat = await owned(user.id, parse(id, request.params).id);
      const body = parse(
        z.object({ title: title.optional(), model: modelId.optional(), pinned: z.boolean().optional() }),
        request.body
      );
      const [updated] = await db
        .update(chats)
        .set({
          ...(body.title ? { title: body.title } : {}),
          ...(body.model ? { model: body.model } : {}),
          ...(body.pinned === undefined ? {} : { pinnedAt: body.pinned ? (chat.pinnedAt ?? new Date()) : null })
        })
        .where(eq(chats.id, chat.id))
        .returning();
      return { chat: updated };
    });

    app.delete('/api/chats/:id', async (request) => {
      const user = currentUser(request);
      const chat = await owned(user.id, parse(id, request.params).id);
      await db.delete(chats).where(eq(chats.id, chat.id));
      return { ok: true };
    });

    /** Stop the user's answer in progress. */
    app.post('/api/chats/:id/stop', async (request) => {
      const user = currentUser(request);
      await owned(user.id, parse(id, request.params).id);
      running.get(user.id.toString())?.abort();
      return { ok: true };
    });

    /**
     * Ask a question. The answer streams back as server-sent events:
     * `start` { userMessage }, then `status` / `text` / `reset` (see `RagEvent`), then
     * `done` { message, cost } or `error` { code, message }. The answer keeps going if the browser
     * disconnects; it is saved either way.
     */
    app.post('/api/chats/:id/messages', async (request, reply) => {
      const user = currentUser(request);
      const userKey = user.id.toString();
      const chat = await owned(user.id, parse(id, request.params).id);
      const body = parse(
        z.object({
          content: z.string().trim().min(1).max(QUESTION_MAX),
          model: modelId.optional(),
          /** Saved code attached with @. */
          refs: z.array(z.uuid()).max(REFS_MAX).optional()
        }),
        request.body
      );

      const access = request.access!;
      if (!access.canAsk) {
        throw new HttpError(403, 'restricted', RESTRICTED_MESSAGE, { reason: access.restrictedReason ?? null });
      }
      if (running.has(userKey)) throw new HttpError(409, 'busy', 'Wait for the current answer to finish.');
      const model = body.model ?? chat.model ?? (await deps.settings.get('models')).defaultModel;
      if (!(await deps.catalog.usable(model, access.premium))) {
        throw (await deps.catalog.usable(model, true))
          ? new HttpError(403, 'premium_model', 'That model is only available to premium accounts.')
          : new HttpError(400, 'model_unavailable', 'That model is not available on this site.');
      }
      const limits = checkLimits(await deps.usage.windows(user.id, access.limits));
      if (!limits.ok) {
        throw new HttpError(
          429,
          'limit_reached',
          `You’ve used up your ${limits.window === 'session' ? '5-hour' : 'weekly'} limit.`,
          {
            window: limits.window,
            resetsAt: limits.resetsAt
          }
        );
      }
      if (await deps.usage.dailyCapReached()) {
        await deps.alerter.send({
          key: 'daily-cap',
          title: 'BDFD AI: daily cap reached',
          message: `The site spent its $${(await deps.settings.get('limits')).dailyCapUsd} daily cap; questions are refused until 00:00 UTC.`,
          priority: 'high'
        });
        // Not the user's own limit: say so, so people don't think they used it up.
        const now = new Date();
        const resetsAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
        throw new HttpError(
          503,
          'daily_cap',
          'The whole site has hit its spending limit for today, so nobody can ask right now. This isn’t your own limit.',
          { resetsAt }
        );
      }
      if (!deps.rag.isReady)
        throw new HttpError(503, 'unavailable', 'The assistant is starting up. Try again in a minute.');
      const refs = await loadCodeRefs(db, user.id, [...new Set(body.refs ?? [])]);
      if (refs.reduce((n, r) => n + r.code.length, 0) > REFS_MAX_CHARS) {
        throw new HttpError(
          400,
          'refs_too_long',
          `The attached code is too long (over ${REFS_MAX_CHARS.toLocaleString('en-US')} characters). Attach less.`
        );
      }

      const controller = new AbortController();
      running.set(userKey, controller);
      try {
        await deps.usage.startWindows(user.id);
        const previous = await db
          .select({ role: messages.role, content: messages.content, status: messages.status, refs: messages.refs })
          .from(messages)
          .where(eq(messages.chat, chat.id))
          .orderBy(asc(messages.createdAt));
        const [userMessage] = await db
          .insert(messages)
          .values({ chat: chat.id, role: 'user', content: body.content, refs: refs.length ? refs : null })
          .returning();
        await db
          .update(chats)
          .set({ model, updatedAt: new Date(), ...(chat.title ? {} : { title: titleFrom(body.content) }) })
          .where(eq(chats.id, chat.id));

        const stream = openEventStream(reply);
        stream.send('start', { userMessage });
        try {
          const answer = await deps.rag.query(withCodeRefs(body.content, refs), historyFrom(previous), {
            mode: 'chat',
            model,
            maxTokens: config.MAX_TOKENS,
            signal: controller.signal,
            onEvent: (event: RagEvent) => stream.send(event.type, event)
          });
          const cost = billedCost(answer.usage);
          const [message] = await db
            .insert(messages)
            .values({
              chat: chat.id,
              role: 'assistant',
              content: answer.answer,
              sources: answer.sourceLinks,
              model,
              cost
            })
            .returning();
          await recordUsage(deps, user.id, chat.id, model, answer.usage);
          await db.update(chats).set({ updatedAt: new Date() }).where(eq(chats.id, chat.id));
          stream.send('done', { message, cost });
        } catch (err) {
          await recordUsage(deps, user.id, chat.id, model, usageOf(err));
          const failure = classifyFailure(err, controller.signal.aborted);
          if (failure.code === 'failed') request.log.error({ err, model }, 'answer failed');
          if (failure.code === 'provider_refused') {
            await deps.alerter.send({
              key: 'provider-refused',
              title: 'BDFD AI: OpenRouter refused a request',
              message: `${(err as Error).message} (model ${model}). Check the key limit and the balance.`,
              priority: 'urgent'
            });
          }
          if (failure.code !== 'stopped') {
            await db
              .insert(messages)
              .values({ chat: chat.id, role: 'assistant', content: failure.message, status: 'error', model });
          }
          stream.send('error', failure);
        } finally {
          stream.end();
        }
      } finally {
        running.delete(userKey);
      }
    });
  };

async function recordUsage(
  deps: Deps,
  user: bigint,
  chat: string,
  model: string,
  usage: { cost: number; repairCost: number; promptTokens: number; completionTokens: number; calls: number }
) {
  if (!usage.calls && !usage.cost) return;
  await deps.usage
    .record({
      user,
      chat,
      model,
      cost: usage.cost,
      repairCost: usage.repairCost,
      promptTokens: usage.promptTokens,
      completionTokens: usage.completionTokens
    })
    .catch((err: unknown) => console.error('[usage] could not record usage:', err));
}
