import { describe, expect, it } from 'vitest';
import { buildSearchPlanInput, MAX_PLANNED_SEARCHES, parseSearchPlan } from './search-plan.js';

describe('parseSearchPlan', () => {
  it('reads a JSON array, also when wrapped in prose or a code fence', () => {
    expect(parseSearchPlan('["voice callbacks", "$getTimestamp"]', 'q')).toEqual(['voice callbacks', '$getTimestamp']);
    expect(parseSearchPlan('Sure:\n```json\n["a", "b"]\n```', 'q')).toEqual(['a', 'b']);
  });

  it('drops non-strings, blanks, duplicates and the question itself, and caps the count', () => {
    expect(parseSearchPlan('["a", 1, " ", "A", "the question", "b", "c", "d"]', 'The question')).toEqual(
      ['a', 'b', 'c', 'd'].slice(0, MAX_PLANNED_SEARCHES)
    );
  });

  it('returns nothing for a reply that is not a JSON array', () => {
    expect(parseSearchPlan(null, 'q')).toEqual([]);
    expect(parseSearchPlan('voice callbacks', 'q')).toEqual([]);
    expect(parseSearchPlan('[not json]', 'q')).toEqual([]);
    expect(parseSearchPlan('{"queries": "x"}', 'q')).toEqual([]);
  });
});

describe('buildSearchPlanInput', () => {
  it('includes recent turns so follow-ups can be resolved', () => {
    const input = buildSearchPlanInput('but it still detects music bots', [
      { role: 'user', content: 'how do I ignore bots in $onVoiceLeave?' },
      { role: 'assistant', content: 'Use $isBot.' }
    ]);
    expect(input).toContain('User: how do I ignore bots in $onVoiceLeave?');
    expect(input).toContain('Assistant: Use $isBot.');
    expect(input.endsWith('Latest message:\nbut it still detects music bots')).toBe(true);
  });

  it('trims long turns and keeps only the latest ones', () => {
    const history = Array.from({ length: 10 }, (_, i) => ({
      role: (i % 2 ? 'assistant' : 'user') as 'user' | 'assistant',
      content: `turn${i} ${'x'.repeat(1000)}`
    }));
    const input = buildSearchPlanInput('q', history);
    expect(input).not.toContain('turn3 ');
    expect(input).toContain('turn4 ');
    expect(input.length).toBeLessThan(6 * 700);
  });

  it('has no conversation section without history', () => {
    expect(buildSearchPlanInput('q', [])).toBe('Latest message:\nq');
  });
});
