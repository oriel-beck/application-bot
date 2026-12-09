'use client';

import { useEffect, useRef, useState } from 'react';
import { ApiError, post } from '@/lib/api';
import type { Diagnostic, SimEmbed, SimResult } from '@/lib/types';
import { DiagnosticText } from './bdscript-editor';
import { CheckIcon, PlayIcon } from './icons';
import { Spinner } from './ui';

const NO_SERVER = 'Can’t reach the server. Check your connection and try again.';

/** The Simulate button (with arguments) for a piece of BDScript, and the simulated reply. */
export function CodeTools({ code }: { code: string }) {
  const [args, setArgs] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: true; result: SimResult } | { ok: false; message: string } | null>(null);

  const simulate = async () => {
    if (!code.trim()) return;
    setBusy(true);
    try {
      setResult({ ok: true, result: await post<SimResult>('/api/simulate', { code, args }) });
    } catch (err) {
      setResult({ ok: false, message: err instanceof ApiError ? err.message : NO_SERVER });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <div className="row">
        <input
          className="grow"
          style={{ width: 'auto', minWidth: 140 }}
          placeholder="Arguments ($message), optional"
          aria-label="Arguments"
          value={args}
          maxLength={1000}
          onChange={(e) => setArgs(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') simulate();
          }}
        />
        <button className="btn primary" onClick={simulate} disabled={busy || !code.trim()}>
          {busy ? <Spinner small /> : <PlayIcon size={15} />} Simulate
        </button>
      </div>
      {result && !result.ok && <div className="notice error">{result.message}</div>}
      {result?.ok && <SimResultView result={result.result} />}
    </div>
  );
}

// --- Automatic error check -----------------------------------------------------------------------

/**
 * Check results by code, so the same code is never sent twice: kept in memory and in localStorage
 * (a day, at most CACHE_MAX entries) so they survive a reload. The day limit picks up changes to
 * BDFD's function list.
 */
const CACHE_KEY = 'bdfd-check-cache-v1';
const CACHE_MAX = 200;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
type CacheEntry = { d: Diagnostic[]; t: number };
let memory: Map<string, CacheEntry> | null = null;

function cache(): Map<string, CacheEntry> {
  if (memory) return memory;
  memory = new Map();
  try {
    const stored = JSON.parse(localStorage.getItem(CACHE_KEY) ?? '{}') as Record<string, CacheEntry>;
    for (const [k, v] of Object.entries(stored)) if (Date.now() - v.t < CACHE_TTL_MS) memory.set(k, v);
  } catch {
    // Unreadable or blocked storage: start empty.
  }
  return memory;
}

/** A short hash of the code (cyrb53), plus its length. */
function keyOf(code: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < code.length; i++) {
    const ch = code.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)}.${code.length}`;
}

function cached(code: string): Diagnostic[] | null {
  const entry = cache().get(keyOf(code));
  return entry && Date.now() - entry.t < CACHE_TTL_MS ? entry.d : null;
}

function remember(code: string, diagnostics: Diagnostic[]) {
  const map = cache();
  const key = keyOf(code);
  map.delete(key);
  map.set(key, { d: diagnostics, t: Date.now() });
  while (map.size > CACHE_MAX) map.delete(map.keys().next().value!);
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(map)));
  } catch {
    // Full or blocked storage: the memory copy still works.
  }
}

export type AutoCheck = {
  state: 'idle' | 'checking' | 'done' | 'failed';
  /** The latest errors found. While re-checking edited code they're the previous run's, like an IDE. */
  diagnostics: Diagnostic[];
  message?: string;
  retry: () => void;
};

/**
 * Checks `code` for errors on its own, `delay` ms after it last changed (0 = right away; pass a
 * delay while someone types). Code checked before comes from the cache with no request. The
 * spinner only shows when a check takes a moment, so fast ones don't flicker.
 */
export function useAutoCheck(code: string, enabled: boolean, delay = 0): AutoCheck {
  const [check, setCheck] = useState<Omit<AutoCheck, 'retry'>>({ state: 'idle', diagnostics: [] });
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(0);

  useEffect(() => {
    const id = ++latest.current;
    if (!enabled || !code.trim()) {
      setCheck({ state: 'idle', diagnostics: [] });
      return;
    }
    const hit = cached(code);
    if (hit) {
      setCheck({ state: 'done', diagnostics: hit });
      return;
    }
    let spinner: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(async () => {
      spinner = setTimeout(() => {
        if (id === latest.current) setCheck((c) => ({ ...c, state: 'checking' }));
      }, 250);
      try {
        const { diagnostics } = await post<{ diagnostics: Diagnostic[] }>('/api/check', { code });
        remember(code, diagnostics);
        if (id === latest.current) setCheck({ state: 'done', diagnostics });
      } catch (err) {
        if (id === latest.current)
          setCheck({ state: 'failed', diagnostics: [], message: err instanceof ApiError ? err.message : NO_SERVER });
      } finally {
        clearTimeout(spinner);
      }
    }, delay);
    return () => {
      clearTimeout(timer);
      clearTimeout(spinner);
    };
  }, [code, enabled, delay, attempt]);

  return { ...check, retry: () => setAttempt((n) => n + 1) };
}

/** One-line result of `useAutoCheck`: a spinner, a checkmark, or the number of errors. */
export function CheckStatus({ check }: { check: AutoCheck }) {
  let body: React.ReactNode = null;
  let tone = 'muted';
  if (check.state === 'checking') {
    body = (
      <>
        <Spinner small /> Checking…
      </>
    );
  } else if (check.state === 'done') {
    const n = check.diagnostics.length;
    tone = n ? 'bad' : 'good';
    body = n ? (
      <>
        <ErrorMark /> {n === 1 ? '1 error' : `${n} errors`}
      </>
    ) : (
      <>
        <CheckIcon size={15} /> No errors
      </>
    );
  } else if (check.state === 'failed') {
    body = (
      <>
        Couldn’t check the code.
        <button className="link-button" onClick={check.retry}>
          Retry
        </button>
      </>
    );
  }
  return (
    <span className={`check-status ${tone}`} role="status" aria-live="polite" title={check.message}>
      {body}
    </span>
  );
}

/** The errors `useAutoCheck` found, as a list; clicking one jumps to it. */
export function CheckErrors({ check, onJump }: { check: AutoCheck; onJump?: (d: Diagnostic) => void }) {
  if (check.state === 'idle' || check.state === 'failed' || !check.diagnostics.length) return null;
  return (
    <ul className="diagnostics" aria-label="Errors">
      {check.diagnostics.map((d, i) => (
        <li key={i}>
          <button type="button" className="diagnostic" onClick={() => onJump?.(d)} disabled={!onJump}>
            <span className="where">
              {d.line}:{d.column}
            </span>
            <span>
              <DiagnosticText message={d.message} />
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function ErrorMark() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      aria-hidden
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5v5.5M12 16.5h.01" />
    </svg>
  );
}

const STOPPED: Record<string, string> = {
  stop: 'Execution stopped at $stop.',
  onlyIf: 'An $onlyIf condition failed, so the command stopped there.',
  argsCheck: 'An $argsCheck failed, so the command stopped there.',
  unsupported: 'The simulator could not follow the code past this point.'
};

/** The simulated reply, drawn like a Discord message, plus what the simulator couldn't do. */
export function SimResultView({ result }: { result: SimResult }) {
  const isError = result.stoppedBy === 'error';
  const empty = !result.content && !result.embeds.length && !result.components.length;
  return (
    <div className="stack">
      <div className="discord-msg">
        {empty ? (
          <span style={{ opacity: 0.6 }}>(No message: the command sends nothing.)</span>
        ) : (
          <>
            {result.content && <div className={`content ${isError ? 'error' : ''}`}>{result.content}</div>}
            {result.embeds.map((embed, i) => (
              <EmbedView key={i} embed={embed} />
            ))}
            {result.components.map((row, i) =>
              row.type === 'buttons' ? (
                <div key={i} className="d-row">
                  {row.buttons.map((b, j) => (
                    <button key={j} className={`d-button ${b.style}`} disabled={b.disabled} type="button">
                      {b.emoji} {b.label}
                    </button>
                  ))}
                </div>
              ) : (
                <div key={i} className="d-row">
                  <div className="d-select">{row.menu.placeholder || 'Make a selection'}</div>
                </div>
              )
            )}
          </>
        )}
      </div>
      {result.stoppedBy && result.stoppedBy !== 'error' && (
        <div className="notice warn">
          {STOPPED[result.stoppedBy]}
          {result.unsupportedReason && <> {result.unsupportedReason}</>}
        </div>
      )}
      <NoteList title="Not performed (Discord actions)" items={result.sideEffects} />
      <NoteList title="Not simulated (left as written)" items={result.notSimulated} mono />
      <NoteList title="Notes" items={result.notes} />
    </div>
  );
}

function NoteList({ title, items, mono }: { title: string; items: string[]; mono?: boolean }) {
  if (!items.length) return null;
  return (
    <div>
      <h4 className="small muted" style={{ marginBottom: 4 }}>
        {title}
      </h4>
      <ul className={`small ${mono ? 'mono' : ''}`} style={{ margin: 0, paddingLeft: 18 }}>
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

function EmbedView({ embed }: { embed: SimEmbed }) {
  const color = embed.color !== undefined ? `#${embed.color.toString(16).padStart(6, '0')}` : undefined;
  return (
    <div className="d-embed" style={color ? { borderLeftColor: color } : undefined}>
      <div className="d-embed-body">
        <div style={{ flex: 1, minWidth: 0, display: 'grid', gap: 6 }}>
          {embed.author && (
            <div className="d-embed-author">
              {embed.authorIcon && <img src={embed.authorIcon} alt="" />}
              {embed.authorUrl ? (
                <a href={embed.authorUrl} target="_blank" rel="noreferrer">
                  {embed.author}
                </a>
              ) : (
                embed.author
              )}
            </div>
          )}
          {embed.title && (
            <div className="d-embed-title">
              {embed.url ? (
                <a href={embed.url} target="_blank" rel="noreferrer">
                  {embed.title}
                </a>
              ) : (
                embed.title
              )}
            </div>
          )}
          {embed.description && <div className="d-embed-desc">{embed.description}</div>}
          {!!embed.fields.length && (
            <div className="d-embed-fields">
              {embed.fields.map((f, i) => (
                <div key={i} className={`d-field ${f.inline ? 'inline' : ''}`}>
                  <div className="d-field-name">{f.name}</div>
                  <div className="d-field-value">{f.value}</div>
                </div>
              ))}
            </div>
          )}
        </div>
        {embed.thumbnail && <img className="d-embed-thumb" src={embed.thumbnail} alt="" />}
      </div>
      {embed.image && <img className="d-embed-image" src={embed.image} alt="" />}
      {(embed.footer || embed.timestamp) && (
        <div className="d-embed-footer">
          {embed.footerIcon && <img src={embed.footerIcon} alt="" />}
          {embed.footer}
          {embed.footer && embed.timestamp && ' • '}
          {embed.timestamp && new Date(embed.timestamp).toLocaleString()}
        </div>
      )}
    </div>
  );
}
