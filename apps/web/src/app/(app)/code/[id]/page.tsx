'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { CheckErrors, CheckStatus, CodeTools, useAutoCheck } from '@/components/code-tools';
import { EditIcon, RestoreIcon, TrashIcon } from '@/components/icons';
import { Markdown } from '@/components/markdown';
import { BackLink, Badge, ConfirmModal, ErrorBox, Loading, PromptModal, useToast } from '@/components/ui';
import { del, patch, post } from '@/lib/api';
import { dateTime, fenced } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import type { Artifact, ArtifactVersion } from '@/lib/types';
import { Select } from '@/components/select';

/** One piece of saved code: its versions, editing (a save makes a new version), check and simulate. */
export default function ArtifactPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const toast = useToast();
  const { data, error, loading, reload, setData } = useApi<{
    artifact: Artifact;
    versions: ArtifactVersion[];
    keepDays: number;
  }>(`/api/artifacts/${id}`);
  const [selected, setSelected] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [reverting, setReverting] = useState(false);

  const shownVersion = data?.versions.find((v) => v.version === selected) ?? data?.versions[0];
  const language = data?.artifact.language ?? '';
  const autoCheck = useAutoCheck(
    editing ? draft : (shownVersion?.code ?? ''),
    !!data && ['bdscript', 'bds', 'bdfd', ''].includes(language),
    editing ? 600 : 0
  );

  useEffect(() => {
    if (data && selected === null) setSelected(data.versions[0]?.version ?? null);
  }, [data, selected]);

  if (error) {
    return (
      <div className="page-pad">
        <ErrorBox error={error} onRetry={reload} />
        <Link href="/code" className="btn">
          Back to saved code
        </Link>
      </div>
    );
  }
  if (loading && !data) return <Loading />;
  if (!data) return null;

  const { artifact, versions, keepDays } = data;
  const version = versions.find((v) => v.version === selected) ?? versions[0];
  const latest = versions[0];
  const isBdscript = ['bdscript', 'bds', 'bdfd', ''].includes(artifact.language);

  const startEditing = () => {
    setDraft(version?.code ?? '');
    setEditing(true);
  };

  const saveVersion = async () => {
    setSaving(true);
    try {
      const res = await post<{ version: ArtifactVersion }>(`/api/artifacts/${artifact.id}/versions`, {
        code: draft,
        note: note.trim() || undefined
      });
      setEditing(false);
      setNote('');
      await reload();
      setSelected(res.version.version);
      toast('Saved as a new version.', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="page">
      <div className="page-inner">
        <BackLink href="/code">Saved code</BackLink>
        <div className="page-head">
          <div className="row">
            <h1>{artifact.title}</h1>
            <Badge>{artifact.language}</Badge>
          </div>
          <div className="row" style={{ gap: 2 }}>
            <button className="icon-btn" onClick={() => setRenaming(true)} title="Rename" aria-label="Rename">
              <EditIcon size={17} />
            </button>
            <button className="icon-btn danger" onClick={() => setDeleting(true)} title="Delete" aria-label="Delete">
              <TrashIcon size={17} />
            </button>
          </div>
        </div>
        <TriggerField
          key={artifact.trigger ?? ''}
          trigger={artifact.trigger}
          onSave={async (trigger) => {
            const { artifact: updated } = await patch<{ artifact: Artifact }>(`/api/artifacts/${artifact.id}`, {
              trigger
            });
            setData({ artifact: updated, versions, keepDays });
          }}
        />

        <div className="split">
          <div className="stack">
            <div className="row between">
              <div className="row" style={{ minWidth: 0, maxWidth: '100%' }}>
                <Select
                  style={{ width: 'auto', maxWidth: '100%' }}
                  value={version?.version}
                  disabled={editing}
                  onChange={setSelected}
                  aria-label="Version"
                  options={versions.map((v) => ({
                    value: v.version,
                    label: `Version ${v.version}${v.version === latest?.version ? ' (latest)' : ''}`,
                    hint: v.supersededAt ? `kept until ${keptUntil(v.supersededAt, keepDays)}` : dateTime(v.createdAt)
                  }))}
                />
              </div>
              {isBdscript && <CheckStatus check={autoCheck} />}
            </div>
            {version?.note && !editing && (
              <p className="muted small" style={{ margin: 0 }}>
                {version.note}
              </p>
            )}
            {version?.supersededAt && !editing && (
              <div className="notice row between" style={{ gap: 10 }}>
                <span className="small">
                  An older version, saved {dateTime(version.createdAt)}. Older versions are kept for {keepDays} days
                  after they&apos;re replaced (this one until {keptUntil(version.supersededAt, keepDays)}).
                </span>
                <button className="btn small" onClick={() => setReverting(true)}>
                  <RestoreIcon size={14} /> Restore this version
                </button>
              </div>
            )}
            {editing ? (
              <div className="stack">
                <textarea
                  className="code editor"
                  spellCheck={false}
                  value={draft}
                  maxLength={50000}
                  onChange={(e) => setDraft(e.target.value)}
                  autoFocus
                />
                <input
                  placeholder="What changed? (optional)"
                  value={note}
                  maxLength={200}
                  onChange={(e) => setNote(e.target.value)}
                />
                <div className="row end">
                  <button className="btn" onClick={() => setEditing(false)}>
                    Cancel
                  </button>
                  <button
                    className="btn primary"
                    disabled={saving || !draft.trim() || draft === version?.code}
                    onClick={saveVersion}
                  >
                    Save as version {(latest?.version ?? 0) + 1}
                  </button>
                </div>
              </div>
            ) : (
              <div
                className="code-editable"
                tabIndex={0}
                aria-label="Edit the code"
                title="Click to edit"
                onClick={(e) => {
                  // Leave the code block's own buttons (Copy) alone, and let people select text.
                  if ((e.target as HTMLElement).closest('button, a')) return;
                  if (window.getSelection()?.toString()) return;
                  startEditing();
                }}
                onKeyDown={(e) => {
                  if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    startEditing();
                  }
                }}
              >
                <Markdown text={fenced(version?.code ?? '', artifact.language || 'bdscript')} />
              </div>
            )}
            <CheckErrors check={autoCheck} />
            {!editing && <p className="muted small edit-hint">Click the code to edit it.</p>}
          </div>
          <div>
            {isBdscript ? (
              <div className="card">
                <h2>Simulate</h2>
                <p className="muted small">See what your bot would reply. Discord actions are listed, not performed.</p>
                <CodeTools code={editing ? draft : (version?.code ?? '')} check={false} />
              </div>
            ) : (
              <p className="muted small">Checking and simulating only work for BDScript.</p>
            )}
          </div>
        </div>
      </div>

      {renaming && (
        <PromptModal
          title="Rename"
          label="Name"
          initial={artifact.title}
          onClose={() => setRenaming(false)}
          onSubmit={async (title) => {
            try {
              const { artifact: updated } = await patch<{ artifact: Artifact }>(`/api/artifacts/${artifact.id}`, {
                title
              });
              setData({ artifact: updated, versions, keepDays });
              setRenaming(false);
            } catch (err) {
              toast((err as Error).message, 'error');
            }
          }}
        />
      )}
      {reverting && version && (
        <ConfirmModal
          title={`Restore version ${version.version}?`}
          tone="primary"
          confirmLabel="Restore"
          text={
            <>
              Its code becomes version {(latest?.version ?? 0) + 1}, the new latest. Nothing is lost: the current
              version stays in the list.
            </>
          }
          onClose={() => setReverting(false)}
          onConfirm={async () => {
            try {
              const res = await post<{ version: ArtifactVersion }>(`/api/artifacts/${artifact.id}/revert`, {
                version: version.version
              });
              setReverting(false);
              await reload();
              setSelected(res.version.version);
              toast(`Restored version ${version.version}.`, 'success');
            } catch (err) {
              toast((err as Error).message, 'error');
            }
          }}
        />
      )}
      {deleting && (
        <ConfirmModal
          title="Delete saved code?"
          text={
            <>
              <strong>{artifact.title}</strong> moves to the trash. You can restore it from there for {keepDays} days.
            </>
          }
          onClose={() => setDeleting(false)}
          onConfirm={async () => {
            try {
              await del(`/api/artifacts/${artifact.id}`);
              toast('Moved to the trash.', 'success');
              router.push('/code');
            } catch (err) {
              toast((err as Error).message, 'error');
            }
          }}
        />
      )}
    </div>
  );
}

const DAY_MS = 86_400_000;

function keptUntil(supersededAt: string, keepDays: number): string {
  return new Date(new Date(supersededAt).getTime() + keepDays * DAY_MS).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric'
  });
}

/**
 * The command trigger, edited in place: saves on Enter or when the field loses focus, Esc puts the
 * saved value back. Empty removes the trigger.
 */
function TriggerField({ trigger, onSave }: { trigger: string | null; onSave: (trigger: string) => Promise<void> }) {
  const toast = useToast();
  const [value, setValue] = useState(trigger ?? '');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const next = value.trim();
    if (next === (trigger ?? '') || busy) return;
    setBusy(true);
    try {
      await onSave(next);
      toast(next ? 'Trigger saved.' : 'Trigger removed.', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
      setValue(trigger ?? '');
    } finally {
      setBusy(false);
    }
  };

  return (
    <label className="trigger-field">
      <span>Trigger</span>
      <input
        className="mono"
        value={value}
        maxLength={300}
        placeholder="!warn or $onJoined[…]"
        disabled={busy}
        spellCheck={false}
        onChange={(e) => setValue(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            e.currentTarget.blur();
          } else if (e.key === 'Escape') {
            setValue(trigger ?? '');
            // Blur after the reset lands, so it doesn't save the old text.
            const input = e.currentTarget;
            requestAnimationFrame(() => input.blur());
          }
        }}
      />
    </label>
  );
}
