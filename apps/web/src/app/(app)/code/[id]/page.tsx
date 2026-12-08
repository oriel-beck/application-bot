'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { CodeTools } from '@/components/code-tools';
import { EditIcon, PlayIcon, TrashIcon } from '@/components/icons';
import { Markdown } from '@/components/markdown';
import { Badge, ConfirmModal, ErrorBox, Loading, PromptModal, useToast } from '@/components/ui';
import { del, patch, post } from '@/lib/api';
import { dateTime, fenced, TOOLS_CODE_KEY } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import type { Artifact, ArtifactVersion } from '@/lib/types';

/** One piece of saved code: its versions, editing (a save makes a new version), check and simulate. */
export default function ArtifactPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const toast = useToast();
  const { data, error, loading, reload, setData } = useApi<{ artifact: Artifact; versions: ArtifactVersion[] }>(
    `/api/artifacts/${id}`
  );
  const [selected, setSelected] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);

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

  const { artifact, versions } = data;
  const version = versions.find((v) => v.version === selected) ?? versions[0];
  const latest = versions[0];
  const isBdscript = ['bdscript', 'bds', 'bdfd', ''].includes(artifact.language);

  const saveVersion = async () => {
    setSaving(true);
    try {
      await post(`/api/artifacts/${artifact.id}/versions`, { code: draft, note: note.trim() || undefined });
      setEditing(false);
      setNote('');
      setSelected(null);
      await reload();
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
        <p className="small" style={{ marginBottom: 10 }}>
          <Link href="/code">← Saved code</Link>
        </p>
        <div className="page-head">
          <div className="row">
            <h1>{artifact.title}</h1>
            <Badge>{artifact.language}</Badge>
          </div>
          <div className="row">
            <button className="btn ghost" onClick={() => setRenaming(true)}>
              <EditIcon size={15} /> Rename
            </button>
            <button
              className="btn ghost"
              onClick={() => {
                sessionStorage.setItem(TOOLS_CODE_KEY, version?.code ?? '');
                router.push('/tools');
              }}
            >
              <PlayIcon size={14} /> Open in tools
            </button>
            <button className="btn ghost" onClick={() => setDeleting(true)}>
              <TrashIcon size={15} /> Delete
            </button>
          </div>
        </div>

        <div className="split">
          <div className="stack">
            <div className="row between">
              <div className="row" style={{ minWidth: 0, maxWidth: '100%' }}>
                <select
                  style={{ width: 'auto', maxWidth: '100%' }}
                  value={version?.version}
                  disabled={editing}
                  onChange={(e) => setSelected(Number(e.target.value))}
                >
                  {versions.map((v) => (
                    <option key={v.version} value={v.version}>
                      Version {v.version}
                      {v.version === latest?.version ? ' (latest)' : ''} · {dateTime(v.createdAt)}
                    </option>
                  ))}
                </select>
              </div>
              {!editing && (
                <button
                  className="btn"
                  onClick={() => {
                    setDraft(version?.code ?? '');
                    setEditing(true);
                  }}
                >
                  <EditIcon size={15} /> Edit
                </button>
              )}
            </div>
            {version?.note && !editing && (
              <p className="muted small" style={{ margin: 0 }}>
                {version.note}
              </p>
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
              <Markdown text={fenced(version?.code ?? '', artifact.language || 'bdscript')} />
            )}
          </div>
          <div>
            {isBdscript ? (
              <div className="card">
                <h2>Try it</h2>
                <CodeTools code={editing ? draft : (version?.code ?? '')} />
              </div>
            ) : (
              <p className="muted small">Check and simulate work on BDScript only.</p>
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
              setData({ artifact: updated, versions });
              setRenaming(false);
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
              <strong>{artifact.title}</strong> and all {versions.length} version{versions.length === 1 ? '' : 's'} will
              be deleted.
            </>
          }
          onClose={() => setDeleting(false)}
          onConfirm={async () => {
            try {
              await del(`/api/artifacts/${artifact.id}`);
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
