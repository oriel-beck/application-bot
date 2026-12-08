import { BaseManager } from '@lib/managers/base.manager.js';
import { container } from '@sapphire/framework';
import { asc, eq } from 'drizzle-orm';
import { aiAccessBlockedUsersTable, aiAccessLimitsTable, aiAccessRolesTable } from '../../../schema.js';

/**
 * Redis key the web API puts in its access-cache keys. Bumping it after any rule change makes the
 * API re-check every user on their next request.
 */
export const WEB_ACCESS_VERSION_KEY = 'bdfd-web:access-version';

/** `role` value of the default limit row. */
export const DEFAULT_LIMIT_ROLE = 0n;

export type AccessRoleMode = 'allow' | 'block';

export interface AccessRules {
  roles: { role: string; mode: AccessRoleMode }[];
  blockedUsers: { user: string; reason: string | null }[];
  /** `role` null = the default limit. */
  limits: { role: string | null; sessionUsd: number; weeklyUsd: number }[];
}

/** Web chat access rules (`/ai-access`). They don't apply to the bot's own AI. */
export default class AiAccessManager extends BaseManager {
  constructor() {
    super('aiAccess');
  }

  public async create() {
    throw new Error('Use setRole, blockUser or setLimit');
  }

  public async delete() {
    throw new Error('Use removeRole, unblockUser or removeLimit');
  }

  public async get() {
    return this.getRules();
  }

  public async update() {
    throw new Error('Use setRole, blockUser or setLimit');
  }

  public async getRules(): Promise<AccessRules> {
    const [roles, blockedUsers, limits] = await Promise.all([
      this.drizzle.select().from(aiAccessRolesTable).orderBy(asc(aiAccessRolesTable.createdAt)),
      this.drizzle.select().from(aiAccessBlockedUsersTable).orderBy(asc(aiAccessBlockedUsersTable.createdAt)),
      this.drizzle.select().from(aiAccessLimitsTable).orderBy(asc(aiAccessLimitsTable.createdAt))
    ]);
    return {
      roles: roles.map((r) => ({ role: r.role.toString(), mode: r.mode })),
      blockedUsers: blockedUsers.map((u) => ({ user: u.user.toString(), reason: u.reason })),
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

  public async blockUser(userId: string, reason: string | null, by: string) {
    await this.drizzle
      .insert(aiAccessBlockedUsersTable)
      .values({ user: BigInt(userId), reason, addedBy: BigInt(by) })
      .onConflictDoUpdate({
        target: aiAccessBlockedUsersTable.user,
        set: { reason, addedBy: BigInt(by), createdAt: new Date() }
      });
    await this.bumpVersion();
  }

  public async unblockUser(userId: string): Promise<boolean> {
    const removed = await this.drizzle
      .delete(aiAccessBlockedUsersTable)
      .where(eq(aiAccessBlockedUsersTable.user, BigInt(userId)))
      .returning();
    await this.bumpVersion();
    return removed.length > 0;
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
