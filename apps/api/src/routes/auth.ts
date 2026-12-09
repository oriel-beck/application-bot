import { randomBytes } from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import { DENY_MESSAGES } from '../access.js';
import { RESTRICTED_MESSAGE } from '../chat-utils.js';
import { users } from '@application-bot/db/web-schema.js';
import { avatarUrl } from '../discord.js';
import type { Deps } from '../server.js';

export const SESSION_COOKIE = 'bdfd_session';
const STATE_COOKIE = 'bdfd_oauth_state';

export const authRoutes =
  (deps: Deps): FastifyPluginAsync =>
  async (app) => {
    const { config } = deps;
    const cookieBase = { path: '/', httpOnly: true, secure: config.secureCookies, sameSite: 'lax' as const };

    app.get('/api/auth/login', async (_request, reply) => {
      const state = randomBytes(24).toString('base64url');
      reply.setCookie(STATE_COOKIE, state, { ...cookieBase, path: '/api/auth', maxAge: 600 });
      return reply.redirect(deps.discord.authorizeUrl(state));
    });

    app.get<{ Querystring: { code?: string; state?: string; error?: string } }>(
      '/api/auth/callback',
      async (request, reply) => {
        const fail = (reason: string) =>
          reply.redirect(`${config.publicOrigin}/?login_error=${encodeURIComponent(reason)}`);
        const expected = request.cookies[STATE_COOKIE];
        reply.clearCookie(STATE_COOKIE, { ...cookieBase, path: '/api/auth' });
        const { code, state, error } = request.query;
        if (error) return fail('cancelled');
        if (!code || !state || !expected || state !== expected) return fail('state');

        let discordUser;
        try {
          discordUser = await deps.discord.userFromCode(code);
        } catch (err) {
          request.log.warn({ err }, 'Discord login failed');
          return fail('discord');
        }

        const decision = await deps.access.check(discordUser.id);
        if (!decision.allowed) return fail(decision.reason);

        const id = BigInt(discordUser.id);
        const profile = {
          username: discordUser.username,
          displayName: discordUser.global_name,
          avatar: avatarUrl(discordUser),
          lastSeenAt: new Date()
        };
        await deps.db
          .insert(users)
          .values({ id, ...profile })
          .onConflictDoUpdate({ target: users.id, set: profile });
        const session = await deps.sessions.create(id);
        reply.setCookie(SESSION_COOKIE, session.token, { ...cookieBase, expires: session.expiresAt });
        return reply.redirect(`${config.publicOrigin}/`);
      }
    );

    app.post('/api/auth/logout', async (request, reply) => {
      const token = request.cookies[SESSION_COOKIE];
      if (token) await deps.sessions.destroy(token);
      reply.clearCookie(SESSION_COOKIE, cookieBase);
      return { ok: true };
    });

    /**
     * The signed-in user, whether they may use the site (and ask), premium, admin scopes,
     * maintenance, and their usage. 401 when signed out.
     */
    app.get('/api/me', async (request, reply) => {
      const user = request.user;
      if (!user) return reply.status(401).send({ error: 'unauthenticated', message: 'Not signed in.' });
      const [decision, maintenance, models] = await Promise.all([
        deps.access.check(user.id.toString()),
        deps.settings.get('maintenance'),
        deps.settings.get('models')
      ]);
      const base = {
        user: { id: user.id.toString(), username: user.username, displayName: user.displayName, avatar: user.avatar },
        scopes: decision.scopes,
        maintenance
      };
      if (!decision.allowed) {
        return {
          ...base,
          access: { allowed: false, reason: decision.reason, message: DENY_MESSAGES[decision.reason] }
        };
      }
      return {
        ...base,
        access: {
          allowed: true,
          canAsk: decision.canAsk,
          ...(decision.canAsk ? {} : { message: RESTRICTED_MESSAGE, reason: decision.restrictedReason ?? null })
        },
        premium: decision.premium,
        usage: await deps.usage.windows(user.id, decision.limits),
        defaultModel: models.defaultModel
      };
    });
  };
