import { describe, expect, it } from 'vitest';
import { evaluateAccess, isPremiumActive, type AccessInput, type AccountRule } from './access.js';

const now = new Date('2026-12-08T12:00:00Z');
const fallback = { sessionUsd: 0.1, weeklyUsd: 0.75 };
const premiumLimits = { sessionUsd: 0.5, weeklyUsd: 4 };
const account = (over: Partial<AccountRule>): AccountRule => ({
  status: null,
  reason: null,
  sessionUsd: null,
  weeklyUsd: null,
  premium: false,
  premiumUntil: null,
  ...over
});
const input = (over: Partial<AccessInput> = {}): AccessInput => ({
  userId: '1',
  memberRoles: [],
  rules: { allowRoles: [], blockRoles: [], limits: [] },
  account: null,
  isOwner: false,
  scopes: [],
  fallback,
  premiumLimits,
  now,
  ...over
});

describe('evaluateAccess', () => {
  it('allows any member with the built-in limits when there are no rules', () => {
    expect(evaluateAccess(input())).toEqual({
      allowed: true,
      canAsk: true,
      premium: false,
      limits: fallback,
      scopes: []
    });
  });

  it('denies people who are not in the server, unless they are the owner', () => {
    expect(evaluateAccess(input({ memberRoles: null }))).toMatchObject({ allowed: false, reason: 'not_member' });
    expect(evaluateAccess(input({ memberRoles: null, isOwner: true }))).toMatchObject({ allowed: true, premium: true });
  });

  it('applies account rules before role rules', () => {
    const rules = { allowRoles: ['a'], blockRoles: ['b'], limits: [] };
    expect(
      evaluateAccess(input({ rules, memberRoles: ['a'], account: account({ status: 'blocked', reason: 'spam' }) }))
    ).toMatchObject({
      allowed: false,
      reason: 'blocked_user',
      detail: 'spam'
    });
    expect(evaluateAccess(input({ rules, memberRoles: ['a', 'b'] }))).toMatchObject({ reason: 'blocked_role' });
    expect(evaluateAccess(input({ rules, memberRoles: ['c'] }))).toMatchObject({ reason: 'no_allowed_role' });
    expect(evaluateAccess(input({ rules, memberRoles: ['a'] }))).toMatchObject({ allowed: true });
    // A whitelisted account skips the role rules, even a blocked role.
    expect(evaluateAccess(input({ rules, memberRoles: ['b'], account: account({ status: 'allowed' }) }))).toMatchObject(
      {
        allowed: true,
        canAsk: true
      }
    );
  });

  it('lets restricted accounts in to read only', () => {
    expect(evaluateAccess(input({ account: account({ status: 'restricted', reason: 'abuse' }) }))).toMatchObject({
      allowed: true,
      canAsk: false,
      restrictedReason: 'abuse'
    });
  });

  it('gives the most generous limit among the default, the roles and premium', () => {
    const rules = {
      allowRoles: [],
      blockRoles: [],
      limits: [
        { role: null, sessionUsd: 0.2, weeklyUsd: 1 },
        { role: 'booster', sessionUsd: 0.6, weeklyUsd: 0.9 },
        { role: 'other', sessionUsd: 9, weeklyUsd: 9 }
      ]
    };
    expect(evaluateAccess(input({ rules })).allowed && evaluateAccess(input({ rules }))).toMatchObject({
      limits: { sessionUsd: 0.2, weeklyUsd: 1 }
    });
    expect(
      evaluateAccess(input({ rules, memberRoles: ['booster'], account: account({ premium: true }) }))
    ).toMatchObject({
      premium: true,
      limits: { sessionUsd: 0.6, weeklyUsd: 4 }
    });
  });

  it('uses an account limit override even when it is lower', () => {
    const decision = evaluateAccess(input({ account: account({ sessionUsd: 0.01, weeklyUsd: 0.05, premium: true }) }));
    expect(decision).toMatchObject({ limits: { sessionUsd: 0.01, weeklyUsd: 0.05 } });
  });

  it('passes scopes through, also on denial', () => {
    expect(evaluateAccess(input({ memberRoles: null, scopes: ['usage.view'] }))).toMatchObject({
      scopes: ['usage.view']
    });
  });
});

describe('isPremiumActive', () => {
  it('honours the expiry', () => {
    expect(isPremiumActive(account({ premium: true }), now)).toBe(true);
    expect(isPremiumActive(account({ premium: true, premiumUntil: new Date('2026-12-09') }), now)).toBe(true);
    expect(isPremiumActive(account({ premium: true, premiumUntil: new Date('2026-12-01') }), now)).toBe(false);
    expect(isPremiumActive(account({ premium: false }), now)).toBe(false);
    expect(isPremiumActive(null, now)).toBe(false);
  });
});
