import { describe, expect, it } from 'vitest';
import { formatIngestProgress, isReingestDue, parseLastRun, REINGEST_INTERVAL_MS } from './reingest.js';

describe('isReingestDue', () => {
  const now = 1_800_000_000_000;

  it('is never due without a recorded last run', () => {
    expect(isReingestDue(null, now)).toBe(false);
  });

  it('is due once a week has passed', () => {
    expect(isReingestDue(now - REINGEST_INTERVAL_MS + 1, now)).toBe(false);
    expect(isReingestDue(now - REINGEST_INTERVAL_MS, now)).toBe(true);
  });
});

describe('parseLastRun', () => {
  it('parses stored epoch ms and rejects junk', () => {
    expect(parseLastRun('1800000000000')).toBe(1_800_000_000_000);
    expect(parseLastRun(null)).toBeNull();
    expect(parseLastRun('soon')).toBeNull();
    expect(parseLastRun('0')).toBeNull();
  });
});

describe('formatIngestProgress', () => {
  it('describes each phase', () => {
    expect(formatIngestProgress({ phase: 'wiki', done: 3, total: 499 })).toBe('Fetching wiki pages… 3 / 499');
    expect(formatIngestProgress({ phase: 'embed', done: 1600, total: 3125 })).toBe('Embedding chunks… 1,600 / 3,125');
    expect(formatIngestProgress({ phase: 'discord', channels: 1 })).toBe('Fetching messages from 1 Discord channel…');
    expect(formatIngestProgress({ phase: 'swap' })).toBe('Swapping in the new collection…');
  });
});
