import type { Diagnostic } from './types';

/**
 * BDScript highlighting, shared by code blocks (`components/markdown.tsx`) and the editor
 * (`components/bdscript-editor.tsx`). One pass over the code gives every character a token kind;
 * runs of the same kind (and the same error) become one segment.
 */
export type TokenKind =
  'text' | 'function' | 'control' | 'comment' | 'bracket' | 'separator' | 'escape' | 'number' | 'operator';

export interface Segment {
  text: string;
  kind: TokenKind;
  /** Index into the diagnostics passed to `segments`, when this text is part of an error. */
  error?: number;
}

/** Functions that steer the flow of a command: conditions, branches, stops. */
const CONTROL = new Set(
  [
    'if',
    'elseif',
    'else',
    'endif',
    'onlyif',
    'and',
    'or',
    'stop',
    'argscheck',
    'onlyforids',
    'onlyforroles',
    'onlyforusers',
    'onlyforchannels',
    'onlyforservers',
    'onlyforcategories',
    'onlyadmin',
    'onlyperms',
    'onlybotperms',
    'onlynsfw',
    'ignorechannels',
    'checkcondition',
    'try',
    'catch',
    'endtry',
    'error',
    'suppresserrors',
    'cooldown',
    'servercooldown',
    'globalcooldown'
  ].map((n) => n.toLowerCase())
);
/** Functions whose arguments are conditions, so `==`, `>=`... are operators there. */
const CONDITIONS = new Set(['if', 'elseif', 'onlyif', 'and', 'or', 'checkcondition']);

const KINDS: TokenKind[] = [
  'text',
  'function',
  'control',
  'comment',
  'bracket',
  'separator',
  'escape',
  'number',
  'operator'
];
const NAME = /[A-Za-z_][A-Za-z0-9_]*/y;
const NUMBER = /\d+(?:\.\d+)?/y;
const OPERATOR = /==|!=|>=|<=|<|>/y;

/** Token kind of every character, as indexes into `KINDS`. */
function classify(code: string): Uint8Array {
  const kinds = new Uint8Array(code.length);
  const mark = (from: number, to: number, kind: TokenKind) => kinds.fill(KINDS.indexOf(kind), from, to);
  // Open brackets: the function each belongs to (lowercase), or '' for a bare `[`.
  const stack: string[] = [];
  let i = 0;
  while (i < code.length) {
    const ch = code[i]!;
    if (ch === '\\' && i + 1 < code.length && '[];$\\'.includes(code[i + 1]!)) {
      mark(i, i + 2, 'escape');
      i += 2;
      continue;
    }
    if (ch === '$') {
      NAME.lastIndex = i + 1;
      const name = NAME.exec(code)?.[0];
      if (name) {
        const lower = name.toLowerCase();
        const end = i + 1 + name.length;
        if (lower === 'c' && code[end] === '[') {
          // A comment runs to its matching bracket.
          let depth = 0;
          let j = end;
          for (; j < code.length; j++) {
            if (code[j] === '\\') j++;
            else if (code[j] === '[') depth++;
            else if (code[j] === ']' && --depth === 0) break;
          }
          mark(i, Math.min(j + 1, code.length), 'comment');
          i = j + 1;
          continue;
        }
        mark(i, end, CONTROL.has(lower) ? 'control' : 'function');
        i = end;
        if (code[i] === '[') {
          mark(i, i + 1, 'bracket');
          stack.push(lower);
          i++;
        }
        continue;
      }
    }
    if (ch === '[') {
      stack.push('');
      i++;
      continue;
    }
    if (ch === ']' && stack.length) {
      if (stack.pop()) mark(i, i + 1, 'bracket');
      i++;
      continue;
    }
    const inside = stack.length ? stack[stack.length - 1]! : null;
    if (inside) {
      if (ch === ';') {
        mark(i, i + 1, 'separator');
        i++;
        continue;
      }
      if (CONDITIONS.has(inside)) {
        OPERATOR.lastIndex = i;
        const op = OPERATOR.exec(code)?.[0];
        if (op) {
          mark(i, i + op.length, 'operator');
          i += op.length;
          continue;
        }
      }
      if (/\d/.test(ch) && !/[\w.]/.test(code[i - 1] ?? '')) {
        NUMBER.lastIndex = i;
        const num = NUMBER.exec(code)![0];
        if (!/\w/.test(code[i + num.length] ?? '')) {
          mark(i, i + num.length, 'number');
          i += num.length;
          continue;
        }
      }
    }
    i++;
  }
  return kinds;
}

/** Character offset of a 1-based line and column (as the checker reports them). */
export function offsetOf(code: string, line: number, column: number): number {
  let offset = 0;
  for (let l = 1; l < line; l++) {
    const next = code.indexOf('\n', offset);
    if (next === -1) return code.length;
    offset = next + 1;
  }
  return Math.min(offset + column - 1, code.length);
}

/** The characters an error covers: the `$name` it is about, or one character. */
export function errorRange(code: string, d: Diagnostic): [number, number] {
  const start = offsetOf(code, d.line, d.column);
  if (
    code[start] === '$' &&
    d.name &&
    code.slice(start + 1, start + 1 + d.name.length).toLowerCase() === d.name.toLowerCase()
  ) {
    return [start, start + 1 + d.name.length];
  }
  return [start, Math.min(start + 1, code.length)];
}

/** The code cut into highlighted segments, with errors marked. */
export function segments(code: string, diagnostics: Diagnostic[] = []): Segment[] {
  const kinds = classify(code);
  const errors = new Int32Array(code.length).fill(-1);
  diagnostics.forEach((d, n) => {
    const [from, to] = errorRange(code, d);
    for (let k = from; k < to; k++) if (errors[k] === -1) errors[k] = n;
  });
  const out: Segment[] = [];
  let start = 0;
  for (let k = 1; k <= code.length; k++) {
    if (k === code.length || kinds[k] !== kinds[start] || errors[k] !== errors[start]) {
      const segment: Segment = { text: code.slice(start, k), kind: KINDS[kinds[start]!]! };
      if (errors[start]! >= 0) segment.error = errors[start]!;
      out.push(segment);
      start = k;
    }
  }
  return out;
}

/** Languages highlighted as BDScript (code-block names; '' = saved code with no language). */
export const BDSCRIPT_LANGUAGES = new Set(['bdscript', 'bds', 'bdfd', 'bdscript2', '']);
