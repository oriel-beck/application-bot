'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { BdscriptEditor, type EditorHandle } from '@/components/bdscript-editor';
import { CheckErrors, CheckStatus, CodeTools, useAutoCheck } from '@/components/code-tools';
import { RestoreIcon, TrashIcon } from '@/components/icons';
import { BackLink, Badge, ConfirmModal, ErrorBox, Loading, useToast } from '@/components/ui';
import { del, patch, post } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { BDSCRIPT_LANGUAGES, errorRange } from '@/lib/bdscript-highlight';
import { useApi } from '@/lib/hooks';
import type { Artifact, ArtifactVersion } from '@/lib/types';
import { Select } from '@/components/select';

/**
 * One piece of saved code: its versions, simulate, and the code in an editor that checks it as you
 * type. Changing the code shows Save (a new version) and Discard.
 */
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
  const [draft, setDraft] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [reverting, setReverting] = useState(false);

  const editor = useRef<EditorHandle>(null);

  const shownVersion = data?.versions.find((v) => v.version === selected) ?? data?.versions[0];
  const dirty = !!shownVersion && draft !== shownVersion.code;
  const autoCheck = useAutoCheck(draft, !!data && BDSCRIPT_LANGUAGES.has(data.artifact.language), dirty ? 400 : 0);

  // Show the chosen version's code (on load, on switching versions, after saving).
  useEffect(() => {
    if (shownVersion) setDraft(shownVersion.code);
  }, [shownVersion?.version, shownVersion?.code]); // eslint-disable-line react-hooks/exhaustive-deps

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
  const isBdscript = BDSCRIPT_LANGUAGES.has(artifact.language);

  const saveVersion = async () => {
    setSaving(true);
    try {
      const res = await post<{ version: ArtifactVersion }>(`/api/artifacts/${artifact.id}/versions`, {
        code: draft,
        note: note.trim() || undefined
      });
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
          <div className="row" style={{ minWidth: 0 }}>
            <TitleField
              key={artifact.title}
              title={artifact.title}
              onSave={async (title) => {
                const { artifact: updated } = await patch<{ artifact: Artifact }>(`/api/artifacts/${artifact.id}`, {
                  title
                });
                setData({ artifact: updated, versions, keepDays });
              }}
            />
            <Badge>{artifact.language}</Badge>
          </div>
          <div className="row">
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
                  disabled={dirty}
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
            {version?.note && !dirty && (
              <p className="muted small" style={{ margin: 0 }}>
                {version.note}
              </p>
            )}
            {version?.supersededAt && !dirty && (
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
            <BdscriptEditor
              ref={editor}
              label={`Code of ${artifact.title}`}
              value={draft}
              onChange={setDraft}
              diagnostics={autoCheck.diagnostics}
              highlight={isBdscript}
              maxLength={50000}
              copy
            />
            <CheckErrors check={autoCheck} onJump={(d) => editor.current?.select(...errorRange(draft, d))} />
            {dirty && (
              <div className="save-bar">
                <input
                  placeholder="Note (optional)"
                  aria-label="What changed"
                  value={note}
                  maxLength={200}
                  onChange={(e) => setNote(e.target.value)}
                />
                <button className="btn" onClick={() => setDiscarding(true)}>
                  Discard
                </button>
                <button className="btn primary" disabled={saving || !draft.trim()} onClick={saveVersion}>
                  Save as version {(latest?.version ?? 0) + 1}
                </button>
              </div>
            )}
          </div>
          <div>
            {isBdscript ? (
              <div className="card">
                <h2>Simulate</h2>
                <p className="muted small">See what your bot would reply. Discord actions are listed, not performed.</p>
                <CodeTools code={draft} />
              </div>
            ) : (
              <p className="muted small">Checking and simulating only work for BDScript.</p>
            )}
          </div>
        </div>
      </div>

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
      <LeaveGuard dirty={dirty} title={artifact.title} />
      {discarding && (
        <ConfirmModal
          title="Discard your changes?"
          text={
            <>
              Your edits to <strong>{artifact.title}</strong> haven&apos;t been saved. Discarding them puts back version{' '}
              {version?.version}, and they can&apos;t be recovered.
            </>
          }
          confirmLabel="Discard changes"
          onClose={() => setDiscarding(false)}
          onConfirm={() => {
            setDraft(version?.code ?? '');
            setNote('');
            setDiscarding(false);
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

/**
 * The name as the page title, edited in place: click it to type, Enter or clicking away saves, Esc
 * puts the saved name back. An empty name isn't saved.
 */
function TitleField({ title, onSave }: { title: string; onSave: (title: string) => Promise<void> }) {
  const toast = useToast();
  const [value, setValue] = useState(title);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const next = value.trim();
    if (!next) return setValue(title);
    if (next === title || busy) return;
    setBusy(true);
    try {
      await onSave(next);
    } catch (err) {
      toast((err as Error).message, 'error');
      setValue(title);
    } finally {
      setBusy(false);
    }
  };

  return (
    <h1 className="title-field" data-value={value || ' '}>
      <input
        aria-label="Name"
        title="Click to rename"
        value={value}
        maxLength={120}
        size={1}
        disabled={busy}
        spellCheck={false}
        onChange={(e) => setValue(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            e.currentTarget.blur();
          } else if (e.key === 'Escape') {
            setValue(title);
            const input = e.currentTarget;
            requestAnimationFrame(() => input.blur());
          }
        }}
      />
    </h1>
  );
}

/**
 * Warns before unsaved edits are lost: the browser's own prompt when the tab closes or reloads,
 * and a dialog when a link inside the site is clicked. (The browser's Back button isn't caught:
 * the App Router gives no way to cancel it.)
 */
function LeaveGuard({ dirty, title }: { dirty: boolean; title: string }) {
  const router = useRouter();
  const [leavingTo, setLeavingTo] = useState<string | null>(null);

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    // Capture phase on document runs before React's own handlers (and Next's <Link>), so stopping
    // the click here keeps the page from changing.
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!link || link.target === '_blank' || link.hasAttribute('download')) return;
      const url = new URL(link.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      e.preventDefault();
      e.stopPropagation();
      setLeavingTo(url.pathname + url.search + url.hash);
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [dirty]);

  if (!leavingTo) return null;
  return (
    <ConfirmModal
      title="Leave without saving?"
      text={
        <>
          Your edits to <strong>{title}</strong> haven&apos;t been saved. If you leave now, they&apos;re lost.
        </>
      }
      confirmLabel="Leave and lose edits"
      onClose={() => setLeavingTo(null)}
      onConfirm={() => {
        const to = leavingTo;
        setLeavingTo(null);
        router.push(to);
      }}
    />
  );
}
