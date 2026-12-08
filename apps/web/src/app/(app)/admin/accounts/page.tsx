'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { AccountBadges } from '@/components/account-badges';
import { NeedsScope } from '@/components/admin';
import { SearchIcon } from '@/components/icons';
import { Avatar, ErrorBox, Spinner } from '@/components/ui';
import { get } from '@/lib/api';
import { displayName, relative, usd } from '@/lib/format';
import { useDebounced } from '@/lib/hooks';
import type { AccountRow } from '@/lib/types';

const FILTERS = [
  ['all', 'All'],
  ['allowed', 'Allowed'],
  ['blocked', 'Blocked'],
  ['restricted', 'Restricted'],
  ['premium', 'Premium'],
  ['override', 'Limit override']
] as const;

/** Everyone who signed in, plus accounts with a rule who never did. */
export default function AccountsPage() {
  return (
    <NeedsScope scopes={['usage.view', 'access.accounts', 'accounts.premium']}>
      <Accounts />
    </NeedsScope>
  );
}

function Accounts() {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>('all');
  const q = useDebounced(query.trim(), 300);
  const [rows, setRows] = useState<AccountRow[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [goto, setGoto] = useState('');
  const router = useRouter();

  const url = (offset: number) => `/api/admin/accounts?q=${encodeURIComponent(q)}&filter=${filter}&offset=${offset}`;

  useEffect(() => {
    const controller = new AbortController();
    setRows(null);
    get<{ accounts: AccountRow[]; nextOffset: number | null }>(url(0), controller.signal)
      .then((r) => {
        setRows(r.accounts);
        setNext(r.nextOffset);
        setError(null);
      })
      .catch((err: Error) => !controller.signal.aborted && setError(err));
    return () => controller.abort();
  }, [q, filter]);

  const more = async () => {
    if (next === null) return;
    setLoadingMore(true);
    try {
      const r = await get<{ accounts: AccountRow[]; nextOffset: number | null }>(url(next));
      setRows((all) => [...(all ?? []), ...r.accounts]);
      setNext(r.nextOffset);
    } catch (err) {
      setError(err as Error);
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <div className="stack">
      <div className="row">
        <div className="model-search grow card" style={{ padding: '0 12px', borderRadius: 8, minWidth: 220 }}>
          <SearchIcon size={15} />
          <input placeholder="Search by name or Discord ID" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <select style={{ width: 'auto' }} value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}>
          {FILTERS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <form
          className="row"
          style={{ flexWrap: 'nowrap' }}
          onSubmit={(e) => {
            e.preventDefault();
            if (/^\d{17,20}$/.test(goto.trim())) router.push(`/admin/accounts/${goto.trim()}`);
          }}
        >
          <input
            style={{ width: 210 }}
            placeholder="Open any Discord ID…"
            value={goto}
            onChange={(e) => setGoto(e.target.value)}
          />
          <button className="btn" disabled={!/^\d{17,20}$/.test(goto.trim())}>
            Open
          </button>
        </form>
      </div>
      <ErrorBox error={error} />
      {rows === null ? (
        <div className="center-pad">
          <Spinner />
        </div>
      ) : rows.length === 0 ? (
        <p className="muted">No accounts match.</p>
      ) : (
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <div className="table-wrap" style={{ margin: 0 }}>
            <table className="table cards-mobile">
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Rules</th>
                  <th>Spent (7 days)</th>
                  <th>Last seen</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <Link
                        href={`/admin/accounts/${a.id}`}
                        className="row"
                        style={{ flexWrap: 'nowrap', color: 'inherit' }}
                      >
                        <Avatar src={a.avatar} name={displayName(a)} size={26} />
                        <span>
                          {a.username ? displayName(a) : <span className="mono small">{a.id}</span>}
                          {a.username && <span className="muted small"> @{a.username}</span>}
                        </span>
                      </Link>
                    </td>
                    <td data-label="Rules">
                      <AccountBadges rule={a} />
                    </td>
                    <td data-label="Spent (7 days)">{usd(a.spentLast7Days)}</td>
                    <td className="muted small" data-label="Last seen">
                      {a.lastSeenAt ? relative(a.lastSeenAt) : 'never signed in'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {next !== null && (
        <button className="btn" onClick={more} disabled={loadingMore}>
          {loadingMore ? <Spinner small /> : 'Load more'}
        </button>
      )}
    </div>
  );
}
