import { describe, expect, it } from 'vitest';
import { errorRange, offsetOf, segments } from './bdscript-highlight';

const kinds = (code: string) => segments(code).map((s) => [s.text, s.kind]);

describe('BDScript highlighting', () => {
  it('marks functions, brackets and separators', () => {
    expect(kinds('$title[Hi;5]')).toEqual([
      ['$title', 'function'],
      ['[', 'bracket'],
      ['Hi', 'text'],
      [';', 'separator'],
      ['5', 'number'],
      [']', 'bracket']
    ]);
  });

  it('marks control functions and operators only inside conditions', () => {
    expect(kinds('$if[$message==hi]a > b')).toEqual([
      ['$if', 'control'],
      ['[', 'bracket'],
      ['$message', 'function'],
      ['==', 'operator'],
      ['hi', 'text'],
      [']', 'bracket'],
      ['a > b', 'text']
    ]);
  });

  it('treats $c[...] as one comment, nested brackets included', () => {
    expect(kinds('$c[a [b] c]$nomention')).toEqual([
      ['$c[a [b] c]', 'comment'],
      ['$nomention', 'function']
    ]);
  });

  it('keeps escapes and bare brackets out of the function structure', () => {
    expect(kinds('$title[\\] [@user]]')).toEqual([
      ['$title', 'function'],
      ['[', 'bracket'],
      ['\\]', 'escape'],
      [' [@user]', 'text'],
      [']', 'bracket']
    ]);
  });

  it('does not color digits inside words', () => {
    expect(kinds('$title[v2 3]').map(([t, k]) => `${t}:${k}`)).toContain('3:number');
    expect(kinds('$title[v2]').map(([t, k]) => `${t}:${k}`)).toContain('v2:text');
  });

  it('maps line and column to offsets and errors to their $name', () => {
    const code = 'a\n$titel[x]';
    expect(offsetOf(code, 2, 1)).toBe(2);
    const d = { kind: 'unknown-function', name: 'titel', line: 2, column: 1, message: 'x' };
    expect(errorRange(code, d)).toEqual([2, 8]);
    expect(segments(code, [d]).find((s) => s.error === 0)?.text).toBe('$titel');
  });
});
