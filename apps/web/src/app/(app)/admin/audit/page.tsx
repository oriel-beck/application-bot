'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { NeedsScope } from '@/components/admin';
import { ErrorBox, Spinner } from '@/components/ui';
import { get } from '@/lib/api';
import { dateTime } from '@/lib/format';
import type { AuditEntry } from '@/lib/types';

/** Every admin change, newest first. */
export default function AuditPage() {
  return (
    <NeedsScope scopes={['audit.view']}>
      <Audit />
    </NeedsScope>
  );
}

function Audit() {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async (before?: string) => {
    setBusy(true);
    try {
      const r = await get<{ entries: AuditEntry[]; nextBefore: string | null }>(
        `/api/admin/audit?limit=50${before ? `&before=${encodeURIComponent(before)}` : ''}`
      );
      setEntries((all) => (before ? [...(all ?? []), ...r.entries] : r.entries));
      setNext(r.nextBefore);
    } catch (err) {
      setError(err as Error);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="stack">
      <ErrorBox error={error} />
      {entries === null ? (
        <div className="center-pad">
          <Spinner />
        </div>
      ) : entries.length === 0 ? (
        <p className="muted">No changes yet.</p>
      ) : (
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <div className="table-wrap" style={{ margin: 0 }}>
            <table className="table cards-mobile">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Who</th>
                  <th>What</th>
                  <th>Target</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={e.id}>
                    <td className="small" data-label="When" style={{ whiteSpace: 'nowrap' }}>
                      {dateTime(e.createdAt)}
                    </td>
                    <td data-label="Who">
                      <Link href={`/admin/accounts/${e.actor}`}>{e.actorName ?? e.actor}</Link>
                    </td>
                    <td className="mono small" data-label="What">
                      {e.action}
                    </td>
                    <td className="mono small" data-label="Target">
                      {e.target && /^\d{17,20}$/.test(e.target) && e.action.startsWith('account.') ? (
                        <Link href={`/admin/accounts/${e.target}`}>{e.target}</Link>
                      ) : (
                        e.target
                      )}
                    </td>
                    <td className="mono small" data-label="Details" style={{ maxWidth: 360, wordBreak: 'break-word' }}>
                      {e.details === null ? '' : JSON.stringify(e.details)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {next && (
        <button className="btn" disabled={busy} onClick={() => load(next)}>
          {busy ? <Spinner small /> : 'Older'}
        </button>
      )}
    </div>
  );
}
