import { describe, expect, it } from 'vitest';
import { buildReingestResultEmbed, formatDiffSummary, formatDuration, formatNameList } from './reingest.utils.js';

describe('formatDuration', () => {
  it('formats seconds and minutes', () => {
    expect(formatDuration(4_400)).toBe('4s');
    expect(formatDuration(95_000)).toBe('1m 35s');
  });
});

describe('formatNameList', () => {
  it('prefixes $ and truncates', () => {
    expect(formatNameList([])).toBe('none');
    expect(formatNameList(['a', 'b'])).toBe('`$a`, `$b`');
    expect(formatNameList(['a', 'b', 'c'], 2)).toBe('`$a`, `$b` and 1 more');
  });
});

describe('formatDiffSummary', () => {
  it('reports no change or counts', () => {
    expect(formatDiffSummary({ added: [], removed: [] })).toBe('No functions added or removed.');
    expect(formatDiffSummary({ added: ['a', 'b'], removed: ['c'] })).toBe('**+2** new, **−1** removed');
  });
});

describe('buildReingestResultEmbed', () => {
  const outcome = {
    stats: {
      wikiPages: 499,
      wikiChunks: 2316,
      functionChunks: 619,
      callbackChunks: 45,
      discordChunks: 145,
      totalChunks: 3125,
      functionCount: 710
    },
    diff: { added: ['newThing'], removed: [] },
    reload: { functionCount: 710, wikiPages: 764, ready: true },
    savedFunctionIndex: true,
    durationMs: 75_000
  };

  it('lists new functions and no warning on success', () => {
    const json = buildReingestResultEmbed(outcome).toData();
    const names = json.fields?.map((f) => f.name);
    expect(names).toEqual(['Chunks', 'Caches', 'New functions']);
    expect(json.description).toContain('1m 15s');
  });

  it('warns when the function list file could not be written', () => {
    const json = buildReingestResultEmbed({ ...outcome, savedFunctionIndex: false }).toData();
    expect(json.fields?.map((f) => f.name)).toContain('Warning');
  });
});
