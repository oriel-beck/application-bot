import { describe, expect, it } from 'vitest';
import { formatIngestProgress } from './reingest.js';

describe('formatIngestProgress', () => {
  it('describes each phase', () => {
    expect(formatIngestProgress({ phase: 'wiki', done: 3, total: 499 })).toBe('Fetching wiki pages… 3 / 499');
    expect(formatIngestProgress({ phase: 'embed', done: 1600, total: 3125 })).toBe('Embedding chunks… 1,600 / 3,125');
    expect(formatIngestProgress({ phase: 'discord', channels: 1 })).toBe('Fetching messages from 1 Discord channel…');
    expect(formatIngestProgress({ phase: 'swap' })).toBe('Swapping in the new collection…');
  });
});
