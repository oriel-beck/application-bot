import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getReingestStatus, ReingestApiError, startReingest } from './reingest.js';

const run = {
  id: 'r1',
  trigger: 'command',
  startedAt: 1,
  finishedAt: null,
  progress: null,
  outcome: null,
  error: null
};

function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

describe('re-ingest API client', () => {
  beforeEach(() => {
    process.env.INTERNAL_API_TOKEN = 'secret';
    delete process.env.BDFD_API_URL;
  });
  afterEach(() => {
    delete process.env.INTERNAL_API_TOKEN;
  });

  it('starts a run on the API with the internal token', async () => {
    const { impl, calls } = fakeFetch(202, { running: true, run });
    expect(await startReingest(impl)).toEqual({ status: { running: true, run }, alreadyRunning: false });
    expect(calls[0]!.url).toBe('http://api:3001/api/internal/reingest');
    expect(calls[0]!.init.method).toBe('POST');
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer secret');
  });

  it('follows the run already in progress', async () => {
    const { impl } = fakeFetch(409, { running: true, run });
    expect((await startReingest(impl)).alreadyRunning).toBe(true);
  });

  it('reports API errors and a missing token', async () => {
    const { impl } = fakeFetch(503, { error: 'unavailable', message: 'no Chroma client' });
    await expect(getReingestStatus(impl)).rejects.toThrow('The API refused (503): no Chroma client');
    delete process.env.INTERNAL_API_TOKEN;
    await expect(getReingestStatus(impl)).rejects.toBeInstanceOf(ReingestApiError);
  });
});
