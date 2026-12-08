'use client';

import Link from 'next/link';
import { useState } from 'react';
import { NeedsScope, RoleName, RoleSelect, SCOPE_LABELS, useGuildRoles } from '@/components/admin';
import { EditIcon } from '@/components/icons';
import { useSession } from '@/components/session';
import { Badge, ErrorBox, Loading, Modal, useToast } from '@/components/ui';
import { put } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import type { Grant, Scope } from '@/lib/types';

const ALL_SCOPES = Object.keys(SCOPE_LABELS) as Scope[];
const OWNER_ONLY: Scope[] = ['admins.grant'];

interface AdminsResponse {
  owner: string | null;
  grants: Grant[];
}

/** Who holds which admin scopes. */
export default function AdminsPage() {
  return (
    <NeedsScope scopes={['admins.grant']}>
      <Admins />
    </NeedsScope>
  );
}

function Admins() {
  const { me } = useSession();
  const { data, error, reload } = useApi<AdminsResponse>('/api/admin/admins');
  const { roles, byId } = useGuildRoles();
  const [editing, setEditing] = useState<{ subjectType: 'user' | 'role'; subjectId: string; scopes: Scope[] } | null>(
    null
  );
  const [adding, setAdding] = useState(false);

  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!data) return <Loading />;
  const isOwner = data.owner === me.user.id;

  return (
    <div className="stack-lg">
      <div className="card">
        <div className="row between" style={{ marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>Admins</h2>
          <button className="btn primary" onClick={() => setAdding(true)}>
            Add admin
          </button>
        </div>
        <p className="muted small">
          Scopes can go to a person or to a role of the BDFD server. You can only grant or remove scopes you hold
          yourself, and only the bot owner can grant “{SCOPE_LABELS['admins.grant']}”.
        </p>
        <table className="table cards-mobile">
          <thead>
            <tr>
              <th>Who</th>
              <th>Scopes</th>
              <th>Changed</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.owner && (
              <tr>
                <td>
                  <Link href={`/admin/accounts/${data.owner}`}>
                    {data.owner === me.user.id ? 'You' : <span className="mono small">{data.owner}</span>}
                  </Link>{' '}
                  <Badge tone="accent">Owner</Badge>
                </td>
                <td className="muted small" data-label="Scopes">
                  Every scope, always
                </td>
                <td className="empty-mobile" />
                <td className="empty-mobile" />
              </tr>
            )}
            {data.grants.map((g) => (
              <tr key={`${g.subjectType}:${g.subjectId}`}>
                <td>
                  {g.subjectType === 'role' ? (
                    <span className="row" style={{ gap: 6 }}>
                      <RoleName id={g.subjectId} roles={byId} /> <Badge>role</Badge>
                    </span>
                  ) : (
                    <Link href={`/admin/accounts/${g.subjectId}`}>
                      {g.username ?? <span className="mono small">{g.subjectId}</span>}
                    </Link>
                  )}
                </td>
                <td data-label="Scopes">
                  <div className="chips">
                    {g.scopes.map((s) => (
                      <Badge key={s}>{SCOPE_LABELS[s] ?? s}</Badge>
                    ))}
                  </div>
                </td>
                <td className="muted small" data-label="Changed">
                  {dateTime(g.updatedAt)}
                </td>
                <td className="cell-action" style={{ textAlign: 'right' }}>
                  <button
                    className="icon-btn tiny"
                    aria-label="Edit"
                    onClick={() => setEditing({ subjectType: g.subjectType, subjectId: g.subjectId, scopes: g.scopes })}
                  >
                    <EditIcon size={14} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {data.grants.length === 0 && <p className="muted small">No one else has admin scopes yet.</p>}
      </div>

      {(editing || adding) && (
        <GrantModal
          initial={editing}
          roles={roles}
          existing={data.grants}
          heldScopes={me.scopes}
          isOwner={isOwner}
          onClose={() => {
            setEditing(null);
            setAdding(false);
          }}
          onSaved={async () => {
            setEditing(null);
            setAdding(false);
            await reload();
          }}
        />
      )}
    </div>
  );
}

function GrantModal({
  initial,
  roles,
  existing,
  heldScopes,
  isOwner,
  onClose,
  onSaved
}: {
  initial: { subjectType: 'user' | 'role'; subjectId: string; scopes: Scope[] } | null;
  roles: ReturnType<typeof useGuildRoles>['roles'];
  existing: Grant[];
  heldScopes: Scope[];
  isOwner: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const toast = useToast();
  const [subjectType, setSubjectType] = useState<'user' | 'role'>(initial?.subjectType ?? 'user');
  const [subjectId, setSubjectId] = useState(initial?.subjectId ?? '');
  const [scopes, setScopes] = useState<Scope[]>(initial?.scopes ?? []);
  const [busy, setBusy] = useState(false);

  // Adding someone who already has a grant edits that grant.
  const current = existing.find((g) => g.subjectType === subjectType && g.subjectId === subjectId);
  const before = initial?.scopes ?? current?.scopes ?? [];
  const canChange = (scope: Scope) => isOwner || (heldScopes.includes(scope) && !OWNER_ONLY.includes(scope));
  const validId = subjectType === 'role' ? !!subjectId : /^\d{17,20}$/.test(subjectId);

  const save = async (next: Scope[]) => {
    setBusy(true);
    try {
      await put(`/api/admin/admins/${subjectType}/${subjectId}`, { scopes: next });
      toast(next.length ? 'Scopes saved.' : 'Admin removed.', 'success');
      await onSaved();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={initial ? 'Edit scopes' : 'Add admin'} onClose={onClose}>
      <div className="stack">
        {!initial && (
          <>
            <div className="row">
              <label className="row">
                <input
                  type="radio"
                  checked={subjectType === 'user'}
                  onChange={() => {
                    setSubjectType('user');
                    setSubjectId('');
                  }}
                />{' '}
                A person
              </label>
              <label className="row">
                <input
                  type="radio"
                  checked={subjectType === 'role'}
                  onChange={() => {
                    setSubjectType('role');
                    setSubjectId('');
                  }}
                />{' '}
                A role
              </label>
            </div>
            {subjectType === 'user' ? (
              <label className="field">
                <span>Discord user ID</span>
                <input
                  value={subjectId}
                  onChange={(e) => setSubjectId(e.target.value.trim())}
                  placeholder="123456789012345678"
                />
              </label>
            ) : (
              <RoleSelect roles={roles} value={subjectId} onChange={setSubjectId} />
            )}
          </>
        )}
        <div className="stack" style={{ gap: 6 }}>
          {ALL_SCOPES.map((scope) => {
            const allowed = canChange(scope);
            return (
              <label
                key={scope}
                className="row"
                style={{ flexWrap: 'nowrap', opacity: allowed ? 1 : 0.55 }}
                title={
                  allowed
                    ? undefined
                    : OWNER_ONLY.includes(scope)
                      ? 'Only the bot owner can change this scope'
                      : "You don't hold this scope"
                }
              >
                <input
                  type="checkbox"
                  disabled={!allowed}
                  checked={scopes.includes(scope)}
                  onChange={(e) => setScopes((s) => (e.target.checked ? [...s, scope] : s.filter((x) => x !== scope)))}
                />
                <span>
                  {SCOPE_LABELS[scope]} <span className="mono small muted">{scope}</span>
                </span>
              </label>
            );
          })}
        </div>
        <div className="row between">
          {before.length > 0 ? (
            <button className="btn ghost" disabled={busy || before.some((s) => !canChange(s))} onClick={() => save([])}>
              Remove all
            </button>
          ) : (
            <span />
          )}
          <div className="row">
            <button className="btn" onClick={onClose}>
              Cancel
            </button>
            <button
              className="btn primary"
              disabled={busy || !validId || (!scopes.length && !before.length)}
              onClick={() => save(scopes)}
            >
              Save
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
