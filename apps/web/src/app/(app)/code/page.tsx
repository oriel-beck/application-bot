'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CodeIcon, PlusIcon, RestoreIcon, SearchIcon, TrashIcon } from '@/components/icons';
import { ImportCodeModal } from '@/components/import-code';
import { Badge, ConfirmModal, ErrorBox, Loading, useToast } from '@/components/ui';
import { ApiError, post } from '@/lib/api';
import { relative } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import type { ArtifactSummary } from '@/lib/types';

type View = 'saved' | 'trash';
type Pending =
  | { kind: 'trash'; ids: string[] }
  | { kind: 'purge'; ids: string[] }
  | { kind: 'override'; item: ArtifactSummary; existing: string };

const DAY_MS = 86_400_000;

/** The user's saved code, and the trash (kept 30 days). Search, select, delete and restore. */
export default function SavedCodePage() {
  const toast = useToast();
  const [view, setView] = useState<View>('saved');
  const saved = useApi<{ artifacts: ArtifactSummary[]; keepDays: number }>('/api/artifacts');
  const trash = useApi<{ artifacts: ArtifactSummary[]; keepDays: number }>('/api/artifacts?trash=1');
  const current = view === 'saved' ? saved : trash;
  const keepDays = current.data?.keepDays ?? 30;

  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    setSelected(new Set());
    setQuery('');
  }, [view]);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = current.data?.artifacts ?? [];
    return q ? all.filter((a) => a.title.toLowerCase().includes(q)) : all;
  }, [current.data, query]);

  // Selection only counts what's on screen (a search hides the rest).
  const visibleSelected = items.filter((a) => selected.has(a.id));
  const allSelected = items.length > 0 && visibleSelected.length === items.length;
  const someSelected = visibleSelected.length > 0 && !allSelected;
  const toggle = (itemId: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(items.map((a) => a.id)));

  const reloadBoth = async () => {
    await Promise.all([saved.reload(), trash.reload()]);
    setSelected(new Set());
  };

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const restoreOne = (item: ArtifactSummary, override = false) =>
    run(async () => {
      try {
        await post(`/api/artifacts/${item.id}/restore`, { override });
        toast(
          override ? `Restored “${item.title}”. The other one is in the trash.` : `Restored “${item.title}”.`,
          'success'
        );
        setPending(null);
        await reloadBoth();
      } catch (err) {
        if (err instanceof ApiError && err.code === 'name_taken') {
          const existing = (err.details.existing as { title?: string } | undefined)?.title ?? item.title;
          setPending({ kind: 'override', item, existing });
          return;
        }
        throw err;
      }
    });

  const restoreMany = (restoreIds: string[]) =>
    run(async () => {
      const res = await post<{ restored: number; conflicts: { id: string; title: string }[] }>(
        '/api/artifacts/restore',
        { ids: restoreIds }
      );
      await reloadBoth();
      if (res.conflicts.length) {
        toast(
          `Restored ${res.restored}. Not restored because the name is in use: ${res.conflicts
            .map((c) => `“${c.title}”`)
            .join(', ')}. Restore those one at a time to override.`,
          res.restored ? 'success' : 'error'
        );
      } else {
        toast(`Restored ${res.restored}.`, 'success');
      }
    });

  const count = (n: number) => `${n} saved code${n === 1 ? '' : 's'}`;
  const trashCount = trash.data?.artifacts.length ?? 0;

  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-head">
          <div>
            <h1>Saved code</h1>
            <p className="muted" style={{ margin: '4px 0 0' }}>
              Code you saved from your chats or imported from BDFD. Every change is kept as a new version. Mention saved
              code in a chat with <strong>@</strong>.
            </p>
          </div>
          <button className="btn primary" onClick={() => setImporting(true)}>
            <PlusIcon size={15} /> Import command
          </button>
        </div>

        <nav className="tabs" style={{ marginBottom: 16 }}>
          <button className={`tab ${view === 'saved' ? 'active' : ''}`} onClick={() => setView('saved')}>
            Saved
          </button>
          <button className={`tab ${view === 'trash' ? 'active' : ''}`} onClick={() => setView('trash')}>
            Trash{trashCount ? ` (${trashCount})` : ''}
          </button>
        </nav>

        <ErrorBox error={current.error} onRetry={current.reload} />
        {current.loading && !current.data ? (
          <Loading />
        ) : current.data && current.data.artifacts.length === 0 ? (
          <div className="card" style={{ textAlign: 'center' }}>
            {view === 'saved' ? (
              <>
                <p>Nothing saved yet.</p>
                <p className="muted small" style={{ margin: 0 }}>
                  Use <strong>Save</strong> on a code block in a chat to keep it here, or{' '}
                  <button className="link-button" onClick={() => setImporting(true)}>
                    import a command
                  </button>{' '}
                  from BDFD.
                </p>
              </>
            ) : (
              <>
                <p>The trash is empty.</p>
                <p className="muted small" style={{ margin: 0 }}>
                  Deleted code stays here for {keepDays} days, so you can restore it.
                </p>
              </>
            )}
          </div>
        ) : (
          <div className="stack">
            <div className="model-search card search-bar">
              <SearchIcon size={16} />
              <input
                placeholder={view === 'saved' ? 'Search saved code' : 'Search the trash'}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Search"
              />
            </div>
            {view === 'trash' && (
              <p className="muted small" style={{ margin: 0 }}>
                Deleted code is removed for good {keepDays} days after you delete it.
              </p>
            )}

            <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
              <div className="list-toolbar">
                <label className="check-cell" title={allSelected ? 'Unselect all' : 'Select all'}>
                  <SelectAll checked={allSelected} indeterminate={someSelected} onChange={toggleAll} />
                </label>
                {visibleSelected.length ? (
                  <>
                    <span className="small">{visibleSelected.length} selected</span>
                    <div className="row" style={{ marginLeft: 'auto', gap: 6 }}>
                      {view === 'saved' ? (
                        <button
                          className="btn small danger"
                          disabled={busy}
                          onClick={() => setPending({ kind: 'trash', ids: visibleSelected.map((a) => a.id) })}
                        >
                          <TrashIcon size={14} /> Delete
                        </button>
                      ) : (
                        <>
                          <button
                            className="btn small"
                            disabled={busy}
                            onClick={() => restoreMany(visibleSelected.map((a) => a.id))}
                          >
                            <RestoreIcon size={14} /> Restore
                          </button>
                          <button
                            className="btn small danger"
                            disabled={busy}
                            onClick={() => setPending({ kind: 'purge', ids: visibleSelected.map((a) => a.id) })}
                          >
                            <TrashIcon size={14} /> Delete forever
                          </button>
                        </>
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    <span className="muted small">
                      {query ? `${items.length} of ${current.data?.artifacts.length ?? 0}` : count(items.length)}
                    </span>
                    {view === 'trash' && (
                      <button
                        className="btn small ghost"
                        style={{ marginLeft: 'auto' }}
                        disabled={busy}
                        onClick={() =>
                          setPending({ kind: 'purge', ids: (trash.data?.artifacts ?? []).map((a) => a.id) })
                        }
                      >
                        Empty trash
                      </button>
                    )}
                  </>
                )}
              </div>
              <div className="list">
                {items.length === 0 && <p className="muted small pad">Nothing matches “{query}”.</p>}
                {items.map((a) =>
                  view === 'saved' ? (
                    <div key={a.id} className={`list-row ${selected.has(a.id) ? 'selected' : ''}`}>
                      <label className="check-cell">
                        <input
                          type="checkbox"
                          checked={selected.has(a.id)}
                          onChange={() => toggle(a.id)}
                          aria-label={`Select ${a.title}`}
                        />
                      </label>
                      <Link href={`/code/${a.id}`} className="list-item">
                        <CodeIcon />
                        <div className="list-item-main">
                          <div className="list-item-title">{a.title}</div>
                          <div className="muted small">
                            {a.trigger && <span className="mono">{a.trigger} · </span>}Updated {relative(a.updatedAt)}
                          </div>
                        </div>
                        <Badge>{a.language}</Badge>
                        <Badge>v{a.versions ?? 1}</Badge>
                      </Link>
                    </div>
                  ) : (
                    <div key={a.id} className={`list-row ${selected.has(a.id) ? 'selected' : ''}`}>
                      <label className="check-cell">
                        <input
                          type="checkbox"
                          checked={selected.has(a.id)}
                          onChange={() => toggle(a.id)}
                          aria-label={`Select ${a.title}`}
                        />
                      </label>
                      <div className="list-item static">
                        <CodeIcon />
                        <div className="list-item-main">
                          <div className="list-item-title">{a.title}</div>
                          <div className="muted small">
                            Deleted {relative(a.deletedAt!)} · {daysLeft(a.deletedAt!, keepDays)}
                          </div>
                        </div>
                        <button className="btn small" disabled={busy} onClick={() => restoreOne(a)}>
                          <RestoreIcon size={14} /> Restore
                        </button>
                      </div>
                    </div>
                  )
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {importing && <ImportCodeModal onClose={() => setImporting(false)} />}
      {pending?.kind === 'trash' && (
        <ConfirmModal
          title={`Delete ${count(pending.ids.length)}?`}
          text={<>They move to the trash, where you can restore them for {keepDays} days.</>}
          onClose={() => setPending(null)}
          onConfirm={() =>
            run(async () => {
              const res = await post<{ trashed: number }>('/api/artifacts/trash', { ids: pending.ids });
              setPending(null);
              await reloadBoth();
              toast(`Moved ${res.trashed} to the trash.`, 'success');
            })
          }
        />
      )}
      {pending?.kind === 'purge' && (
        <ConfirmModal
          title={`Delete ${count(pending.ids.length)} forever?`}
          confirmLabel="Delete forever"
          text={<>This can&apos;t be undone.</>}
          onClose={() => setPending(null)}
          onConfirm={() =>
            run(async () => {
              const res = await post<{ deleted: number }>('/api/artifacts/purge', { ids: pending.ids });
              setPending(null);
              await reloadBoth();
              toast(`Deleted ${res.deleted} forever.`, 'success');
            })
          }
        />
      )}
      {pending?.kind === 'override' && (
        <ConfirmModal
          title="Override saved code?"
          confirmLabel="Override"
          text={
            <>
              You already have saved code named <strong>{pending.existing}</strong>. Restore this one in its place? The
              current one moves to the trash.
            </>
          }
          onClose={() => setPending(null)}
          onConfirm={() => restoreOne(pending.item, true)}
        />
      )}
    </div>
  );
}

function daysLeft(deletedAt: string, keepDays: number): string {
  const left = Math.ceil((new Date(deletedAt).getTime() + keepDays * DAY_MS - Date.now()) / DAY_MS);
  if (left <= 1) return 'less than a day left';
  return `${left} days left`;
}

/** The header checkbox: checked, unchecked or "some" (indeterminate). */
function SelectAll({
  checked,
  indeterminate,
  onChange
}: {
  checked: boolean;
  indeterminate: boolean;
  onChange: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      onChange={onChange}
      aria-label={checked ? 'Unselect all' : 'Select all'}
    />
  );
}
