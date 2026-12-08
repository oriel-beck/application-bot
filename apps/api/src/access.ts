import type { Scope } from './scopes.js';

/** Role rules, as `/ai-access` and the admin pages store them in the bot's tables. */
export interface AccessRules {
  allowRoles: string[];
  blockRoles: string[];
  /** `role` null = the default limit. */
  limits: { role: string | null; sessionUsd: number; weeklyUsd: number }[];
}

/** One account's rule (`ai_access_users`). */
export interface AccountRule {
  status: 'allowed' | 'blocked' | 'restricted' | null;
  reason: string | null;
  sessionUsd: number | null;
  weeklyUsd: number | null;
  premium: boolean;
  premiumUntil: Date | null;
}

export interface UsageLimits {
  sessionUsd: number;
  weeklyUsd: number;
}

export type DenyReason = 'not_member' | 'blocked_user' | 'blocked_role' | 'no_allowed_role';

export type AccessDecision =
  | {
      allowed: true;
      /** False for restricted accounts: they can read, not ask. */
      canAsk: boolean;
      restrictedReason?: string | null;
      premium: boolean;
      limits: UsageLimits;
      scopes: Scope[];
    }
  | { allowed: false; reason: DenyReason; detail?: string | null; scopes: Scope[] };

export interface AccessInput {
  userId: string;
  /** The member's role IDs, or null if they aren't in the server. */
  memberRoles: string[] | null;
  rules: AccessRules;
  account: AccountRule | null;
  isOwner: boolean;
  scopes: Scope[];
  /** Built-in limits when no default limit is set. */
  fallback: UsageLimits;
  premiumLimits: UsageLimits;
  now: Date;
}

export function isPremiumActive(account: AccountRule | null, now: Date): boolean {
  return !!account?.premium && (!account.premiumUntil || account.premiumUntil > now);
}

/**
 * Who may use the site. The bot owner always may (with premium). Everyone else must be in the
 * BDFD server; then the account rule decides if it has a status (`allowed` skips the role rules,
 * `blocked` denies, `restricted` allows reading only); otherwise blocked roles deny and, if any
 * role is allowed, the member needs one.
 *
 * Limits: an account override wins (even if lower); otherwise the most generous of the default,
 * the member's roles and, for premium accounts, the premium limits.
 */
export function evaluateAccess(input: AccessInput): AccessDecision {
  const { account, rules, scopes } = input;
  const premium = input.isOwner || isPremiumActive(account, input.now);
  const roles = new Set(input.memberRoles ?? []);

  if (!input.isOwner) {
    if (input.memberRoles === null) return { allowed: false, reason: 'not_member', scopes };
    if (account?.status === 'blocked') {
      return { allowed: false, reason: 'blocked_user', detail: account.reason, scopes };
    }
    if (account?.status !== 'allowed' && account?.status !== 'restricted') {
      if (rules.blockRoles.some((role) => roles.has(role))) return { allowed: false, reason: 'blocked_role', scopes };
      if (rules.allowRoles.length && !rules.allowRoles.some((role) => roles.has(role))) {
        return { allowed: false, reason: 'no_allowed_role', scopes };
      }
    }
  }

  let limits: UsageLimits;
  if (account?.sessionUsd != null && account.weeklyUsd != null) {
    limits = { sessionUsd: account.sessionUsd, weeklyUsd: account.weeklyUsd };
  } else {
    const candidates = [
      rules.limits.find((limit) => limit.role === null) ?? input.fallback,
      ...rules.limits.filter((limit) => limit.role !== null && roles.has(limit.role)),
      ...(premium ? [input.premiumLimits] : [])
    ];
    limits = {
      sessionUsd: Math.max(...candidates.map((limit) => limit.sessionUsd)),
      weeklyUsd: Math.max(...candidates.map((limit) => limit.weeklyUsd))
    };
  }

  const restricted = !input.isOwner && account?.status === 'restricted';
  return {
    allowed: true,
    canAsk: !restricted,
    ...(restricted ? { restrictedReason: account.reason } : {}),
    premium,
    limits,
    scopes
  };
}

export const DENY_MESSAGES: Record<DenyReason, string> = {
  not_member: 'Only members of the BDFD Discord server can use this site.',
  blocked_user: 'Your access to this site was removed.',
  blocked_role: 'One of your roles in the BDFD server does not have access to this site.',
  no_allowed_role: 'This site is currently limited to members with certain roles in the BDFD server.'
};
