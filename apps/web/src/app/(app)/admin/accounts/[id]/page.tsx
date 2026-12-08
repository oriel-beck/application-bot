'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { AccountBadges } from '@/components/account-badges';
import { NeedsScope, toNumber, UsdInput } from '@/components/admin';
import { useSession } from '@/components/session';
import { Avatar, Badge, ConfirmModal, ErrorBox, Loading, Meter, useToast } from '@/components/ui';
import { del, post, put } from '@/lib/api';
import { dateTime, displayName, relative, usd } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import type { AccountDetail } from '@/lib/types';

const DENY: Record<string, string> = {
  not_member: 'Not in the BDFD server',
  blocked_user: 'Blocked account',
  blocked_role: 'Has a blocked role',
  no_allowed_role: 'Has no allowed role'
};

/** One account: profile, access, usage, and the admin actions the caller's scopes allow. */
export default function AccountPage() {
  return (
    <NeedsScope scopes={['usage.view', 'access.accounts', 'accounts.premium']}>
      <Account />
    </NeedsScope>
  );
}

function Account() {
  const { id } = useParams<{ id: string }>();
  const { has } = useSession();
  const { data, error, reload } = useApi<AccountDetail>(`/api/admin/accounts/${id}`);

  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!data) return <Loading />;

  const name = displayName(
    data.profile ? { username: data.profile.username, displayName: data.profile.displayName } : null
  );
  const access = data.access;

  return (
    <div className="stack-lg">
      <p className="small" style={{ margin: 0 }}>
        <Link href="/admin/accounts">← Accounts</Link>
      </p>
      <div className="card">
        <div className="row" style={{ gap: 14 }}>
          <Avatar src={data.profile?.avatar} name={name} size={52} />
          <div className="grow">
            <h2 style={{ margin: 0 }}>{name}</h2>
            <div className="muted small">
              {data.profile?.username && <>@{data.profile.username} · </>}
              <span className="mono">{id}</span>
            </div>
          </div>
          <AccountBadges rule={data.rule} />
        </div>
        <dl className="kv" style={{ marginTop: 16 }}>
          <dt>Access now</dt>
          <dd>
            {!access ? (
              <span className="muted">Couldn&apos;t check (Discord unreachable)</span>
            ) : access.allowed ? (
              <>
                <Badge tone="ok">Can use the site</Badge> {!access.canAsk && <Badge tone="warn">Read-only</Badge>}{' '}
                {access.premium && <Badge tone="accent">Premium</Badge>}
              </>
            ) : (
              <Badge tone="danger">{DENY[access.reason] ?? access.reason}</Badge>
            )}
          </dd>
          {access?.allowed && (
            <>
              <dt>Limits</dt>
              <dd>
                {usd(access.limits.sessionUsd)} per 5 hours, {usd(access.limits.weeklyUsd)} per week
              </dd>
            </>
          )}
          {!!access?.scopes.length && (
            <>
              <dt>Admin scopes</dt>
              <dd>{access.scopes.join(', ')}</dd>
            </>
          )}
          <dt>Signed in</dt>
          <dd>{data.signedIn ? `Last seen ${relative(data.profile?.lastSeenAt)}` : 'Never'}</dd>
          <dt>Totals</dt>
          <dd>
            {data.totals.chats} chats, {data.totals.savedCode} saved code, {usd(data.totals.spent, 2)} spent in all
          </dd>
          {data.rule?.reason && (
            <>
              <dt>Reason</dt>
              <dd>{data.rule.reason}</dd>
            </>
          )}
        </dl>
        {data.usage && (
          <div className="cards" style={{ marginTop: 16 }}>
            <Meter label="5-hour session" usage={data.usage.session} />
            <Meter label="This week" usage={data.usage.week} />
          </div>
        )}
      </div>

      {has('access.accounts') && <StatusCard id={id} detail={data} onChanged={reload} />}
      {has('access.accounts') && <LimitsCard id={id} detail={data} onChanged={reload} />}
      {has('accounts.premium') && <PremiumCard id={id} detail={data} onChanged={reload} />}

      <div className="card">
        <h2>Recent usage</h2>
        {data.recentUsage.length === 0 ? (
          <p className="muted small">No answers yet.</p>
        ) : (
          <table className="table cards-mobile">
            <thead>
              <tr>
                <th>When</th>
                <th>Model</th>
                <th>Cost</th>
                <th>Repairs (free to them)</th>
              </tr>
            </thead>
            <tbody>
              {data.recentUsage.map((u, i) => (
                <tr key={i}>
                  <td className="small" data-label="When">
                    {dateTime(u.createdAt)}
                  </td>
                  <td className="mono small" data-label="Model">
                    {u.model}
                  </td>
                  <td data-label="Cost">{usd(u.cost, 4)}</td>
                  <td className="muted" data-label="Repairs">
                    {u.repairCost ? usd(u.repairCost, 4) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="muted small" style={{ marginBottom: 0 }}>
          Admins see usage, never the content of someone&apos;s chats or saved code.
        </p>
      </div>
    </div>
  );
}

type CardProps = { id: string; detail: AccountDetail; onChanged: () => Promise<void> | void };

function useAction(onChanged: CardProps['onChanged']) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return {
    busy,
    run: async (action: () => Promise<unknown>, done: string) => {
      setBusy(true);
      try {
        await action();
        toast(done, 'success');
        await onChanged();
      } catch (err) {
        toast((err as Error).message, 'error');
      } finally {
        setBusy(false);
      }
    }
  };
}

function StatusCard({ id, detail, onChanged }: CardProps) {
  const current = detail.rule?.status ?? '';
  const [status, setStatus] = useState<string>(current);
  const [reason, setReason] = useState(detail.rule?.reason ?? '');
  useEffect(() => {
    setStatus(detail.rule?.status ?? '');
    setReason(detail.rule?.reason ?? '');
  }, [detail.rule]);
  const { busy, run } = useAction(onChanged);
  return (
    <div className="card">
      <h2>Access</h2>
      <div className="stack">
        <div className="stack" style={{ gap: 6 }}>
          {[
            ['', 'Follow the role rules', 'No account rule.'],
            ['allowed', 'Allowed', 'Can use the site whatever their roles (still has to be in the server).'],
            ['restricted', 'Restricted', 'Can read their chats and saved code, but not ask.'],
            ['blocked', 'Blocked', 'Cannot use the site at all.']
          ].map(([value, label, hint]) => (
            <label key={value} className="row" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}>
              <input
                type="radio"
                name="status"
                checked={status === value}
                onChange={() => setStatus(value!)}
                style={{ marginTop: 4 }}
              />
              <span>
                {label} <span className="muted small">{hint}</span>
              </span>
            </label>
          ))}
        </div>
        {status && (
          <label className="field">
            <span>Reason</span>
            <input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
          </label>
        )}
        <div className="row end">
          <button
            className="btn primary"
            disabled={busy || (status === current && reason === (detail.rule?.reason ?? ''))}
            onClick={() =>
              run(
                () =>
                  put(`/api/admin/accounts/${id}/status`, { status: status || null, reason: reason.trim() || null }),
                'Access updated.'
              )
            }
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}

function LimitsCard({ id, detail, onChanged }: CardProps) {
  const rule = detail.rule;
  const [session, setSession] = useState(rule?.sessionUsd?.toString() ?? '');
  const [weekly, setWeekly] = useState(rule?.weeklyUsd?.toString() ?? '');
  const [resetting, setResetting] = useState(false);
  useEffect(() => {
    setSession(rule?.sessionUsd?.toString() ?? '');
    setWeekly(rule?.weeklyUsd?.toString() ?? '');
  }, [rule]);
  const { busy, run } = useAction(onChanged);
  const valid = toNumber(session) >= 0 && toNumber(weekly) >= toNumber(session);
  return (
    <div className="card">
      <h2>Limits</h2>
      <p className="muted small">
        An override replaces this account&apos;s role, default and premium limits, even if it is lower.
      </p>
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <label className="field" style={{ width: 140 }}>
          <span>Per 5 hours</span>
          <UsdInput value={session} onChange={setSession} />
        </label>
        <label className="field" style={{ width: 140 }}>
          <span>Per week</span>
          <UsdInput value={weekly} onChange={setWeekly} />
        </label>
        <button
          className="btn primary"
          disabled={busy || !valid}
          onClick={() =>
            run(
              () =>
                put(`/api/admin/accounts/${id}/limits`, { sessionUsd: toNumber(session), weeklyUsd: toNumber(weekly) }),
              'Limit override saved.'
            )
          }
        >
          Set override
        </button>
        {rule?.sessionUsd !== null && rule?.sessionUsd !== undefined && (
          <button
            className="btn"
            disabled={busy}
            onClick={() => run(() => del(`/api/admin/accounts/${id}/limits`), 'Override removed.')}
          >
            Remove override
          </button>
        )}
        <span className="grow" />
        <button className="btn" disabled={busy} onClick={() => setResetting(true)}>
          Reset usage
        </button>
      </div>
      {resetting && (
        <ConfirmModal
          title="Reset usage?"
          text="This starts the account's 5-hour and weekly windows over, so its usage goes back to zero. Past usage stays in the records."
          confirmLabel="Reset"
          onClose={() => setResetting(false)}
          onConfirm={async () => {
            await run(() => post(`/api/admin/accounts/${id}/reset-usage`), 'Usage reset.');
            setResetting(false);
          }}
        />
      )}
    </div>
  );
}

function PremiumCard({ id, detail, onChanged }: CardProps) {
  const rule = detail.rule;
  const [premium, setPremium] = useState(rule?.premium ?? false);
  const [until, setUntil] = useState(rule?.premiumUntil ? rule.premiumUntil.slice(0, 10) : '');
  useEffect(() => {
    setPremium(rule?.premium ?? false);
    setUntil(rule?.premiumUntil ? rule.premiumUntil.slice(0, 10) : '');
  }, [rule]);
  const { busy, run } = useAction(onChanged);
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  return (
    <div className="card">
      <h2>Premium</h2>
      <p className="muted small">Premium accounts can use premium models and get at least the premium limits.</p>
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <label className="row">
          <input type="checkbox" checked={premium} onChange={(e) => setPremium(e.target.checked)} /> Premium
        </label>
        {premium && (
          <label className="field" style={{ width: 200 }}>
            <span>Until (empty = no end)</span>
            <input type="date" min={tomorrow} value={until} onChange={(e) => setUntil(e.target.value)} />
          </label>
        )}
        <button
          className="btn primary"
          disabled={busy}
          onClick={() =>
            run(
              () =>
                put(`/api/admin/accounts/${id}/premium`, {
                  premium,
                  until: premium && until ? new Date(`${until}T23:59:59Z`).toISOString() : null
                }),
              premium ? 'Premium saved.' : 'Premium removed.'
            )
          }
        >
          Save
        </button>
      </div>
    </div>
  );
}
