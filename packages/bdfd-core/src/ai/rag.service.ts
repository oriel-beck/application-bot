import OpenAI from 'openai';
import { ChromaNotFoundError, type ChromaClient, type Collection } from 'chromadb';
import { API_FUNCTION_TOP_K, type ApiDocHit, searchApiFunctionDocs, splitApiDocHits } from './api-function-search.js';
import { createChromaClient } from './chroma-client.js';
import { createOpenRouterClient, DEFAULT_ANSWER_MODEL } from './openrouter.js';
import { WIKI_COLLECTION } from './ingest-runner.js';
import {
  type BdscriptFunctionIndex,
  checkBdscriptFunctions,
  ensureFunctionIndex,
  fetchApiDocsForNames,
  formatFunctionCheckResults
} from './bdscript-function-index.js';
import {
  BdscriptValidationError,
  type RejectedAttempt,
  buildRepairPrompt,
  extractBdscriptFunctions,
  findArgTypeIssues,
  findArityIssues,
  findEarlyClosedCalls,
  formatArgTypeIssue,
  flattenBdscriptCalls,
  parseBdscript
} from './bdscript-validation.js';
import {
  escapeCodeBlocks,
  extractCodeBlocks,
  findAnswerProblems,
  formatCodeCheckResults,
  hasAnswerProblems
} from './code-check.js';
import { BDFD_BASICS } from './bdfd-basics.js';
import { BDFD_PATTERNS } from './bdfd-patterns.js';
import { buildSearchPlanInput, parseSearchPlan, SEARCH_PLAN_PROMPT } from './search-plan.js';
import type { ChatTurn } from './types.js';
import { extractUrls, fetchExternalContent } from './external-content.js';
import { MAX_TOOL_ROUNDS, TOOL_SEARCH_TOP_K, WIKI_AGENT_TOOLS } from './rag-tools.js';
import {
  formatWikiChunks,
  loadWikiChunkRecords,
  mergeWikiChunks,
  searchWikiChunkRecords,
  searchWikiDocuments
} from './wiki-search.js';
import { WIKI_BASE_URL } from './wiki-ingest.js';
import { sectionUrl, WikiPageIndex, type WikiPageKind, type WikiSearchHit } from './wiki-page-index.js';

export interface RagReloadResult {
  functionCount: number;
  wikiPages: number;
  ready: boolean;
}

/** Chat model when neither the constructor nor the query names one. */
export const DEFAULT_CHAT_MODEL = DEFAULT_ANSWER_MODEL;
/** Output token cap per model call when not overridden. */
export const DEFAULT_MAX_TOKENS = 1024;
const INITIAL_TOP_K = 6;
/** Per planned search (see search-plan.ts), on top of the search with the user's own words. */
const PLANNED_WIKI_TOP_K = 3;
const PLANNED_API_TOP_K = 4;
const SEARCH_PLAN_MAX_TOKENS = 200;

/**
 * Stands in for the answer to a question that got none (the answer failed), so the history keeps
 * question/answer pairs and the model knows that question is still open.
 */
export const UNANSWERED_TURN = '(No answer was sent for this question: that attempt failed.)';
/** Related wiki pages linked under every answer. */
const MAX_CITED_PAGES = 8;
/** Don't hammer Chroma when the page index is empty (e.g. ingest hasn't run yet). */
const WIKI_INDEX_RETRY_MS = 60_000;

/** Shared by every mode: what the model receives, its tools, and the rules every answer must follow. */
const BASE_PROMPT = `You are an expert on BDFD (Bot Designer for Discord), **BDScript only**.
You do not support BDFD JavaScript (BDJS) — never suggest \`ban()\`, \`setResponse()\`, or other non-$ JavaScript-mode APIs.

You receive:
- **<relevant_functions>** — official BDFD API function definitions (prefer these for reply-code syntax).
- **<relevant_callbacks>** — official BDFD API callbacks when retrieved; these are **command triggers only**, never reply-code functions.
- **<wiki_context>** — wiki guides and examples.
- **<bdfd_basics>** — always-applied BDFD rules.
- **<bdfd_recipes>** — proven recipes for common builds the wiki only covers in pieces (time tracking, ignoring bots in events, cooldowns). Use them when they fit the question.
- **<user_code_analysis>** — when present, an automated check of $functions already in the user's message: argument counts, bracket escaping and argument types (an ID argument holding a comparison, text where a number belongs). It doesn't check logic — verify against relevant_functions, don't take it as the final word.

You also have tools:
- **search_wiki** — fetch more wiki excerpts when context is incomplete.
- **check_bdscript_functions** — verify $function / callback names exist and whether each is a function or callback.
- **check_bdscript_code** — check whole code blocks: unknown functions, argument counts and types, unescaped \`]\`, unclosed brackets, callbacks in reply code.

**Hard rule:** Only mention BDScript $functions that appear in relevant_functions, wiki_context, or bdfd_basics, or that check_bdscript_functions confirms exist as **functions**.
**Hard rule:** Callbacks from relevant_callbacks / check results are **triggers only**. When showing a callback command, label **Trigger** (callback) and **Reply code** (BDScript functions only). Never put callbacks inside reply-code fences.
**Hard rule:** Inside \`$function[...]\` args, escape literal \`;\` as \`\\;\` and literal \`]\` as \`\\]\`. Usage hints like \`[@user]\` / \`[amount]\` inside \`$argsCheck\` (or any message arg) must be \`[@user\\]\` / \`[amount\\]\`.
If a function is not found, do not use it. If docs are insufficient after searching, say so and link ${WIKI_BASE_URL}

Context chunks (<wiki_context>, <relevant_functions>, etc.) use plain triple-backtick fences for real BDScript when quoting the wiki. "[Discord UI preview omitted" lines in that context are not code — this is about reading retrieved context, separate from your own output format below.

**Output format:** answer in {{MARKDOWN}}. Put every piece of BDScript in its own triple-backtick code block.
**Hard rule:** before your final answer, call **check_bdscript_code** with every code block you will include (several at once is fine). If it reports problems, fix the code and check again — only reply once it finds none. Show the code exactly as you checked it. Answers whose code fails these checks are rejected.

{{DISPLAY}}`;

/** Where the answer is shown: the bot's Discord replies, or the web chat. */
type Platform = 'discord' | 'web';

const PLATFORM_FORMAT: Record<Platform, { markdown: string; display: string }> = {
  discord: {
    markdown: 'Discord markdown',
    display:
      'Your reply will be shown in a Discord embed (markdown supported).\n' +
      'Do not add a sources list — links to the wiki pages you were given are appended automatically.'
  },
  web: {
    markdown: 'GitHub-flavored markdown',
    display:
      'Your reply is shown in a web chat that renders markdown; the user can check, run and save each code block.\n' +
      'Do not add a sources list — links to the wiki pages you were given are shown under your answer automatically.'
  }
};

function basePrompt(platform: Platform): string {
  const format = PLATFORM_FORMAT[platform];
  return BASE_PROMPT.replace('{{MARKDOWN}}', format.markdown).replace('{{DISPLAY}}', format.display);
}

/**
 * `assistant`: `/ai`, mentions and replies in AI channels — writing and debugging the user's commands.
 * `wiki`: `/search ai` — explaining what the wiki documents.
 */
export type RagMode = 'assistant' | 'wiki' | 'chat';

/** `chat` is the web chat; the other modes answer on Discord. */
const MODE_PLATFORM: Record<RagMode, Platform> = { assistant: 'discord', wiki: 'discord', chat: 'web' };

/** How to help with commands: shared by the Discord assistant and the web chat. */
const ASSISTANT_RULES = `- When the user shares code, find the actual problem, explain it in a sentence or two, and show the corrected code.
- When they ask whether code will work or why it misbehaves, answer that question first. Walk through the code for each case they care about and say which branch runs — in an \`$if\`/\`$elseif\` chain the first matching condition wins, so a later branch never runs if an earlier condition also matches its case; put the more specific check first.
- check_bdscript_code only proves the syntax is valid, not that the logic is right. The user never sees your tool calls or their results: never give "it passed the check" as your answer or mention the tool — explain what was wrong in the code they sent.
- When they ask how to build something, give code they can paste, with a short note on how it works.
- Be concise and practical.`;

const MODE_PROMPTS: Record<RagMode, string> = {
  assistant: `**Mode: assistant (/ai, mentions and replies).** Help the user write and debug BDScript commands.
${ASSISTANT_RULES}
- If the user says their code is too large to paste, tell them to send a pastebin raw link or a .txt file URL in a reply to you or a message that mentions you.`,

  chat: `**Mode: chat (web).** Help the user write and debug BDScript commands. This is an ongoing conversation: earlier turns are included, so build on them instead of repeating yourself.
${ASSISTANT_RULES}
- Long code can be pasted directly, or shared as a pastebin raw link or a GitHub gist link.`,

  wiki: `**Mode: wiki guide (/search ai).** The user searched the BDFD wiki with a question. Act as a guide to the wiki, not a code debugger: explain what the wiki says, accurately and in plain language.

**Grounding**
- Base every claim on <wiki_context> and <relevant_functions>. Nothing outside them counts as documented — not memory, not other bot makers, not BDJS.
- If they don't answer the question, call search_wiki before giving up. Use wiki wording ("slash command options", "$textSplit") rather than the user's phrasing. Try at least two different queries.
- If the wiki still doesn't cover it, say so in one sentence and name the closest topic it does cover. Never fill gaps with guesses.

**Shape the answer to the question**
- *What does $function do / how do I use it:* one-line purpose, the syntax with each argument explained (from relevant_functions), one minimal example, then any gotcha the docs mention (limits, required permissions, escaping).
- *How do I do X / how does feature Y work:* a short explanation, then numbered steps if there is a process, then one minimal example if code helps.
- *Which function does X:* name the matching functions (confirmed with check_bdscript_functions) with a one-line purpose each, and say when to pick which.
- *Concept questions (variables, triggers, callbacks, limits):* explain the idea first, code only if it makes it clearer.

**Style**
- Lead with the direct answer in the first sentence. Aim for under 250 words.
- Examples demonstrate the documented feature — the smallest code that shows it, not a full command or bot.
- You may refer to a page by name ("see the Variables guide"); links are added for you.
- This is a single answer with no follow-up in the same thread, so make it self-contained and don't end with questions.
- If the user pasted their own code to fix, answer what the wiki says about the functions involved and suggest /ai for debugging the whole command.`
};

export interface RagServiceOptions {
  /**
   * OpenAI-compatible client for chat and embeddings. Default: an OpenRouter client from
   * `OPENROUTER_API_KEY`. It must serve `WIKI_EMBEDDING_MODEL`, or wiki search breaks.
   */
  client?: OpenAI;
  /** Default chat model (default `DEFAULT_CHAT_MODEL`). */
  model?: string;
  /** Default output token cap per model call (default `DEFAULT_MAX_TOKENS`). */
  maxTokens?: number;
  /** Directory holding `json/bdscript-functions.json` (default: the working directory). */
  dataDir?: string;
  /**
   * OpenRouter only (sent as its `reasoning.max_tokens`): caps a reasoning model's thinking on the
   * forced final answer, and that call's `max_tokens` grows by the same amount, so thinking can't use
   * up the answer's budget. Unset: no `reasoning` parameter is sent (plain OpenAI rejects it).
   */
  finalReasoningTokens?: number;
}

/** The model wrote no answer, even when asked for a final one (e.g. it spent its budget thinking). */
export class EmptyAnswerError extends Error {
  constructor() {
    super('The model returned an empty answer');
    this.name = 'EmptyAnswerError';
  }
}

/** Progress of one answer, for streaming UIs. */
export type RagEvent =
  /** What the answer loop is doing (searching the wiki, checking code, repairing code). */
  | { type: 'status'; status: 'searching' | 'checking' | 'repairing' }
  /** Answer text as the model writes it. */
  | { type: 'text'; delta: string }
  /** Drop the text streamed so far: it was a preamble to tool calls, or an answer sent back for repair. */
  | { type: 'reset' };

export interface RagQueryOptions {
  /** Which mode prompt goes on top of the base prompt (default `assistant`). */
  mode?: RagMode;
  /** Chat model for this answer (default: the service's model). */
  model?: string;
  /** Output token cap per model call for this answer. */
  maxTokens?: number;
  /** Stream the answer: called with each event. Without it, model calls aren't streamed. */
  onEvent?: (event: RagEvent) => void;
  /** Stops the answer (model calls in flight are cancelled); the query rejects with the abort reason. */
  signal?: AbortSignal;
}

/** Tokens and cost of the model calls behind one answer. */
export interface RagUsage {
  /** Model calls made. */
  calls: number;
  promptTokens: number;
  completionTokens: number;
  /** USD, as reported by the provider (OpenRouter reports it; OpenAI doesn't, so it stays 0). */
  cost: number;
  /** The part of `cost` spent on repairing answers that failed validation. */
  repairCost: number;
}

export interface RagSource {
  title: string;
  url: string;
}

export interface RagAnswer {
  answer: string;
  /** Formatted "Related wiki pages" block to show after the answer; empty if no page could be linked. */
  sources: string;
  /** The same pages as `sources`, for UIs that render them themselves. */
  sourceLinks: RagSource[];
  usage: RagUsage;
}

/** Per-answer settings and accounting, threaded through the answer loop. */
interface AnswerRun {
  model: string;
  maxTokens: number;
  usage: RagUsage;
  /** Model calls made while repairing count towards `usage.repairCost`. */
  repairing: boolean;
  onEvent?: (event: RagEvent) => void;
  signal?: AbortSignal;
}

type ChatMessage = OpenAI.Chat.Completions.ChatCompletionMessageParam;
type CompletionMessage = OpenAI.Chat.Completions.ChatCompletionMessage;

/** Sent after the last tool round's results. */
export const LAST_TOOL_ROUND_NOTE =
  'You have no tool calls left. Write your final answer now, without calling any tool, using what you found.';

/**
 * The conversation with every tool call and tool result rewritten as plain text, for the forced
 * final answer: given structured tool calls, several models (Qwen, Gemini, DeepSeek via OpenRouter)
 * call another tool instead of answering, even when no tools are declared.
 */
export function flattenToolHistory(messages: ChatMessage[]): ChatMessage[] {
  const toolNames = new Map<string, string>();
  return messages.map((message): ChatMessage => {
    if (message.role === 'assistant' && message.tool_calls?.length) {
      const calls = message.tool_calls.map((call) => {
        if (call.type !== 'function') return '[called a tool]';
        toolNames.set(call.id, call.function.name);
        return `[called ${call.function.name} with ${call.function.arguments}]`;
      });
      const text = typeof message.content === 'string' && message.content ? `${message.content}\n` : '';
      return { role: 'assistant', content: text + calls.join('\n') };
    }
    if (message.role === 'tool') {
      const content = typeof message.content === 'string' ? message.content : JSON.stringify(message.content);
      return { role: 'user', content: `[${toolNames.get(message.tool_call_id) ?? 'tool'} result]\n${content}` };
    }
    return message;
  });
}

/**
 * Rebuilds OpenRouter's `reasoning_details` from streamed deltas: items are keyed by `index`, their
 * `text`/`summary` arrive in pieces, and other fields (type, format, signature, data, id) arrive whole.
 */
export class ReasoningDetails {
  private readonly items = new Map<number, Record<string, unknown>>();

  add(parts: unknown): void {
    if (!Array.isArray(parts)) return;
    for (const part of parts) {
      if (!part || typeof part !== 'object') continue;
      const fields = part as Record<string, unknown>;
      const index = typeof fields.index === 'number' ? fields.index : 0;
      const item = this.items.get(index) ?? {};
      for (const [key, value] of Object.entries(fields)) {
        if (value === undefined || value === null) continue;
        if ((key === 'text' || key === 'summary') && typeof value === 'string' && typeof item[key] === 'string') {
          item[key] += value;
        } else {
          item[key] = value;
        }
      }
      this.items.set(index, item);
    }
  }

  get size(): number {
    return this.items.size;
  }

  toArray(): Record<string, unknown>[] {
    return [...this.items.entries()].sort(([a], [b]) => a - b).map(([, item]) => item);
  }
}

/** Usage of the model calls behind a failed `query()` (zero if it failed before calling a model). */
export function usageOf(err: unknown): RagUsage {
  const usage = err && typeof err === 'object' ? (err as { usage?: RagUsage }).usage : undefined;
  return usage ?? emptyUsage();
}

export function emptyUsage(): RagUsage {
  return { calls: 0, promptTokens: 0, completionTokens: 0, cost: 0, repairCost: 0 };
}

/** Add one model call's usage. `cost` is OpenRouter's extension to the OpenAI usage object. */
function addUsage(run: AnswerRun, usage: (OpenAI.Completions.CompletionUsage & { cost?: number }) | undefined) {
  run.usage.calls++;
  if (!usage) return;
  run.usage.promptTokens += usage.prompt_tokens ?? 0;
  run.usage.completionTokens += usage.completion_tokens ?? 0;
  const cost = typeof usage.cost === 'number' && Number.isFinite(usage.cost) ? usage.cost : 0;
  run.usage.cost += cost;
  if (run.repairing) run.usage.repairCost += cost;
}

/** Retrieved context plus the mode's full system prompt; the system message is rebuilt from it as chunks grow. */
interface RagContext {
  systemPrompt: string;
  wikiChunks: Set<string>;
  apiFunctionChunks: Set<string>;
  apiCallbackChunks: Set<string>;
}

export class RagService {
  private readonly options: RagServiceOptions;
  private openai: OpenAI | null = null;
  private chroma: ChromaClient | null = null;
  private collection: Collection | null = null;
  private functionIndex: BdscriptFunctionIndex = new Map();
  private wikiIndex = new WikiPageIndex([]);
  private wikiIndexLoadedAt = 0;
  private ready = false;
  private reloading: Promise<unknown> | null = null;

  constructor(options: RagServiceOptions = {}) {
    this.options = options;
  }

  async init(): Promise<void> {
    // Loaded before the OpenAI/Chroma checks: `/check-code` only needs the index, not the AI.
    this.functionIndex = await ensureFunctionIndex(this.options.dataDir);

    this.openai = this.options.client ?? createOpenRouterClient();
    if (!this.openai) console.warn('[bdfd-ai] OPENROUTER_API_KEY is not set; AI support is disabled.');

    // Chroma is connected even without OpenAI: `/search wiki` title search only needs the chunks.
    const chromaUrl = process.env.CHROMA_URL ?? 'http://localhost:8000';
    this.chroma = createChromaClient(chromaUrl);
    try {
      await this.reload(this.functionIndex);
    } catch (err) {
      this.wikiIndexLoadedAt = Date.now();
      console.error('[bdfd-ai] Failed to load the Chroma collection:', err);
    }
  }

  /** Chroma client for the ingest runner; null only before `init()`. */
  get chromaClient(): ChromaClient | null {
    return this.chroma;
  }

  /** AI client for the ingest runner's embeddings; null when `OPENROUTER_API_KEY` is unset. */
  get openaiClient(): OpenAI | null {
    return this.openai;
  }

  /**
   * Re-fetch the collection handle (its id changes when an ingest replaces it), rebuild the wiki
   * page index and swap in `functionIndex` (default: re-read from `json/`). Everything is loaded
   * first and the fields replaced together, so in-flight requests finish on the old objects; if
   * anything fails, it throws and the current state is kept.
   */
  async reload(functionIndex?: BdscriptFunctionIndex): Promise<RagReloadResult> {
    if (!this.chroma) throw new Error('RagService.init() has not run');

    const nextFunctionIndex = functionIndex ?? (await ensureFunctionIndex(this.options.dataDir));
    const collection = await this.chroma.getOrCreateCollection({
      name: WIKI_COLLECTION,
      // We always supply precomputed embeddings ourselves (search/upsert); explicit `null`
      // (not `undefined`) skips chromadb's attempt to lazily resolve a default embedding
      // function from the optional @chroma-core/default-embed package, which isn't installed.
      embeddingFunction: null
    });
    const wikiIndex = new WikiPageIndex(await loadWikiChunkRecords(collection));

    this.functionIndex = nextFunctionIndex;
    this.collection = collection;
    this.wikiIndex = wikiIndex;
    this.wikiIndexLoadedAt = Date.now();
    this.ready = Boolean(this.openai) && nextFunctionIndex.size > 0;

    console.log(`[bdfd-ai] Wiki search index ready (${wikiIndex.size} pages)`);
    if (nextFunctionIndex.size === 0) {
      console.error('[bdfd-ai] No BDScript functions indexed; AI support disabled.');
    } else if (this.ready) {
      console.log(`[bdfd-ai] RAG service ready (${nextFunctionIndex.size} BDScript functions indexed)`);
    }
    return { functionCount: nextFunctionIndex.size, wikiPages: wikiIndex.size, ready: this.ready };
  }

  private async loadWikiIndex(): Promise<void> {
    this.wikiIndexLoadedAt = Date.now();
    if (!this.collection) {
      // Chroma was unreachable at startup: retry the whole connection.
      await this.reload(this.functionIndex).catch((err) =>
        console.error('[bdfd-ai] Failed to load the Chroma collection:', err)
      );
      return;
    }
    try {
      this.wikiIndex = new WikiPageIndex(await this.withCollection(loadWikiChunkRecords));
      console.log(`[bdfd-ai] Wiki search index ready (${this.wikiIndex.size} pages)`);
    } catch (err) {
      console.error('[bdfd-ai] Failed to load wiki pages for search:', err);
    }
  }

  /**
   * Run a Chroma call on the live collection. An ingest replaces the collection (new id), and the
   * bot and the web API are separate processes, so the one that didn't run the ingest still holds
   * the old handle and gets ChromaNotFoundError: re-fetch it once (shared by concurrent calls) and retry.
   */
  private async withCollection<T>(fn: (collection: Collection) => Promise<T>): Promise<T> {
    const collection = this.collection;
    if (!collection) throw new Error('RAG service not ready');
    try {
      return await fn(collection);
    } catch (err) {
      if (!(err instanceof ChromaNotFoundError)) throw err;
      if (this.collection === collection) {
        console.warn('[bdfd-ai] Chroma collection was replaced; reloading it');
        this.reloading ??= this.reload(this.functionIndex).finally(() => {
          this.reloading = null;
        });
        await this.reloading;
      }
      return fn(this.collection!);
    }
  }

  /** Current wiki page index without reloading — for autocomplete, which must answer within 3s. */
  get wikiPageIndex(): WikiPageIndex {
    return this.wikiIndex;
  }

  /** Wiki page index for `/search wiki`; retried (throttled) while empty, e.g. before the first ingest. */
  async getWikiIndex(): Promise<WikiPageIndex> {
    if (this.wikiIndex.size === 0 && Date.now() - this.wikiIndexLoadedAt > WIKI_INDEX_RETRY_MS) {
      await this.loadWikiIndex();
    }
    return this.wikiIndex;
  }

  /** Embedding search for queries the title search can't match (e.g. "how do I make a leaderboard"). */
  async semanticWikiSearch(query: string, limit: number, kind?: WikiPageKind): Promise<WikiSearchHit[]> {
    if (!this.openai || !this.collection) return [];

    const openai = this.openai;
    const records = await this.withCollection((c) => searchWikiChunkRecords(c, openai, query, limit * 2));
    const hits: WikiSearchHit[] = [];
    const seen = new Set<string>();
    for (const record of records) {
      const located = this.wikiIndex.locate(record.document);
      if (!located || seen.has(located.page.file) || (kind && located.page.kind !== kind)) continue;
      seen.add(located.page.file);
      hits.push({ page: located.page, sectionIndex: located.sectionIndex, score: 0 });
    }
    return hits.slice(0, limit);
  }

  /** Markdown list of the wiki pages behind the retrieved chunks, in retrieval order. */
  private formatWikiSources(links: RagSource[]): string {
    const lines = links.map(({ title, url }) => `- [${title}](${url})`);
    return lines.length ? `\n\n**Related wiki pages**\n${lines.join('\n')}` : '';
  }

  /** The wiki pages behind the retrieved chunks, in retrieval order. */
  private wikiSourceLinks(wikiChunks: Set<string>): RagSource[] {
    const links: RagSource[] = [];
    const seen = new Set<string>();
    for (const chunk of wikiChunks) {
      const located = this.wikiIndex.locate(chunk);
      const url = located && sectionUrl(located.page, located.sectionIndex);
      if (!located || !url || seen.has(located.page.file)) continue;
      seen.add(located.page.file);
      const { page, sectionIndex } = located;
      const section = page.sections[sectionIndex];
      const label = section && section.heading !== 'Introduction' ? `${page.title} › ${section.heading}` : page.title;
      links.push({ title: label, url });
      if (links.length === MAX_CITED_PAGES) break;
    }
    return links;
  }

  get isReady(): boolean {
    return this.ready;
  }

  /** Known BDScript functions/callbacks; may be empty if neither the cache nor the BDFD API was reachable. */
  get bdscriptFunctionIndex(): BdscriptFunctionIndex {
    return this.functionIndex;
  }

  private buildSystemContent({ systemPrompt, wikiChunks, apiFunctionChunks, apiCallbackChunks }: RagContext): string {
    const callbacksSection = apiCallbackChunks.size
      ? `\n\n<relevant_callbacks>\nCallbacks below are **command triggers only** — never put them in reply code.\n${formatWikiChunks(apiCallbackChunks)}\n</relevant_callbacks>`
      : '';

    return `${systemPrompt}\n\n<bdfd_basics>\n${BDFD_BASICS}\n</bdfd_basics>\n\n<bdfd_recipes>\n${BDFD_PATTERNS}\n</bdfd_recipes>\n\n<relevant_functions>\n${formatWikiChunks(apiFunctionChunks)}\n</relevant_functions>${callbacksSection}\n\n<wiki_context>\n${formatWikiChunks(wikiChunks)}\n</wiki_context>`;
  }

  private async runTool(name: string, argsJson: string, wikiChunks: Set<string>, run?: AnswerRun): Promise<string> {
    run?.onEvent?.({ type: 'status', status: name === 'search_wiki' ? 'searching' : 'checking' });
    if (!this.openai || !this.collection) {
      return 'Error: RAG service not ready';
    }
    const openai = this.openai;

    let args: Record<string, unknown>;
    try {
      args = JSON.parse(argsJson) as Record<string, unknown>;
    } catch {
      return 'Error: invalid tool arguments JSON';
    }

    if (name === 'search_wiki') {
      const query = typeof args.query === 'string' ? args.query.trim() : '';
      if (!query) return 'Error: query is required';

      const found = await this.withCollection((c) => searchWikiDocuments(c, openai, query, TOOL_SEARCH_TOP_K));
      mergeWikiChunks(wikiChunks, found);

      if (!found.length) {
        return 'No additional wiki excerpts matched that query.';
      }

      return `Found ${found.length} excerpt(s):\n\n${found.join('\n\n---\n\n')}`;
    }

    if (name === 'check_bdscript_functions') {
      const rawNames = args.names;
      if (!Array.isArray(rawNames) || rawNames.length === 0) {
        return 'Error: names array is required';
      }

      const names = rawNames.filter((n): n is string => typeof n === 'string');
      const results = await this.withCollection((c) => checkBdscriptFunctions(names, this.functionIndex, c));
      return formatFunctionCheckResults(results);
    }

    if (name === 'check_bdscript_code') {
      const rawCodes = args.codes;
      if (!Array.isArray(rawCodes) || rawCodes.length === 0) {
        return 'Error: codes array is required';
      }

      const codes = rawCodes.filter((c): c is string => typeof c === 'string');
      return formatCodeCheckResults(codes, this.functionIndex);
    }

    return `Error: unknown tool ${name}`;
  }

  /** Repair rounds after the first answer; 3 checks total. */
  private static readonly MAX_VALIDATION_RETRIES = 2;
  /** Tool rounds a repair gets (enough to re-check the fixed code and answer). */
  private static readonly REPAIR_TOOL_ROUNDS = 3;

  private newRun(options: RagQueryOptions = {}): AnswerRun {
    return {
      model: options.model ?? this.options.model ?? DEFAULT_CHAT_MODEL,
      maxTokens: options.maxTokens ?? this.options.maxTokens ?? DEFAULT_MAX_TOKENS,
      usage: emptyUsage(),
      repairing: false,
      onEvent: options.onEvent,
      signal: options.signal
    };
  }

  /**
   * One model call. Streams when the run has `onEvent` (text deltas are emitted as they arrive
   * and tool calls are assembled from their fragments); otherwise a plain request.
   *
   * `toolChoice: 'none'` (the forced final answer) sends no tool definitions at all.
   */
  private async complete(
    messages: ChatMessage[],
    run: AnswerRun,
    toolChoice: 'auto' | 'none',
    reasoningTokens?: number
  ): Promise<CompletionMessage> {
    if (!this.openai) throw new Error('RAG service not ready');

    const params = {
      model: run.model,
      messages,
      // The final call declares no tools: several models (Qwen, Gemini via OpenRouter) ignore
      // `tool_choice: 'none'` and call one anyway, leaving no answer text.
      ...(toolChoice === 'auto' ? { tools: WIKI_AGENT_TOOLS, tool_choice: 'auto' as const } : {}),
      max_tokens: run.maxTokens + (reasoningTokens ?? 0),
      temperature: 0,
      // OpenRouter's extension; the OpenAI SDK sends unknown fields as they are.
      ...(reasoningTokens ? { reasoning: { max_tokens: reasoningTokens } } : {})
    };

    if (!run.onEvent) {
      const completion = await this.openai.chat.completions.create(params, { signal: run.signal });
      addUsage(run, completion.usage);
      const message = completion.choices[0]?.message;
      return message ?? { role: 'assistant', content: null, refusal: null };
    }

    const stream = await this.openai.chat.completions.create(
      { ...params, stream: true, stream_options: { include_usage: true } },
      { signal: run.signal }
    );
    let content = '';
    let usage: OpenAI.Completions.CompletionUsage | undefined;
    const toolCalls: { id: string; name: string; arguments: string }[] = [];
    const reasoning = new ReasoningDetails();
    for await (const chunk of stream) {
      if (chunk.usage) usage = chunk.usage;
      const delta = chunk.choices[0]?.delta;
      if (!delta) continue;
      if (delta.content) {
        content += delta.content;
        run.onEvent({ type: 'text', delta: delta.content });
      }
      for (const part of delta.tool_calls ?? []) {
        const call = (toolCalls[part.index] ??= { id: '', name: '', arguments: '' });
        if (part.id) call.id = part.id;
        if (part.function?.name) call.name += part.function.name;
        if (part.function?.arguments) call.arguments += part.function.arguments;
      }
      reasoning.add((delta as { reasoning_details?: unknown }).reasoning_details);
    }
    addUsage(run, usage);

    const calls = toolCalls.filter(Boolean);
    return {
      role: 'assistant',
      content: content || null,
      refusal: null,
      // Sent back with the next request: Anthropic (via OpenRouter) needs its reasoning with tool calls,
      // and without it can end the turn with no answer.
      ...(reasoning.size ? { reasoning_details: reasoning.toArray() } : {}),
      ...(calls.length
        ? {
            tool_calls: calls.map((call, i) => ({
              id: call.id || `call_${i}`,
              type: 'function' as const,
              function: { name: call.name, arguments: call.arguments }
            }))
          }
        : {})
    };
  }

  /**
   * The model checks its own code with `check_bdscript_code` before answering; this backstop runs
   * the same checks on the code blocks of the final answer and sends anything it still finds back
   * for a fix. After the last retry it throws `BdscriptValidationError` instead of sending broken code.
   */
  private async completeWithTools(
    messages: ChatMessage[],
    context: RagContext,
    run: AnswerRun = this.newRun()
  ): Promise<string> {
    let answer = await this.runToolLoop(messages, context, MAX_TOOL_ROUNDS, run);
    const attempts: RejectedAttempt[] = [];

    for (let attempt = 0; attempt <= RagService.MAX_VALIDATION_RETRIES; attempt++) {
      // Deterministically escape placeholder brackets (`[@user]` → `[@user\]`) *before* validating,
      // so the common early-`]` mistake is fixed here instead of costing a repair round trip.
      answer = escapeCodeBlocks(answer);
      const problems = findAnswerProblems(answer, this.functionIndex);

      if (!hasAnswerProblems(problems)) {
        if (!extractCodeBlocks(answer).length && /:\s*$/.test(answer)) {
          console.warn('[bdfd-ai] Response ends with ":" but has no code block — model likely omitted the code');
        }
        return answer;
      }

      const { invalidNames, misusedCallbacks, arityIssues, earlyClosed } = problems;
      attempts.push({ answer, problems });
      console.warn(
        `[bdfd-ai] Validation failed (attempt ${attempt + 1}/${RagService.MAX_VALIDATION_RETRIES + 1}): ` +
          `invalid=[${invalidNames.map((n) => `$${n}`).join(', ')}] ` +
          `misusedCallbacks=[${misusedCallbacks.map((n) => `$${n}`).join(', ')}] ` +
          `arityIssues=[${arityIssues.map((i) => `$${i.name}(${i.argCount})`).join(', ')}] ` +
          `earlyClosed=[${earlyClosed.map((n) => `$${n}`).join(', ')}]\n` +
          `Rejected answer:\n${answer}`
      );

      if (attempt === RagService.MAX_VALIDATION_RETRIES) {
        throw new BdscriptValidationError(invalidNames, misusedCallbacks, arityIssues, earlyClosed, attempts);
      }

      run.repairing = true;
      run.onEvent?.({ type: 'reset' });
      run.onEvent?.({ type: 'status', status: 'repairing' });
      messages.push(
        { role: 'assistant', content: answer },
        {
          role: 'user',
          content:
            buildRepairPrompt(invalidNames, this.functionIndex, misusedCallbacks, arityIssues, earlyClosed) +
            '\n\nCheck the corrected code with check_bdscript_code before replying.'
        }
      );
      answer = await this.runToolLoop(messages, context, RagService.REPAIR_TOOL_ROUNDS, run);
    }

    // Unreachable — the loop always returns or throws on its last iteration.
    throw new BdscriptValidationError([], []);
  }

  /** Let the model call tools for up to `maxRounds`, then return its markdown answer. */
  private async runToolLoop(
    messages: ChatMessage[],
    context: RagContext,
    maxRounds: number,
    run: AnswerRun
  ): Promise<string> {
    if (!this.openai) {
      throw new Error('RAG service not ready');
    }

    for (let round = 0; round < maxRounds; round++) {
      const choice = await this.complete(messages, run, 'auto');

      if (!choice.tool_calls?.length) {
        const answer = choice.content?.trim();
        if (answer) return answer;
        // No tools and no text (e.g. a reasoning model thought until its budget ran out): ask for the
        // final answer with a capped reasoning budget instead.
        break;
      }

      // Text written alongside tool calls is a preamble ("let me check…"), not the answer.
      if (choice.content) run.onEvent?.({ type: 'reset' });
      messages.push(choice);

      for (const call of choice.tool_calls) {
        // WIKI_AGENT_TOOLS only declares `type: 'function'` tools, so a 'custom' tool call
        // should never occur here — narrow for the type, and skip defensively if it ever does.
        if (call.type !== 'function') continue;

        const result = await this.runTool(call.function.name, call.function.arguments, context.wikiChunks, run);
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: result
        });
      }

      messages[0] = {
        role: 'system',
        content: this.buildSystemContent(context)
      };

      if (round === maxRounds - 1) {
        // Some models keep checking and searching until they run out of rounds; tell them.
        messages.push({ role: 'user', content: LAST_TOOL_ROUND_NOTE });
      }
    }

    // Plain-text history: with tool calls in it, several models call another tool instead of answering,
    // even when none are declared.
    const final = await this.complete(
      [
        ...flattenToolHistory(messages),
        {
          role: 'user',
          content:
            'Provide your final answer now. Use only $functions from relevant_functions or wiki_context for reply code, and only code you have checked. Callbacks from relevant_callbacks are triggers only — never put them in reply-code blocks. Invalid code will be rejected.'
        }
      ],
      run,
      'none',
      this.options.finalReasoningTokens
    );

    const answer = final.content?.trim();
    if (!answer) throw new EmptyAnswerError();
    return answer;
  }

  /**
   * Search queries for the building blocks the answer needs (see search-plan.ts). One small model call
   * with the answer's model; on any failure the answer just searches with the user's words.
   */
  private async planSearches(userMessage: string, history: ChatTurn[], run: AnswerRun): Promise<string[]> {
    if (!this.openai) return [];
    try {
      const completion = await this.openai.chat.completions.create(
        {
          model: run.model,
          messages: [
            { role: 'system', content: SEARCH_PLAN_PROMPT },
            { role: 'user', content: buildSearchPlanInput(userMessage, history) }
          ],
          max_tokens: SEARCH_PLAN_MAX_TOKENS,
          temperature: 0
        },
        { signal: run.signal }
      );
      addUsage(run, completion.usage);
      return parseSearchPlan(completion.choices[0]?.message?.content, userMessage);
    } catch (err) {
      if (run.signal?.aborted) throw err;
      console.warn('[bdfd-ai] search planning failed; searching with the question only:', err);
      return [];
    }
  }

  async query(userMessage: string, history: ChatTurn[], options: RagQueryOptions = {}): Promise<RagAnswer> {
    if (!this.ready || !this.openai || !this.collection) {
      throw new Error('RAG service not ready');
    }

    const run = this.newRun(options);
    const mode = options.mode ?? 'assistant';
    run.onEvent?.({ type: 'status', status: 'searching' });

    const urls = extractUrls(userMessage);
    let externalContext: string | undefined;
    if (urls.length) {
      externalContext = await fetchExternalContent(urls);
    }

    const usedNames = extractBdscriptFunctions(userMessage);
    const userCalls = flattenBdscriptCalls(parseBdscript(userMessage));
    const userArityIssues = findArityIssues(userCalls, this.functionIndex);
    const userEarlyClosed = findEarlyClosedCalls(userCalls);
    const userArgTypeIssues = findArgTypeIssues(userMessage, this.functionIndex);

    const openai = this.openai;
    // Planning runs alongside the search with the user's own words; its searches follow.
    const [wikiResults, apiHits, namedDocs, plannedResults] = await Promise.all([
      this.withCollection((c) => searchWikiDocuments(c, openai, userMessage, INITIAL_TOP_K)),
      this.withCollection((c) => searchApiFunctionDocs(c, openai, userMessage, API_FUNCTION_TOP_K)),
      this.withCollection((c) => fetchApiDocsForNames(usedNames, this.functionIndex, c)),
      this.planSearches(userMessage, history, run).then((planned) =>
        Promise.all(
          planned.map((query) =>
            Promise.all([
              this.withCollection((c) => searchWikiDocuments(c, openai, query, PLANNED_WIKI_TOP_K)),
              this.withCollection((c) => searchApiFunctionDocs(c, openai, query, PLANNED_API_TOP_K))
            ]).catch((err: unknown) => {
              console.warn(`[bdfd-ai] planned search failed (${query}):`, err);
              return [[], []] as [string[], ApiDocHit[]];
            })
          )
        )
      )
    ]);

    // The user's own words rank first (their order decides the cited pages), then the planned searches.
    const wikiChunks = new Set([...wikiResults, ...plannedResults.flatMap(([wiki]) => wiki)]);
    const { functions: apiFunctionChunks, callbacks: apiCallbackChunks } = splitApiDocHits([
      ...apiHits,
      ...plannedResults.flatMap(([, api]) => api)
    ]);
    // Deterministic injection: guarantee every $function/callback already in the user's own
    // message is backed by its real doc, regardless of how it ranks in semantic top-k.
    for (const doc of namedDocs.functions) apiFunctionChunks.add(doc);
    for (const doc of namedDocs.callbacks) apiCallbackChunks.add(doc);

    const context: RagContext = {
      systemPrompt: `${basePrompt(MODE_PLATFORM[mode])}\n\n${MODE_PROMPTS[mode]}`,
      wikiChunks,
      apiFunctionChunks,
      apiCallbackChunks
    };
    const messages: ChatMessage[] = [{ role: 'system', content: this.buildSystemContent(context) }];

    if (externalContext) {
      messages.push({
        role: 'system',
        content: `<user_attached_content>\n${externalContext}\n</user_attached_content>`
      });
    }

    if (userArityIssues.length || userEarlyClosed.length || userArgTypeIssues.length) {
      messages.push({
        role: 'system',
        content:
          '<user_code_analysis>\n' +
          "Automated check of the $functions already used in the user's own message below — verify " +
          'against relevant_functions before relying on this, it only checks argument counts, types and bracket escaping:\n' +
          [
            ...userArityIssues.map(
              (issue) =>
                `- $${issue.name} called with ${issue.argCount} argument(s); expected ${issue.expected.join(' or ')} ` +
                '(a literal `;` in an argument must be escaped as `\\;`)'
            ),
            ...userEarlyClosed.map(
              (name) =>
                `- $${name}[...] is closed early by an unescaped \`]\` in literal text like \`[@user]\` — ` +
                'every literal `]` inside an argument must be escaped as `\\]`'
            ),
            ...userArgTypeIssues.map((issue) => `- ${formatArgTypeIssue(issue)}`)
          ].join('\n') +
          '\n</user_code_analysis>'
      });
    }

    for (const turn of history) {
      messages.push({ role: turn.role, content: turn.content });
    }

    messages.push({ role: 'user', content: userMessage });

    let answer: string;
    try {
      answer = await this.completeWithTools(messages, context, run);
    } catch (err) {
      // A failed answer still cost money: callers count it with `usageOf(err)`.
      if (err && typeof err === 'object') (err as { usage?: RagUsage }).usage = run.usage;
      throw err;
    }
    const sourceLinks = this.wikiSourceLinks(wikiChunks);
    return { answer, sources: this.formatWikiSources(sourceLinks), sourceLinks, usage: run.usage };
  }
}
