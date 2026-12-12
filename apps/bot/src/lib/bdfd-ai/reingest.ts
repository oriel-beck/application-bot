/**
 * The re-ingest runs in the web API (daily, and on request), so the API reloads itself. The owner
 * `/reingest` starts it here over the compose network and follows its progress; the bot reloads
 * its own caches when the API publishes on `REINGEST_DONE_CHANNEL` (`listeners/reingest-reload.ts`).
 */
import type { ReingestStatus } from '@application-bot/bdfd-core/ai/reingest.js';

const DEFAULT_API_URL = 'http://api:3001';

export class ReingestApiError extends Error {}

function apiUrl(path: string): string {
  return `${(process.env.BDFD_API_URL || DEFAULT_API_URL).replace(/\/$/, '')}${path}`;
}

async function call(
  method: 'GET' | 'POST',
  fetchImpl: typeof fetch
): Promise<{ status: number; body: ReingestStatus }> {
  const token = process.env.INTERNAL_API_TOKEN;
  if (!token) throw new ReingestApiError('INTERNAL_API_TOKEN is not set, so the bot cannot reach the API.');

  let res: Response;
  try {
    res = await fetchImpl(apiUrl('/api/internal/reingest'), {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(method === 'POST' ? { 'content-type': 'application/json' } : {})
      },
      body: method === 'POST' ? JSON.stringify({ trigger: 'command' }) : undefined,
      signal: AbortSignal.timeout(15_000)
    });
  } catch (err) {
    throw new ReingestApiError(`The API is unreachable (${err instanceof Error ? err.message : String(err)}).`);
  }
  const body = (await res.json().catch(() => null)) as (ReingestStatus & { message?: string }) | null;
  if (!body || (res.status >= 400 && res.status !== 409)) {
    throw new ReingestApiError(`The API refused (${res.status}): ${body?.message ?? res.statusText}`);
  }
  return { status: res.status, body };
}

/** Start a run. `alreadyRunning` is true when one was running already (it is returned instead). */
export async function startReingest(
  fetchImpl: typeof fetch = fetch
): Promise<{ status: ReingestStatus; alreadyRunning: boolean }> {
  const { status, body } = await call('POST', fetchImpl);
  return { status: body, alreadyRunning: status === 409 };
}

export async function getReingestStatus(fetchImpl: typeof fetch = fetch): Promise<ReingestStatus> {
  return (await call('GET', fetchImpl)).body;
}
