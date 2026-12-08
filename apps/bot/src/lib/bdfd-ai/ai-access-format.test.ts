import { describe, expect, it } from 'vitest';
import { formatAccessRules, formatUsd } from './ai-access-format.js';

describe('formatAccessRules', () => {
  it('describes an empty rule set', () => {
    const text = formatAccessRules({ roles: [], users: [], limits: [] });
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
      users: [
        {
          user: '3',
          status: 'blocked',
          reason: 'spam',
          sessionUsd: null,
          weeklyUsd: null,
          premium: false,
          premiumUntil: null
        },
        {
          user: '5',
          status: null,
          reason: null,
          sessionUsd: 1,
          weeklyUsd: 5,
          premium: true,
          premiumUntil: new Date('2027-01-01T00:00:00Z')
        }
      ],
      limits: [
        { role: null, sessionUsd: 0.1, weeklyUsd: 0.75 },
        { role: '4', sessionUsd: 0.5, weeklyUsd: 3 }
      ]
    });
    expect(text).toContain('Members with one of: <@&1>');
    expect(text).toContain('Blocked roles: <@&2>');
    expect(text).toContain('- <@3> (`3`): blocked — spam');
    expect(text).toContain('- <@5> (`5`): limit $1.00 / $5.00, premium until <t:1798761600:d>');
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
