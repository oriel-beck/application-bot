'use client';

import { useState } from 'react';
import { NeedsScope, RoleName, RoleSelect, toNumber, UsdInput, useGuildRoles } from '@/components/admin';
import { TrashIcon } from '@/components/icons';
import { Badge, ErrorBox, Loading, useToast } from '@/components/ui';
import { del, put } from '@/lib/api';
import { dateTime, roleColor, usd } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { Select } from '@/components/select';

interface AccessResponse {
  roles: { role: string; mode: 'allow' | 'block'; addedBy: string; createdAt: string }[];
  limits: { role: string | null; sessionUsd: number; weeklyUsd: number }[];
  builtInDefault: { sessionUsd: number; weeklyUsd: number };
}

/** Which roles may use the site, and each role's limits (the same rules as the bot's /ai-access). */
export default function AccessPage() {
  return (
    <NeedsScope scopes={['access.roles']}>
      <Access />
    </NeedsScope>
  );
}

function Access() {
  const toast = useToast();
  const { data, error, reload } = useApi<AccessResponse>('/api/admin/access/roles');
  const { roles, byId } = useGuildRoles();
  const [newRole, setNewRole] = useState('');
  const [newMode, setNewMode] = useState<'allow' | 'block'>('allow');
  const [limitRole, setLimitRole] = useState('default');
  const [session, setSession] = useState('');
  const [weekly, setWeekly] = useState('');

  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!data) return <Loading />;

  const act = async (action: () => Promise<unknown>, done: string) => {
    try {
      await action();
      toast(done, 'success');
      await reload();
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const allowed = data.roles.filter((r) => r.mode === 'allow');
  const defaultLimit = data.limits.find((l) => l.role === null);
  const roleLimits = data.limits.filter((l) => l.role !== null);

  return (
    <div className="stack-lg">
      <div className="card">
        <h2>Role access</h2>
        <p className="muted small">
          Blocked roles always lose access. If any role is allowed, only members with an allowed role can use the site;
          with none, every member can. Account rules (Accounts tab) win over both.
        </p>
        {data.roles.length === 0 ? (
          <p className="muted small">No role rules: every member of the server can use the site.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Role</th>
                <th>Rule</th>
                <th>Since</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.roles.map((r) => (
                <tr key={r.role}>
                  <td>
                    <RoleName id={r.role} roles={byId} />
                  </td>
                  <td>
                    {r.mode === 'allow' ? <Badge tone="ok">Allowed</Badge> : <Badge tone="danger">Blocked</Badge>}
                  </td>
                  <td className="muted small">{dateTime(r.createdAt)}</td>
                  <td style={{ textAlign: 'right' }}>
                    <button
                      className="icon-btn tiny"
                      aria-label="Remove"
                      onClick={() => act(() => del(`/api/admin/access/roles/${r.role}`), 'Rule removed.')}
                    >
                      <TrashIcon size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {allowed.length > 0 && (
          <p className="notice warn small">
            Only members with one of the {allowed.length} allowed role(s) can use the site.
          </p>
        )}
        <div className="row" style={{ marginTop: 12 }}>
          <div className="grow" style={{ minWidth: 200 }}>
            <RoleSelect roles={roles} value={newRole} onChange={setNewRole} />
          </div>
          <Select
            style={{ width: 'auto', minWidth: 110 }}
            value={newMode}
            onChange={setNewMode}
            aria-label="Allow or block"
            options={[
              { value: 'allow' as const, label: 'Allow' },
              { value: 'block' as const, label: 'Block' }
            ]}
          />
          <button
            className="btn primary"
            disabled={!newRole}
            onClick={() =>
              act(async () => {
                await put(`/api/admin/access/roles/${newRole}`, { mode: newMode });
                setNewRole('');
              }, 'Rule saved.')
            }
          >
            Add rule
          </button>
        </div>
      </div>

      <div className="card">
        <h2>Limits</h2>
        <p className="muted small">
          A member gets the most generous of the default limit and their roles&apos; limits (and the premium limits, if
          premium). An account override replaces all of them.
        </p>
        <table className="table">
          <thead>
            <tr>
              <th>Applies to</th>
              <th>Per 5 hours</th>
              <th>Per week</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Everyone (default) {!defaultLimit && <Badge>built in</Badge>}</td>
              <td>{usd(defaultLimit?.sessionUsd ?? data.builtInDefault.sessionUsd)}</td>
              <td>{usd(defaultLimit?.weeklyUsd ?? data.builtInDefault.weeklyUsd)}</td>
              <td style={{ textAlign: 'right' }}>
                {defaultLimit && (
                  <button
                    className="icon-btn tiny"
                    aria-label="Back to the built-in default"
                    title="Back to the built-in default"
                    onClick={() => act(() => del('/api/admin/access/limits/default'), 'Default limit reset.')}
                  >
                    <TrashIcon size={14} />
                  </button>
                )}
              </td>
            </tr>
            {roleLimits.map((l) => (
              <tr key={l.role}>
                <td>
                  <RoleName id={l.role!} roles={byId} />
                </td>
                <td>{usd(l.sessionUsd)}</td>
                <td>{usd(l.weeklyUsd)}</td>
                <td style={{ textAlign: 'right' }}>
                  <button
                    className="icon-btn tiny"
                    aria-label="Remove"
                    onClick={() => act(() => del(`/api/admin/access/limits/${l.role}`), 'Limit removed.')}
                  >
                    <TrashIcon size={14} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="row" style={{ marginTop: 12, alignItems: 'flex-end' }}>
          <label className="field grow" style={{ minWidth: 200 }}>
            <span>For</span>
            <Select
              value={limitRole}
              onChange={setLimitRole}
              options={[
                { value: 'default', label: 'Everyone (default)' },
                ...(roles ?? []).map((r) => ({
                  value: r.id,
                  label: r.name,
                  icon: <span className="role-dot" style={{ background: roleColor(r.color) }} />
                }))
              ]}
            />
          </label>
          <label className="field" style={{ width: 130 }}>
            <span>Per 5 hours</span>
            <UsdInput value={session} onChange={setSession} />
          </label>
          <label className="field" style={{ width: 130 }}>
            <span>Per week</span>
            <UsdInput value={weekly} onChange={setWeekly} />
          </label>
          <button
            className="btn primary"
            disabled={!(toNumber(session) >= 0 && toNumber(weekly) >= toNumber(session))}
            title="The weekly limit must be at least the 5-hour limit"
            onClick={() =>
              act(async () => {
                await put(`/api/admin/access/limits/${limitRole}`, {
                  sessionUsd: toNumber(session),
                  weeklyUsd: toNumber(weekly)
                });
                setSession('');
                setWeekly('');
              }, 'Limit saved.')
            }
          >
            Set limit
          </button>
        </div>
      </div>
    </div>
  );
}
