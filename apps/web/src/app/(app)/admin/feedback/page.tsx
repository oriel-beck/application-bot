'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { NeedsScope } from '@/components/admin';
import { FEEDBACK_REASONS } from '@/components/feedback';
import { CodeIcon, LinkIcon, ThumbDownIcon, ThumbUpIcon } from '@/components/icons';
import { Markdown } from '@/components/markdown';
import { Select } from '@/components/select';
import { Badge, ErrorBox, Spinner, useToast } from '@/components/ui';
import { get, put } from '@/lib/api';
import { dateTime, fenced } from '@/lib/format';
import type { FeedbackEntry } from '@/lib/types';

interface FeedbackList {
  entries: FeedbackEntry[];
  nextBefore: string | null;
  totals: { up: number; down: number; open: number };
  byModel: { model: string | null; up: number; down: number; open: number }[];
  keepDays: number;
}

type Rating = 'all' | 'up' | 'down';
type Status = 'all' | 'open' | 'reviewed';

const REASON_LABELS = new Map(FEEDBACK_REASONS.map((r) => [r.value, r.label]));

/** Answers users rated, with their question, to review and improve the AI. */
export default function FeedbackPage() {
  return (
    <NeedsScope scopes={['feedback.view']}>
      <FeedbackReview />
    </NeedsScope>
  );
}

function FeedbackReview() {
  const [rating, setRating] = useState<Rating>('down');
  const [status, setStatus] = useState<Status>('open');
  const [model, setModel] = useState('');
  const [data, setData] = useState<FeedbackList | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    async (before?: string) => {
      setBusy(true);
      try {
        const q = new URLSearchParams({ limit: '30' });
        if (rating !== 'all') q.set('rating', rating);
        if (status !== 'all') q.set('status', status);
        if (model) q.set('model', model);
        if (before) q.set('before', before);
        const r = await get<FeedbackList>(`/api/admin/feedback?${q}`);
        setData((old) => (before && old ? { ...r, entries: [...old.entries, ...r.entries] } : r));
        setError(null);
      } catch (err) {
        setError(err as Error);
      } finally {
        setBusy(false);
      }
    },
    [rating, status, model]
  );

  useEffect(() => {
    void load();
  }, [load]);

  const replace = (entry: FeedbackEntry) =>
    setData((d) => d && { ...d, entries: d.entries.map((e) => (e.id === entry.id ? entry : e)) });

  return (
    <div className="stack">
      <p className="muted small" style={{ margin: 0 }}>
        Answers users rated. Rating shares the question and answer with admins who have this scope; ratings are kept{' '}
        {data?.keepDays ?? 180} days. Mark an answer reviewed once it&apos;s been looked at.
      </p>
      {data && (
        <div className="stats">
          <div className="stat">
            <div className="stat-label">Good answers</div>
            <div className="stat-value">{data.totals.up}</div>
          </div>
          <div className="stat">
            <div className="stat-label">Bad answers</div>
            <div className="stat-value">{data.totals.down}</div>
            <div className="stat-sub">
              {data.totals.up + data.totals.down
                ? `${Math.round((100 * data.totals.down) / (data.totals.up + data.totals.down))}% of ratings`
                : 'No ratings yet'}
            </div>
          </div>
          <div className="stat">
            <div className="stat-label">Not reviewed</div>
            <div className="stat-value">{data.totals.open}</div>
          </div>
        </div>
      )}
      {data && data.byModel.length > 1 && (
        <details className="card">
          <summary>By model</summary>
          <table className="table" style={{ marginTop: 10 }}>
            <thead>
              <tr>
                <th>Model</th>
                <th>Good</th>
                <th>Bad</th>
                <th>Bad %</th>
              </tr>
            </thead>
            <tbody>
              {data.byModel.map((m) => (
                <tr key={m.model ?? ''}>
                  <td className="mono small">{m.model ?? 'unknown'}</td>
                  <td>{m.up}</td>
                  <td>{m.down}</td>
                  <td>{Math.round((100 * m.down) / Math.max(1, m.up + m.down))}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}

      <div className="row" style={{ gap: 8 }}>
        <Select<Rating>
          style={{ width: 'auto' }}
          aria-label="Rating"
          value={rating}
          onChange={setRating}
          options={[
            { value: 'down', label: 'Bad answers' },
            { value: 'up', label: 'Good answers' },
            { value: 'all', label: 'All ratings' }
          ]}
        />
        <Select<Status>
          style={{ width: 'auto' }}
          aria-label="Status"
          value={status}
          onChange={setStatus}
          options={[
            { value: 'open', label: 'Not reviewed' },
            { value: 'reviewed', label: 'Reviewed' },
            { value: 'all', label: 'Reviewed or not' }
          ]}
        />
        {data && data.byModel.length > 1 && (
          <Select<string>
            style={{ width: 'auto', maxWidth: '100%' }}
            aria-label="Model"
            value={model}
            onChange={setModel}
            options={[
              { value: '', label: 'All models' },
              ...data.byModel.filter((m) => m.model).map((m) => ({ value: m.model!, label: m.model! }))
            ]}
          />
        )}
        {busy && <Spinner small />}
      </div>

      <ErrorBox error={error} onRetry={() => void load()} />
      {data === null ? (
        !error && (
          <div className="center-pad">
            <Spinner />
          </div>
        )
      ) : data.entries.length === 0 ? (
        <div className="card muted" style={{ textAlign: 'center' }}>
          Nothing here.
        </div>
      ) : (
        data.entries.map((entry) => <EntryCard key={entry.id} entry={entry} onChange={replace} />)
      )}
      {data?.nextBefore && (
        <button className="btn" disabled={busy} onClick={() => load(data.nextBefore!)}>
          {busy ? <Spinner small /> : 'Older'}
        </button>
      )}
    </div>
  );
}

function EntryCard({ entry, onChange }: { entry: FeedbackEntry; onChange: (entry: FeedbackEntry) => void }) {
  const toast = useToast();
  const [note, setNote] = useState(entry.note ?? '');
  const [busy, setBusy] = useState(false);

  const save = async (body: { reviewed?: boolean; note?: string }) => {
    setBusy(true);
    try {
      const { feedback } = await put<{ feedback: { reviewedAt: string | null; note: string | null } }>(
        `/api/admin/feedback/${entry.id}`,
        body
      );
      onChange({ ...entry, ...feedback, reviewedByName: feedback.reviewedAt ? 'you' : null });
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className={`card feedback-entry ${entry.reviewedAt ? 'reviewed' : ''}`}>
      <header className="row between" style={{ gap: 8 }}>
        <div className="row" style={{ gap: 8 }}>
          <span className={`rating ${entry.rating}`}>
            {entry.rating === 'up' ? <ThumbUpIcon size={16} /> : <ThumbDownIcon size={16} />}
          </span>
          <Link href={`/admin/accounts/${entry.user}`}>{entry.userName ?? entry.user}</Link>
          {entry.model && <Badge>{entry.model}</Badge>}
        </div>
        <span className="muted small">{dateTime(entry.updatedAt)}</span>
      </header>

      {(entry.reasons.length > 0 || entry.comment) && (
        <div className="feedback-said">
          {entry.reasons.length > 0 && (
            <div className="row" style={{ gap: 6 }}>
              {entry.reasons.map((r) => (
                <span key={r} className="choice active static">
                  {REASON_LABELS.get(r) ?? r}
                </span>
              ))}
            </div>
          )}
          {entry.comment && <blockquote>{entry.comment}</blockquote>}
        </div>
      )}

      <div className="feedback-q">
        <div className="muted small">Question</div>
        <div className="bubble-plain">{entry.question || <span className="muted">(not found)</span>}</div>
        {!!entry.refs?.length && (
          <div className="stack" style={{ gap: 6 }}>
            {entry.refs.map((r) => (
              <details key={r.id}>
                <summary className="small">
                  <CodeIcon size={13} /> Attached: {r.title} v{r.version}
                </summary>
                <Markdown text={fenced(r.code, r.language)} />
              </details>
            ))}
          </div>
        )}
      </div>

      <details open={entry.rating === 'down'}>
        <summary className="small">Answer · {dateTime(entry.answeredAt)}</summary>
        <div className="feedback-answer">
          <Markdown text={entry.answer} />
          {!!entry.sources?.length && (
            <div className="sources">
              {entry.sources.map((s) => (
                <a key={s.url} href={s.url} target="_blank" rel="noreferrer" className="source">
                  <LinkIcon size={13} /> {s.title}
                </a>
              ))}
            </div>
          )}
        </div>
      </details>

      <footer className="row" style={{ gap: 8, alignItems: 'flex-end' }}>
        <label className="field grow" style={{ minWidth: 200 }}>
          <span>Admin note</span>
          <input
            value={note}
            maxLength={2000}
            placeholder="What was wrong, what was changed…"
            onChange={(e) => setNote(e.target.value)}
            onBlur={() => note.trim() !== (entry.note ?? '') && void save({ note: note.trim() })}
          />
        </label>
        {entry.reviewedAt ? (
          <div className="row" style={{ gap: 8 }}>
            <span className="muted small">
              Reviewed{entry.reviewedByName ? ` by ${entry.reviewedByName}` : ''} {dateTime(entry.reviewedAt)}
            </span>
            <button className="btn small" disabled={busy} onClick={() => void save({ reviewed: false })}>
              Reopen
            </button>
          </div>
        ) : (
          <button
            className="btn primary"
            disabled={busy}
            onClick={() =>
              void save({ reviewed: true, ...(note.trim() !== (entry.note ?? '') ? { note: note.trim() } : {}) })
            }
          >
            Mark reviewed
          </button>
        )}
      </footer>
    </article>
  );
}
