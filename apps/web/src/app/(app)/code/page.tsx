'use client';

import Link from 'next/link';
import { CodeIcon } from '@/components/icons';
import { Badge, ErrorBox, Loading } from '@/components/ui';
import { relative } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import type { ArtifactSummary } from '@/lib/types';

/** The user's saved code. */
export default function SavedCodePage() {
  const { data, error, loading, reload } = useApi<{ artifacts: ArtifactSummary[] }>('/api/artifacts');
  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-head">
          <div>
            <h1>Saved code</h1>
            <p className="muted" style={{ margin: '4px 0 0' }}>
              Code you saved from your chats. Every change you save is kept as a new version.
            </p>
          </div>
        </div>
        <ErrorBox error={error} onRetry={reload} />
        {loading && !data ? (
          <Loading />
        ) : data && data.artifacts.length === 0 ? (
          <div className="card" style={{ textAlign: 'center' }}>
            <p>Nothing saved yet.</p>
            <p className="muted small" style={{ margin: 0 }}>
              Use <strong>Save</strong> on a code block in a chat to keep it here.
            </p>
          </div>
        ) : (
          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            <div className="list">
              {data?.artifacts.map((a) => (
                <Link key={a.id} href={`/code/${a.id}`} className="list-item">
                  <CodeIcon />
                  <div className="list-item-main">
                    <div className="list-item-title">{a.title}</div>
                    <div className="muted small">Updated {relative(a.updatedAt)}</div>
                  </div>
                  <Badge>{a.language}</Badge>
                  <Badge>v{a.versions ?? 1}</Badge>
                </Link>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
