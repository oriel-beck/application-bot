/** Admin scopes, granted to Discord users or roles (`web.admin_grants`). The bot owner has all. */
export const SCOPES = {
  'usage.view': 'See spend, usage and the account list',
  'settings.maintenance': 'Turn maintenance mode on or off',
  'settings.models': 'Default and recommended models, and which models are premium',
  'settings.limits': 'Premium limits and the daily spending cap',
  'access.roles': 'Allowed and blocked roles, role limits and the default limit',
  'access.accounts': 'Account status (allowed, blocked, restricted), limit overrides, usage resets',
  'accounts.premium': 'Premium status of accounts',
  'admins.manage': 'Grant and revoke admin scopes (only scopes they hold), and read the audit log'
} as const;

export type Scope = keyof typeof SCOPES;
export const ALL_SCOPES = Object.keys(SCOPES) as Scope[];

export function isScope(value: string): value is Scope {
  return value in SCOPES;
}

export interface ScopeGrant {
  subjectType: 'user' | 'role';
  subjectId: string;
  scopes: string[];
}

/** The scopes a user holds through their own grant and their roles' grants. */
export function resolveScopes(
  userId: string,
  memberRoles: string[] | null,
  grants: ScopeGrant[],
  ownerId: string | undefined
): Scope[] {
  if (ownerId && userId === ownerId) return [...ALL_SCOPES];
  const roles = new Set(memberRoles ?? []);
  const held = new Set<Scope>();
  for (const grant of grants) {
    const applies = grant.subjectType === 'user' ? grant.subjectId === userId : roles.has(grant.subjectId);
    if (!applies) continue;
    for (const scope of grant.scopes) if (isScope(scope)) held.add(scope);
  }
  return ALL_SCOPES.filter((scope) => held.has(scope));
}

/**
 * A grant change an admin may make: they can only add or remove scopes they hold themselves,
 * so `admins.manage` can't be used to gain more power. Returns the scopes they lack, if any.
 */
export function forbiddenScopeChanges(actorScopes: Scope[], before: string[], after: string[]): string[] {
  const held = new Set<string>(actorScopes);
  const changed = [...before.filter((s) => !after.includes(s)), ...after.filter((s) => !before.includes(s))];
  return [...new Set(changed.filter((scope) => !held.has(scope)))];
}
