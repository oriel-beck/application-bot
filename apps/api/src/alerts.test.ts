import { describe, expect, it } from 'vitest';
import { openRouterAlerts } from './alerts.js';

const thresholds = { usageRatio: 0.7, lowBalanceUsd: 5 };

describe('openRouterAlerts', () => {
  it('is quiet when usage and balance are fine', () => {
    expect(openRouterAlerts({ usage: 100, limit: 250 }, { total_credits: 50, total_usage: 10 }, thresholds)).toEqual(
      []
    );
    expect(openRouterAlerts({ usage: 1000, limit: null }, null, thresholds)).toEqual([]);
  });

  it('warns at 70% of the key limit and on a low balance', () => {
    const alerts = openRouterAlerts({ usage: 175, limit: 250 }, { total_credits: 18, total_usage: 14 }, thresholds);
    expect(alerts.map((a) => a.key)).toEqual(['key-usage', 'low-balance']);
    expect(alerts[0]!.message).toContain('70%');
    expect(alerts[1]!.message).toContain('$4.00');
  });
});
