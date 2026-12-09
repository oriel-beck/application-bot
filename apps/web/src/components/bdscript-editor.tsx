'use client';

import {
  forwardRef,
  Fragment,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import { errorRange, segments, type Segment } from '@/lib/bdscript-highlight';
import type { Diagnostic } from '@/lib/types';
import { CopyButton } from './ui';

/** Highlighted BDScript as spans (`tok-*` classes in globals.css). Errors get a wavy underline. */
export function Highlighted({ code, diagnostics }: { code: string; diagnostics?: Diagnostic[] }) {
  const parts = useMemo(() => segments(code, diagnostics), [code, diagnostics]);
  return (
    <>
      {parts.map((s: Segment, i) => {
        const cls = `${s.kind === 'text' ? '' : `tok-${s.kind}`}${s.error !== undefined ? ' tok-err' : ''}`.trim();
        return cls ? (
          <span key={i} className={cls}>
            {s.text}
          </span>
        ) : (
          <Fragment key={i}>{s.text}</Fragment>
        );
      })}
    </>
  );
}

/** A checker message: `code` in backticks becomes <code>. */
export function DiagnosticText({ message }: { message: string }) {
  return (
    <>
      {message
        .split(/(`[^`]+`)/)
        .map((part, i) =>
          part.startsWith('`') && part.endsWith('`') && part.length > 1 ? (
            <code key={i}>{part.slice(1, -1)}</code>
          ) : (
            part
          )
        )}
    </>
  );
}

export interface EditorHandle {
  /** Focus the editor and select a range (used to jump to an error). */
  select: (from: number, to: number) => void;
}

const TAB = 4;
const MAX_HEIGHT = 640;

/**
 * A code editor: a transparent textarea over the highlighted code, so typing, selection, undo and
 * the keyboard work like any text field. Line numbers on the left; errors are underlined, their
 * lines marked, and hovering one shows its message.
 */
export const BdscriptEditor = forwardRef<
  EditorHandle,
  {
    value: string;
    onChange: (value: string) => void;
    diagnostics?: Diagnostic[];
    /** Off for code that isn't BDScript: plain text, no errors. */
    highlight?: boolean;
    placeholder?: string;
    maxLength?: number;
    label: string;
    minHeight?: number;
    autoFocus?: boolean;
    /** Show a Copy button in the corner. */
    copy?: boolean;
  }
>(function BdscriptEditor(
  {
    value,
    onChange,
    diagnostics = [],
    highlight = true,
    placeholder,
    maxLength,
    label,
    minHeight = 260,
    autoFocus,
    copy
  },
  ref
) {
  const area = useRef<HTMLTextAreaElement>(null);
  const pre = useRef<HTMLPreElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const probe = useRef<HTMLSpanElement>(null);
  const [hover, setHover] = useState<{ x: number; y: number; message: string } | null>(null);
  const shown = highlight ? diagnostics : [];

  useImperativeHandle(ref, () => ({
    select(from, to) {
      const el = area.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(from, to);
      // Scroll the selection into view: browsers do it for the caret only on input.
      const line = value.slice(0, from).split('\n').length - 1;
      const lineHeight = parseFloat(getComputedStyle(el).lineHeight) || 20;
      el.scrollTop = Math.max(0, line * lineHeight - el.clientHeight / 2);
      sync();
    }
  }));

  const sync = useCallback(() => {
    const el = area.current;
    if (!el) return;
    if (pre.current) {
      pre.current.scrollTop = el.scrollTop;
      pre.current.scrollLeft = el.scrollLeft;
    }
    if (gutter.current) gutter.current.style.transform = `translateY(${-el.scrollTop}px)`;
  }, []);

  // Grow with the code up to MAX_HEIGHT, then scroll.
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(Math.max(el.scrollHeight, minHeight), MAX_HEIGHT)}px`;
    sync();
  }, [value, minHeight, sync]);

  const lines = value.split('\n');
  const errorLines = useMemo(() => new Set(shown.map((d) => d.line)), [shown]);
  const ranges = useMemo(() => shown.map((d) => errorRange(value, d)), [shown, value]);

  /** The error under the mouse, from its position in the (monospace, unwrapped) text. */
  const onMouseMove = (e: React.MouseEvent<HTMLTextAreaElement>) => {
    const el = area.current;
    if (!el || !probe.current || !ranges.length) return setHover(null);
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const charWidth = probe.current.getBoundingClientRect().width / 10;
    const lineHeight = parseFloat(style.lineHeight) || 20;
    const x = e.clientX - rect.left - parseFloat(style.paddingLeft) + el.scrollLeft;
    const y = e.clientY - rect.top - parseFloat(style.paddingTop) + el.scrollTop;
    const lineIndex = Math.floor(y / lineHeight);
    const text = lines[lineIndex];
    if (text === undefined || x < 0) return setHover(null);
    let visual = 0;
    let col = 0;
    const target = x / charWidth;
    for (; col < text.length; col++) {
      const width = text[col] === '\t' ? TAB - (visual % TAB) : 1;
      if (visual + width > target) break;
      visual += width;
    }
    if (col >= text.length) return setHover(null);
    let offset = col;
    for (let l = 0; l < lineIndex; l++) offset += lines[l]!.length + 1;
    const hit = ranges.findIndex(([from, to]) => offset >= from && offset < to);
    if (hit === -1) return setHover(null);
    const surface = el.parentElement!.getBoundingClientRect();
    setHover({ x: e.clientX - surface.left, y: e.clientY - surface.top, message: shown[hit]!.message });
  };

  return (
    <div className="code-editor">
      <div className="code-gutter" aria-hidden>
        <div ref={gutter}>
          {lines.map((_, i) => (
            <div key={i} className={errorLines.has(i + 1) ? 'err' : undefined}>
              {i + 1}
            </div>
          ))}
        </div>
      </div>
      <div className="code-surface">
        <pre ref={pre} aria-hidden>
          <code>
            {highlight ? <Highlighted code={value} diagnostics={shown} /> : value}
            {/* A trailing newline needs a character after it to take up a line. */}
            {value.endsWith('\n') || !value ? ' ' : ''}
          </code>
          <span ref={probe} className="code-probe">
            0000000000
          </span>
        </pre>
        <textarea
          ref={area}
          aria-label={label}
          autoFocus={autoFocus}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          wrap="off"
          value={value}
          placeholder={placeholder}
          maxLength={maxLength}
          onChange={(e) => onChange(e.target.value)}
          onScroll={sync}
          onMouseMove={onMouseMove}
          onMouseLeave={() => setHover(null)}
        />
        {copy && value && <CopyButton text={value} className="btn small code-copy" />}
        {hover && (
          <div className="code-tooltip" role="tooltip" style={{ left: hover.x, top: hover.y + 18 }}>
            <DiagnosticText message={hover.message} />
          </div>
        )}
      </div>
    </div>
  );
});
