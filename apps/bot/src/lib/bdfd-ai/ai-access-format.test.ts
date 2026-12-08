import { describe, expect, it } from 'vitest';
import { formatAccessRules, formatUsd } from './ai-access-format.js';

describe('formatAccessRules', () => {
  it('describes an empty rule set', () => {
    const text = formatAccessRules({ roles: [], blockedUsers: [], limits: [] });
    expect(text).toContain('Every member of the server');
    expect(text).toContain('Blocked roles: none');
    expect(text).toContain('Default: the site’s built-in limits');
  });

  it('lists roles, users and limits', () => {
    const text = formatAccessRules({
      roles: [
        { role: '1', mode: 'allow' },
        { role: '2', mode: 'block' }
      ],
      blockedUsers: [{ user: '3', reason: 'spam' }],
      limits: [
        { role: null, sessionUsd: 0.1, weeklyUsd: 0.75 },
        { role: '4', sessionUsd: 0.5, weeklyUsd: 3 }
      ]
    });
    expect(text).toContain('Members with one of: <@&1>');
    expect(text).toContain('Blocked roles: <@&2>');
    expect(text).toContain('- <@3> (`3`): spam');
    expect(text).toContain('- Default: $0.100 / $0.750');
    expect(text).toContain('- <@&4>: $0.500 / $3.00');
  });
});

describe('formatUsd', () => {
  it('keeps three decimals below a dollar', () => {
    expect(formatUsd(0.05)).toBe('$0.050');
    expect(formatUsd(12)).toBe('$12.00');
  });
});
