'use client';

import { useState } from 'react';
import { ApiError, post } from '@/lib/api';
import type { Diagnostic, SimEmbed, SimResult } from '@/lib/types';
import { CheckIcon, PlayIcon } from './icons';
import { Spinner } from './ui';

type Result =
  | { kind: 'check'; diagnostics: Diagnostic[] }
  | { kind: 'simulate'; result: SimResult }
  | { kind: 'error'; message: string };

/** "Check" and "Simulate" buttons for a piece of BDScript, and their results. */
export function CodeTools({ code }: { code: string }) {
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
      setResult({ kind: 'error', message: err instanceof ApiError ? err.message : 'Can’t reach the server. Check your connection and try again.' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="stack">
      <div className="row">
        <button className="btn" onClick={() => run('check')} disabled={!!busy || !code.trim()}>
          {busy === 'check' ? <Spinner small /> : <CheckIcon size={16} />} Check for errors
        </button>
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
          <div className="diagnostics">
            {result.diagnostics.map((d, i) => (
              <div key={i} className="diagnostic">
                <span className="where">
                  {d.line}:{d.column}
                </span>
                {d.message}
              </div>
            ))}
          </div>
        ))}
      {result?.kind === 'simulate' && <SimResultView result={result.result} />}
    </div>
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
