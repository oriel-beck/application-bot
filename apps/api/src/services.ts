import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, gte, sql, sum } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { evaluateAccess, type AccessDecision, type AccessRules, type AccountRule, type UsageLimits } from './access.js';
import type { Db } from './db/index.js';
import { ACCESS_VERSION_KEY, AccessRulesStore } from '@application-bot/db/access-rules.js';
import { adminGrants, sessions, usageEvents, usageWindows, users } from '@application-bot/db/web-schema.js';
import { resolveScopes, type ScopeGrant } from './scopes.js';
import type { SettingsService } from './settings.js';
import type { DiscordClient } from './discord.js';
import { activeWindow, billedCost, utcDayStart, WINDOW_MS, type WindowKind, type WindowUsage } from './limits.js';

const ACCESS_CACHE_SECONDS = 300;

/** Who may use the site and with which scopes, re-checked against Discord at most every 5 minutes per user. */
export class AccessService {
  /** The rules themselves, shared with the bot's `/ai-access`; every change invalidates this cache. */
  readonly store: AccessRulesStore;

  constructor(
    private readonly db: Db,
    private readonly redis: Redis,
    private readonly discord: DiscordClient,
    private readonly settings: SettingsService,
    private readonly options: { guildId: string; ownerId?: string; fallback: UsageLimits }
  ) {
    this.store = new AccessRulesStore(db, { invalidate: () => this.invalidate(), ownerId: options.ownerId });
  }

  async check(userId: string): Promise<AccessDecision> {
    const version = (await this.redis.get(ACCESS_VERSION_KEY)) ?? '0';
    const key = `bdfd-web:access:${version}:${userId}`;
    const cached = await this.redis.get(key);
    if (cached) return JSON.parse(cached) as AccessDecision;

    const [memberRoles, rules, account, grants, limits] = await Promise.all([
      this.discord.memberRoles(this.options.guildId, userId),
      this.rules(),
      this.account(userId),
      this.grants(),
      this.settings.get('limits')
    ]);
    const decision = evaluateAccess({
      userId,
      memberRoles,
      rules,
      account,
      isOwner: userId === this.options.ownerId,
      scopes: resolveScopes(userId, memberRoles, grants, this.options.ownerId),
      fallback: this.options.fallback,
      premiumLimits: { sessionUsd: limits.premiumSessionUsd, weeklyUsd: limits.premiumWeeklyUsd },
      now: new Date()
    });
    await this.redis.set(key, JSON.stringify(decision), 'EX', ACCESS_CACHE_SECONDS);
    return decision;
  }

  /** Make every user's next request re-check their access (after any rule, grant or limit change). */
  async invalidate() {
    await this.redis.incr(ACCESS_VERSION_KEY);
  }

  account(userId: string): Promise<AccountRule | null> {
    return this.store.account(userId);
  }

  async rules(): Promise<AccessRules> {
    const [roles, limits] = await Promise.all([this.store.roles(), this.store.limits()]);
    return {
      allowRoles: roles.filter((r) => r.mode === 'allow').map((r) => r.role),
      blockRoles: roles.filter((r) => r.mode === 'block').map((r) => r.role),
      limits
    };
  }

  private async grants(): Promise<ScopeGrant[]> {
    const rows = await this.db.select().from(adminGrants);
    return rows.map((g) => ({ subjectType: g.subjectType, subjectId: g.subjectId.toString(), scopes: g.scopes }));
  }
}

const SESSION_DAYS = 30;

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export class SessionService {
  constructor(private readonly db: Db) {}

  /** Returns the cookie token; only its hash is stored. */
  async create(userId: bigint): Promise<{ token: string; expiresAt: Date }> {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
    await this.db.insert(sessions).values({ tokenHash: hashToken(token), user: userId, expiresAt });
    return { token, expiresAt };
  }

  async user(token: string) {
    const [row] = await this.db
      .select({ user: users })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.user))
      .where(and(eq(sessions.tokenHash, hashToken(token)), gt(sessions.expiresAt, new Date())))
      .limit(1);
    return row?.user ?? null;
  }

  async destroy(token: string) {
    await this.db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)));
  }
}

export class UsageService {
  constructor(
    private readonly db: Db,
    private readonly settings: SettingsService
  ) {}

  /** Billed usage in the user's running windows. */
  async windows(userId: bigint, limits: UsageLimits, now = new Date()): Promise<Record<WindowKind, WindowUsage>> {
    const rows = await this.db.select().from(usageWindows).where(eq(usageWindows.user, userId));
    const result = {} as Record<WindowKind, WindowUsage>;
    for (const kind of ['session', 'week'] as const) {
      const limitUsd = kind === 'session' ? limits.sessionUsd : limits.weeklyUsd;
      const window = activeWindow(rows.find((r) => r.kind === kind)?.startedAt, now, WINDOW_MS[kind]);
      result[kind] = {
        limitUsd,
        resetsAt: window?.resetsAt ?? null,
        usedUsd: window ? await this.billedSince(userId, window.startedAt) : 0
      };
    }
    return result;
  }

  /** Start new windows for the kinds whose window isn't running. */
  async startWindows(userId: bigint, now = new Date()) {
    const rows = await this.db.select().from(usageWindows).where(eq(usageWindows.user, userId));
    for (const kind of ['session', 'week'] as const) {
      if (activeWindow(rows.find((r) => r.kind === kind)?.startedAt, now, WINDOW_MS[kind])) continue;
      await this.db
        .insert(usageWindows)
        .values({ user: userId, kind, startedAt: now })
        .onConflictDoUpdate({ target: [usageWindows.user, usageWindows.kind], set: { startedAt: now } });
    }
  }

  async record(event: {
    user: bigint;
    chat: string | null;
    model: string;
    cost: number;
    repairCost: number;
    promptTokens: number;
    completionTokens: number;
  }) {
    await this.db.insert(usageEvents).values(event);
  }

  /** Everything spent today (UTC) by all users, repairs included. */
  async spentToday(now = new Date()): Promise<number> {
    const [row] = await this.db
      .select({ total: sum(usageEvents.cost) })
      .from(usageEvents)
      .where(gte(usageEvents.createdAt, utcDayStart(now)));
    return Number(row?.total ?? 0);
  }

  async dailyCapReached(now = new Date()): Promise<boolean> {
    return (await this.spentToday(now)) >= (await this.settings.get('limits')).dailyCapUsd;
  }

  /** Forget a user's running windows: their usage starts from zero (admin "reset usage"). */
  async resetWindows(userId: bigint) {
    await this.db.delete(usageWindows).where(eq(usageWindows.user, userId));
  }

  /** Total spend (repairs included) since `since`. */
  async spentSince(since: Date): Promise<number> {
    const [row] = await this.db
      .select({ total: sum(usageEvents.cost) })
      .from(usageEvents)
      .where(gte(usageEvents.createdAt, since));
    return Number(row?.total ?? 0);
  }

  private async billedSince(userId: bigint, since: Date): Promise<number> {
    const [row] = await this.db
      .select({ total: sql<string>`coalesce(sum(greatest(${usageEvents.cost} - ${usageEvents.repairCost}, 0)), 0)` })
      .from(usageEvents)
      .where(and(eq(usageEvents.user, userId), gte(usageEvents.createdAt, since)));
    return Number(row?.total ?? 0);
  }
}

export { billedCost };
