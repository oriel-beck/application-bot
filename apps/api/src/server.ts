import type OpenAI from 'openai';
import { timingSafeEqual } from 'node:crypto';
import cookie from '@fastify/cookie';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import type { Redis } from 'ioredis';
import type { RagService } from '@application-bot/bdfd-core/ai/rag.service.js';
import { AccessRuleError } from '@application-bot/db/access-rules.js';
import { DENY_MESSAGES } from './access.js';
import type { Alerter } from './alerts.js';
import type { Config } from './config.js';
import type { Db } from './db/index.js';
import type { DiscordClient } from './discord.js';
import { HttpError, toJson } from './http.js';
import type { ModelCatalog } from './models.js';
import { artifactRoutes } from './routes/artifacts.js';
import { authRoutes, SESSION_COOKIE } from './routes/auth.js';
import { chatRoutes } from './routes/chats.js';
import { toolRoutes } from './routes/tools.js';
import type { AccessService, SessionService, UsageService } from './services.js';
import type { SettingsService } from './settings.js';
import { adminRoutes } from './routes/admin.js';
import { feedbackRoutes } from './routes/feedback.js';
import { INTERNAL_PREFIX, internalRoutes } from './routes/internal.js';
import type { ReingestService } from './reingest.js';

export interface Deps {
  config: Config;
  db: Db;
  redis: Redis;
  rag: RagService;
  /** OpenRouter (OpenAI-compatible) client for small one-off calls, e.g. naming saved code. */
  ai: OpenAI;
  discord: DiscordClient;
  access: AccessService;
  sessions: SessionService;
  usage: UsageService;
  settings: SettingsService;
  catalog: ModelCatalog;
  alerter: Alerter;
  reingest: ReingestService;
}

const PUBLIC_ROUTES = new Set(['/api/health', '/api/auth/login', '/api/auth/callback', '/api/auth/logout', '/api/me']);

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function buildServer(deps: Deps): Promise<FastifyInstance> {
  const { config } = deps;
  const app = Fastify({
    logger: { level: config.NODE_ENV === 'production' ? 'info' : 'debug' },
    // The VPS's edge Caddy sits in front.
    trustProxy: true,
    bodyLimit: 256 * 1024
  });
  // Only JSON bodies: a cross-site form can't send them, so this also guards against CSRF.
  app.removeContentTypeParser('text/plain');
  app.setReplySerializer((payload) => toJson(payload));
  await app.register(cookie);

  app.decorateRequest('user', null);
  app.decorateRequest('access', null);

  app.addHook('onRequest', async (request) => {
    if (config.PROXY_SECRET && request.url !== '/api/health') {
      const given = request.headers['x-bdfd-proxy-secret'];
      if (typeof given !== 'string' || !safeEqual(given, config.PROXY_SECRET)) {
        throw new HttpError(403, 'forbidden', 'Requests must come through the site.');
      }
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
      const origin = request.headers.origin;
      if (origin && origin !== config.publicOrigin)
        throw new HttpError(403, 'bad_origin', 'Cross-site request refused.');
    }
  });

  app.addHook('preHandler', async (request) => {
    // The bot's routes check their own token (`routes/internal.ts`).
    if (request.url.startsWith(INTERNAL_PREFIX)) return;
    const token = request.cookies[SESSION_COOKIE];
    if (token) request.user = await deps.sessions.user(token);
    const route = request.routeOptions.url ?? '';
    if (PUBLIC_ROUTES.has(route)) return;
    await requireAccess(request, deps);
    // Maintenance: only admins (anyone with a scope) can use the site.
    if (!request.access!.scopes.length) {
      const maintenance = await deps.settings.get('maintenance');
      if (maintenance.enabled) throw new HttpError(503, 'maintenance', maintenance.message);
    }
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof HttpError) {
      return reply.status(error.status).send({ error: error.code, message: error.message, ...error.extra });
    }
    if (error instanceof AccessRuleError) {
      return reply.status(400).send({ error: 'invalid_request', message: error.message });
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status < 500) {
      return reply.status(status).send({ error: 'invalid_request', message: (error as Error).message });
    }
    request.log.error(error);
    return reply.status(500).send({ error: 'internal', message: 'Something went wrong.' });
  });

  await app.register(authRoutes(deps));
  await app.register(toolRoutes(deps));
  await app.register(chatRoutes(deps));
  await app.register(artifactRoutes(deps));
  await app.register(adminRoutes(deps));
  await app.register(feedbackRoutes(deps));
  await app.register(internalRoutes(deps));
  return app;
}

/** Signed in, still a member of the server, and allowed by the `/ai-access` rules. */
export async function requireAccess(request: FastifyRequest, deps: Deps) {
  if (!request.user) throw new HttpError(401, 'unauthenticated', 'Sign in with Discord first.');
  const decision = await deps.access.check(request.user.id.toString());
  if (!decision.allowed) {
    throw new HttpError(403, 'no_access', DENY_MESSAGES[decision.reason], { reason: decision.reason });
  }
  request.access = decision;
}
