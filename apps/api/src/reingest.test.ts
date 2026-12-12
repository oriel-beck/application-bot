import { describe, expect, it } from 'vitest';
import type { Redis } from 'ioredis';
import type { RagService } from '@application-bot/bdfd-core/ai/rag.service.js';
import {
  REINGEST_DONE_CHANNEL,
  REINGEST_INTERVAL_MS,
  REINGEST_LAST_RUN_KEY
} from '@application-bot/bdfd-core/ai/reingest.js';
import type { Alert } from './alerts.js';
import { ReingestBusyError, ReingestService, type ReingestDeps } from './reingest.js';

const stats = {
  wikiPages: 1,
  wikiChunks: 2,
  functionChunks: 3,
  callbackChunks: 0,
  discordChunks: 0,
  totalChunks: 5,
  functionCount: 1
};

function setup(options: { fail?: boolean; lastRun?: string; now?: number } = {}) {
  const store = new Map<string, string>(options.lastRun ? [[REINGEST_LAST_RUN_KEY, options.lastRun]] : []);
  const published: [string, string][] = [];
  const alerts: Alert[] = [];
  let reloads = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const redis = {
    get: async (key: string) => store.get(key) ?? null,
    set: async (key: string, value: string) => void store.set(key, value),
    publish: async (channel: string, message: string) => void published.push([channel, message])
  } as unknown as Redis;
  const rag = {
    chromaClient: {},
    openaiClient: {},
    bdscriptFunctionIndex: new Map([['old', {}]]),
    reload: async () => {
      reloads++;
      return { functionCount: 1, wikiPages: 1, ready: true };
    }
  } as unknown as RagService;
  const deps: ReingestDeps = {
    rag,
    redis,
    alert: async (alert) => void alerts.push(alert),
    now: () => options.now ?? 1_000,
    runIngest: (async ({ onProgress }) => {
      onProgress?.({ phase: 'api' });
      await gate;
      if (options.fail) throw new Error('wiki down');
      return { functionIndex: new Map([['new', {}]]), stats };
    }) as ReingestDeps['runIngest'],
    saveFunctionIndex: async () => true
  };
  return { service: new ReingestService(deps), store, published, alerts, release, reloads: () => reloads };
}

describe('ReingestService', () => {
  it('runs, reloads itself, records the time and tells the bot', async () => {
    const t = setup();
    const { run, done } = t.service.start('command');
    expect(t.service.status()).toMatchObject({ running: true, run: { id: run.id, progress: { phase: 'api' } } });
    expect(() => t.service.start('command')).toThrow(ReingestBusyError);

    t.release();
    const finished = await done;
    expect(finished.error).toBeNull();
    expect(finished.outcome).toMatchObject({
      stats,
      diff: { added: ['new'], removed: ['old'] },
      savedFunctionIndex: true
    });
    expect(t.reloads()).toBe(1);
    expect(t.store.get(REINGEST_LAST_RUN_KEY)).toBe('1000');
    expect(t.published.map(([channel]) => channel)).toEqual([REINGEST_DONE_CHANNEL]);
    expect(t.service.status()).toMatchObject({ running: false, run: { id: run.id } });
  });

  it('keeps the old data on failure and reports the error', async () => {
    const t = setup({ fail: true });
    const { done } = t.service.start('command');
    t.release();
    expect((await done).error).toBe('wiki down');
    expect(t.reloads()).toBe(0);
    expect(t.published).toEqual([]);
    expect(t.store.has(REINGEST_LAST_RUN_KEY)).toBe(false);
  });

  it('only starts the clock when no run was recorded', async () => {
    const t = setup({ now: 5_000 });
    await t.service.checkDaily();
    expect(t.store.get(REINGEST_LAST_RUN_KEY)).toBe('5000');
    expect(t.service.status().run).toBeNull();
  });

  it('runs once a day and alerts when the daily run fails', async () => {
    const now = 10 * REINGEST_INTERVAL_MS;
    const notDue = setup({ lastRun: String(now - REINGEST_INTERVAL_MS + 1), now });
    await notDue.service.checkDaily();
    expect(notDue.service.status().run).toBeNull();

    const t = setup({ lastRun: String(now - REINGEST_INTERVAL_MS), now, fail: true });
    t.release();
    await t.service.checkDaily();
    expect(t.service.status().run).toMatchObject({ trigger: 'daily', error: 'wiki down' });
    expect(t.alerts).toHaveLength(1);
    // Backs off after a failure instead of retrying every hour.
    await t.service.checkDaily();
    expect(t.alerts).toHaveLength(1);
  });
});
