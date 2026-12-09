/**
 * Re-ingest everything into Chroma and refresh the bot's in-memory caches without a restart.
 * Used by the owner `/reingest` command and the weekly re-ingest (`listeners/weekly-reingest.ts`).
 * Only one run at a time per process.
 */
import { container } from '@sapphire/framework';
import {
  diffFunctionIndex,
  saveBdscriptFunctionIndex,
  type FunctionIndexDiff
} from '@application-bot/bdfd-core/ai/bdscript-function-index.js';
import { runIngest, type IngestProgress, type IngestStats } from '@application-bot/bdfd-core/ai/ingest-runner.js';
import type { RagReloadResult } from '@application-bot/bdfd-core/ai/rag.service.js';

/** Redis key holding the epoch ms of the last successful re-ingest. */
export const REINGEST_LAST_RUN_KEY = 'bdfd-ai:reingest:last';
export const REINGEST_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;

export type ReingestTrigger = 'command' | 'weekly';

export interface ReingestOutcome {
  stats: IngestStats;
  diff: FunctionIndexDiff;
  reload: RagReloadResult;
  /** False when `json/bdscript-functions.json` couldn't be written (the in-memory index is still updated). */
  savedFunctionIndex: boolean;
  durationMs: number;
}

export class ReingestBusyError extends Error {
  constructor(
    public readonly startedAt: number,
    public readonly trigger: ReingestTrigger
  ) {
    super('A re-ingest is already running');
  }
}

let running: { startedAt: number; trigger: ReingestTrigger } | null = null;

/** The run in progress, if any. */
export function currentReingest(): { startedAt: number; trigger: ReingestTrigger } | null {
  return running;
}

/** Weekly schedule: due once the last successful run is at least `intervalMs` old. Unknown last run = not due. */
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

export async function getLastReingest(): Promise<number | null> {
  return parseLastRun(await container.redis.get(REINGEST_LAST_RUN_KEY));
}

export async function setLastReingest(ms: number): Promise<void> {
  await container.redis.set(REINGEST_LAST_RUN_KEY, String(ms));
}

/**
 * Run a full ingest into a staging collection, promote it, save the function list and reload
 * `container.rag`. Throws `ReingestBusyError` if a run is already in progress.
 */
export async function reingest(
  trigger: ReingestTrigger,
  onProgress?: (progress: IngestProgress) => void
): Promise<ReingestOutcome> {
  if (running) throw new ReingestBusyError(running.startedAt, running.trigger);

  const rag = container.rag;
  const chroma = rag.chromaClient;
  const openai = rag.openaiClient;
  if (!chroma) throw new Error('The AI service has not started (no Chroma client).');
  if (!openai) throw new Error('OPENROUTER_API_KEY is not set; embeddings cannot be built.');

  const startedAt = Date.now();
  running = { startedAt, trigger };
  try {
    console.log(`[bdfd-ai] Re-ingest started (${trigger})`);
    const before = rag.bdscriptFunctionIndex;
    const { functionIndex, stats } = await runIngest({ chroma, openai, onProgress });
    const savedFunctionIndex = await saveBdscriptFunctionIndex(functionIndex);
    const reload = await rag.reload(functionIndex);
    await setLastReingest(Date.now());

    const durationMs = Date.now() - startedAt;
    console.log(`[bdfd-ai] Re-ingest finished in ${Math.round(durationMs / 1000)}s (${stats.totalChunks} chunks)`);
    return { stats, diff: diffFunctionIndex(before, functionIndex), reload, savedFunctionIndex, durationMs };
  } finally {
    running = null;
  }
}
