# API

The bot's internal HTTP API (Fastify). It isn't published: the bot reaches it at `http://api:3001`
on the compose network.

- **Re-ingest** (`src/reingest.ts`): rebuilds the BDFD AI data in Chroma (wiki, BDFD API, guide
  channels) and `json/bdscript-functions.json`, daily by cron and on the bot's `/reingest`. When a
  run succeeds it publishes on Redis `bdfd-ai:reingest:done` and the bot reloads. Run one instance.
- **Alerts** (`src/alerts.ts`): ntfy notices for a failed daily re-ingest, the OpenRouter key near
  its limit and a low OpenRouter balance (checked every 15 minutes).

| Route                         | What                                                   |
| ----------------------------- | ------------------------------------------------------ |
| `GET /api/health`             | `{ ok: true }`                                         |
| `GET /api/internal/reingest`  | The run in progress, else the last finished one        |
| `POST /api/internal/reingest` | Start a run (202), or 409 with the one already running |

`/api/internal/*` needs `Authorization: Bearer <INTERNAL_API_TOKEN>` (404 when the token isn't set).

Settings come from the shared `.env`: `OPENROUTER_API_KEY` (required), `INTERNAL_API_TOKEN`,
`REDIS_HOST`, `CHROMA_URL`, `BOT_TOKEN` (reads the guide channels), and optionally `REINGEST_CRON`,
`REINGEST_TIMEZONE`, `NTFY_URL`, `NTFY_TOPIC`, `LOW_BALANCE_USD`, `KEY_USAGE_ALERT_RATIO`, `PORT`,
`HOST`, `DATA_DIR`. The defaults are in `src/config.ts`.
