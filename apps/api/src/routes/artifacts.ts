import { and, desc, eq, inArray, isNotNull, isNull, lt, max, ne, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/index.js';
import { artifacts, artifactVersions, chats, messages, type CodeRef } from '@application-bot/db/web-schema.js';
import { currentUser, HttpError, parse } from '../http.js';
import { CODE_NAME_PROMPT, cleanCodeName, titleFrom } from '../chat-utils.js';
import type { Deps } from '../server.js';

export const CODE_MAX = 50_000;
/** Days the trash and replaced versions are kept. */
export const TRASH_DAYS = 30;
const DAY_MS = 86_400_000;
const id = z.object({ id: z.uuid() });
const ids = z.object({ ids: z.array(z.uuid()).min(1).max(500) });
const title = z.string().trim().min(1).max(120);
/** A BDFD command trigger; empty clears it. */
const trigger = z
  .string()
  .trim()
  .max(300)
  .transform((t) => t || null);

type ArtifactRow = typeof artifacts.$inferSelect;

/** Names are unique per user among saved code that isn't in the trash (case and spacing ignored). */
const sameName = (value: string) => sql`lower(btrim(${artifacts.title})) = lower(btrim(${value}))`;

function nameTaken(existing: Pick<ArtifactRow, 'id' | 'title'>): HttpError {
  return new HttpError(409, 'name_taken', `You already have saved code named “${existing.title}”.`, {
    existing: { id: existing.id, title: existing.title }
  });
}

/** Delete trash and replaced versions older than `TRASH_DAYS`. Runs at start and hourly. */
export async function purgeExpiredCode(db: Db, now = new Date()) {
  const cutoff = new Date(now.getTime() - TRASH_DAYS * DAY_MS);
  const trash = await db
    .delete(artifacts)
    .where(and(isNotNull(artifacts.deletedAt), lt(artifacts.deletedAt, cutoff)))
    .returning({ id: artifacts.id });
  const versions = await db
    .delete(artifactVersions)
    .where(and(isNotNull(artifactVersions.supersededAt), lt(artifactVersions.supersededAt, cutoff)))
    .returning({ id: artifactVersions.id });
  return { artifacts: trash.length, versions: versions.length };
}

/** The latest code of saved code the user owns (not in the trash), as @ attachments for a question. */
export async function loadCodeRefs(db: Db, userId: bigint, refIds: string[]): Promise<CodeRef[]> {
  if (!refIds.length) return [];
  const rows = await db
    .select({
      id: artifacts.id,
      title: artifacts.title,
      trigger: artifacts.trigger,
      language: artifacts.language,
      version: artifactVersions.version,
      code: artifactVersions.code
    })
    .from(artifacts)
    .innerJoin(
      artifactVersions,
      and(eq(artifactVersions.artifact, artifacts.id), isNull(artifactVersions.supersededAt))
    )
    .where(and(inArray(artifacts.id, refIds), eq(artifacts.user, userId), isNull(artifacts.deletedAt)));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const missing = refIds.filter((r) => !byId.has(r));
  if (missing.length) throw new HttpError(404, 'not_found', 'Some of the attached saved code no longer exists.');
  return refIds.map((r) => byId.get(r)!);
}

/** Add `code` as the next version of an artifact; the previous latest starts its 30 days. */
async function addVersion(db: Db, artifactId: string, code: string, note: string | null | undefined) {
  return db.transaction(async (tx) => {
    const [latest] = await tx
      .select({ version: max(artifactVersions.version) })
      .from(artifactVersions)
      .where(eq(artifactVersions.artifact, artifactId));
    const now = new Date();
    await tx
      .update(artifactVersions)
      .set({ supersededAt: now })
      .where(and(eq(artifactVersions.artifact, artifactId), isNull(artifactVersions.supersededAt)));
    const [created] = await tx
      .insert(artifactVersions)
      .values({ artifact: artifactId, version: (latest?.version ?? 0) + 1, code, note: note || null })
      .returning();
    await tx.update(artifacts).set({ updatedAt: now }).where(eq(artifacts.id, artifactId));
    return created!;
  });
}

/** Saved code ("artifacts"): saved only when the user asks, with a version per save, and a trash. */
export const artifactRoutes =
  (deps: Deps): FastifyPluginAsync =>
  async (app) => {
    const { db } = deps;

    const owned = async (userId: bigint, artifactId: string, where: 'active' | 'trash' | 'any' = 'active') => {
      const [row] = await db
        .select()
        .from(artifacts)
        .where(and(eq(artifacts.id, artifactId), eq(artifacts.user, userId)));
      if (!row || (where === 'active' && row.deletedAt) || (where === 'trash' && !row.deletedAt)) {
        throw new HttpError(404, 'not_found', where === 'trash' ? 'Not in the trash.' : 'Saved code not found.');
      }
      return row;
    };

    const findByName = async (userId: bigint, name: string, except?: string) => {
      const [row] = await db
        .select({ id: artifacts.id, title: artifacts.title })
        .from(artifacts)
        .where(
          and(
            eq(artifacts.user, userId),
            isNull(artifacts.deletedAt),
            sameName(name),
            ...(except ? [ne(artifacts.id, except)] : [])
          )
        );
      return row ?? null;
    };

    /** Saved code, or the trash with `?trash=1`. */
    app.get('/api/artifacts', async (request) => {
      const user = currentUser(request);
      const trash = parse(z.object({ trash: z.enum(['0', '1']).optional() }), request.query).trash === '1';
      const rows = await db
        .select({
          id: artifacts.id,
          title: artifacts.title,
          trigger: artifacts.trigger,
          language: artifacts.language,
          updatedAt: artifacts.updatedAt,
          deletedAt: artifacts.deletedAt,
          versions: max(artifactVersions.version)
        })
        .from(artifacts)
        .leftJoin(artifactVersions, eq(artifactVersions.artifact, artifacts.id))
        .where(and(eq(artifacts.user, user.id), trash ? isNotNull(artifacts.deletedAt) : isNull(artifacts.deletedAt)))
        .groupBy(artifacts.id)
        .orderBy(desc(trash ? artifacts.deletedAt : artifacts.updatedAt));
      return { artifacts: rows, keepDays: TRASH_DAYS };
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

    /** Save new code. A name already in use is refused with `name_taken` (the UI offers an update). */
    app.post('/api/artifacts', async (request, reply) => {
      const user = currentUser(request);
      const body = parse(
        z.object({
          title,
          code: z.string().min(1).max(CODE_MAX),
          language: z.string().max(30).default('bdscript'),
          trigger: trigger.optional(),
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
      const existing = await findByName(user.id, body.title);
      if (existing) throw nameTaken(existing);
      const artifact = await db.transaction(async (tx) => {
        const [created] = await tx
          .insert(artifacts)
          .values({
            user: user.id,
            title: body.title,
            language: body.language,
            trigger: body.trigger ?? null,
            sourceMessage: body.messageId ?? null
          })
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
      return { artifact, versions, keepDays: TRASH_DAYS };
    });

    /** Save new code as the next version. */
    app.post('/api/artifacts/:id/versions', async (request, reply) => {
      const user = currentUser(request);
      const artifact = await owned(user.id, parse(id, request.params).id);
      const body = parse(
        z.object({ code: z.string().min(1).max(CODE_MAX), note: z.string().max(200).optional() }),
        request.body
      );
      const version = await addVersion(db, artifact.id, body.code, body.note);
      return reply.status(201).send({ version });
    });

    /** Go back to an older version: its code becomes the new latest version (nothing is lost). */
    app.post('/api/artifacts/:id/revert', async (request, reply) => {
      const user = currentUser(request);
      const artifact = await owned(user.id, parse(id, request.params).id);
      const body = parse(z.object({ version: z.number().int().positive() }), request.body);
      const [old] = await db
        .select()
        .from(artifactVersions)
        .where(and(eq(artifactVersions.artifact, artifact.id), eq(artifactVersions.version, body.version)));
      if (!old) throw new HttpError(404, 'not_found', 'That version no longer exists.');
      if (!old.supersededAt) throw new HttpError(400, 'already_latest', 'That is already the latest version.');
      const version = await addVersion(db, artifact.id, old.code, `Restored version ${old.version}`);
      return reply.status(201).send({ version });
    });

    app.patch('/api/artifacts/:id', async (request) => {
      const user = currentUser(request);
      const artifact = await owned(user.id, parse(id, request.params).id);
      const body = parse(z.object({ title: title.optional(), trigger: trigger.optional() }), request.body);
      if (body.title) {
        const existing = await findByName(user.id, body.title, artifact.id);
        if (existing) throw nameTaken(existing);
      }
      const [updated] = await db
        .update(artifacts)
        .set({
          ...(body.title ? { title: body.title } : {}),
          ...(body.trigger !== undefined ? { trigger: body.trigger } : {}),
          updatedAt: new Date()
        })
        .where(eq(artifacts.id, artifact.id))
        .returning();
      return { artifact: updated };
    });

    /** Move to the trash (kept `TRASH_DAYS`). */
    app.delete('/api/artifacts/:id', async (request) => {
      const user = currentUser(request);
      const artifact = await owned(user.id, parse(id, request.params).id);
      await db.update(artifacts).set({ deletedAt: new Date() }).where(eq(artifacts.id, artifact.id));
      return { ok: true };
    });

    /** Move several to the trash. */
    app.post('/api/artifacts/trash', async (request) => {
      const user = currentUser(request);
      const body = parse(ids, request.body);
      const rows = await db
        .update(artifacts)
        .set({ deletedAt: new Date() })
        .where(and(eq(artifacts.user, user.id), inArray(artifacts.id, body.ids), isNull(artifacts.deletedAt)))
        .returning({ id: artifacts.id });
      return { trashed: rows.length };
    });

    /**
     * Restore from the trash. If saved code with the same name exists, this fails with `name_taken`
     * unless `override` is set: then that one moves to the trash in its place.
     */
    app.post('/api/artifacts/:id/restore', async (request) => {
      const user = currentUser(request);
      const artifact = await owned(user.id, parse(id, request.params).id, 'trash');
      const body = parse(z.object({ override: z.boolean().default(false) }), request.body ?? {});
      const existing = await findByName(user.id, artifact.title, artifact.id);
      if (existing && !body.override) throw nameTaken(existing);
      await db.transaction(async (tx) => {
        if (existing) await tx.update(artifacts).set({ deletedAt: new Date() }).where(eq(artifacts.id, existing.id));
        await tx.update(artifacts).set({ deletedAt: null }).where(eq(artifacts.id, artifact.id));
      });
      return { ok: true, replaced: existing };
    });

    /** Restore several; ones whose name is taken are left in the trash and listed in `conflicts`. */
    app.post('/api/artifacts/restore', async (request) => {
      const user = currentUser(request);
      const body = parse(ids, request.body);
      const rows = await db
        .select({ id: artifacts.id, title: artifacts.title })
        .from(artifacts)
        .where(and(eq(artifacts.user, user.id), inArray(artifacts.id, body.ids), isNotNull(artifacts.deletedAt)));
      const restored: string[] = [];
      const conflicts: { id: string; title: string }[] = [];
      const claimed = new Set<string>();
      for (const row of rows) {
        const key = row.title.trim().toLowerCase();
        if (claimed.has(key) || (await findByName(user.id, row.title))) {
          conflicts.push(row);
          continue;
        }
        claimed.add(key);
        restored.push(row.id);
      }
      if (restored.length) await db.update(artifacts).set({ deletedAt: null }).where(inArray(artifacts.id, restored));
      return { restored: restored.length, conflicts };
    });

    /** Delete for good (only from the trash). */
    app.post('/api/artifacts/purge', async (request) => {
      const user = currentUser(request);
      const body = parse(ids, request.body);
      const rows = await db
        .delete(artifacts)
        .where(and(eq(artifacts.user, user.id), inArray(artifacts.id, body.ids), isNotNull(artifacts.deletedAt)))
        .returning({ id: artifacts.id });
      return { deleted: rows.length };
    });
  };
