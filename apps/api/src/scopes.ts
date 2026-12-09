/** Admin scopes, granted to Discord users or roles (`web.admin_grants`). The bot owner has all. */
export const SCOPES = {
  'usage.view': 'See spend, usage and the account list',
  'settings.maintenance': 'Turn maintenance mode on or off',
  'settings.models': 'Default and recommended models, and which models are premium',
  'settings.limits': 'Premium limits and the daily spending cap',
  'access.roles': 'Allowed and blocked roles, role limits and the default limit',
  'access.accounts': 'Account status (allowed, blocked, restricted), limit overrides, usage resets',
  'accounts.premium': 'Premium status of accounts',
  'audit.view': 'Read the audit log of admin changes',
  'feedback.view': 'Read rated answers (with their question) and mark them reviewed',
  'admins.grant': 'See admin grants, and grant or revoke scopes they hold (never this one: only the owner can)'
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

/** Only the bot owner may grant or revoke this scope. */
export const OWNER_ONLY_SCOPES: Scope[] = ['admins.grant'];

/**
 * The scope changes an admin may not make in a grant: scopes they don't hold themselves, and
 * `admins.grant` unless they are the owner. Granting is never a way to gain more power.
 */
export function forbiddenScopeChanges(
  actorScopes: Scope[],
  before: string[],
  after: string[],
  isOwner: boolean
): string[] {
  if (isOwner) return [];
  const held = new Set<string>(actorScopes);
  const changed = [...before.filter((s) => !after.includes(s)), ...after.filter((s) => !before.includes(s))];
  return [...new Set(changed.filter((scope) => !held.has(scope) || (OWNER_ONLY_SCOPES as string[]).includes(scope)))];
}
