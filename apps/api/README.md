# @application-bot/api

HTTP API of the BDFD AI website: a ChatGPT/Claude-style chat on top of the bot's BDFD AI (`packages/bdfd-core`). Fastify, Drizzle (Postgres), Redis, OpenRouter.

The frontend (`apps/web`, Next.js) runs on Vercel and forwards `/api/*` here with a shared secret. The API runs on the VPS next to the bot and uses the bot's Postgres, Redis and Chroma.

## Who can use it

- **Discord login only** (OAuth scope `identify`). The callback is `${PUBLIC_URL}/api/auth/callback`; it must be listed under the Discord application's OAuth2 redirects.
- Only **current members of the BDFD server** (`GUILD_ID`). Membership and roles are read with the bot's token (`GET /guilds/{guild}/members/{user}`, no privileged intent), re-checked at most every 5 minutes per user (Redis `bdfd-web:access:<version>:<user>`).
- On top of that, the bot owner's **`/ai-access`** rules (bot tables `ai_access_*`): blocked users, then blocked roles, then allowed roles (if any are set). See `docs/module-map/bdfd-ai.md`. The bot bumps `bdfd-web:access-version` on every change, which invalidates the cache.
- Sessions: a random token in the `bdfd_session` cookie (HttpOnly, Secure, SameSite=Lax, 30 days); only its SHA-256 is stored (`web.sessions`).

## Limits and cost

- Claude-style windows: a **5-hour session** and a **week**, each starting with the first question after the previous one ended (`web.usage_windows`). Usage is what OpenRouter charged (`usage.cost`), **minus repair retries** (free to the user). A question is refused while either window is at its limit; one answer may go past it.
- Limits come from `/ai-access limit` (most generous of the default and the member's roles), else `DEFAULT_SESSION_USD` / `DEFAULT_WEEKLY_USD`.
- **Global daily cap** `DAILY_CAP_USD` (all users, repairs included, per UTC day): questions get 503 `daily_cap` until midnight UTC.
- Every answer is a row in `web.usage_events` (cost, repair cost, tokens, model).

## Models

From OpenRouter's catalog (cached for an hour). Offered: models with tool calls, text output, at least `MIN_CONTEXT` tokens and a fixed price; `:free` and `:batch` variants are left out. **Premium** (listed, not usable yet): above `PREMIUM_MAX_PROMPT_PER_M` / `PREMIUM_MAX_COMPLETION_PER_M` (USD per million tokens) or matching `PREMIUM_BLOCKLIST` globs. `RECOMMENDED_MODELS` is the default list, in order; `DEFAULT_MODEL` is used when a chat names none. The defaults come from the model eval (`packages/bdfd-core/src/scripts/eval-models.ts`).

## Chats from Discord

Mention/reply answers in support posts, intl posts and tickets are logged by the bot (`ai_exchange_log`). `GET /api/chats` first imports the user's new ones: one chat per post or ticket (source `discord`). The post's owner gets every exchange in it (questions from others carry `askedByName`); someone else who asked gets their own exchanges. Imported chats can be continued on the site. `web.imported_exchanges` prevents duplicates.

## Endpoints

All JSON. Errors: `{ error: <code>, message }` (+ details). Every route except `/api/health`, `/api/auth/*` and `/api/me` needs a session and access (401 `unauthenticated`, 403 `no_access` with `reason`).

| Route                                 | What                                                                                                                                                                 |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/health`                     | `{ ok, rag }` (no proxy secret needed)                                                                                                                               |
| `GET /api/auth/login`                 | Redirect to Discord                                                                                                                                                  |
| `GET /api/auth/callback`              | Sign in; redirects to `/` or `/?login_error=<reason>` (`not_member`, `blocked_user`, `blocked_role`, `no_allowed_role`, `state`, `discord`, `cancelled`)             |
| `POST /api/auth/logout`               |                                                                                                                                                                      |
| `GET /api/me`                         | User, `access` (`allowed`, or `reason` + `message`), `usage` (`session`/`week`: `usedUsd`, `limitUsd`, `resetsAt`), `defaultModel`                                   |
| `GET /api/models?q=`                  | `recommended`, and `results` of a search over all offered models                                                                                                     |
| `GET /api/chats`                      | The user's chats, newest first (imports Discord exchanges first)                                                                                                     |
| `POST /api/chats`                     | `{ model? }` → new empty chat                                                                                                                                        |
| `GET /api/chats/:id`                  | Chat, messages, `running`                                                                                                                                            |
| `PATCH /api/chats/:id`                | `{ title?, model? }`                                                                                                                                                 |
| `DELETE /api/chats/:id`               |                                                                                                                                                                      |
| `POST /api/chats/:id/messages`        | `{ content, model? }` → server-sent events (below). 409 `busy`, 400 `model_unavailable`, 429 `limit_reached` (`window`, `resetsAt`), 503 `daily_cap` / `unavailable` |
| `POST /api/chats/:id/stop`            | Stop the answer in progress                                                                                                                                          |
| `GET /api/artifacts`                  | Saved code, with the latest version number                                                                                                                           |
| `POST /api/artifacts`                 | `{ title, code, language?, messageId? }` → version 1                                                                                                                 |
| `GET /api/artifacts/:id`              | Artifact and every version, newest first                                                                                                                             |
| `POST /api/artifacts/:id/versions`    | `{ code, note? }` → next version                                                                                                                                     |
| `PATCH /api/artifacts/:id` / `DELETE` | Rename / delete                                                                                                                                                      |
| `POST /api/check`                     | `{ code }` → `{ diagnostics }` (like `/check-code`)                                                                                                                  |
| `POST /api/simulate`                  | `{ code, args? }` → `SimResult` (like `/simulate`, the user is the author)                                                                                           |

**Answer stream** (`text/event-stream`): `start` `{ userMessage }`, then `status` `{ status: searching | checking | repairing }`, `text` `{ delta }` and `reset` (drop the text shown so far), then `done` `{ message, cost }` or `error` `{ code, message }` (`stopped`, `validation`, `empty`, `provider_refused`, `rate_limited`, `failed`). The answer is saved even if the browser disconnects; failures are saved as `status: error` messages (not sent back to the model as history). One answer at a time per user. **The API keeps answers in progress in memory, so run one instance.**

## Security

- `PROXY_SECRET` (required in production): every request except `/api/health` must carry it in `x-bdfd-proxy-secret`, so only the frontend's proxy reaches the API.
- CSRF: only JSON bodies are accepted (no `text/plain`, forms) and a state-changing request with an `Origin` other than `PUBLIC_URL` is refused; the cookie is SameSite=Lax.

## Alerts (ntfy)

To `NTFY_URL`/`NTFY_TOPIC`, each at most once per 6 hours: the OpenRouter key at `KEY_USAGE_ALERT_RATIO` of its limit, a balance under `LOW_BALANCE_USD` (both checked every 15 minutes), OpenRouter refusing a request (402/403), and the daily cap reached.

## Run

Config is environment variables (`src/config.ts`, example: `.env.api.example` at the repo root). With Docker (repo root):

```sh
docker compose -f docker-compose.infra.yml --profile web up -d api   # VPS (networks infra + edge)
docker compose --profile web up -d api                               # local stack, port 127.0.0.1:3001
```

Migrations (`apps/api/drizzle`, Postgres schema `web`) run at startup. After changing `src/db/schema.ts`: `cd apps/api && DATABASE_URL=… npx drizzle-kit generate --name <name>`. The first migration's `CREATE SCHEMA` was edited to `IF NOT EXISTS` (the migrator creates `web` for its own table first); do the same if drizzle-kit ever emits it again.

Local development: `yarn build:api`, then `node apps/api/dist/index.js` from the repo root (it reads `json/bdscript-functions.json` from the working directory, or `DATA_DIR`).
