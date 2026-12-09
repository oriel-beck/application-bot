# Application Bot — agent guide

This document orients AI coding agents to the **application-bot** (Discord “staff application” style bot). It complements `README.md` (human setup) with **repo layout, runtime model, and change patterns**.

## What this project is

- A **Discord bot** built on **[Sapphire Framework](https://www.sapphirejs.dev/)** (`@sapphire/framework`, decorators, `@sapphire/plugin-subcommands`).
- **discord.js v14** for the Discord API.
- **PostgreSQL** via **Drizzle ORM** (`drizzle-orm`, `pg`); migrations live under `drizzle/`.
- **Redis** (`ioredis`) for auxiliary caching/state where managers use it.
- **TypeScript** source; **SWC** compiles `src/` → `dist/` (see `apps/bot/package.json` `build` and `apps/bot/Dockerfile`).

The bot is oriented around **guild applications** (questions/answers, staff decisions), plus modules for blacklist, questions CRUD, reports, forums, transcripts, utilities, etc.

## Monorepo layout

Yarn workspaces (`package.json` `workspaces`):

| Workspace                    | Path                  | What                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@application-bot/bot`       | `apps/bot/`           | The Discord bot (everything below). **Paths in this file and in `docs/module-map/` such as `src/…`, `drizzle/`, `.swcrc` are relative to `apps/bot/`.**                                                                                                                                                                                                 |
| `@application-bot/bdfd-core` | `packages/bdfd-core/` | The BDFD AI core, shared with the web API: `src/ai/` (RAG answer loop, BDScript parser/validator, function and wiki indexes, ingest, the Chroma client and the OpenRouter client with the shared default answer model in `ai/openrouter.ts`) and `src/sim/` (the BDScript interpreter behind `/simulate`). No Discord, Sapphire or `container` imports. |
| `@application-bot/db`        | `packages/db/`        | Database tables of both apps: `src/bot-schema.ts` (the bot's `public` tables, migrations in `apps/bot/drizzle`) and `src/web-schema.ts` (the API's `web` tables, migrations in `apps/api/drizzle`), plus `src/access-rules.ts`, the website access rules store `/ai-access` and the admin pages both use.                                               |
| `@application-bot/api`       | `apps/api/`           | The BDFD AI website's HTTP API (Fastify): Discord login, chats with streamed answers, saved code, answer feedback, usage limits, admin pages. See `apps/api/README.md`.                                                                                                                                                                                 |
| `@application-bot/web`       | `apps/web/`           | The BDFD AI website's frontend (Next.js) at https://bdfd-ai.com: chat, saved code, tools, admin pages, legal pages. See `apps/web/README.md`.                                                                                                                                                                                                           |

- **Importing the core:** `@application-bot/bdfd-core/ai/<file>.js` or `@application-bot/bdfd-core/sim/<file>.js`. Its `exports` map sends `types` to `src/*.ts` (so typecheck needs no build) and runtime imports to the built `dist/*.js`. Vitest aliases the package to `src/` (`vitest.config.ts`).
- **Bot-side AI glue** stays in `apps/bot/src/lib/bdfd-ai/` (`process-request`, `response-utils`, `channel-utils`, `ai-command-access`, `cleanup-channel`, `history`, `reingest`, `bdfd-ai-register`): anything that touches Discord, Sapphire, `container`, Redis or Postgres. Keep the core free of those.
- **One definition per table:** both apps import their tables from `@application-bot/db` (`bot-schema.js`, `web-schema.js`). A change to `bot-schema.ts` needs a bot migration (`cd apps/bot && npx drizzle-kit generate`), one to `web-schema.ts` an API migration (`cd apps/api && …`).
- **Website access rules** (`ai_access_*`) change only through `AccessRulesStore` (`@application-bot/db/access-rules.js`): it checks limits, invalidates the API's access cache and writes the audit log, for `/ai-access` and the admin pages alike.
- **Builds:** `swc` is a root dev dependency, so build workspaces through root scripts (`yarn build`, `yarn build:bot`, `yarn build:api`), not `yarn workspace … build`.
- **Repo root** keeps what deployments use: the compose files, `json/` (bind-mounted), `config.json`, `.env` (+ `.env.api` for the API), plus the shared tooling config (`eslint.config.js`, `.prettierrc.json`, `vitest.config.ts`, `tsconfig.base.json`).

## How it starts

1. `src/index.ts` constructs `ApplicationClient` from `src/lib/app-client.ts`, sets Discord intents/partials, and passes **`enabledModules`** (whitelist of folder names under `src/modules/`).
2. Side-effect imports run **before** `login`:
   - `@lib/config/register.js` — validates `config.json`, required env vars, and question JSON, then assigns `container.config`.
   - `@sapphire/plugin-subcommands/register`
   - `@lib/db-register.js` — Postgres pool, Drizzle, **`migrate()`** from `/app/drizzle` (Docker path), seeds default guild row in `settings`, sets `container.drizzle`.
   - `@lib/redis-register.js` — `container.redis`.
3. `ApplicationClient.login()` **before** `super.login()`:
   - For each enabled module: dynamically imports every `managers/*.js` file, instantiates default export (must extend `BaseManager`), calls `init()`, registers on **`container[manager.name]`** (name must be unique and not collide with existing `container` keys).
   - Registers the module path with **`this.stores.registerPath(rootDir)`** so Sapphire loads `commands/`, `listeners/`, `interaction-handlers/`, `preconditions/` from that module tree.
4. `client.login(process.env.BOT_TOKEN)`.

**Implication for agents:** adding a new top-level feature area usually means a new folder under `src/modules/<name>/` **and** adding `<name>` to `enabledModules` in `src/index.ts`, plus any new `container` types in `src/augments.d.ts`.

## Configuration and secrets

| Source                                        | Purpose                                                                                                                                                                                                                                                                                                                                                                                                |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **`.env`**                                    | `BOT_TOKEN`, `DATABASE_URL` (app + drizzle-kit), `POSTGRES_*` (Postgres container init in compose), `OWNER`, `REDIS_HOST`, etc. (see `README.md`).                                                                                                                                                                                                                                                     |
| **`config.json`** (repo root, cwd at runtime) | Guild IDs for channels/roles/tags/categories and initial `guild` string. Typed in `src/lib/config/config.d.ts`. **README** example may lag the TypeScript type (e.g. `wiki`, `categories`) — trust **`config.d.ts`** as source of truth for required shape. Loaded by `@lib/config/register.js`, which runs `assertStartupValid()` (config + env + question JSON) before assigning `container.config`. |

Config is read asynchronously in `register.ts` and assigned to `container.config`.

## Database

- **Schema:** `packages/db/src/bot-schema.ts` (import `@application-bot/db/bot-schema.js`) — Drizzle tables/enums (applications, blacklist, settings, questions, transcript/messages, etc.).
- **Migrations:** `drizzle/*.sql` + `drizzle/meta/`; config in `drizzle.config.ts` uses `DATABASE_URL` (host `postgres` in Docker).
- **Runtime DB handle:** `container.drizzle` (declared in `db-register.ts` module augmentation).

`db-register.ts` connects via **`DATABASE_URL`** (typically `postgresql://…@postgres:5432/…` in Docker). For local Postgres, point `DATABASE_URL` at `localhost` and adjust compose or run the DB separately.

## Redis

- `container.redis` — `ioredis` client; host from `REDIS_HOST` or `localhost`.

## Path aliases and imports

- **TypeScript / SWC:** `@lib/*` resolves to `src/lib/*`. **`tsconfig.json`** uses `paths` only (no `baseUrl` — TypeScript 6); **`.swcrc`** still uses `baseUrl` + short `paths` entries — both must keep the same logical alias.
- ESM **NodeNext** resolution: source files generally import with **`.js` extensions** in import paths (e.g. `@lib/app-client.js`) even when authoring `.ts` files.

## `src/lib/` — shared infrastructure

| Area                                   | Role                                                                                                                                                                                                                                 |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `app-client.ts`                        | Custom `SapphireClient`: loads per-module managers + `registerPath` for each enabled module.                                                                                                                                         |
| `config/`                              | Config load + `Config` types.                                                                                                                                                                                                        |
| `db-register.ts` / `redis-register.ts` | Wire ORM and Redis into `container`.                                                                                                                                                                                                 |
| `db.utils.ts`                          | SQL string helpers exposed as `genSelect` / `genInsert` / etc. on `BaseManager`; managers in this repo **use Drizzle directly** — these helpers may be unused legacy hooks.                                                          |
| `managers/base.manager.ts`             | Abstract manager: holds `drizzle`, enforces `create`/`delete`/`get`/`update`, exposes `genSelect` / `genInsert` / `genUpdate` / `genDelete`.                                                                                         |
| `bdfd-ai/`                             | Bot-side AI glue (Discord replies, gating, history, re-ingest). The AI core and the `/simulate` interpreter live in `packages/bdfd-core` (see Monorepo layout and `docs/module-map/bdfd-ai.md`).                                     |
| `command-utils/`                       | Reusable cards/components/helpers for commands and interactions (grouped by domain: `apply/`, `application/`, `question/`, etc.).                                                                                                    |
| `constants/`                           | e.g. `custom-ids.ts` — Discord `customId` strings as **colon-separated** segments (`apply:…`, `app:…`, `q:…`, `rpt:…`); also **`ForumCustomIDs`** and **`ShareCustomIDs`** for forums / share-your-bot pieces that import this file. |
| `precondition-util.ts`, `util.ts`      | Shared helpers.                                                                                                                                                                                                                      |

## `src/modules/` — feature modules

Each module is a **Sapphire root**: expected subfolders vary by feature but commonly include:

- `commands/` — slash (or other) commands; use `@ApplyOptions`, `Command` from Sapphire.
- `listeners/` — Discord client events.
- `interaction-handlers/` — buttons, modals, selects (Sapphire interaction handlers).
- `preconditions/` — named preconditions referenced from commands (e.g. `ApplicationsEnabled`, `Blacklisted`).
- `managers/` — optional; if present, each `*.ts` compiles to `*.js` and default export is loaded by `ApplicationClient` as described above.

**Current `enabledModules` list** (from `src/index.ts`): `applications`, `blacklist`, `errors`, `misc`, `owner`, `questions`, `report`, `forums`, `utility`, `share-your-bot`, `transcripts`, `bdfd-ai`.

**Cross-cutting:** `src/modules/errors/` — central error/denied listeners.

## `src/preconditions/`

Global preconditions (e.g. `StaffOnly`, `OwnerOnly`, `ModOnly`, `RequiredRole`, `TrialSupportOnly`) live here; module-specific ones live under `src/modules/<module>/preconditions/`.

## Typings / `container`

- **`src/augments.d.ts`** — augments `@sapphire/pieces` `Container` with managers and `config`. **When adding a manager** loaded by `ApplicationClient`, **update this file** so `this.container.*` is typed.
- Some local imports in augments use `modules/...` without `@lib` — follow existing file style when editing that file.

## Build, run, and tooling

- **Install:** Yarn workspaces, from the repo root (see `package.json`, `.yarnrc.yml`).
- **Compile:** `yarn build` (root) builds `packages/bdfd-core` and `packages/db`, then `apps/bot` and `apps/api`, each with SWC `src` → `dist` per its own `.swcrc`, and `apps/web` with `next build`.
- **Typecheck:** `yarn typecheck` (root) runs `tsc --noEmit` for every workspace (bdfd-core, db, bot, api, web). Shared compiler options are in `tsconfig.base.json`.
- **Lint / format:** `yarn lint` / `yarn lint:fix` (ESLint flat config in `eslint.config.js`); `yarn format` / `yarn format:check` (Prettier).
- **Test:** `yarn test` (Vitest, one-shot) / `yarn test:watch`. Test files are colocated as `<module>.test.ts` next to the module they cover (e.g. `bdscript-validation.test.ts`) and excluded from the SWC build output (each `.swcrc` `exclude`) so they never ship in the production image. **Rule: new non-trivial pure logic (parsers, validators, formatters — anything with real edge cases) gets unit tests in the same change that introduces it.** CI (`.github/workflows/test.yml`) runs typecheck, lint, format-check, tests, and build on every push/PR to `main`/`v4`.
- **Docker:** Compose files pull `ghcr.io/oriel-beck/application-bot` from GitHub Container Registry (GitHub Packages). Use `docker compose pull` then `up -d` to run the published image, or `docker compose up --build` to compile from this tree. The image is built from the **repo root** with `apps/bot/Dockerfile` (it needs the core package); inside it the layout is unchanged (`/app/src`, `/app/json`, `/app/drizzle`). When a workspace is added, copy its `package.json` into the Dockerfile's install stage, or `yarn install --immutable` fails. CI publishes on push to `v4`/`main` and `v*.*.*` tags (`.github/workflows/publish-image.yml`). A `validate` service runs first and fails `up` if `config.json`, required env vars, or question JSON are invalid. `config.json` is bind-mounted at runtime and must not be copied into the image.
- **Drizzle CLI:** `drizzle-kit` in the bot's devDependencies; run it from `apps/bot/` (`drizzle.config.ts` points at `packages/db/src/bot-schema.ts`).

## JSON assets

- `json/base-questions.json` — seed/reference question data used by the questions flow (see question manager/command usage when changing). Required at startup; host `./json` shadows the image copy.
- `json/rand-questions.json` — optional runtime/merged random questions (`{ id, question }[]`). Gitignored; validated only when present.
- `json/international-support.json` — locale strings for the international support forum (`@lib/international-support-register.js`).

## Conventions for edits (agent checklist)

1. **New module:** create `src/modules/<module>/` with Sapphire pieces + optional `managers/` default export extending `BaseManager` with a **unique** `name`; add module string to **`src/index.ts`** `enabledModules`; extend **`src/augments.d.ts`** if a manager is added.
2. **DB change:** edit **`packages/db/src/bot-schema.ts`**, generate/author migrations under **`drizzle/`**, keep **`drizzle/meta/_journal.json`** consistent with project practice.
3. **New slash command:** place under the right module’s `commands/`, use existing commands as templates (`ApplyOptions`, preconditions, `registerApplicationCommands`).
4. **Buttons/modals/selects:** prefer **constants** in `src/lib/constants/custom-ids.ts` — colon-delimited ids; reuse **`ForumCustomIDs`** / **`ShareCustomIDs`** when touching those modules (or module-local constants if a pattern truly diverges).
5. **Staff/guild assumptions:** respect **`container.config`** shape from `config.d.ts` — IDs are strings in config; code often uses `BigInt()` where Discord snowflakes are required.
6. **Messages use Components V2, never embeds.** Build replies with `@lib/components-v2.js`: `Card` (embed-like API → one container), `text()`, `fileComponent()` for attachments, then `v2Message(parts, { ephemeral })` for send/reply/editReply or `v2Edit(parts)` when editing a message that may still be a pre-V2 embed message (`.catch(() => null)` so an unconvertible old message is left as is). `withoutActionRows(message)` strips buttons. A V2 message has no `content`/`embeds`, max 4000 characters of text and 40 components. **Exception:** `/simulate` output stays as real embeds (it previews what a BDFD command would send).

## Documentation sync (do this whenever you change code)

**Treat doc updates as part of the same change**, not a follow-up. Before you finish a task that touched `src/`:

1. **`docs/module-map/<module>.md`** — If you added/removed/renamed commands, listeners, interaction handlers, managers, or materially changed flows, update that module’s map (paths, table rows, custom id prefixes). If you changed **`src/lib/`** pieces used by several modules (e.g. `command-utils/`, `constants/custom-ids.ts`), update every affected module map.
2. **`README.md`** — If setup steps, env/config shape, or other user-facing overview text should change, update it in the same PR/session.
3. **`AGENTS.md`** — Only if you changed global conventions (startup, `enabledModules`, config contract, agent checklist itself).

There is **no** separate `docs/module-plans/` tree; long “roadmap” docs were removed. Prefer short, accurate **module map** updates over duplicate planning files.

## Known gaps / TODOs

- None tracked centrally in `README.md`; use issues or your own tracker for future work.

---

_Cursor loads `.cursor/rules/*.mdc` for extra guidance; this file remains the detailed repo map._
