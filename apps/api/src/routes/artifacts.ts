import { and, desc, eq, max } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { artifacts, artifactVersions, chats, messages } from '../db/schema.js';
import { currentUser, HttpError, parse } from '../http.js';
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
