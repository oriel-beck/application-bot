# bdfd-ai

RAG-powered AI assistant for support forum threads, international support threads, and ticket channels.

**Off by default** until an owner runs `/ai-toggle`.

## Trigger

1. **`/ai`** — slash command with a `message` option; restricted to configured bot command channels (`channels.bot_commands_1` / `channels.bot_commands_2`) for regular users. In support/intl forum posts and ticket channels, only the post/ticket author may use it (staff + support-in-training bypass both restrictions). Uses `ignoreAiEnabled` + `skipChannelTracking`: no `ai_enabled` gate, **no** per-channel usage limit, **no** conversation memory (each invoke is standalone).
2. **Mention the bot, or reply to a bot message** — support/intl threads and tickets only; requires `ai_enabled` (`listeners/message-create.ts`). Counts toward channel limit and persists turns. Replies work with ping off. If the message has no text, the bot asks for a text question, a pastebin / `.txt` link, or `/ai`.

Both paths share `processAiRequest` in `src/lib/bdfd-ai/process-request.ts`.

## Website sync and access (`apps/api`)

- **Exchange log:** every answered mention/reply question (not `/ai` or `/search ai`) is also written to `ai_exchange_log` (guild, channel, kind, thread/channel name, post owner, asker + display name, question, answer, wiki `sources`). The website imports these into the owner's and the asker's chats (`imported_at` is set then). The channel cleanup and sweep don't touch this table; rows **never imported** are deleted after 30 days (pruned on each insert, `AiConversationManager.logExchange`).
- **`/ai-access`** (owner only, `OwnerOnly`): who may use the **website**. It never affects the bot's own AI, and the staff-application `/blacklist` doesn't affect the website.
  - `role allow|block|remove <role>`: once any role is allowed, only members with an allowed role may use the site; blocked roles always lose access.
  - `user allow|block|restrict <user> [reason]` / `user reset <user>`: account rules win over role rules. `allow` = whitelisted (role rules don't apply), `block` = no access, `restrict` = read-only (they keep their chats and saved code but can't ask). `reset` clears the status; a limit override and premium (set on the site's admin pages) stay.
  - `limit set session:<USD> weekly:<USD> [role]` / `limit remove [role]`: no role = the default limit. A member gets the most generous of the default and their roles' limits (per window). With no default set, the site's built-in limits apply.
  - `show`: the rules as a V2 card (`src/lib/bdfd-ai/ai-access-format.ts`).
  - Tables `ai_access_roles`, `ai_access_users` (status, reason, limit override, premium + `premium_until`), `ai_access_limits` (`role` 0 = default). The website's admin pages edit the same tables; both write through `AccessRulesStore` (`packages/db/src/access-rules.ts`), which checks limits (weekly ≥ session, up to `MAX_LIMIT_USD`) and writes the website's audit log. Every change bumps the Redis key `bdfd-web:access-version`, so the API re-checks users at once instead of after its 5-minute cache.

## Wiki search

**`/search wiki query: [type:]`** — finds a wiki **guide** or **function** reference by title or section heading; `type` (Guides / Functions) narrows it, unset searches both. Fuzzy: partial names (`textspl`), typos (`textSplti`, `varaibles`), `$` optional, camelCase typed as words (`text split`). The option autocompletes (top 25, labelled Guide/Function; picking one encodes `page:<file>[#<section index>]` as the value). The reply is public: the best match's section text, an **On this page** list of section links, and **Other results**. Functions the official API lists but the wiki has no page for (e.g. `$addActionRow`) are searchable too: they show their API definition, marked "no wiki page yet", **with no link**. A URL is never guessed from a function name.

All links go to the **nightly** wiki (`WIKI_BASE_URL` in `wiki-ingest.ts`, `https://wiki.botdesignerdiscord.com/nightly/`). Ingest reads the repo's `dev` branch, which deploys there; the production root is built from `prod` and lags behind. Page URLs are rebuilt from the source path at runtime (`wikiPageUrl`), so they're correct even for chunks ingested with an older base. Links inside excerpts are kept only when they point at an indexed page; typo'd links in the wiki source are shown as plain text.

The page index (`WikiPageIndex`, `wiki-page-index.ts`) is built in memory at startup from every `source: wiki` and `source: bdfd-api` Chroma chunk (`loadWikiChunkRecords`). It needs Chroma, but **not** `OPENROUTER_API_KEY`. If the index is empty (no ingest yet), it retries at most once a minute. When the title search finds nothing, or a 3+ word query only matched weakly (a question, not a page name), an embedding search over wiki and API chunks (`RagService.semanticWikiSearch`, needs the OpenRouter key) fills in.

**`/search ai question:`** — the same RAG pipeline as `/ai` (same channel/role gating via `ai-command-access.ts`, ignores `ai_enabled`, no channel limit or memory), plus a wiki-focused system prompt. Up to 3 **Related wiki pages** (the pages behind the retrieved wiki chunks) are appended to the answer as links.

## BDScript simulator (no AI)

**`/simulate`** (optional single-line `code` and `message` options, otherwise a modal with code + "message after the trigger") and the **Simulate BDScript** message context menu (opens the modal pre-filled) run the code through a real interpreter (`packages/bdfd-core/src/sim/`) and reply ephemerally with what the command would send: the text, real embeds, and disabled buttons/select menus, followed by a report embed. No AI call, so it ignores `ai_enabled` and works without `OPENROUTER_API_KEY` (only the function index is needed). Mentions never ping (`allowedMentions: { parse: [] }`).

- **Context:** the invoking user is the author, in the current channel/server. Users mentioned in the message, or whose IDs appear in the code, are fetched (up to 10) so `$username[ID]` & co. resolve.
- **Semantics from the wiki:** `$if/$elseif/$else/$endif`, `$try/$catch/$endtry` + `$error[]`, `$stop`, `$onlyIf`, `$argsCheck` (`>3` = 3 or more), `$suppressErrors`, `$c`, text/split/math functions (decimals off unless `$enableDecimals[yes]`; `$random[min;max]` excludes max), temp and persistent variables, embeds by index, buttons/menus. Blank lines are dropped from the response, as BDFD does (so lines holding only `$var[...]`, `$if[...]` etc. leave no gap). BDFD escapes (`\;`, `\]`, `%{-SEMICOL-}%`, `%{DOL}%`, `%ESCAPED%`) are resolved.
- **Errors look like BDFD's:** ``❌ Function `$sum` at `2:9` returned an error: expected integer in position 2, got 'a'`` — located at the call's closing `]`. Argument count/empty/type checks are driven by the API schema (`arguments.ts`), including mid-list repeatable arguments (`$onlyForIDs[ID;...;Error]`). Bare calls aren't arity-checked (the API omits some bare forms).
- **Report:** side effects that weren't performed (moderation, reactions, variable writes, `$sendMessage`, `$useChannel`, …), calls not simulated, and notes (random values picked, the author mention BDFD adds without `$nomention`).
- **Never guesses:** a function with no handler, or one it can't resolve (another user, a persistent variable this run didn't set — its value lives in the bot), is _unknown_. Anything computed from an unknown value is unknown too and is left as written — or outputs nothing if it's an assignment/side effect (`STATEMENT_FUNCTIONS`); variables and `$textSplit` assigned from one stay unknown. If `$if`/`$elseif`/`$onlyIf` depends on an unknown value, the run stops with `stoppedBy: 'unsupported'` and shows the output up to there.
- Verified against every example on the wiki's function pages (276): none error falsely, and fully-simulated ones match the documented output.

## Code checker (no AI)

**`/check-code`** (optional single-line `code` option, otherwise a multi-line modal) and the **Check BDScript** message context menu run the BDScript parser over the user's code and list unknown functions (with suggestions), wrong argument counts, calls closed early by an unescaped `]` (e.g. `[@user]` inside `$argsCheck`), and unclosed calls — each with line/column. Ephemeral reply; no AI call, so it ignores `ai_enabled` and works without `OPENROUTER_API_KEY` (only the function index is needed).

## Conversation memory

Mention and reply-to-bot only. Turns are stored in PostgreSQL (`ai_conversation_turns`): alternating **user** / **assistant** rows per channel. Each new question loads prior turns (up to 20) so follow-ups stay in context. Staff `/ai-limit` action **Clear AI conversation** or `/ai-conversations` **Delete** wipes a channel's history — the escape hatch for a wrong-but-validation-passing answer that already got saved and is anchoring later turns. **`/ai` does not read or write this table.**

**Auto-cleanup** (`cleanup-channel.ts`): AI conversation + Redis usage/intro keys are cleared when:

- a support/intl post is resolved (Resolve button, `/forum solve`, or the resolved tag applied in Discord) — also deletes transcript rows
- a support/intl thread is archived, locked, or deleted — also deletes transcript rows
- a ticket channel is deleted (`transcripts` `channelDelete` — transcript rows only if the closing DM was sent)
- a channel has had **no AI activity** for 7 days (`listeners/ready-sweep.ts` daily, or owner `/ai-sweep`) — **AI only; transcripts are kept**

## Pieces

| Path                                       | Role                                                                                                                     |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `commands/ai.ts`                           | User-facing `/ai` command (channel/author/role gated, public reply, ignores toggle)                                      |
| `commands/ai-access.ts`                    | Owner `/ai-access` — website access rules and limits (not the bot's AI)                                                  |
| `commands/ai-toggle.ts`                    | Owner `/ai-toggle` — enable/disable guild AI                                                                             |
| `commands/ai-limit.ts`                     | Staff `/ai-limit` — limits, usage, clear conversation                                                                    |
| `commands/ai-sweep.ts`                     | Owner `/ai-sweep` — clear AI state for channels inactive 7+ days (transcripts kept)                                      |
| `commands/reingest.ts`                     | Owner `/reingest` — asks the web API to re-ingest everything and follows its progress                                    |
| `commands/ai-conversations.ts`             | Staff `/ai-conversations` — Components V2 browser (each row: usage/limit + Reset usage / Delete)                         |
| `commands/check-code.ts`                   | `/check-code` + **Check BDScript** context menu — parser-only lint of user code                                          |
| `commands/simulate.ts`                     | `/simulate` + **Simulate BDScript** context menu — run BDScript and show its output                                      |
| `interaction-handlers/simulate-modal.ts`   | `/simulate` modal submit (`sim:mdl:code`)                                                                                |
| `commands/search.ts`                       | `/search wiki` (fuzzy page search + autocomplete) and `/search ai` (AI answer about the wiki)                            |
| `interaction-handlers/check-code-modal.ts` | `/check-code` modal submit (`chk:mdl:code`)                                                                              |
| `interaction-handlers/list/*.ts`           | List pagination + reset/delete (`ai:list:*`)                                                                             |
| `listeners/message-create.ts`              | Mention or reply-to-bot flow                                                                                             |
| `listeners/ticket-intro.ts`                | One-time ticket intro (only when AI enabled)                                                                             |
| `listeners/thread-update.ts`               | Cleanup when support/intl thread is archived or locked                                                                   |
| `listeners/thread-delete.ts`               | Cleanup when support/intl thread is deleted                                                                              |
| `listeners/ready-sweep.ts`                 | Daily sweep of channels inactive for 7 days                                                                              |
| `listeners/reingest-reload.ts`             | Reloads the bot's caches when the API publishes a finished re-ingest on Redis `bdfd-ai:reingest:done`                    |
| `managers/ai-rate.manager.ts`              | Per-channel usage limit, thinking lock                                                                                   |
| `managers/ai-conversation.manager.ts`      | Persisted turn history (`container.aiConversation`); **`listChannels()`** for the browser; `logExchange` for the website |
| `managers/ai-access.manager.ts`            | Website access rules (`container.aiAccess`)                                                                              |
| `preconditions/BdfdAiEnabled.ts`           | Unused by `/ai`; reserved for future gated commands                                                                      |

Custom IDs: `AiConversationCustomIDs`, `CheckCodeCustomIDs`, `SimulateCustomIDs` (rendered simulated components use `sim:out:*`, always disabled) in `src/lib/constants/custom-ids.ts`.
Simulate utils: `src/lib/command-utils/bdfd-ai/simulate.utils.ts` (modal, context building, `SimResult` → embeds/components within Discord limits, fallback if Discord rejects the payload). Interpreter: `packages/bdfd-core/src/sim/` (`interpreter.ts` blocks/evaluation, `functions.ts` handler table, `arguments.ts` schema checks, `conditions.ts`, `calculate.ts` — a parser, never `eval`).  
Check-code utils: `src/lib/command-utils/bdfd-ai/check-code.utils.ts` (modal, code-fence extraction, result card).
Search utils: `src/lib/command-utils/bdfd-ai/search.utils.ts` (autocomplete choices/pick round-trip, result card; excerpt and lists sized to fit the V2 4000-character limit).
List UI utils: `src/lib/command-utils/bdfd-ai/list/ai-conversation-list.utils.ts` (`PAGE_SIZE = 8`, First/Prev/page/Next/Last; per-row Reset usage / Delete).

## Shared lib

Files marked **core** are in `packages/bdfd-core/src/ai/` (imported as `@application-bot/bdfd-core/ai/<file>.js`, no Discord/Sapphire/`container`); the rest are bot-side, in `src/lib/bdfd-ai/`. The core also holds `ingest-runner`, `reingest` (shared types for the API's run), `wiki-*`, `chroma-client`, `external-content`, `rag-tools` and `types`.

| File                                | Role                                                                                                                                                                                                                                |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `code-check.ts` (core)              | AI answer code checks: `check_bdscript_code` tool output (`formatCodeCheckResults`), fenced-block extraction/escaping and the final-answer backstop (`findAnswerProblems`)                                                          |
| `ai-command-access.ts`              | Shared channel/role gate for `/ai` and `/search ai`                                                                                                                                                                                 |
| `wiki-page-index.ts` (core)         | `/search wiki` fuzzy title/heading index over wiki chunks (exact > prefix > substring > typo, camelCase-aware); `locate(document)` maps a RAG chunk back to its page; display helpers (link resolution, mdBook anchors, truncation) |
| `process-request.ts`                | Gates, thinking UI, RAG call, save turns                                                                                                                                                                                            |
| `response-utils.ts`                 | V2 cards (footer disclaimer on successful replies); answers over ~3800 chars are attached as `bdfd-ai-response.txt` (shown via a file component)                                                                                    |
| `rag.service.ts` (core)             | Chroma + OpenRouter (the bot registers it as `container.rag` in `bdfd-ai-register.ts`); parallel wiki + API retrieval (functions vs callbacks split), post-validation, auto-repair                                                  |
| `api-function-search.ts` (core)     | Chroma query filtered to `source: bdfd-api`; returns hits with `kind` (`function` / `callback`)                                                                                                                                     |
| `bdscript-validation.ts` (core)     | BDScript parser (`parseBdscript`: unescaped `]` closes the innermost call, `\;` / `\]` are literal); name, arity and early-`]` checks; `lintBdscript` for `/check-code`; placeholder `]` escaping; edit-distance name suggestions   |
| `bdscript-function-index.ts` (core) | Name index with `kind: function \| callback`; `ensureFunctionIndex()` API fallback when JSON is empty or has no `variants` (cached back to the JSON)                                                                                |
| `bdfd-basics.ts` (core)             | Always-on BDFD primer (callbacks = trigger only, not reply code)                                                                                                                                                                    |
| `bdfd-api.ts` (core)                | Public API `function_list` / `callback_list` → Chroma chunks + index registration                                                                                                                                                   |
| `discord-ingest.ts` (core)          | Optional Discord channel history ingest (guides/FAQ channels)                                                                                                                                                                       |
| `channel-utils.ts`                  | Channel kind + author resolution. Ticket author is the user mentioned in the opener embed, then the first non-bot mention on that message.                                                                                          |
| `cleanup-channel.ts`                | `cleanupClosedSupportChannel` + inactive sweep                                                                                                                                                                                      |

## Settings

`settings.ai_enabled` (boolean, default `false`) — toggled via `/ai-toggle`.

## Core API for the web chat (`packages/bdfd-core`)

The web chat (`apps/api`) uses the same `RagService` as the bot, configured differently. Both go through OpenRouter (`ai/openrouter.ts`: `createOpenRouterClient`, and the shared defaults `DEFAULT_ANSWER_MODEL` = `google/gemini-3.1-flash-lite`, 4096 tokens, 2048 final-answer reasoning tokens):

- **`new RagService({ client, model, maxTokens, dataDir })`** — `client` is any OpenAI-compatible client used for chat **and** embeddings. Both apps use an OpenRouter client (`baseURL: https://openrouter.ai/api/v1`): OpenRouter serves `text-embedding-3-small` too, so one key covers both. Without a `client`, it makes one from `OPENROUTER_API_KEY`. The bot passes the shared defaults (model overridable with `BOT_AI_MODEL`); the website's model is picked per answer from its admin settings.
- **Mode `chat`** — web prompt: GitHub-flavored markdown, mentions that code blocks can be checked/run/saved, no Discord wording; the assistant rules are shared with mode `assistant`. The bot's `assistant` and `wiki` prompts are byte-for-byte unchanged.
- **Per-answer options** on `query()`: `model`, `maxTokens`, `signal` (abort), and `onEvent` to stream. Events: `status` (`searching` / `checking` / `repairing`), `text` deltas, and `reset` (drop the text so far: it was a preamble to tool calls, or an answer sent back for repair). Without `onEvent` nothing is streamed (the bot's path).
- **Usage:** every answer returns `usage` (`calls`, prompt/completion tokens, `cost` in USD from OpenRouter's `usage.cost`, and `repairCost`, the part spent on repairs). A failed `query()` attaches the same object to the error: read it with `usageOf(err)`.
- **`sourceLinks`** — the related wiki pages as `{ title, url }` (the bot still uses the formatted `sources`).
- **Running out of tool rounds:** after the last round the model is told it has no tool calls left (`LAST_TOOL_ROUND_NOTE`). The forced final call declares no tools and gets the history with tool calls and results rewritten as plain text (`flattenToolHistory`): given structured tool calls, Qwen, Gemini and DeepSeek (via OpenRouter) call another tool instead of answering, even with `tool_choice: 'none'` or no tools declared.
- **Empty answers:** if a round returns neither text nor tool calls, the loop asks for the final answer; if that is empty too it throws `EmptyAnswerError` (the bot shows its "unavailable" card and records the failure, instead of posting a placeholder). With `finalReasoningTokens` (OpenRouter only), the final call caps the model's reasoning at that many tokens (`reasoning.max_tokens`) and raises its `max_tokens` by the same amount, so thinking can't use up the answer's budget.
- **Reasoning models:** when streaming, `reasoning_details` are rebuilt from the deltas (`ReasoningDetails`) and sent back with tool-call turns. Without them Anthropic models (via OpenRouter) can end a turn with no text.

**Model eval** (`packages/bdfd-core/src/scripts/eval-models.ts`): runs questions through the full answer loop for several OpenRouter models and writes `report.md` (pass rate = code passed validation, repairs, cost, time, and every answer to review) and `results.json`. Run after `yarn build`, with `OPENROUTER_API_KEY` and `CHROMA_URL`:

```sh
node packages/bdfd-core/dist/scripts/eval-models.js --questions eval/questions.json \
  --models openai/gpt-4o-mini,anthropic/claude-haiku-5.5 --out eval/report
```

`eval/` is gitignored: the questions come from `ai_failed_requests` (real users' messages) and must not be committed.

## Ingestion / env

- **Where it runs:** in the **web API** (`apps/api/src/reingest.ts`), so the API reloads itself. **Daily** at midnight Israel time: a cron in the API (`croner`, `REINGEST_CRON` default `0 0 * * *`, `REINGEST_TIMEZONE` default `Asia/Jerusalem`); skipped while a run is going; a failed run sends an ntfy alert and waits for the next scheduled run (or `/reingest`); a run missed while the API was down isn't made up. After a success the API writes `json/bdscript-functions.json` (shared mount, temp file + rename), calls `RagService.reload()` and publishes the outcome on Redis `bdfd-ai:reingest:done`; the bot's `listeners/reingest-reload.ts` then calls its own `RagService.reload()` (re-reads that file, re-fetches the Chroma handle, rebuilds the `/search wiki` index). On failure both keep the old data. One run at a time.
- **Owner `/reingest`** (`commands/reingest.ts` → `src/lib/bdfd-ai/reingest.ts`) calls `POST http://api:3001/api/internal/reingest` (`BDFD_API_URL`, token `INTERNAL_API_TOKEN` in the shared `.env`), follows a run already in progress instead of failing, and polls every 5 s for the private progress reply and the summary (chunk counts, functions added/removed). Needs the API (profile `web`) running.
- Separately, `RagService.withCollection` re-fetches the collection if a Chroma call finds it replaced, so a process that missed the reload still recovers.
- **Ingest runner** (`ingest-runner.ts`, used by the API's re-ingest and the script): builds everything into a staging collection `bdfd-wiki-staging-<UTC timestamp>`, then deletes `bdfd-wiki` and renames staging over it (`collection.modify`, keeps the id). A failure before the swap deletes the staging collection and leaves the live one untouched; leftover staging collections are deleted at the start of the next run.
- **Compose:** the `ingestor` service is under profile `ingest` and is **not** started by `up` (the bot no longer waits for it). Manual run: `docker compose --profile ingest run --rm ingestor` (script `src/scripts/ingest-wiki.ts` → `node dist/src/scripts/ingest-wiki.js`); running services only pick up its function list after a restart.
- Before chunking, `wiki-markdown.ts` strips `discord yaml` preview fences.
- Wiki chunk IDs are `path#heading-slug`; repeated headings in one file (e.g. CHANGELOG months) get `-1`, `-2`, … so Chroma upsert stays unique.
- Ingest reads the wiki repo's **`dev`** branch (deployed to the nightly wiki, see `WIKI_BASE_URL`) and only the pages linked from its `src/SUMMARY.md` (`parseSummaryPaths`): mdBook builds nothing else, so unlisted files would link to a 404.
- Ingest skips **`src/javascript/`** (deprecated BDJS) via `wiki-ingest.ts`; each run **recreates** the Chroma collection so old BDJS chunks are removed.
- API chunks carry a `**Wiki:**` line (and `url` metadata) only when a published wiki page exists for that name — wherever it lives (`bdscript/`, `premium/`, `callbacks/`). API-only names get `url: ''` in chunks and in `bdscript-functions.json` rather than a guessed URL.
- Ingest also pulls **[BDFD public API](https://wiki.botdesignerdiscord.com/resources/api.html)** `function_list` and `callback_list` (`bdfd-api.ts`) — one Chroma chunk per function/callback (`kind` metadata); merges names into `bdscript-functions.json` with `kind: function | callback`. Callback chunks state they belong in the **command trigger** field, not reply code. **Re-run ingest** after changing API chunk format so Chroma picks up the stronger callback wording (`/reingest`).
- Optional Discord ingest source (`discord-ingest.ts`): set `BDFD_INGEST_CHANNEL_IDS` (comma-separated channel IDs) and token via `BDFD_INGEST_BOT_TOKEN` (falls back to `BOT_TOKEN`) to index message history from guide/FAQ channels. The bot requests the Message Content intent, so fetched history includes text, embeds, and attachments. A channel is skipped, with a warning, when every fetched message has none of those.
- If `BDFD_INGEST_CHANNEL_IDS` is not set, ingest auto-falls back to `config.json` channel keys from `BDFD_INGEST_CHANNEL_KEYS` (default: `tips,variable_guides,limiter_guides,faq`) and uses `config.guild` as guild fallback for jump-link URLs.
- Optional: `BDFD_INGEST_GUILD_ID` (overrides `config.guild`), `BDFD_INGEST_MAX_MESSAGES_PER_CHANNEL` (default `500`).
- Env: `OPENROUTER_API_KEY` (optional `BOT_AI_MODEL`), `CHROMA_URL` (+ optional Discord ingest env above). **Re-run ingest** (`/reingest`) after ingest/rule changes.
- RAG (`rag.service.ts`): parallel **wiki search** (top 6) + **API search** (top 8, `source: bdfd-api`, split into `<relevant_functions>` / `<relevant_callbacks>`) before generation; answers are plain Discord markdown with code in fenced blocks (no structured output). **Tool loop** (`search_wiki`, `check_bdscript_functions` reports function vs callback, `check_bdscript_code` lints whole code blocks via `code-check.ts` — the prompt requires the model to check every block it will show, fix what's reported and re-check before replying; max 6 rounds). **Server-side backstop** on the final answer's fenced blocks (same checks, plus unknown `$names` in the prose), feeding problems back via `buildRepairPrompt` with tools available (3 rounds each), up to **2 silent auto-repair** model passes (3 validation checks total). If the draft still fails validation on the 3rd check, `completeWithTools` throws `BdscriptValidationError` (`bdscript-validation.ts`) instead of returning the flawed draft — `process-request.ts` catches it and shows a distinct "try asking again with more detail" embed (`buildValidationFailedEmbed`, `response-utils.ts`); usage count and conversation history are **not** updated for that turn (they're only written after a successful response). Before each validation check, **deterministic** escaping of placeholder `]` inside `$function` args (e.g. `[@user]` → `[@user\]` in `$argsCheck` messages) runs with no extra model call; anything still closed early by an unescaped `]` goes to the repair pass. `json/bdscript-functions.json` is built at ingest; if empty at startup — or stale, i.e. written before argument schemas (`variants`) were tracked — `ensureFunctionIndex()` fetches BDFD public API lists, merges them in, and writes the result back to that file.
