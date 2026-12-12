/**
 * Runs the re-ingest (wiki, BDFD API and guide channels into Chroma) inside the API, so the API
 * reloads its own caches. Started daily and by the bot's `/reingest` (`routes/internal.ts`).
 * After a successful run it publishes on `REINGEST_DONE_CHANNEL`, and the bot reloads too.
 * One run at a time (run a single API instance).
 */
import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import { diffFunctionIndex, saveBdscriptFunctionIndex } from '@application-bot/bdfd-core/ai/bdscript-function-index.js';
import { runIngest as defaultRunIngest } from '@application-bot/bdfd-core/ai/ingest-runner.js';
import type { RagService } from '@application-bot/bdfd-core/ai/rag.service.js';
import {
  isReingestDue,
  parseLastRun,
  REINGEST_DONE_CHANNEL,
  REINGEST_INTERVAL_MS,
  REINGEST_LAST_RUN_KEY,
  type ReingestRun,
  type ReingestStatus,
  type ReingestTrigger
} from '@application-bot/bdfd-core/ai/reingest.js';
import type { Alert } from './alerts.js';

/** How often to check whether the daily run is due (the last run time is kept in Redis). */
const CHECK_INTERVAL_MS = 60 * 60 * 1000;
/** After a failed daily run, wait this long before trying again. */
const RETRY_AFTER_FAILURE_MS = 6 * 60 * 60 * 1000;

export class ReingestBusyError extends Error {
  constructor(readonly run: ReingestRun) {
    super('A re-ingest is already running');
  }
}

export interface ReingestDeps {
  rag: RagService;
  redis: Redis;
  alert: (alert: Alert) => Promise<void>;
  /** Where `json/` lives (defaults to the working directory). */
  dataDir?: string;
  runIngest?: typeof defaultRunIngest;
  saveFunctionIndex?: typeof saveBdscriptFunctionIndex;
  now?: () => number;
}

export class ReingestService {
  private current: ReingestRun | null = null;
  private last: ReingestRun | null = null;
  private lastFailure = Number.NEGATIVE_INFINITY;

  constructor(private readonly deps: ReingestDeps) {}

  status(): ReingestStatus {
    return { running: this.current !== null, run: this.current ?? this.last };
  }

  /**
   * Start a run in the background and return it. Throws `ReingestBusyError` while one is running.
   * `done` settles when it finishes (never rejects; the error is in the run).
   */
  start(trigger: ReingestTrigger): { run: ReingestRun; done: Promise<ReingestRun> } {
    if (this.current) throw new ReingestBusyError(this.current);
    const rag = this.deps.rag;
    const chroma = rag.chromaClient;
    const openai = rag.openaiClient;
    if (!chroma) throw new Error('The AI service has not started (no Chroma client).');
    if (!openai) throw new Error('OPENROUTER_API_KEY is not set; embeddings cannot be built.');

    const now = this.deps.now ?? Date.now;
    const run: ReingestRun = {
      id: randomUUID(),
      trigger,
      startedAt: now(),
      finishedAt: null,
      progress: null,
      outcome: null,
      error: null
    };
    this.current = run;
    console.log(`[bdfd-ai] Re-ingest started (${trigger})`);

    const done = (async () => {
      try {
        const before = rag.bdscriptFunctionIndex;
        const { functionIndex, stats } = await (this.deps.runIngest ?? defaultRunIngest)({
          chroma,
          openai,
          onProgress: (progress) => {
            run.progress = progress;
          }
        });
        const savedFunctionIndex = await (this.deps.saveFunctionIndex ?? saveBdscriptFunctionIndex)(
          functionIndex,
          this.deps.dataDir
        );
        const reload = await rag.reload(functionIndex);
        const finishedAt = now();
        run.outcome = {
          stats,
          diff: diffFunctionIndex(before, functionIndex),
          reload,
          savedFunctionIndex,
          durationMs: finishedAt - run.startedAt
        };
        run.finishedAt = finishedAt;
        await this.deps.redis.set(REINGEST_LAST_RUN_KEY, String(finishedAt));
        await this.deps.redis.publish(REINGEST_DONE_CHANNEL, JSON.stringify(run.outcome));
        console.log(
          `[bdfd-ai] Re-ingest finished in ${Math.round(run.outcome.durationMs / 1000)}s (${stats.totalChunks} chunks)`
        );
      } catch (err) {
        run.error = err instanceof Error ? err.message : String(err);
        run.finishedAt = now();
        console.error(`[bdfd-ai] Re-ingest (${trigger}) failed:`, err);
      } finally {
        this.current = null;
        this.last = run;
      }
      return run;
    })();
    return { run, done };
  }

  /** Daily run: due once the last successful run is a day old. */
  async checkDaily(): Promise<void> {
    const now = (this.deps.now ?? Date.now)();
    if (this.current || now - this.lastFailure < RETRY_AFTER_FAILURE_MS) return;
    const lastRun = parseLastRun(await this.deps.redis.get(REINGEST_LAST_RUN_KEY));
    if (lastRun === null) {
      // No record yet: start the clock rather than ingesting on startup (`/reingest` builds the data).
      await this.deps.redis.set(REINGEST_LAST_RUN_KEY, String(now));
      return;
    }
    if (!isReingestDue(lastRun, now, REINGEST_INTERVAL_MS)) return;

    const run = await this.start('daily').done;
    if (run.error) {
      this.lastFailure = (this.deps.now ?? Date.now)();
      await this.deps.alert({
        key: 'reingest-failed',
        title: 'BDFD AI: daily re-ingest failed',
        message: `${run.error.slice(0, 500)}\nThe site and the bot keep the previous data. Retrying in 6 h.`,
        priority: 'high'
      });
    }
  }

  startSchedule(): void {
    const check = () =>
      this.checkDaily().catch((err: unknown) => console.error('[bdfd-ai] Daily re-ingest check failed:', err));
    // First check a minute after start, once the RAG service has connected.
    setTimeout(check, 60_000).unref();
    setInterval(check, CHECK_INTERVAL_MS).unref();
  }
}
