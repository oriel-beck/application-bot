import { describe, expect, it } from 'vitest';
import { activeWindow, billedCost, checkLimits, SESSION_MS, utcDayStart } from './limits.js';

const now = new Date('2026-12-08T12:00:00Z');

describe('activeWindow', () => {
  it('is running until its length has passed', () => {
    const started = new Date(now.getTime() - SESSION_MS + 1000);
    expect(activeWindow(started, now, SESSION_MS)).toEqual({
      startedAt: started,
      resetsAt: new Date(started.getTime() + SESSION_MS)
    });
    expect(activeWindow(new Date(now.getTime() - SESSION_MS), now, SESSION_MS)).toBeNull();
    expect(activeWindow(null, now, SESSION_MS)).toBeNull();
  });
});

describe('checkLimits', () => {
  const ok = { usedUsd: 0.05, limitUsd: 0.1, resetsAt: now };
  it('passes below both limits', () => {
    expect(checkLimits({ session: ok, week: ok })).toEqual({ ok: true });
  });
  it('reports the weekly limit first', () => {
    const full = { usedUsd: 1, limitUsd: 0.75, resetsAt: now };
    expect(checkLimits({ session: { ...full, limitUsd: 0.1 }, week: full })).toEqual({
      ok: false,
      window: 'week',
      resetsAt: now
    });
    expect(checkLimits({ session: { ...ok, usedUsd: 0.1 }, week: ok })).toMatchObject({ window: 'session' });
  });
  it('tolerates float rounding in summed costs', () => {
    const used = (0.015 - 0.005) * 2;
    expect(used).toBeLessThan(0.02);
    expect(checkLimits({ session: { usedUsd: used, limitUsd: 0.02, resetsAt: now }, week: ok }).ok).toBe(false);
  });
  it('blocks everything at a zero limit', () => {
    expect(checkLimits({ session: { usedUsd: 0, limitUsd: 0, resetsAt: null }, week: ok }).ok).toBe(false);
  });
});

describe('helpers', () => {
  it('starts the UTC day at midnight', () => {
    expect(utcDayStart(new Date('2026-12-08T23:59:00+05:00')).toISOString()).toBe('2026-12-08T00:00:00.000Z');
  });
  it('does not bill repair retries', () => {
    expect(billedCost({ cost: 0.01, repairCost: 0.004 })).toBeCloseTo(0.006);
    expect(billedCost({ cost: 0.01, repairCost: 0.02 })).toBe(0);
  });
});
