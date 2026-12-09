'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { ApiError, patch, post } from '@/lib/api';
import type { Artifact } from '@/lib/types';
import { BdscriptEditor } from './bdscript-editor';
import { CheckStatus, useAutoCheck } from './code-tools';
import { Modal, Spinner, useToast } from './ui';

/**
 * Import one command from BDFD by pasting it: name, trigger and code become saved code. A name
 * that's taken offers to update that saved code instead (as a new version).
 */
export function ImportCodeModal({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const [title, setTitle] = useState('');
  const [trigger, setTrigger] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [conflict, setConflict] = useState<{ id: string; title: string } | null>(null);
  const titleEdited = useRef(false);
  const check = useAutoCheck(code, true, 400);

  // No name typed yet: suggest one from the code once the user stops pasting/typing.
  useEffect(() => {
    if (titleEdited.current || code.trim().length < 10) return;
    let live = true;
    const timer = setTimeout(() => {
      setSuggesting(true);
      post<{ title: string }>('/api/artifacts/suggest-title', { code })
        .then(({ title: suggested }) => {
          if (live && !titleEdited.current && suggested) setTitle(suggested);
        })
        .catch(() => {})
        .finally(() => live && setSuggesting(false));
    }, 900);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [code]);

  const done = (id: string, message: string) => {
    onClose();
    toast(message, 'success');
    router.push(`/code/${id}`);
  };

  const submit = async () => {
    setBusy(true);
    try {
      if (conflict) {
        await post(`/api/artifacts/${conflict.id}/versions`, { code, note: 'Imported from BDFD' });
        if (trigger.trim()) await patch(`/api/artifacts/${conflict.id}`, { trigger: trigger.trim() });
        done(conflict.id, `Updated “${conflict.title}” with a new version.`);
        return;
      }
      const { artifact } = await post<{ artifact: Artifact }>('/api/artifacts', {
        title: title.trim(),
        code,
        trigger: trigger.trim() || undefined
      });
      done(artifact.id, 'Imported.');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'name_taken' && err.details.existing) {
        setConflict(err.details.existing as { id: string; title: string });
      } else {
        toast((err as Error).message, 'error');
      }
    } finally {
      setBusy(false);
    }
  };

  if (conflict) {
    return (
      <Modal title="Update saved code?" onClose={onClose}>
        <p>
          You already have saved code named <strong>{conflict.title}</strong>. Update it with this code? It&apos;s saved
          as a new version, so you can go back to the current one.
        </p>
        <div className="row end">
          <button type="button" className="btn" onClick={() => setConflict(null)}>
            Back
          </button>
          <button className="btn primary" disabled={busy} onClick={() => void submit()}>
            Update
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Import a command" onClose={onClose} wide>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <p className="muted small" style={{ margin: 0 }}>
          Copy a command from the BDFD app and paste it here. You can then mention it in chats with <strong>@</strong>.
        </p>
        <div className="row" style={{ alignItems: 'flex-start' }}>
          <label className="field grow" style={{ minWidth: 180 }}>
            <span className="row" style={{ gap: 6 }}>
              Name {suggesting && <Spinner small />}
            </span>
            <input
              value={title}
              maxLength={120}
              placeholder={suggesting ? 'Suggesting a name…' : 'What does it do?'}
              onChange={(e) => {
                titleEdited.current = true;
                setTitle(e.target.value);
              }}
            />
          </label>
          <label className="field grow" style={{ minWidth: 180 }}>
            <span>
              Trigger <span className="hint">(optional)</span>
            </span>
            <input
              className="mono"
              value={trigger}
              maxLength={300}
              placeholder="!warn or $onJoined[…]"
              onChange={(e) => setTrigger(e.target.value)}
            />
          </label>
        </div>
        <div className="field">
          <span className="row between">
            Code <CheckStatus check={check} />
          </span>
          <BdscriptEditor
            label="Code"
            value={code}
            onChange={setCode}
            diagnostics={check.diagnostics}
            maxLength={50000}
            placeholder={'$nomention\n$title[Hello $username!]'}
            minHeight={220}
            autoFocus
          />
        </div>
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || !title.trim() || !code.trim()}>
            Import
          </button>
        </div>
      </form>
    </Modal>
  );
}
