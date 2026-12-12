/**
 * Re-ingest shared by the web API (which runs it: daily, and on request from the bot's `/reingest`)
 * and the bot (which starts it over HTTP, shows the progress and reloads its caches when the API
 * announces a finished run on Redis).
 */
import type { FunctionIndexDiff } from './bdscript-function-index.js';
import type { IngestProgress, IngestStats } from './ingest-runner.js';
import type { RagReloadResult } from './rag.service.js';

/** Redis key holding the epoch ms of the last successful re-ingest. */
export const REINGEST_LAST_RUN_KEY = 'bdfd-ai:reingest:last';
/** Redis channel the API publishes on after a successful re-ingest (payload: `ReingestOutcome` JSON). */
export const REINGEST_DONE_CHANNEL = 'bdfd-ai:reingest:done';
export const REINGEST_INTERVAL_MS = 24 * 60 * 60 * 1000;

export type ReingestTrigger = 'command' | 'daily';

export interface ReingestOutcome {
  stats: IngestStats;
  diff: FunctionIndexDiff;
  /** The API's caches after the run. */
  reload: RagReloadResult;
  /** False when `json/bdscript-functions.json` couldn't be written (the in-memory index is still updated). */
  savedFunctionIndex: boolean;
  durationMs: number;
}

/** A run in progress, or the last finished one (since the API started). */
export interface ReingestRun {
  id: string;
  trigger: ReingestTrigger;
  startedAt: number;
  finishedAt: number | null;
  progress: IngestProgress | null;
  outcome: ReingestOutcome | null;
  error: string | null;
}

/** Body of `GET /api/internal/reingest`: the run in progress, else the last finished one. */
export interface ReingestStatus {
  running: boolean;
  run: ReingestRun | null;
}

/** Due once the last successful run is at least `intervalMs` old. Unknown last run = not due. */
export function isReingestDue(lastRunMs: number | null, nowMs: number, intervalMs = REINGEST_INTERVAL_MS): boolean {
  return lastRunMs !== null && nowMs - lastRunMs >= intervalMs;
}

export function parseLastRun(raw: string | null): number | null {
  if (raw === null) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** One-line status for progress updates. */
export function formatIngestProgress(progress: IngestProgress): string {
  switch (progress.phase) {
    case 'wiki':
      return `Fetching wiki pages… ${progress.done} / ${progress.total}`;
    case 'api':
      return 'Fetching the BDFD API function and callback lists…';
    case 'discord':
      return `Fetching messages from ${progress.channels} Discord channel${progress.channels === 1 ? '' : 's'}…`;
    case 'embed':
      return `Embedding chunks… ${progress.done.toLocaleString('en-US')} / ${progress.total.toLocaleString('en-US')}`;
    case 'swap':
      return 'Swapping in the new collection…';
  }
}
