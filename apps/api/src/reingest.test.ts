import { describe, expect, it } from 'vitest';
import type { Redis } from 'ioredis';
import type { RagService } from '@application-bot/bdfd-core/ai/rag.service.js';
import { REINGEST_DONE_CHANNEL, REINGEST_LAST_RUN_KEY } from '@application-bot/bdfd-core/ai/reingest.js';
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

function setup(options: { fail?: boolean; now?: number } = {}) {
  const store = new Map<string, string>();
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

  it('alerts when the daily run fails', async () => {
    const t = setup({ fail: true });
    t.release();
    await t.service.runDaily();
    expect(t.service.status().run).toMatchObject({ trigger: 'daily', error: 'wiki down' });
    expect(t.alerts.map((a) => a.key)).toEqual(['reingest-failed']);
  });

  it('skips the daily run while another run is going', async () => {
    const t = setup();
    const { run, done } = t.service.start('command');
    await t.service.runDaily();
    expect(t.service.status().run?.id).toBe(run.id);
    t.release();
    await done;
  });

  it('schedules the daily run at midnight in the given time zone', () => {
    const job = setup().service.startSchedule('0 0 * * *', 'Asia/Jerusalem');
    try {
      const next = job.nextRun()!;
      const local = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Jerusalem',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23'
      }).format(next);
      expect(local).toBe('00:00');
    } finally {
      job.stop();
    }
  });
});
