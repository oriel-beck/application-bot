import { timingSafeEqual } from 'node:crypto';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { HttpError, parse } from '../http.js';
import { ReingestBusyError } from '../reingest.js';
import type { Deps } from '../server.js';

/** Routes the bot calls over the compose network (`http://api:3001`), never the browser. */
export const INTERNAL_PREFIX = '/api/internal/';

/**
 * Needs `Authorization: Bearer <INTERNAL_API_TOKEN>`, and refuses anything that came through the
 * edge Caddy (it adds X-Forwarded-For), so the routes only answer on the compose network.
 */
export function checkInternalRequest(request: FastifyRequest, token: string | undefined) {
  if (!token) throw new HttpError(404, 'not_found', 'Not found.');
  if (request.headers['x-forwarded-for'] !== undefined) throw new HttpError(404, 'not_found', 'Not found.');
  const given = Buffer.from(request.headers.authorization ?? '');
  const expected = Buffer.from(`Bearer ${token}`);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new HttpError(401, 'unauthenticated', 'Bad internal token.');
  }
}

export const internalRoutes =
  (deps: Deps): FastifyPluginAsync =>
  async (app) => {
    app.addHook('onRequest', async (request) => {
      if (request.url.startsWith(INTERNAL_PREFIX)) checkInternalRequest(request, deps.config.INTERNAL_API_TOKEN);
    });

    /** The run in progress, else the last finished one. */
    app.get('/api/internal/reingest', async () => deps.reingest.status());

    /** Start a re-ingest; 409 with the running one if there is one. */
    app.post('/api/internal/reingest', async (request, reply) => {
      const { trigger } = parse(
        z.object({ trigger: z.enum(['command', 'daily']).default('command') }),
        request.body ?? {}
      );
      try {
        const { run } = deps.reingest.start(trigger);
        return reply.status(202).send({ running: true, run });
      } catch (err) {
        if (err instanceof ReingestBusyError) return reply.status(409).send({ running: true, run: err.run });
        throw new HttpError(503, 'unavailable', err instanceof Error ? err.message : String(err));
      }
    });
  };
