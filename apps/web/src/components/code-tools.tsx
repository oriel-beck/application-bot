'use client';

import { useEffect, useRef, useState } from 'react';
import { ApiError, post } from '@/lib/api';
import type { Diagnostic, SimEmbed, SimResult } from '@/lib/types';
import { CheckIcon, PlayIcon } from './icons';
import { Spinner } from './ui';

type Result =
  | { kind: 'check'; diagnostics: Diagnostic[] }
  | { kind: 'simulate'; result: SimResult }
  | { kind: 'error'; message: string };

const NO_SERVER = 'Can’t reach the server. Check your connection and try again.';

/**
 * "Check" and "Simulate" buttons for a piece of BDScript, and their results. `check={false}` hides
 * Check, for pages that check the code on their own (`useAutoCheck`).
 */
export function CodeTools({ code, check = true }: { code: string; check?: boolean }) {
  const [args, setArgs] = useState('');
  const [busy, setBusy] = useState<'check' | 'simulate' | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  const run = async (kind: 'check' | 'simulate') => {
    if (!code.trim()) return;
    setBusy(kind);
    try {
      if (kind === 'check') {
        const { diagnostics } = await post<{ diagnostics: Diagnostic[] }>('/api/check', { code });
        setResult({ kind, diagnostics });
      } else {
        setResult({ kind, result: await post<SimResult>('/api/simulate', { code, args }) });
      }
    } catch (err) {
      setResult({ kind: 'error', message: err instanceof ApiError ? err.message : NO_SERVER });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="stack">
      <div className="row">
        {check && (
          <button className="btn" onClick={() => run('check')} disabled={!!busy || !code.trim()}>
            {busy === 'check' ? <Spinner small /> : <CheckIcon size={16} />} Check for errors
          </button>
        )}
        <input
          className="grow"
          style={{ width: 'auto', minWidth: 140 }}
          placeholder="Arguments ($message), optional"
          value={args}
          maxLength={1000}
          onChange={(e) => setArgs(e.target.value)}
        />
        <button className="btn primary" onClick={() => run('simulate')} disabled={!!busy || !code.trim()}>
          {busy === 'simulate' ? <Spinner small /> : <PlayIcon size={15} />} Simulate
        </button>
      </div>
      {result?.kind === 'error' && <div className="notice error">{result.message}</div>}
      {result?.kind === 'check' &&
        (result.diagnostics.length === 0 ? (
          <div className="notice ok">
            <CheckIcon size={16} /> No problems found.
          </div>
        ) : (
          <DiagnosticList diagnostics={result.diagnostics} />
        ))}
      {result?.kind === 'simulate' && <SimResultView result={result.result} />}
    </div>
  );
}

function DiagnosticList({ diagnostics }: { diagnostics: Diagnostic[] }) {
  return (
    <div className="diagnostics">
      {diagnostics.map((d, i) => (
        <div key={i} className="diagnostic">
          <span className="where">
            Line {d.line}:{d.column}
          </span>
          {d.message}
        </div>
      ))}
    </div>
  );
}

export type AutoCheck =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'done'; diagnostics: Diagnostic[] }
  | { state: 'failed'; message: string };

/**
 * Checks `code` for errors on its own, `delay` ms after it last changed (0 = right away; pass a
 * delay while someone types). Results for code that has since changed are dropped.
 */
export function useAutoCheck(code: string, enabled: boolean, delay = 0): AutoCheck & { retry: () => void } {
  const [check, setCheck] = useState<AutoCheck>({ state: 'idle' });
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(0);

  useEffect(() => {
    if (!enabled || !code.trim()) {
      setCheck({ state: 'idle' });
      return;
    }
    const id = ++latest.current;
    const timer = setTimeout(async () => {
      setCheck({ state: 'checking' });
      try {
        const { diagnostics } = await post<{ diagnostics: Diagnostic[] }>('/api/check', { code });
        if (id === latest.current) setCheck({ state: 'done', diagnostics });
      } catch (err) {
        if (id === latest.current)
          setCheck({ state: 'failed', message: err instanceof ApiError ? err.message : NO_SERVER });
      }
    }, delay);
    return () => clearTimeout(timer);
  }, [code, enabled, delay, attempt]);

  return { ...check, retry: () => setAttempt((n) => n + 1) };
}

/** One-line result of `useAutoCheck`: a spinner, a checkmark, or the number of errors. */
export function CheckStatus({ check }: { check: AutoCheck & { retry: () => void } }) {
  let body: React.ReactNode = null;
  if (check.state === 'checking') {
    body = (
      <>
        <Spinner small /> Checking for errors…
      </>
    );
  } else if (check.state === 'done') {
    const n = check.diagnostics.length;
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
  const tone = check.state === 'done' ? (check.diagnostics.length ? 'bad' : 'good') : 'muted';
  return (
    <span
      className={`check-status ${tone}`}
      role="status"
      aria-live="polite"
      title={check.state === 'failed' ? check.message : undefined}
    >
      {body}
    </span>
  );
}

/** The errors `useAutoCheck` found, if any. */
export function CheckErrors({ check }: { check: AutoCheck }) {
  if (check.state !== 'done' || !check.diagnostics.length) return null;
  return <DiagnosticList diagnostics={check.diagnostics} />;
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
