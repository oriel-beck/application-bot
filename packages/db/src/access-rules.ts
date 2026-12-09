import { asc, eq, isNotNull, or } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { aiAccessLimitsTable, aiAccessRolesTable, aiAccessUsersTable } from './bot-schema.js';
import { auditLog } from './web-schema.js';

/**
 * Who may use the BDFD AI website and how much: role rules, account rules and limits (the bot's
 * `ai_access_*` tables). Changed from the bot (`/ai-access`) and the admin pages, through this
 * store only, so both validate, invalidate the API's access cache and write the audit log the same
 * way. The rules never apply to the bot's own AI.
 */

/**
 * Redis key the API puts in its access-cache keys. Bumping it after any rule change makes the API
 * re-check every user on their next request.
 */
export const ACCESS_VERSION_KEY = 'bdfd-web:access-version';

/** `ai_access_limits.role` of the default limit. */
export const DEFAULT_LIMIT_ROLE = 0n;

/** Highest limit (USD) either side accepts. */
export const MAX_LIMIT_USD = 1000;

export type AccessRoleMode = 'allow' | 'block';
export type AccountStatus = 'allowed' | 'blocked' | 'restricted';

export interface RoleRule {
  role: string;
  mode: AccessRoleMode;
  addedBy: string;
  createdAt: Date;
}

/** `role` null = the default limit. */
export interface LimitRule {
  role: string | null;
  sessionUsd: number;
  weeklyUsd: number;
}

export interface UsdLimits {
  sessionUsd: number;
  weeklyUsd: number;
}

/** One account's rule (`ai_access_users`). */
export interface AccountRule {
  status: AccountStatus | null;
  reason: string | null;
  sessionUsd: number | null;
  weeklyUsd: number | null;
  premium: boolean;
  premiumUntil: Date | null;
}

/** A rule change that breaks the store's checks (the caller shows the message). */
export class AccessRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AccessRuleError';
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- both apps' databases (different schema maps)
type AnyDb = PgDatabase<PgQueryResultHKT, any, any>;

export interface AccessRulesOptions {
  /** Make the API re-check access (bump `ACCESS_VERSION_KEY`). Failures are logged, not thrown. */
  invalidate: () => Promise<unknown>;
  /** Never given a status or limit override (always has access). */
  ownerId?: string;
}

const toLimitRole = (role: string | null) => (role === null ? DEFAULT_LIMIT_ROLE : BigInt(role));
const fromLimitRole = (role: bigint) => (role === DEFAULT_LIMIT_ROLE ? null : role.toString());

export class AccessRulesStore {
  constructor(
    private readonly db: AnyDb,
    private readonly options: AccessRulesOptions
  ) {}

  // --- Reading ----------------------------------------------------------------------------------

  async roles(): Promise<RoleRule[]> {
    const rows = await this.db.select().from(aiAccessRolesTable).orderBy(asc(aiAccessRolesTable.createdAt));
    return rows.map((r) => ({
      role: r.role.toString(),
      mode: r.mode,
      addedBy: r.addedBy.toString(),
      createdAt: r.createdAt
    }));
  }

  async limits(): Promise<LimitRule[]> {
    const rows = await this.db.select().from(aiAccessLimitsTable).orderBy(asc(aiAccessLimitsTable.createdAt));
    return rows.map((l) => ({ role: fromLimitRole(l.role), sessionUsd: l.sessionUsd, weeklyUsd: l.weeklyUsd }));
  }

  async account(userId: string): Promise<AccountRule | null> {
    const [row] = await this.db
      .select()
      .from(aiAccessUsersTable)
      .where(eq(aiAccessUsersTable.user, BigInt(userId)));
    return row ? accountRule(row) : null;
  }

  /** Accounts with a status, a limit override or premium, oldest change first. */
  async accounts(): Promise<(AccountRule & { user: string })[]> {
    const rows = await this.db
      .select()
      .from(aiAccessUsersTable)
      .where(
        or(
          isNotNull(aiAccessUsersTable.status),
          isNotNull(aiAccessUsersTable.sessionUsd),
          eq(aiAccessUsersTable.premium, true)
        )
      )
      .orderBy(asc(aiAccessUsersTable.updatedAt));
    return rows.map((row) => ({ user: row.user.toString(), ...accountRule(row) }));
  }

  // --- Changing (each one invalidates the API's cache and is audited) -----------------------------

  /** Allow or block a role; replaces the role's earlier mode. */
  async setRole(roleId: string, mode: AccessRoleMode, actor: string) {
    const by = BigInt(actor);
    await this.db
      .insert(aiAccessRolesTable)
      .values({ role: BigInt(roleId), mode, addedBy: by })
      .onConflictDoUpdate({ target: aiAccessRolesTable.role, set: { mode, addedBy: by, createdAt: new Date() } });
    await this.changed(actor, 'access.role', roleId, { mode });
  }

  /** @returns whether the role had a rule. */
  async removeRole(roleId: string, actor: string): Promise<boolean> {
    const removed = await this.db
      .delete(aiAccessRolesTable)
      .where(eq(aiAccessRolesTable.role, BigInt(roleId)))
      .returning({ role: aiAccessRolesTable.role });
    if (removed.length) await this.changed(actor, 'access.role.remove', roleId);
    return removed.length > 0;
  }

  /** `roleId` null sets the default limit. */
  async setLimit(roleId: string | null, limits: UsdLimits, actor: string) {
    checkLimits(limits);
    const by = BigInt(actor);
    await this.db
      .insert(aiAccessLimitsTable)
      .values({ role: toLimitRole(roleId), ...limits, addedBy: by })
      .onConflictDoUpdate({
        target: aiAccessLimitsTable.role,
        set: { ...limits, addedBy: by, createdAt: new Date() }
      });
    await this.changed(actor, 'access.limit', roleId ?? 'default', limits);
  }

  /** @returns whether there was a limit. */
  async removeLimit(roleId: string | null, actor: string): Promise<boolean> {
    const removed = await this.db
      .delete(aiAccessLimitsTable)
      .where(eq(aiAccessLimitsTable.role, toLimitRole(roleId)))
      .returning({ role: aiAccessLimitsTable.role });
    if (removed.length) await this.changed(actor, 'access.limit.remove', roleId ?? 'default');
    return removed.length > 0;
  }

  /**
   * Set an account's status (`null` = let the role rules decide); its limit override and premium
   * are kept. @returns the previous status.
   */
  async setStatus(
    userId: string,
    status: AccountStatus | null,
    reason: string | null,
    actor: string
  ): Promise<AccountStatus | null> {
    this.notOwner(userId, 'The bot owner always has access.');
    const previous = await this.account(userId);
    const values = { status, reason: status ? reason || null : null };
    await this.updateAccount(userId, values, actor);
    await this.changed(actor, 'account.status', userId, values);
    return previous?.status ?? null;
  }

  /** A limit override replaces the role and default limits for this account, even if lower. `null` removes it. */
  async setAccountLimits(userId: string, limits: UsdLimits | null, actor: string) {
    if (limits) checkLimits(limits);
    await this.updateAccount(userId, limits ?? { sessionUsd: null, weeklyUsd: null }, actor);
    await this.changed(actor, limits ? 'account.limits' : 'account.limits.remove', userId, limits ?? undefined);
  }

  /** `until` null = no end date. */
  async setPremium(userId: string, premium: boolean, until: Date | null, actor: string) {
    if (premium && until && until <= new Date())
      throw new AccessRuleError('The premium end date must be in the future.');
    await this.updateAccount(userId, { premium, premiumUntil: premium ? until : null }, actor);
    await this.changed(actor, 'account.premium', userId, { premium, until: premium ? until : null });
  }

  private async updateAccount(userId: string, set: Partial<typeof aiAccessUsersTable.$inferInsert>, actor: string) {
    const values = { ...set, updatedBy: BigInt(actor), updatedAt: new Date() };
    await this.db
      .insert(aiAccessUsersTable)
      .values({ user: BigInt(userId), ...values })
      .onConflictDoUpdate({ target: aiAccessUsersTable.user, set: values });
  }

  private notOwner(userId: string, message: string) {
    if (this.options.ownerId && userId === this.options.ownerId) throw new AccessRuleError(message);
  }

  private async changed(actor: string, action: string, target: string, details?: unknown) {
    await this.options
      .invalidate()
      .catch((err: unknown) => console.error('[access] could not invalidate the access cache:', err));
    await this.db
      .insert(auditLog)
      .values({ actor: BigInt(actor), action, target, details: details ?? null })
      .catch((err: unknown) => console.error('[access] could not write the audit log:', err));
  }
}

function checkLimits({ sessionUsd, weeklyUsd }: UsdLimits) {
  for (const value of [sessionUsd, weeklyUsd]) {
    if (!Number.isFinite(value) || value < 0 || value > MAX_LIMIT_USD) {
      throw new AccessRuleError(`Limits must be between $0 and $${MAX_LIMIT_USD}.`);
    }
  }
  if (weeklyUsd < sessionUsd) throw new AccessRuleError('The weekly limit must be at least the session limit.');
}

function accountRule(row: typeof aiAccessUsersTable.$inferSelect): AccountRule {
  return {
    status: row.status,
    reason: row.reason,
    sessionUsd: row.sessionUsd,
    weeklyUsd: row.weeklyUsd,
    premium: row.premium,
    premiumUntil: row.premiumUntil
  };
}
