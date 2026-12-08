/** Web chat access rules, as `/ai-access` stores them in the bot's tables. */
export interface AccessRules {
  allowRoles: string[];
  blockRoles: string[];
  blockedUsers: Map<string, string | null>;
  /** `role` null = the default limit. */
  limits: { role: string | null; sessionUsd: number; weeklyUsd: number }[];
}

export interface UsageLimits {
  sessionUsd: number;
  weeklyUsd: number;
}

export type DenyReason = 'not_member' | 'blocked_user' | 'blocked_role' | 'no_allowed_role';

export type AccessDecision =
  { allowed: true; limits: UsageLimits } | { allowed: false; reason: DenyReason; detail?: string | null };

/**
 * Who may use the site: members of the BDFD server only; then a blocked user, then a blocked role
 * deny; then, if any role is allowed, the member needs one. Limits: the most generous of the
 * default and the member's roles, per window.
 *
 * @param memberRoles the member's role IDs, or null if they aren't in the server.
 * @param fallback built-in limits when no default limit is set.
 */
export function evaluateAccess(
  userId: string,
  memberRoles: string[] | null,
  rules: AccessRules,
  fallback: UsageLimits
): AccessDecision {
  if (memberRoles === null) return { allowed: false, reason: 'not_member' };
  if (rules.blockedUsers.has(userId)) {
    return { allowed: false, reason: 'blocked_user', detail: rules.blockedUsers.get(userId) ?? null };
  }
  const roles = new Set(memberRoles);
  if (rules.blockRoles.some((role) => roles.has(role))) return { allowed: false, reason: 'blocked_role' };
  if (rules.allowRoles.length && !rules.allowRoles.some((role) => roles.has(role))) {
    return { allowed: false, reason: 'no_allowed_role' };
  }

  const defaultLimit = rules.limits.find((limit) => limit.role === null) ?? fallback;
  const candidates = [defaultLimit, ...rules.limits.filter((limit) => limit.role !== null && roles.has(limit.role))];
  return {
    allowed: true,
    limits: {
      sessionUsd: Math.max(...candidates.map((limit) => limit.sessionUsd)),
      weeklyUsd: Math.max(...candidates.map((limit) => limit.weeklyUsd))
    }
  };
}

export const DENY_MESSAGES: Record<DenyReason, string> = {
  not_member: 'Only members of the BDFD Discord server can use this site.',
  blocked_user: 'Your access to this site was removed.',
  blocked_role: 'One of your roles in the BDFD server does not have access to this site.',
  no_allowed_role: 'This site is currently limited to members with certain roles in the BDFD server.'
};
