/**
 * Wiki + BDFD API + Discord channel ingest into Chroma. Shared by the `/reingest` owner command,
 * the weekly re-ingest and the standalone `src/scripts/ingest-wiki.ts` script.
 *
 * Everything is embedded into a fresh staging collection first. Only when that succeeds is the
 * live collection deleted and the staging one renamed over it (renaming keeps its id), so a failed
 * run leaves the live data untouched and readers never see a half-built collection.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type OpenAI from 'openai';
import type { ChromaClient } from 'chromadb';
import { ingestDiscordChannels } from './discord-ingest.js';
import {
  bdfdApiCallbacksToChunks,
  bdfdApiFunctionsToChunks,
  fetchBdfdCallbackList,
  fetchBdfdFunctionList,
  registerBdscriptCallbacksFromApi,
  registerBdscriptFunctionsFromApi,
  type WikiPageResolver
} from './bdfd-api.js';
import { registerBdscriptFunctionsFromMarkdown, type BdscriptFunctionIndex } from './bdscript-function-index.js';
import { isWikiPathIncluded, parseSummaryPaths } from './wiki-ingest.js';
import { normalizeWikiMarkdownForRag } from './wiki-markdown.js';
import { chunkMarkdown, type WikiChunk } from './wiki-chunking.js';

export const WIKI_COLLECTION = 'bdfd-wiki';
const STAGING_PREFIX = `${WIKI_COLLECTION}-staging-`;
const WIKI_REPO = 'NilPointer-Software/bdfd-wiki';
/** Deploys to the nightly wiki — see `WIKI_BASE_URL`. */
const WIKI_BRANCH = 'dev';
const EMBEDDING_MODEL = 'text-embedding-3-small';
const UPSERT_BATCH = 32;
const USER_AGENT = 'BDFD-Support-Bot-Ingest';

export interface IngestConfig {
  guild?: string;
  channels?: Record<string, string>;
}

export interface IngestStats {
  wikiPages: number;
  wikiChunks: number;
  functionChunks: number;
  callbackChunks: number;
  discordChunks: number;
  totalChunks: number;
  functionCount: number;
}

export interface IngestResult {
  functionIndex: BdscriptFunctionIndex;
  stats: IngestStats;
}

export type IngestProgress =
  | { phase: 'wiki'; done: number; total: number }
  | { phase: 'api' }
  | { phase: 'discord'; channels: number }
  | { phase: 'embed'; done: number; total: number }
  | { phase: 'swap' };

export interface IngestOptions {
  chroma: ChromaClient;
  openai: OpenAI;
  /** Defaults to reading `config.json` from the working directory. */
  config?: IngestConfig | null;
  onProgress?: (progress: IngestProgress) => void;
  log?: (message: string) => void;
  now?: () => Date;
}

/** Name for a new staging collection, e.g. `bdfd-wiki-staging-20261203T191836Z`. */
export function stagingCollectionName(date: Date): string {
  return `${STAGING_PREFIX}${date.toISOString().replace(/[-:]|\.\d+/g, '')}`;
}

export function isStagingCollectionName(name: string): boolean {
  return name.startsWith(STAGING_PREFIX);
}

/** Minimal Chroma client surface the swap needs (kept small so tests can fake it). */
export interface CollectionAdmin {
  listCollections(): Promise<{ name: string }[]>;
  deleteCollection(args: { name: string }): Promise<void>;
}

/** Delete staging collections left behind by a crashed or failed run. Returns how many were removed. */
export async function deleteStaleStagingCollections(chroma: CollectionAdmin, keep?: string): Promise<number> {
  const collections = await chroma.listCollections();
  let removed = 0;
  for (const { name } of collections) {
    if (!isStagingCollectionName(name) || name === keep) continue;
    await chroma.deleteCollection({ name });
    removed++;
  }
  return removed;
}

/**
 * Replace the live collection with the fully built staging one: delete live, then rename staging
 * to the live name. Readers holding the old handle must re-fetch it (`RagService.reload`).
 */
export async function promoteStagingCollection(
  chroma: CollectionAdmin,
  staging: { modify(args: { name: string }): Promise<void> },
  liveName = WIKI_COLLECTION
): Promise<void> {
  const existing = await chroma.listCollections();
  if (existing.some((c) => c.name === liveName)) {
    await chroma.deleteCollection({ name: liveName });
  }
  await staging.modify({ name: liveName });
}

async function fetchMarkdown(path: string): Promise<string> {
  const url = `https://raw.githubusercontent.com/${WIKI_REPO}/${WIKI_BRANCH}/${path}`;
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok) throw new Error(`Failed to fetch ${path}: ${res.status}`);
  return res.text();
}

async function listMarkdownPaths(): Promise<string[]> {
  const res = await fetch(`https://api.github.com/repos/${WIKI_REPO}/git/trees/${WIKI_BRANCH}?recursive=1`, {
    headers: { 'User-Agent': USER_AGENT }
  });
  if (!res.ok) throw new Error(`GitHub tree fetch failed: ${res.status}`);

  const data = (await res.json()) as { tree: { path: string; type: string }[] };
  // Only pages linked from SUMMARY.md are built into the live wiki — anything else would be
  // linked to a URL that 404s.
  const published = new Set(parseSummaryPaths(await fetchMarkdown('src/SUMMARY.md')));
  return data.tree
    .filter((t) => t.type === 'blob' && published.has(t.path) && isWikiPathIncluded(t.path))
    .map((t) => t.path);
}

async function embedBatch(openai: OpenAI, texts: string[]): Promise<number[][]> {
  const res = await openai.embeddings.create({ model: EMBEDDING_MODEL, input: texts });
  return res.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
}

async function loadConfigJson(): Promise<IngestConfig | null> {
  try {
    const raw = await readFile(join(process.cwd(), 'config.json'), 'utf8');
    const parsed = JSON.parse(raw) as IngestConfig;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/** Discord channels to ingest: `BDFD_INGEST_CHANNEL_IDS` plus the `config.json` channel keys. */
export function resolveIngestChannelIds(env: NodeJS.ProcessEnv, config: IngestConfig | null): string[] {
  const envChannelIds = (env.BDFD_INGEST_CHANNEL_IDS ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  const configChannelIds = (env.BDFD_INGEST_CHANNEL_KEYS ?? 'tips,variable_guides,limiter_guides,faq')
    .split(',')
    .map((key) => key.trim())
    .filter(Boolean)
    .map((key) => config?.channels?.[key])
    .filter((id): id is string => typeof id === 'string' && id.length > 0);
  return [...new Set([...envChannelIds, ...configChannelIds])];
}

async function collectDiscordChunks(
  config: IngestConfig | null,
  log: (message: string) => void,
  onProgress?: (progress: IngestProgress) => void
): Promise<WikiChunk[]> {
  const channelIds = resolveIngestChannelIds(process.env, config);
  const token = process.env.BDFD_INGEST_BOT_TOKEN ?? process.env.BOT_TOKEN;
  if (!channelIds.length) {
    log('No BDFD_INGEST_CHANNEL_IDS set; skipping Discord channel ingestion.');
    return [];
  }
  if (!token) {
    log('Discord channels configured but no bot token (BDFD_INGEST_BOT_TOKEN or BOT_TOKEN); skipping them.');
    return [];
  }

  const rawMax = Number(process.env.BDFD_INGEST_MAX_MESSAGES_PER_CHANNEL ?? '');
  onProgress?.({ phase: 'discord', channels: channelIds.length });
  log(`Fetching Discord channel content from ${channelIds.length} configured channel(s)...`);
  const chunks = await ingestDiscordChannels({
    token,
    channelIds,
    guildId: process.env.BDFD_INGEST_GUILD_ID ?? config?.guild,
    maxMessagesPerChannel: Number.isFinite(rawMax) && rawMax > 0 ? rawMax : undefined
  });
  log(`Added ${chunks.length} Discord message chunks`);
  return chunks;
}

/**
 * Fetch every source, embed it into a staging collection and promote that to the live
 * collection. Returns the freshly built function index; the caller persists it and reloads caches.
 */
export async function runIngest(options: IngestOptions): Promise<IngestResult> {
  const { chroma, openai, onProgress } = options;
  const log = options.log ?? ((message: string) => console.log(`[bdfd-ai] ${message}`));
  const now = options.now ?? (() => new Date());
  const config = options.config === undefined ? await loadConfigJson() : options.config;

  log(`Listing published wiki pages on ${WIKI_BRANCH} (BDScript/docs only; src/javascript/ excluded)...`);
  const paths = await listMarkdownPaths();
  log(`Found ${paths.length} markdown files`);

  const allChunks: WikiChunk[] = [];
  const functionIndex: BdscriptFunctionIndex = new Map();
  for (const [i, path] of paths.entries()) {
    const raw = await fetchMarkdown(path);
    registerBdscriptFunctionsFromMarkdown(path, raw, functionIndex);
    allChunks.push(...chunkMarkdown(path, normalizeWikiMarkdownForRag(raw)));
    onProgress?.({ phase: 'wiki', done: i + 1, total: paths.length });
  }
  const wikiChunks = allChunks.length;
  log(`Prepared ${wikiChunks} wiki chunks`);

  // Names registered from a published wiki page carry its `src/` path; API-only names have none.
  const wikiPageFor: WikiPageResolver = (name) => {
    const file = functionIndex.get(name)?.file;
    return file?.startsWith('src/') ? file : undefined;
  };

  onProgress?.({ phase: 'api' });
  const apiFunctions = await fetchBdfdFunctionList();
  const apiAdded = registerBdscriptFunctionsFromApi(apiFunctions, functionIndex);
  const functionChunks = bdfdApiFunctionsToChunks(apiFunctions, wikiPageFor);
  allChunks.push(...functionChunks);
  log(`Added ${functionChunks.length} function API chunks (${apiAdded} new names in function index)`);

  const apiCallbacks = await fetchBdfdCallbackList();
  const callbackAdded = registerBdscriptCallbacksFromApi(apiCallbacks, functionIndex);
  const callbackChunks = bdfdApiCallbacksToChunks(apiCallbacks, wikiPageFor);
  allChunks.push(...callbackChunks);
  log(`Added ${callbackChunks.length} callback API chunks (${callbackAdded} new names in function index)`);

  const discordChunks = await collectDiscordChunks(config, log, onProgress);
  allChunks.push(...discordChunks);
  log(`Prepared ${allChunks.length} total chunks`);

  await deleteStaleStagingCollections(chroma).catch((err) =>
    log(`Could not delete old staging collections: ${String(err)}`)
  );

  const stagingName = stagingCollectionName(now());
  // Explicit `null` (not `undefined`) skips chromadb's attempt to lazily resolve a default
  // embedding function from the optional @chroma-core/default-embed package (not installed) —
  // we always supply our own precomputed embeddings on upsert, so it's never needed.
  const staging = await chroma.createCollection({ name: stagingName, embeddingFunction: null });
  try {
    for (let i = 0; i < allChunks.length; i += UPSERT_BATCH) {
      const batch = allChunks.slice(i, i + UPSERT_BATCH);
      const embeddings = await embedBatch(
        openai,
        batch.map((c) => c.document)
      );
      await staging.upsert({
        ids: batch.map((c) => c.id),
        documents: batch.map((c) => c.document),
        metadatas: batch.map((c) => c.metadata),
        embeddings
      });
      const done = Math.min(i + UPSERT_BATCH, allChunks.length);
      onProgress?.({ phase: 'embed', done, total: allChunks.length });
    }
  } catch (err) {
    // Nothing live was touched yet: drop the half-built staging collection.
    await chroma.deleteCollection({ name: stagingName }).catch(() => undefined);
    throw err;
  }
  log(`Embedded ${allChunks.length} chunks into ${stagingName}`);

  // Not wrapped in the cleanup above: if the rename fails after the live collection was deleted,
  // the staging collection holds the only copy of the data and must be kept.
  onProgress?.({ phase: 'swap' });
  await promoteStagingCollection(chroma, staging);
  log(`Promoted ${stagingName} to "${WIKI_COLLECTION}"`);

  return {
    functionIndex,
    stats: {
      wikiPages: paths.length,
      wikiChunks,
      functionChunks: functionChunks.length,
      callbackChunks: callbackChunks.length,
      discordChunks: discordChunks.length,
      totalChunks: allChunks.length,
      functionCount: functionIndex.size
    }
  };
}
