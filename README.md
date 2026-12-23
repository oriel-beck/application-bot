# Application Bot v4

Hopefully v5 will be stateless...

## Repository layout

Yarn workspaces monorepo:

- `apps/bot/` — the Discord bot (`src/`, `drizzle/`, `Dockerfile`). Its AI answers go through OpenRouter.
- `apps/api/` — the bot's internal API (`apps/api/README.md`): runs the BDFD AI re-ingest; image `ghcr.io/oriel-beck/application-bot-api`.
- `packages/bdfd-core/` — the BDFD AI core (RAG answer loop, OpenRouter client and default model, BDScript validator and simulator, wiki/function indexes, ingest), shared by the bot and the API.
- `packages/db/` — the bot's database tables (`bot-schema.ts`).
- Repo root — compose files, `json/`, `config.json`, `.env`, shared tooling config.

From the root: `yarn install`, `yarn build`, `yarn typecheck`, `yarn test`, `yarn lint`. Build single apps with `yarn build:bot`, `yarn build:api` (not `yarn workspace … build`: `swc` is a root dependency).

## Requirements

- Docker
- Docker compose
- Existing Docker network `infra` on the VPS with:
  - Postgres available as `postgres:5432`
  - Redis available as `redis:6379`

## Bot setup

1. Copy `.env.example` to `.env` and fill all required values.

```env
BOT_TOKEN=*****
DATABASE_URL=postgresql://appbot:*****@postgres:5432/appbot
POSTGRES_USER=appbot
POSTGRES_PASSWORD=*****
POSTGRES_DB=appbot
OWNER=YOUR_DISCORD_ID
REDIS_HOST=redis
OPENROUTER_API_KEY=*****
# Optional: answer model (default google/gemini-3.1-flash-lite)
# BOT_AI_MODEL=google/gemini-3.1-flash-lite
CHROMA_URL=http://chroma:8000
# Shared by the bot and the API, for /reingest (openssl rand -hex 32)
INTERNAL_API_TOKEN=*****
# Optional: API alerts to an ntfy topic
# NTFY_TOPIC=
```

2. Create a config file named `config.json` in the main directory. Required IDs must be Discord snowflakes (digits only). Empty strings and placeholders fail startup validation.

Optional channel keys may be omitted: `variable_guides`, `limiter_guides`, `faq`, `bot_commands_1`, `bot_commands_2`. If present, they must also be snowflakes.

```json
{
  "channels": {
    "pending": "",
    "denied": "",
    "accepted": "",
    "report": "",
    "staff": "",
    "support": "",
    "international_support": "",
    "bug_reports": "",
    "tips": "",
    "variable_guides": "",
    "limiter_guides": "",
    "faq": "",
    "bot_commands_1": "",
    "bot_commands_2": "",
    "wiki": "",
    "share_your_bot": ""
  },
  "roles": {
    "mod": "",
    "trial_support": "",
    "required_role": "",
    "staff": ""
  },
  "support_tags": {
    "resolved": "",
    "complex": "",
    "question": "",
    "code_error": "",
    "wiki_error": ""
  },
  "international_support_tags": {
    "resolved": "",
    "turkish": "",
    "russian": "",
    "french": "",
    "spanish": "",
    "portuguese": "",
    "arabic": "",
    "german": "",
    "dutch": "",
    "hindi": "",
    "polish": "",
    "italian": "",
    "czech": "",
    "greek": "",
    "hungarian": "",
    "other": ""
  },
  "bug_report_tags": {
    "resolved": "",
    "website": "",
    "app": "",
    "bdl": "",
    "bdfd_wiki": "",
    "flowcharts": "",
    "not_a_bug": ""
  },
  "categories": {
    "tickets": ""
  },
  "guild": "THE_INITIAL_GUILD"
}
```

3. Keep `json/base-questions.json` on the host (Compose bind-mounts `./json` over the image copy). It must be a non-empty JSON array of question strings. `json/rand-questions.json` is optional (created at runtime); if you add it, it must be an array of `{ "id", "question" }` objects with unique ids.

`docker compose up` runs a **validate** service first. Missing or invalid `config.json`, `.env`, or question JSON aborts the stack.

## Images (GitHub Packages)

Two images are published to GitHub Container Registry: the bot [`ghcr.io/oriel-beck/application-bot`](https://github.com/oriel-beck/application-bot/pkgs/container/application-bot) and its API `ghcr.io/oriel-beck/application-bot-api` (override `APPBOT_API_IMAGE`).

Pushes to `v4` / `main` and version tags (`v1.2.3`) build and push via [`.github/workflows/publish-image.yml`](.github/workflows/publish-image.yml). Tags include `latest`, the branch name, and the git SHA.

After the first publish, open the package on GitHub and set visibility to **Public** if it is still private (linked packages often inherit the repo’s visibility). Public images can be pulled without logging in.

Override the image with `APPBOT_IMAGE` if you fork the repo or pin a digest:

```env
APPBOT_IMAGE=ghcr.io/oriel-beck/application-bot:sha-abc1234
```

`config.json` is **not** baked into the image. Create it on the host before `docker compose up` (Compose bind-mounts it). A missing file can make Docker create a directory at that path.

## Startup

### Local (includes Postgres + Redis)

Pull the published image and start:

```bash
docker compose pull
docker compose up -d
```

Build from this tree instead of pulling:

```bash
docker compose up --build
```

### VPS / shared infra (uses existing Postgres + Redis)

1. Ensure the shared services are running on the VPS (`postgres` and `redis` on network `infra`; see `deploy/vps/README.md`).
2. Build from the checkout and start the bot and the API:

```bash
git pull --ff-only
docker compose -f docker-compose.infra.yml build appbot api
docker compose -f docker-compose.infra.yml up -d appbot api
```

The bot runs its database migrations at startup.

### BDFD AI data (Chroma)

`up` does not ingest. The API re-ingests the wiki, BDFD API and guide channels **daily at midnight Israel time** (`REINGEST_CRON` / `REINGEST_TIMEZONE`), and the owner can run **`/reingest`** at any time, which asks the API to run it now (needs `INTERNAL_API_TOKEN` in `.env`, shared by both). The bot refreshes its caches without a restart. On a fresh install run `/reingest` once (or `docker compose --profile ingest run --rm ingestor` before starting the bot). Needs `OPENROUTER_API_KEY`.

## Lint and format

- `yarn lint` — run ESLint
- `yarn lint:fix` — run ESLint with auto-fix
- `yarn format` — format files with Prettier
- `yarn format:check` — check formatting without writing

## Legal

- [Privacy Policy](docs/legal/privacy-policy.html) ([markdown](docs/legal/privacy-policy.md))
- [Terms of Service](docs/legal/terms-of-service.html) ([markdown](docs/legal/terms-of-service.md))

Discord rejects `github.com/.../blob/...` links (“URL is not allowed”). Host the HTML pages with **GitHub Pages**:

1. Push these files to the default branch.
2. Repo **Settings → Pages → Build and deployment**: Source **Deploy from a branch**, Branch **`main`** (or your default), Folder **`/docs`**.
3. Wait a minute, then use:
   - Home: `https://oriel-beck.github.io/application-bot/`
   - Privacy: `https://oriel-beck.github.io/application-bot/legal/privacy-policy.html`
   - Terms: `https://oriel-beck.github.io/application-bot/legal/terms-of-service.html`
   - Legal index: `https://oriel-beck.github.io/application-bot/legal/`

Also paste those same URLs into the app’s **General Information** Privacy Policy / Terms of Service fields if present.
