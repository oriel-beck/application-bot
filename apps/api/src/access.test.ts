import { describe, expect, it } from 'vitest';
import { evaluateAccess, type AccessRules } from './access.js';

const fallback = { sessionUsd: 0.1, weeklyUsd: 0.75 };
const rules = (over: Partial<AccessRules> = {}): AccessRules => ({
  allowRoles: [],
  blockRoles: [],
  blockedUsers: new Map(),
  limits: [],
  ...over
});

describe('evaluateAccess', () => {
  it('allows any member with the built-in limits when there are no rules', () => {
    expect(evaluateAccess('1', [], rules(), fallback)).toEqual({ allowed: true, limits: fallback });
  });

  it('denies people who are not in the server', () => {
    expect(evaluateAccess('1', null, rules(), fallback)).toEqual({ allowed: false, reason: 'not_member' });
  });

  it('checks blocked users, then blocked roles, then allowed roles', () => {
    const r = rules({ allowRoles: ['a'], blockRoles: ['b'], blockedUsers: new Map([['1', 'spam']]) });
    expect(evaluateAccess('1', ['a'], r, fallback)).toEqual({ allowed: false, reason: 'blocked_user', detail: 'spam' });
    expect(evaluateAccess('2', ['a', 'b'], r, fallback)).toMatchObject({ allowed: false, reason: 'blocked_role' });
    expect(evaluateAccess('2', ['c'], r, fallback)).toMatchObject({ allowed: false, reason: 'no_allowed_role' });
    expect(evaluateAccess('2', ['a'], r, fallback)).toMatchObject({ allowed: true });
  });

  it('gives the most generous limit among the default and the member roles', () => {
    const r = rules({
      limits: [
        { role: null, sessionUsd: 0.2, weeklyUsd: 1 },
        { role: 'booster', sessionUsd: 0.5, weeklyUsd: 0.9 },
        { role: 'staff', sessionUsd: 0.3, weeklyUsd: 4 },
        { role: 'other', sessionUsd: 9, weeklyUsd: 9 }
      ]
    });
    expect(evaluateAccess('1', [], r, fallback)).toEqual({ allowed: true, limits: { sessionUsd: 0.2, weeklyUsd: 1 } });
    expect(evaluateAccess('1', ['booster', 'staff'], r, fallback)).toEqual({
      allowed: true,
      limits: { sessionUsd: 0.5, weeklyUsd: 4 }
    });
  });
});
