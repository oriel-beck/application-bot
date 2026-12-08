import { and, desc, eq, lt, max } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { artifacts, artifactVersions, chats, messages } from '../db/schema.js';
import { currentUser, HttpError, parse } from '../http.js';
import { CODE_NAME_PROMPT, cleanCodeName, titleFrom } from '../chat-utils.js';
import type { Deps } from '../server.js';

const CODE_MAX = 50_000;
const id = z.object({ id: z.uuid() });
const title = z.string().trim().min(1).max(120);

/** Saved code ("artifacts"): saved only when the user asks, with a version per save. */
export const artifactRoutes =
  (deps: Deps): FastifyPluginAsync =>
  async (app) => {
    const { db } = deps;

    const owned = async (userId: bigint, artifactId: string) => {
      const [row] = await db
        .select()
        .from(artifacts)
        .where(and(eq(artifacts.id, artifactId), eq(artifacts.user, userId)));
      if (!row) throw new HttpError(404, 'not_found', 'Saved code not found.');
      return row;
    };

    app.get('/api/artifacts', async (request) => {
      const user = currentUser(request);
      const rows = await db
        .select({
          id: artifacts.id,
          title: artifacts.title,
          language: artifacts.language,
          updatedAt: artifacts.updatedAt,
          versions: max(artifactVersions.version)
        })
        .from(artifacts)
        .leftJoin(artifactVersions, eq(artifactVersions.artifact, artifacts.id))
        .where(eq(artifacts.user, user.id))
        .groupBy(artifacts.id)
        .orderBy(desc(artifacts.updatedAt));
      return { artifacts: rows };
    });

    /**
     * A name for code about to be saved, from what it does: a cheap model reads the question it
     * answered and the code. Falls back to the question (shortened) if the model can't help.
     */
    app.post('/api/artifacts/suggest-title', async (request) => {
      const user = currentUser(request);
      const body = parse(
        z.object({ code: z.string().min(1).max(CODE_MAX), messageId: z.uuid().optional() }),
        request.body
      );
      let question = '';
      if (body.messageId) {
        const [answer] = await db
          .select({ chat: messages.chat, createdAt: messages.createdAt })
          .from(messages)
          .innerJoin(chats, eq(chats.id, messages.chat))
          .where(and(eq(messages.id, body.messageId), eq(chats.user, user.id)));
        if (answer) {
          const [asked] = await db
            .select({ content: messages.content })
            .from(messages)
            .where(
              and(eq(messages.chat, answer.chat), eq(messages.role, 'user'), lt(messages.createdAt, answer.createdAt))
            )
            .orderBy(desc(messages.createdAt))
            .limit(1);
          question = asked?.content ?? '';
        }
      }
      const fallback = question ? titleFrom(question) : '';

      // Restricted accounts and a reached daily cap get the fallback: no model call.
      if (!request.access?.canAsk || (await deps.usage.dailyCapReached())) return { title: fallback };
      const model = deps.config.NAMING_MODEL;
      try {
        const res = await deps.ai.chat.completions.create(
          {
            model,
            max_tokens: 40,
            temperature: 0.2,
            messages: [
              { role: 'system', content: CODE_NAME_PROMPT },
              {
                role: 'user',
                content:
                  (question ? `The question it answered:\n${question.slice(0, 1500)}\n\n` : '') +
                  `The code:\n${body.code.slice(0, 6000)}`
              }
            ]
          },
          { timeout: 10_000, maxRetries: 0 }
        );
        const usage = res.usage as (typeof res.usage & { cost?: number }) | undefined;
        await deps.usage
          .record({
            user: user.id,
            chat: null,
            model,
            cost: usage?.cost ?? 0,
            repairCost: 0,
            promptTokens: usage?.prompt_tokens ?? 0,
            completionTokens: usage?.completion_tokens ?? 0
          })
          .catch((err: unknown) => request.log.error({ err }, 'could not record naming usage'));
        return { title: cleanCodeName(res.choices[0]?.message?.content) ?? fallback };
      } catch (err) {
        request.log.warn({ err }, 'naming saved code failed');
        return { title: fallback };
      }
    });

    app.post('/api/artifacts', async (request, reply) => {
      const user = currentUser(request);
      const body = parse(
        z.object({
          title,
          code: z.string().min(1).max(CODE_MAX),
          language: z.string().max(30).default('bdscript'),
          messageId: z.uuid().optional()
        }),
        request.body
      );
      if (body.messageId) {
        const [message] = await db
          .select({ id: messages.id })
          .from(messages)
          .innerJoin(chats, eq(chats.id, messages.chat))
          .where(and(eq(messages.id, body.messageId), eq(chats.user, user.id)));
        if (!message) throw new HttpError(404, 'not_found', 'Message not found.');
      }
      const artifact = await db.transaction(async (tx) => {
        const [created] = await tx
          .insert(artifacts)
          .values({ user: user.id, title: body.title, language: body.language, sourceMessage: body.messageId ?? null })
          .returning();
        await tx.insert(artifactVersions).values({ artifact: created!.id, version: 1, code: body.code });
        return created!;
      });
      return reply.status(201).send({ artifact });
    });

    app.get('/api/artifacts/:id', async (request) => {
      const user = currentUser(request);
      const artifact = await owned(user.id, parse(id, request.params).id);
      const versions = await db
        .select()
        .from(artifactVersions)
        .where(eq(artifactVersions.artifact, artifact.id))
        .orderBy(desc(artifactVersions.version));
      return { artifact, versions };
    });

    /** Save new code as the next version. */
    app.post('/api/artifacts/:id/versions', async (request, reply) => {
      const user = currentUser(request);
      const artifact = await owned(user.id, parse(id, request.params).id);
      const body = parse(
        z.object({ code: z.string().min(1).max(CODE_MAX), note: z.string().max(200).optional() }),
        request.body
      );
      const version = await db.transaction(async (tx) => {
        const [latest] = await tx
          .select({ version: max(artifactVersions.version) })
          .from(artifactVersions)
          .where(eq(artifactVersions.artifact, artifact.id));
        const [created] = await tx
          .insert(artifactVersions)
          .values({ artifact: artifact.id, version: (latest?.version ?? 0) + 1, code: body.code, note: body.note })
          .returning();
        await tx.update(artifacts).set({ updatedAt: new Date() }).where(eq(artifacts.id, artifact.id));
        return created!;
      });
      return reply.status(201).send({ version });
    });

    app.patch('/api/artifacts/:id', async (request) => {
      const user = currentUser(request);
      const artifact = await owned(user.id, parse(id, request.params).id);
      const body = parse(z.object({ title }), request.body);
      const [updated] = await db
        .update(artifacts)
        .set({ title: body.title, updatedAt: new Date() })
        .where(eq(artifacts.id, artifact.id))
        .returning();
      return { artifact: updated };
    });

    app.delete('/api/artifacts/:id', async (request) => {
      const user = currentUser(request);
      const artifact = await owned(user.id, parse(id, request.params).id);
      await db.delete(artifacts).where(eq(artifacts.id, artifact.id));
      return { ok: true };
    });
  };
