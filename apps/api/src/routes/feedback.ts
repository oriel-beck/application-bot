import { and, count, desc, eq, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/index.js';
import { auditLog, chats, feedback, FEEDBACK_REASONS, messages, users } from '@application-bot/db/web-schema.js';
import { currentUser, HttpError, parse, requireScope } from '../http.js';
import type { Deps } from '../server.js';

/** Ratings (with their copy of the question and answer) are kept this long after the last change. */
export const FEEDBACK_DAYS = 180;
const DAY_MS = 86_400_000;
const COMMENT_MAX = 1000;

const rateBody = z.object({
  rating: z.enum(['up', 'down']),
  reasons: z.array(z.enum(FEEDBACK_REASONS)).max(FEEDBACK_REASONS.length).default([]),
  comment: z.string().trim().max(COMMENT_MAX).nullish()
});
const messageParams = z.object({ id: z.uuid(), messageId: z.uuid() });

/** The user's ratings of a chat's answers, by message ID. */
export async function feedbackFor(db: Db, userId: bigint, messageIds: string[]) {
  if (!messageIds.length)
    return new Map<string, { rating: 'up' | 'down'; reasons: string[]; comment: string | null }>();
  const rows = await db
    .select({
      message: feedback.message,
      rating: feedback.rating,
      reasons: feedback.reasons,
      comment: feedback.comment
    })
    .from(feedback)
    .where(and(eq(feedback.user, userId), inArray(feedback.message, messageIds)));
  return new Map(rows.map(({ message, ...rest }) => [message!, rest]));
}

export async function purgeExpiredFeedback(db: Db, now = new Date()) {
  const cutoff = new Date(now.getTime() - FEEDBACK_DAYS * DAY_MS);
  const rows = await db.delete(feedback).where(lt(feedback.updatedAt, cutoff)).returning({ id: feedback.id });
  return rows.length;
}

/**
 * Thumbs up/down on answers (`/api/chats/:id/messages/:messageId/feedback`), and the admin review
 * list (`/api/admin/feedback`, scope `feedback.view`). Rating an answer sends a copy of it and its
 * question to the admins; that's the one place admins see chat content, and the UI says so.
 */
export const feedbackRoutes =
  (deps: Deps): FastifyPluginAsync =>
  async (app) => {
    const { db } = deps;

    /** The user's answer `messageId` in their chat `id`. */
    const ownedAnswer = async (userId: bigint, params: unknown) => {
      const { id, messageId } = parse(messageParams, params);
      const [row] = await db
        .select({ message: messages })
        .from(messages)
        .innerJoin(chats, eq(chats.id, messages.chat))
        .where(and(eq(messages.id, messageId), eq(messages.chat, id), eq(chats.user, userId)));
      if (!row || row.message.role !== 'assistant' || row.message.status === 'error') {
        throw new HttpError(404, 'not_found', 'Answer not found.');
      }
      return row.message;
    };

    app.put('/api/chats/:id/messages/:messageId/feedback', async (request) => {
      const user = currentUser(request);
      const answer = await ownedAnswer(user.id, request.params);
      const body = parse(rateBody, request.body);
      // The question is the user's message just before the answer.
      const [question] = await db
        .select({ content: messages.content, refs: messages.refs })
        .from(messages)
        .where(and(eq(messages.chat, answer.chat), eq(messages.role, 'user'), lt(messages.createdAt, answer.createdAt)))
        .orderBy(desc(messages.createdAt))
        .limit(1);
      const values = {
        rating: body.rating,
        reasons: body.rating === 'down' ? [...new Set(body.reasons)] : [],
        comment: body.comment || null,
        updatedAt: new Date()
      };
      await db
        .insert(feedback)
        .values({
          ...values,
          message: answer.id,
          user: user.id,
          question: question?.content ?? '',
          refs: question?.refs ?? null,
          answer: answer.content,
          model: answer.model,
          sources: answer.sources,
          answeredAt: answer.createdAt
        })
        // A new rating of the same answer is a change of mind: it goes back to the review queue.
        .onConflictDoUpdate({ target: feedback.message, set: { ...values, reviewedAt: null, reviewedBy: null } });
      return { feedback: { rating: values.rating, reasons: values.reasons, comment: values.comment } };
    });

    app.delete('/api/chats/:id/messages/:messageId/feedback', async (request) => {
      const user = currentUser(request);
      const answer = await ownedAnswer(user.id, request.params);
      await db.delete(feedback).where(and(eq(feedback.message, answer.id), eq(feedback.user, user.id)));
      return { ok: true };
    });

    // --- Admin review ---------------------------------------------------------------------------

    app.get('/api/admin/feedback', async (request) => {
      requireScope(request, 'feedback.view');
      const query = parse(
        z.object({
          rating: z.enum(['up', 'down']).optional(),
          status: z.enum(['open', 'reviewed']).optional(),
          model: z.string().max(200).optional(),
          before: z.coerce.date().optional(),
          limit: z.coerce.number().int().min(1).max(100).default(30)
        }),
        request.query
      );
      const filters = [
        query.rating ? eq(feedback.rating, query.rating) : undefined,
        query.status === 'open' ? isNull(feedback.reviewedAt) : undefined,
        query.status === 'reviewed' ? isNotNull(feedback.reviewedAt) : undefined,
        query.model ? eq(feedback.model, query.model) : undefined
      ];
      const rows = await db
        .select({
          id: feedback.id,
          user: sql<string>`${feedback.user}::text`,
          userName: users.username,
          rating: feedback.rating,
          reasons: feedback.reasons,
          comment: feedback.comment,
          question: feedback.question,
          refs: feedback.refs,
          answer: feedback.answer,
          model: feedback.model,
          sources: feedback.sources,
          answeredAt: feedback.answeredAt,
          updatedAt: feedback.updatedAt,
          reviewedAt: feedback.reviewedAt,
          reviewedByName: sql<string | null>`(select username from web.users r where r.id = ${feedback.reviewedBy})`,
          note: feedback.note
        })
        .from(feedback)
        .leftJoin(users, eq(users.id, feedback.user))
        .where(and(...filters, query.before ? lt(feedback.updatedAt, query.before) : undefined))
        .orderBy(desc(feedback.updatedAt))
        .limit(query.limit);

      // Totals for the filter chips and the per-model table (ignoring the filters).
      const byModel = await db
        .select({
          model: feedback.model,
          up: count(sql`case when ${feedback.rating} = 'up' then 1 end`),
          down: count(sql`case when ${feedback.rating} = 'down' then 1 end`),
          open: count(sql`case when ${feedback.reviewedAt} is null then 1 end`)
        })
        .from(feedback)
        .groupBy(feedback.model)
        .orderBy(desc(count()));
      const totals = byModel.reduce((t, m) => ({ up: t.up + m.up, down: t.down + m.down, open: t.open + m.open }), {
        up: 0,
        down: 0,
        open: 0
      });

      return {
        entries: rows,
        nextBefore: rows.length === query.limit ? rows.at(-1)!.updatedAt : null,
        totals,
        byModel,
        keepDays: FEEDBACK_DAYS
      };
    });

    app.put('/api/admin/feedback/:id', async (request) => {
      requireScope(request, 'feedback.view');
      const actor = currentUser(request).id;
      const { id } = parse(z.object({ id: z.uuid() }), request.params);
      const body = parse(
        z.object({ reviewed: z.boolean().optional(), note: z.string().trim().max(2000).nullish() }),
        request.body
      );
      const [row] = await db
        .update(feedback)
        .set({
          ...(body.reviewed === undefined
            ? {}
            : { reviewedAt: body.reviewed ? new Date() : null, reviewedBy: body.reviewed ? actor : null }),
          ...(body.note === undefined ? {} : { note: body.note || null })
        })
        .where(eq(feedback.id, id))
        .returning({ id: feedback.id, reviewedAt: feedback.reviewedAt, note: feedback.note });
      if (!row) throw new HttpError(404, 'not_found', 'Feedback not found.');
      await db.insert(auditLog).values({
        actor,
        action: 'feedback.review',
        target: id,
        details: { reviewed: body.reviewed, note: body.note === undefined ? undefined : !!body.note }
      });
      return { feedback: row };
    });
  };
