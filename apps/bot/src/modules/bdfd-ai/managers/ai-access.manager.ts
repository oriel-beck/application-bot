import { BaseManager } from '@lib/managers/base.manager.js';
import { container } from '@sapphire/framework';
import { asc, eq, isNotNull, or } from 'drizzle-orm';
import { aiAccessLimitsTable, aiAccessRolesTable, aiAccessUsersTable } from '../../../schema.js';

/**
 * Redis key the web API puts in its access-cache keys. Bumping it after any rule change makes the
 * API re-check every user on their next request.
 */
export const WEB_ACCESS_VERSION_KEY = 'bdfd-web:access-version';

/** `role` value of the default limit row. */
export const DEFAULT_LIMIT_ROLE = 0n;

export type AccessRoleMode = 'allow' | 'block';
export type AccessUserStatus = 'allowed' | 'blocked' | 'restricted';

export interface AccessUserRule {
  user: string;
  status: AccessUserStatus | null;
  reason: string | null;
  sessionUsd: number | null;
  weeklyUsd: number | null;
  premium: boolean;
  premiumUntil: Date | null;
}

export interface AccessRules {
  roles: { role: string; mode: AccessRoleMode }[];
  /** Accounts with a status, a limit override or premium. */
  users: AccessUserRule[];
  /** `role` null = the default limit. */
  limits: { role: string | null; sessionUsd: number; weeklyUsd: number }[];
}

/** Web chat access rules (`/ai-access`). They don't apply to the bot's own AI. */
export default class AiAccessManager extends BaseManager {
  constructor() {
    super('aiAccess');
  }

  public async create() {
    throw new Error('Use setRole, setUserStatus or setLimit');
  }

  public async delete() {
    throw new Error('Use removeRole, setUserStatus(null) or removeLimit');
  }

  public async get() {
    return this.getRules();
  }

  public async update() {
    throw new Error('Use setRole, setUserStatus or setLimit');
  }

  public async getRules(): Promise<AccessRules> {
    const [roles, users, limits] = await Promise.all([
      this.drizzle.select().from(aiAccessRolesTable).orderBy(asc(aiAccessRolesTable.createdAt)),
      this.drizzle
        .select()
        .from(aiAccessUsersTable)
        .where(
          or(
            isNotNull(aiAccessUsersTable.status),
            isNotNull(aiAccessUsersTable.sessionUsd),
            eq(aiAccessUsersTable.premium, true)
          )
        )
        .orderBy(asc(aiAccessUsersTable.updatedAt)),
      this.drizzle.select().from(aiAccessLimitsTable).orderBy(asc(aiAccessLimitsTable.createdAt))
    ]);
    return {
      roles: roles.map((r) => ({ role: r.role.toString(), mode: r.mode })),
      users: users.map((u) => ({
        user: u.user.toString(),
        status: u.status,
        reason: u.reason,
        sessionUsd: u.sessionUsd,
        weeklyUsd: u.weeklyUsd,
        premium: u.premium,
        premiumUntil: u.premiumUntil
      })),
      limits: limits.map((l) => ({
        role: l.role === DEFAULT_LIMIT_ROLE ? null : l.role.toString(),
        sessionUsd: l.sessionUsd,
        weeklyUsd: l.weeklyUsd
      }))
    };
  }

  /** Allow or block a role; replaces the role's earlier mode. */
  public async setRole(roleId: string, mode: AccessRoleMode, by: string) {
    await this.drizzle
      .insert(aiAccessRolesTable)
      .values({ role: BigInt(roleId), mode, addedBy: BigInt(by) })
      .onConflictDoUpdate({
        target: aiAccessRolesTable.role,
        set: { mode, addedBy: BigInt(by), createdAt: new Date() }
      });
    await this.bumpVersion();
  }

  /** @returns whether the role had a rule. */
  public async removeRole(roleId: string): Promise<boolean> {
    const removed = await this.drizzle
      .delete(aiAccessRolesTable)
      .where(eq(aiAccessRolesTable.role, BigInt(roleId)))
      .returning();
    await this.bumpVersion();
    return removed.length > 0;
  }

  /**
   * Set an account's status (`null` = let the role rules decide). Its limit override and premium
   * are kept. @returns the previous status.
   */
  public async setUserStatus(
    userId: string,
    status: AccessUserStatus | null,
    reason: string | null,
    by: string
  ): Promise<AccessUserStatus | null> {
    const [previous] = await this.drizzle
      .select({ status: aiAccessUsersTable.status })
      .from(aiAccessUsersTable)
      .where(eq(aiAccessUsersTable.user, BigInt(userId)));
    const set = { status, reason: status ? reason : null, updatedBy: BigInt(by), updatedAt: new Date() };
    await this.drizzle
      .insert(aiAccessUsersTable)
      .values({ user: BigInt(userId), ...set })
      .onConflictDoUpdate({ target: aiAccessUsersTable.user, set });
    await this.bumpVersion();
    return previous?.status ?? null;
  }

  /** `roleId` null sets the default limit. */
  public async setLimit(roleId: string | null, sessionUsd: number, weeklyUsd: number, by: string) {
    const role = roleId ? BigInt(roleId) : DEFAULT_LIMIT_ROLE;
    await this.drizzle
      .insert(aiAccessLimitsTable)
      .values({ role, sessionUsd, weeklyUsd, addedBy: BigInt(by) })
      .onConflictDoUpdate({
        target: aiAccessLimitsTable.role,
        set: { sessionUsd, weeklyUsd, addedBy: BigInt(by), createdAt: new Date() }
      });
    await this.bumpVersion();
  }

  public async removeLimit(roleId: string | null): Promise<boolean> {
    const role = roleId ? BigInt(roleId) : DEFAULT_LIMIT_ROLE;
    const removed = await this.drizzle
      .delete(aiAccessLimitsTable)
      .where(eq(aiAccessLimitsTable.role, role))
      .returning();
    await this.bumpVersion();
    return removed.length > 0;
  }

  private async bumpVersion() {
    await container.redis
      .incr(WEB_ACCESS_VERSION_KEY)
      .catch((err: unknown) => console.error('[ai-access] could not bump the web access version:', err));
  }
}
