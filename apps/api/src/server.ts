import Fastify, { type FastifyInstance } from 'fastify';
import type { Config } from './config.js';
import { HttpError } from './http.js';
import type { ReingestService } from './reingest.js';
import { internalRoutes } from './routes/internal.js';

export interface Deps {
  config: Config;
  reingest: ReingestService;
}

export async function buildServer(deps: Deps): Promise<FastifyInstance> {
  const app = Fastify({
    logger: { level: deps.config.NODE_ENV === 'production' ? 'info' : 'debug' }
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof HttpError) {
      return reply.status(error.status).send({ error: error.code, message: error.message });
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status < 500) {
      return reply.status(status).send({ error: 'invalid_request', message: (error as Error).message });
    }
    request.log.error(error);
    return reply.status(500).send({ error: 'internal', message: 'Something went wrong.' });
  });

  app.get('/api/health', async () => ({ ok: true }));
  await app.register(internalRoutes(deps));
  return app;
}
