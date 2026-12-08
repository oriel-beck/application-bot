'use client';

import { SCOPE_LABELS } from '@/components/admin';
import { useSession } from '@/components/session';
import { Badge, ErrorBox, Loading } from '@/components/ui';
import { percent, usd } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import type { Overview } from '@/lib/types';

export default function AdminOverviewPage() {
  const { me, has } = useSession();
  const canView = has('usage.view');
  const { data, error, reload } = useApi<Overview>(canView ? '/api/admin/overview' : null);

  return (
    <div className="stack-lg">
      {canView &&
        (error ? (
          <ErrorBox error={error} onRetry={reload} />
        ) : !data ? (
          <Loading />
        ) : (
          <>
            <div className="stats">
              <Stat
                label="Spent today (UTC)"
                value={usd(data.spent.today, 2)}
                sub={`${percent(data.spent.today, data.dailyCapUsd).toFixed(0)}% of the ${usd(data.dailyCapUsd, 2)} daily cap`}
              />
              <Stat label="Last 7 days" value={usd(data.spent.last7Days, 2)} sub={`${data.answersLast7Days} answers`} />
              <Stat label="Last 30 days" value={usd(data.spent.last30Days, 2)} />
              <Stat
                label="Users"
                value={String(data.users.total)}
                sub={`${data.users.activeLast7Days} active this week`}
              />
            </div>
            <div className="cards">
              <div className="card">
                <h2>OpenRouter</h2>
                <dl className="kv">
                  <dt>Balance</dt>
                  <dd>{usd(data.openRouter.balance, 2)}</dd>
                  <dt>Key usage</dt>
                  <dd>
                    {usd(data.openRouter.keyUsage, 2)}
                    {data.openRouter.keyLimit !== null && <> of {usd(data.openRouter.keyLimit, 2)}</>}
                  </dd>
                </dl>
              </div>
              <div className="card">
                <h2>Top models, last 7 days</h2>
                {data.topModelsLast7Days.length === 0 ? (
                  <p className="muted small">No answers yet.</p>
                ) : (
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Model</th>
                        <th>Answers</th>
                        <th>Cost</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.topModelsLast7Days.map((m) => (
                        <tr key={m.model}>
                          <td className="mono small">{m.model}</td>
                          <td>{m.answers}</td>
                          <td>{usd(m.cost, 2)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </>
        ))}
      <div className="card">
        <h2>Your scopes</h2>
        <div className="chips">
          {me.scopes.map((scope) => (
            <Badge key={scope} tone="accent">
              {SCOPE_LABELS[scope]}
            </Badge>
          ))}
        </div>
        {!canView && (
          <p className="muted small" style={{ marginTop: 10, marginBottom: 0 }}>
            Usage numbers need the “View usage” scope.
          </p>
        )}
      </div>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}
