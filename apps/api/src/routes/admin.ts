import { and, count, countDistinct, desc, eq, gte, ilike, inArray, isNotNull, lt, or, sql, sum } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { fetchOpenRouterStatus } from '../alerts.js';
import { aiAccessLimits, aiAccessRoles, aiAccessUsers } from '../db/bot-tables.js';
import { adminGrants, artifacts, auditLog, chats, usageEvents, users } from '../db/schema.js';
import { currentUser, HttpError, parse, requireScope } from '../http.js';
import { utcDayStart, WEEK_MS } from '../limits.js';
import { policyFromSettings, searchModels } from '../models.js';
import { ALL_SCOPES, forbiddenScopeChanges, isScope, SCOPES, type Scope } from '../scopes.js';
import type { Deps } from '../server.js';
import { SETTINGS_SCHEMAS, type SettingKey } from '../settings.js';

const snowflake = z.string().regex(/^\d{17,20}$/, 'a Discord ID');
const usd = z.number().min(0).max(1000);
const reason = z.string().trim().max(500).nullish();

const SETTING_SCOPES: Record<SettingKey, Scope> = {
  maintenance: 'settings.maintenance',
  models: 'settings.models',
  limits: 'settings.limits'
};

/** Who may see the account list and an account's page. */
const ACCOUNT_VIEWERS: Scope[] = ['usage.view', 'access.accounts', 'accounts.premium'];

/**
 * Admin pages' API (`/api/admin/*`). Every route needs a scope (`src/scopes.ts`); every change is
 * written to `web.audit_log`. Changes to access rules, grants or limits invalidate the access cache.
 * Admins see usage and rules, never the content of other users' chats or saved code (except answers
 * a user chose to rate: `routes/feedback.ts`).
 */
export const adminRoutes =
  (deps: Deps): FastifyPluginAsync =>
  async (app) => {
    const { db, config } = deps;

    const audit = async (actor: bigint, action: string, target: string | null, details?: unknown) => {
      await db.insert(auditLog).values({ actor, action, target, details: details ?? null });
    };

    /** Upsert part of an account rule (the bot's `ai_access_users`). */
    const updateAccount = async (
      userId: string,
      by: bigint,
      set: Partial<typeof aiAccessUsers.$inferInsert>
    ): Promise<void> => {
      const values = { ...set, updatedBy: by, updatedAt: new Date() };
      await db
        .insert(aiAccessUsers)
        .values({ user: BigInt(userId), ...values })
        .onConflictDoUpdate({ target: aiAccessUsers.user, set: values });
      await deps.access.invalidate();
    };

    // --- Overview -----------------------------------------------------------------------------

    /** Every scope, and the caller's. Any admin. */
    app.get('/api/admin/scopes', async (request) => {
      const mine = requireScope(request, ...ALL_SCOPES);
      return { scopes: SCOPES, mine };
    });

    app.get('/api/admin/overview', async (request) => {
      requireScope(request, 'usage.view');
      const now = new Date();
      const today = utcDayStart(now);
      const weekAgo = new Date(now.getTime() - WEEK_MS);
      const monthAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      const [spentToday, spent7d, spent30d, [userCount], [week], topModels, limits, openRouter] = await Promise.all([
        deps.usage.spentSince(today),
        deps.usage.spentSince(weekAgo),
        deps.usage.spentSince(monthAgo),
        db.select({ n: count() }).from(users),
        db
          .select({ activeUsers: countDistinct(usageEvents.user), answers: count() })
          .from(usageEvents)
          .where(gte(usageEvents.createdAt, weekAgo)),
        db
          .select({ model: usageEvents.model, answers: count(), cost: sum(usageEvents.cost) })
          .from(usageEvents)
          .where(gte(usageEvents.createdAt, weekAgo))
          .groupBy(usageEvents.model)
          .orderBy(desc(sum(usageEvents.cost)))
          .limit(10),
        deps.settings.get('limits'),
        fetchOpenRouterStatus(config.OPENROUTER_API_KEY)
      ]);
      return {
        spent: { today: spentToday, last7Days: spent7d, last30Days: spent30d },
        dailyCapUsd: limits.dailyCapUsd,
        users: { total: userCount?.n ?? 0, activeLast7Days: week?.activeUsers ?? 0 },
        answersLast7Days: week?.answers ?? 0,
        topModelsLast7Days: topModels.map((m) => ({ ...m, cost: Number(m.cost ?? 0) })),
        openRouter: {
          keyUsage: openRouter.key?.usage ?? null,
          keyLimit: openRouter.key?.limit ?? null,
          balance: openRouter.credits ? openRouter.credits.total_credits - openRouter.credits.total_usage : null
        }
      };
    });

    // --- Settings -----------------------------------------------------------------------------

    /** All settings (read-only for admins without the setting's scope). */
    app.get('/api/admin/settings', async (request) => {
      requireScope(request, ...ALL_SCOPES);
      return { settings: await deps.settings.all(), scopes: SETTING_SCOPES };
    });

    app.put<{ Params: { key: string } }>('/api/admin/settings/:key', async (request) => {
      const key = parse(z.enum(['maintenance', 'models', 'limits']), request.params.key);
      requireScope(request, SETTING_SCOPES[key]);
      const actor = currentUser(request).id;
      const value = parse(SETTINGS_SCHEMAS[key], request.body);
      if (key === 'models') await checkModelSettings(deps, value as z.infer<typeof SETTINGS_SCHEMAS.models>);
      const before = await deps.settings.get(key);
      await deps.settings.set(key, value, actor);
      // Premium limits are part of each user's cached access decision.
      if (key === 'limits') await deps.access.invalidate();
      await audit(actor, `settings.${key}`, key, { before, after: value });
      return { settings: await deps.settings.all() };
    });

    /** Back to the environment's defaults. */
    app.delete<{ Params: { key: string } }>('/api/admin/settings/:key', async (request) => {
      const key = parse(z.enum(['maintenance', 'models', 'limits']), request.params.key);
      requireScope(request, SETTING_SCOPES[key]);
      const actor = currentUser(request).id;
      await deps.settings.reset(key);
      if (key === 'limits') await deps.access.invalidate();
      await audit(actor, `settings.${key}.reset`, key);
      return { settings: await deps.settings.all() };
    });

    /** Search every model OpenRouter has that the site can run, with its premium status. */
    app.get('/api/admin/models', async (request) => {
      requireScope(request, 'settings.models');
      const { q } = parse(z.object({ q: z.string().max(100).default('') }), request.query);
      return { results: searchModels(await deps.catalog.all(), q, 100) };
    });

    // --- Roles --------------------------------------------------------------------------------

    /** The server's roles, for pickers. */
    app.get('/api/admin/guild/roles', async (request) => {
      requireScope(request, 'access.roles', 'admins.grant');
      return { roles: await deps.discord.guildRoles(config.GUILD_ID) };
    });

    app.get('/api/admin/access/roles', async (request) => {
      requireScope(request, 'access.roles');
      const [roles, limits] = await Promise.all([db.select().from(aiAccessRoles), db.select().from(aiAccessLimits)]);
      return {
        roles: roles.map((r) => ({
          role: r.role.toString(),
          mode: r.mode,
          addedBy: r.addedBy.toString(),
          createdAt: r.createdAt
        })),
        limits: limits.map((l) => ({
          role: l.role === 0n ? null : l.role.toString(),
          sessionUsd: l.sessionUsd,
          weeklyUsd: l.weeklyUsd
        })),
        builtInDefault: { sessionUsd: config.DEFAULT_SESSION_USD, weeklyUsd: config.DEFAULT_WEEKLY_USD }
      };
    });

    app.put<{ Params: { role: string } }>('/api/admin/access/roles/:role', async (request) => {
      requireScope(request, 'access.roles');
      const actor = currentUser(request).id;
      const role = parse(snowflake, request.params.role);
      const { mode } = parse(z.object({ mode: z.enum(['allow', 'block']) }), request.body);
      await db
        .insert(aiAccessRoles)
        .values({ role: BigInt(role), mode, addedBy: actor })
        .onConflictDoUpdate({ target: aiAccessRoles.role, set: { mode, addedBy: actor, createdAt: new Date() } });
      await deps.access.invalidate();
      await audit(actor, 'access.role', role, { mode });
      return { ok: true };
    });

    app.delete<{ Params: { role: string } }>('/api/admin/access/roles/:role', async (request) => {
      requireScope(request, 'access.roles');
      const actor = currentUser(request).id;
      const role = parse(snowflake, request.params.role);
      await db.delete(aiAccessRoles).where(eq(aiAccessRoles.role, BigInt(role)));
      await deps.access.invalidate();
      await audit(actor, 'access.role.remove', role);
      return { ok: true };
    });

    /** `:role` is a role ID or `default`. */
    app.put<{ Params: { role: string } }>('/api/admin/access/limits/:role', async (request) => {
      requireScope(request, 'access.roles');
      const actor = currentUser(request).id;
      const role = request.params.role === 'default' ? 0n : BigInt(parse(snowflake, request.params.role));
      const body = parse(z.object({ sessionUsd: usd, weeklyUsd: usd }), request.body);
      if (body.weeklyUsd < body.sessionUsd) {
        throw new HttpError(400, 'invalid_request', 'The weekly limit must be at least the session limit.');
      }
      await db
        .insert(aiAccessLimits)
        .values({ role, ...body, addedBy: actor })
        .onConflictDoUpdate({ target: aiAccessLimits.role, set: { ...body, addedBy: actor, createdAt: new Date() } });
      await deps.access.invalidate();
      await audit(actor, 'access.limit', request.params.role, body);
      return { ok: true };
    });

    app.delete<{ Params: { role: string } }>('/api/admin/access/limits/:role', async (request) => {
      requireScope(request, 'access.roles');
      const actor = currentUser(request).id;
      const role = request.params.role === 'default' ? 0n : BigInt(parse(snowflake, request.params.role));
      await db.delete(aiAccessLimits).where(eq(aiAccessLimits.role, role));
      await deps.access.invalidate();
      await audit(actor, 'access.limit.remove', request.params.role);
      return { ok: true };
    });

    // --- Accounts -----------------------------------------------------------------------------

    /**
     * Accounts: everyone who signed in, plus accounts with a rule who never did. Filter by name or
     * ID (`q`) and by rule (`filter`).
     */
    app.get('/api/admin/accounts', async (request) => {
      requireScope(request, ...ACCOUNT_VIEWERS);
      const query = parse(
        z.object({
          q: z.string().trim().max(100).default(''),
          filter: z.enum(['all', 'allowed', 'blocked', 'restricted', 'premium', 'override']).default('all'),
          offset: z.coerce.number().int().min(0).default(0)
        }),
        request.query
      );
      const id = sql<string>`coalesce(${users.id}, ${aiAccessUsers.user})`;
      const weekAgo = new Date(Date.now() - WEEK_MS);
      const conditions = [];
      if (query.q) {
        conditions.push(
          /^\d{5,20}$/.test(query.q)
            ? sql`${id} = ${query.q}::bigint`
            : or(ilike(users.username, `%${query.q}%`), ilike(users.displayName, `%${query.q}%`))
        );
      }
      if (query.filter === 'premium') conditions.push(eq(aiAccessUsers.premium, true));
      else if (query.filter === 'override') conditions.push(isNotNull(aiAccessUsers.sessionUsd));
      else if (query.filter !== 'all') conditions.push(eq(aiAccessUsers.status, query.filter));

      const rows = await db
        .select({
          id,
          username: users.username,
          displayName: users.displayName,
          avatar: users.avatar,
          lastSeenAt: users.lastSeenAt,
          status: aiAccessUsers.status,
          reason: aiAccessUsers.reason,
          sessionUsd: aiAccessUsers.sessionUsd,
          weeklyUsd: aiAccessUsers.weeklyUsd,
          premium: aiAccessUsers.premium,
          premiumUntil: aiAccessUsers.premiumUntil,
          spentLast7Days: sql<string>`(select coalesce(sum(cost), 0) from web.usage_events e where e."user" = ${id} and e.created_at >= ${weekAgo})`
        })
        .from(users)
        .fullJoin(aiAccessUsers, eq(users.id, aiAccessUsers.user))
        .where(conditions.length ? and(...conditions) : undefined)
        .orderBy(sql`${users.lastSeenAt} desc nulls last`, sql`${id}`)
        .limit(50)
        .offset(query.offset);
      return {
        accounts: rows.map((r) => ({ ...r, premium: r.premium ?? false, spentLast7Days: Number(r.spentLast7Days) })),
        nextOffset: rows.length === 50 ? query.offset + 50 : null
      };
    });

    /** One account: profile, rule, current access, usage. Not their chats or saved code. */
    app.get<{ Params: { id: string } }>('/api/admin/accounts/:id', async (request) => {
      requireScope(request, ...ACCOUNT_VIEWERS);
      const userId = parse(snowflake, request.params.id);
      const id = BigInt(userId);
      const [[profile], rule, decision, recent, [chatCount], [artifactCount], [total]] = await Promise.all([
        db.select().from(users).where(eq(users.id, id)),
        deps.access.account(userId),
        deps.access.check(userId).catch(() => null),
        db
          .select({
            model: usageEvents.model,
            cost: usageEvents.cost,
            repairCost: usageEvents.repairCost,
            createdAt: usageEvents.createdAt
          })
          .from(usageEvents)
          .where(eq(usageEvents.user, id))
          .orderBy(desc(usageEvents.createdAt))
          .limit(25),
        db.select({ n: count() }).from(chats).where(eq(chats.user, id)),
        db.select({ n: count() }).from(artifacts).where(eq(artifacts.user, id)),
        db
          .select({ cost: sum(usageEvents.cost) })
          .from(usageEvents)
          .where(eq(usageEvents.user, id))
      ]);
      const discordUser = profile ? null : await deps.discord.user(userId).catch(() => null);
      return {
        profile:
          profile ??
          (discordUser
            ? { id: discordUser.id, username: discordUser.username, displayName: discordUser.global_name }
            : null),
        signedIn: !!profile,
        rule,
        access: decision,
        usage: decision?.allowed ? await deps.usage.windows(id, decision.limits) : null,
        recentUsage: recent,
        totals: { chats: chatCount?.n ?? 0, savedCode: artifactCount?.n ?? 0, spent: Number(total?.cost ?? 0) }
      };
    });

    app.put<{ Params: { id: string } }>('/api/admin/accounts/:id/status', async (request) => {
      requireScope(request, 'access.accounts');
      const actor = currentUser(request).id;
      const userId = parse(snowflake, request.params.id);
      if (userId === config.OWNER) throw new HttpError(400, 'invalid_request', 'The bot owner always has access.');
      const body = parse(
        z.object({ status: z.enum(['allowed', 'blocked', 'restricted']).nullable(), reason }),
        request.body
      );
      await updateAccount(userId, actor, { status: body.status, reason: body.status ? (body.reason ?? null) : null });
      await audit(actor, 'account.status', userId, body);
      return { rule: await deps.access.account(userId) };
    });

    /** Limit override: replaces the role and default limits for this account, even if lower. */
    app.put<{ Params: { id: string } }>('/api/admin/accounts/:id/limits', async (request) => {
      requireScope(request, 'access.accounts');
      const actor = currentUser(request).id;
      const userId = parse(snowflake, request.params.id);
      const body = parse(z.object({ sessionUsd: usd, weeklyUsd: usd }), request.body);
      if (body.weeklyUsd < body.sessionUsd) {
        throw new HttpError(400, 'invalid_request', 'The weekly limit must be at least the session limit.');
      }
      await updateAccount(userId, actor, body);
      await audit(actor, 'account.limits', userId, body);
      return { rule: await deps.access.account(userId) };
    });

    app.delete<{ Params: { id: string } }>('/api/admin/accounts/:id/limits', async (request) => {
      requireScope(request, 'access.accounts');
      const actor = currentUser(request).id;
      const userId = parse(snowflake, request.params.id);
      await updateAccount(userId, actor, { sessionUsd: null, weeklyUsd: null });
      await audit(actor, 'account.limits.remove', userId);
      return { rule: await deps.access.account(userId) };
    });

    /** Start the account's 5-hour and weekly windows over (usage back to zero). */
    app.post<{ Params: { id: string } }>('/api/admin/accounts/:id/reset-usage', async (request) => {
      requireScope(request, 'access.accounts');
      const actor = currentUser(request).id;
      const userId = parse(snowflake, request.params.id);
      await deps.usage.resetWindows(BigInt(userId));
      await audit(actor, 'account.reset_usage', userId);
      return { ok: true };
    });

    app.put<{ Params: { id: string } }>('/api/admin/accounts/:id/premium', async (request) => {
      requireScope(request, 'accounts.premium');
      const actor = currentUser(request).id;
      const userId = parse(snowflake, request.params.id);
      const body = parse(z.object({ premium: z.boolean(), until: z.coerce.date().nullish() }), request.body);
      if (body.premium && body.until && body.until <= new Date()) {
        throw new HttpError(400, 'invalid_request', 'The premium end date must be in the future.');
      }
      await updateAccount(userId, actor, {
        premium: body.premium,
        premiumUntil: body.premium ? (body.until ?? null) : null
      });
      await audit(actor, 'account.premium', userId, body);
      return { rule: await deps.access.account(userId) };
    });

    // --- Admins -------------------------------------------------------------------------------

    app.get('/api/admin/admins', async (request) => {
      requireScope(request, 'admins.grant');
      const grants = await db.select().from(adminGrants).orderBy(adminGrants.subjectType, adminGrants.updatedAt);
      const userIds = grants.filter((g) => g.subjectType === 'user').map((g) => g.subjectId);
      const names = userIds.length
        ? await db.select({ id: users.id, username: users.username }).from(users).where(inArray(users.id, userIds))
        : [];
      const nameOf = new Map(names.map((n) => [n.id.toString(), n.username]));
      return {
        owner: config.OWNER ?? null,
        grants: grants.map((g) => ({
          subjectType: g.subjectType,
          subjectId: g.subjectId.toString(),
          username: g.subjectType === 'user' ? (nameOf.get(g.subjectId.toString()) ?? null) : null,
          scopes: g.scopes,
          grantedBy: g.grantedBy.toString(),
          updatedAt: g.updatedAt
        }))
      };
    });

    /** Set a user's or role's scopes (an empty list removes the grant). */
    app.put<{ Params: { type: string; id: string } }>('/api/admin/admins/:type/:id', async (request) => {
      const actorScopes = requireScope(request, 'admins.grant');
      const actor = currentUser(request).id;
      const subjectType = parse(z.enum(['user', 'role']), request.params.type);
      const subjectId = parse(snowflake, request.params.id);
      if (subjectType === 'user' && subjectId === config.OWNER) {
        throw new HttpError(400, 'invalid_request', 'The bot owner always has every scope.');
      }
      const { scopes } = parse(
        z.object({ scopes: z.array(z.string().refine(isScope, 'an admin scope')).max(ALL_SCOPES.length) }),
        request.body
      );
      const key = and(eq(adminGrants.subjectType, subjectType), eq(adminGrants.subjectId, BigInt(subjectId)));
      const [existing] = await db.select().from(adminGrants).where(key);
      const before = existing?.scopes ?? [];
      const after = [...new Set(scopes)];
      const forbidden = forbiddenScopeChanges(
        actorScopes,
        before,
        after,
        currentUser(request).id.toString() === config.OWNER
      );
      if (forbidden.length) {
        throw new HttpError(
          403,
          'missing_scope',
          'You can only grant or revoke scopes you have, and only the owner can grant admins.grant.',
          {
            scopes: forbidden
          }
        );
      }
      if (after.length) {
        await db
          .insert(adminGrants)
          .values({ subjectType, subjectId: BigInt(subjectId), scopes: after, grantedBy: actor })
          .onConflictDoUpdate({
            target: [adminGrants.subjectType, adminGrants.subjectId],
            set: { scopes: after, grantedBy: actor, updatedAt: new Date() }
          });
      } else {
        await db.delete(adminGrants).where(key);
      }
      await deps.access.invalidate();
      await audit(actor, 'admins.grant', `${subjectType}:${subjectId}`, { before, after });
      return { ok: true };
    });

    app.get('/api/admin/audit', async (request) => {
      requireScope(request, 'audit.view');
      const query = parse(
        z.object({ before: z.coerce.date().optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }),
        request.query
      );
      const rows = await db
        .select({
          id: auditLog.id,
          actor: auditLog.actor,
          actorName: users.username,
          action: auditLog.action,
          target: auditLog.target,
          details: auditLog.details,
          createdAt: auditLog.createdAt
        })
        .from(auditLog)
        .leftJoin(users, eq(users.id, auditLog.actor))
        .where(query.before ? lt(auditLog.createdAt, query.before) : undefined)
        .orderBy(desc(auditLog.createdAt))
        .limit(query.limit);
      return { entries: rows, nextBefore: rows.length === query.limit ? rows.at(-1)!.createdAt : null };
    });
  };

/** Every recommended model and the default must exist; the default must not be premium. */
async function checkModelSettings(deps: Deps, models: z.infer<typeof SETTINGS_SCHEMAS.models>) {
  const catalog = await deps.catalog.preview(policyFromSettings(models, deps.config.MIN_CONTEXT));
  const byId = new Map(catalog.map((m) => [m.id, m]));
  const unknown = [models.defaultModel, ...models.recommended].filter((id) => !byId.has(id));
  if (unknown.length) {
    throw new HttpError(400, 'invalid_request', `Unknown or unsupported models: ${[...new Set(unknown)].join(', ')}`);
  }
  if (byId.get(models.defaultModel)!.premium) {
    throw new HttpError(400, 'invalid_request', 'The default model cannot be a premium model.');
  }
}
