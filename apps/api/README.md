# @application-bot/api

HTTP API of the BDFD AI website: a ChatGPT/Claude-style chat on top of the bot's BDFD AI (`packages/bdfd-core`). Fastify, Drizzle (Postgres), Redis, OpenRouter.

Everything runs on the VPS at **https://bdfd-ai.com** (`www.` and the old `bdfd-ai.duckdns.org` redirect there): the edge Caddy (`deploy/vps/edge/Caddyfile`) sends `/api/*` to this API and everything else to the frontend (`apps/web`, Next.js), so both share one origin. The API runs on the VPS next to the bot and uses the bot's Postgres, Redis and Chroma.

## Who can use it

- **Discord login only** (OAuth scope `identify`). The callback is `${PUBLIC_URL}/api/auth/callback`; it must be listed under the Discord application's OAuth2 redirects.
- Only **current members of the BDFD server** (`GUILD_ID`). Membership and roles are read with the bot's token (`GET /guilds/{guild}/members/{user}`, no privileged intent), re-checked at most every 5 minutes per user (Redis `bdfd-web:access:<version>:<user>`).
- On top of that, the access rules (bot tables `ai_access_*`, edited with the bot's `/ai-access` or the admin pages, both through `AccessRulesStore` in `packages/db/src/access-rules.ts`): an account's status wins (`allowed` skips the role rules, `blocked` denies, `restricted` = read-only: no questions), then blocked roles, then allowed roles (if any are set). See `docs/module-map/bdfd-ai.md`. Every change bumps `bdfd-web:access-version`, which invalidates the cache.
- The bot owner (`OWNER`) always has access, premium and every admin scope.
- Sessions: a random token in the `bdfd_session` cookie (HttpOnly, Secure, SameSite=Lax, 30 days); only its SHA-256 is stored (`web.sessions`).

## Limits and cost

- Claude-style windows: a **5-hour session** and a **week**, each starting with the first question after the previous one ended (`web.usage_windows`). Usage is what OpenRouter charged (`usage.cost`), **minus repair retries** (free to the user). A question is refused while either window is at its limit; one answer may go past it.
- Limits: an account's override if it has one; otherwise the most generous of the default limit (`/ai-access limit` or the admin pages, else `DEFAULT_SESSION_USD` / `DEFAULT_WEEKLY_USD`), the member's roles' limits and, for premium accounts, the premium limits.
- **Global daily cap** (`limits` setting, default `DAILY_CAP_USD`) (all users, repairs included, per UTC day): questions get 503 `daily_cap` until midnight UTC.
- Every answer is a row in `web.usage_events` (cost, repair cost, tokens, model).

## Admin pages (`/api/admin/*`, `src/routes/admin.ts`)

Admins hold **scopes** (`src/scopes.ts`), granted to a Discord user or a role of the BDFD server (`web.admin_grants`). Granting needs `admins.grant`, and even then an admin can only grant or revoke scopes they hold themselves. **Only the owner can grant or revoke `admins.grant`.** The owner's access and scopes can't be changed. Admins see usage and rules, never other users' chats or saved code, except answers a user chose to rate (see Feedback). Every change goes to `web.audit_log`.

| Scope                  | Lets them                                                                                                                                              |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `usage.view`           | Overview (spend today/7/30 days, active users, top models, OpenRouter key and balance), the account list and account pages                             |
| `settings.maintenance` | Maintenance mode + message: everyone without a scope gets 503 `maintenance` (`/api/me` still answers, with `maintenance`)                              |
| `settings.models`      | Default and recommended models, premium price thresholds and blocklist (checked against the catalog: unknown models and a premium default are refused) |
| `settings.limits`      | Premium limits and the daily cap                                                                                                                       |
| `access.roles`         | Allowed/blocked roles, role limits and the default limit                                                                                               |
| `access.accounts`      | Account status (allowed/blocked/restricted + reason), limit overrides (replace the role limits, even lower), resetting an account's usage windows      |
| `accounts.premium`     | Premium on/off with an optional end date: premium models plus at least the premium limits                                                              |
| `audit.view`           | The audit log                                                                                                                                          |
| `feedback.view`        | Rated answers (with their question and the saved code sent along) and marking them reviewed with a note                                                |
| `admins.grant`         | See grants; grant or revoke scopes they hold (never `admins.grant` itself)                                                                             |

Settings (`web.settings`, `src/settings.ts`) default to the environment until changed; `DELETE /api/admin/settings/:key` goes back to it.

| Route                                                                                                                                            | Scope                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| `GET /api/admin/scopes`                                                                                                                          | any (all scopes + the caller's)                       |
| `GET /api/admin/overview`                                                                                                                        | `usage.view`                                          |
| `GET /api/admin/settings`; `PUT`/`DELETE /api/admin/settings/{maintenance,models,limits}`                                                        | any to read; the setting's scope to change            |
| `GET /api/admin/models?q=`                                                                                                                       | `settings.models`                                     |
| `GET /api/admin/guild/roles`                                                                                                                     | `access.roles` or `admins.grant`                      |
| `GET /api/admin/access/roles`; `PUT`/`DELETE /api/admin/access/roles/:role` (`{ mode }`); `PUT`/`DELETE /api/admin/access/limits/:role\|default` | `access.roles`                                        |
| `GET /api/admin/accounts?q=&filter=&offset=`; `GET /api/admin/accounts/:id`                                                                      | `usage.view`, `access.accounts` or `accounts.premium` |
| `PUT /api/admin/accounts/:id/status` (`{ status, reason }`), `PUT`/`DELETE .../limits`, `POST .../reset-usage`                                   | `access.accounts`                                     |
| `PUT /api/admin/accounts/:id/premium` (`{ premium, until? }`)                                                                                    | `accounts.premium`                                    |
| `GET /api/admin/admins`; `PUT /api/admin/admins/{user,role}/:id` (`{ scopes }`, empty = remove)                                                  | `admins.grant`                                        |
| `GET /api/admin/audit?before=&limit=`                                                                                                            | `audit.view`                                          |
| `GET /api/admin/feedback?rating=&status=&model=&before=&limit=`; `PUT /api/admin/feedback/:id` (`{ reviewed?, note? }`)                          | `feedback.view`                                       |

## Models

From OpenRouter's catalog (cached for an hour). Offered: models with tool calls, text output, at least `MIN_CONTEXT` tokens and a fixed price; `:free` and `:batch` variants are left out. **Premium** (only premium accounts may use them): above `PREMIUM_MAX_PROMPT_PER_M` / `PREMIUM_MAX_COMPLETION_PER_M` (USD per million tokens) or matching `PREMIUM_BLOCKLIST` globs. `RECOMMENDED_MODELS` is the default list, in order; `DEFAULT_MODEL` is used when a chat names none. All of these are only the defaults of the `models` setting (admin pages). The defaults come from the model eval (`packages/bdfd-core/src/scripts/eval-models.ts`).

## Feedback

Users can rate an assistant answer thumbs up or down (`PUT /api/chats/:id/messages/:messageId/feedback`, `{ rating, reasons?, comment? }`; reasons `wrong_code`, `made_up`, `not_answered`, `unclear`, `other`). A rating copies the question, the saved code sent with it, the answer, its model and wiki sources into `web.feedback`, so admins with `feedback.view` see the context without access to the chat. One rating per answer: rating again replaces it and reopens its review; `DELETE` takes it back. Ratings are kept `FEEDBACK_DAYS` (180) days, purged hourly. `GET /api/chats/:id` returns each answer's own rating as `feedback`.

## Chats from Discord

Mention/reply answers in support posts, intl posts and tickets are logged by the bot (`ai_exchange_log`). `GET /api/chats` first imports the user's new ones: one chat per post or ticket (source `discord`). The post's owner gets every exchange in it (questions from others carry `askedByName`); someone else who asked gets their own exchanges. Imported chats can be continued on the site. `web.imported_exchanges` prevents duplicates.

## Endpoints

All JSON. Errors: `{ error: <code>, message }` (+ details). Every route except `/api/health`, `/api/auth/*` and `/api/me` needs a session and access (401 `unauthenticated`, 403 `no_access` with `reason`).

| Route                                                                                          | What                                                                                                                                                                                                                                                                |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/health`                                                                              | `{ ok, rag }` (never needs the proxy secret)                                                                                                                                                                                                                        |
| `GET /api/auth/login`                                                                          | Redirect to Discord                                                                                                                                                                                                                                                 |
| `GET /api/auth/callback`                                                                       | Sign in; redirects to `/` or `/?login_error=<reason>` (`not_member`, `blocked_user`, `blocked_role`, `no_allowed_role`, `state`, `discord`, `cancelled`)                                                                                                            |
| `POST /api/auth/logout`                                                                        |                                                                                                                                                                                                                                                                     |
| `GET /api/me`                                                                                  | User, `scopes`, `maintenance`, `access` (`allowed` + `canAsk`, or `reason` + `message`), `premium`, `usage` (`session`/`week`: `usedUsd`, `limitUsd`, `resetsAt`), `defaultModel`                                                                                   |
| `GET /api/models?q=`                                                                           | `recommended`, and `results` of a search over all offered models                                                                                                                                                                                                    |
| `GET /api/chats`                                                                               | The user's chats, pinned first, then newest first (imports Discord exchanges first)                                                                                                                                                                                 |
| `POST /api/chats`                                                                              | `{ model? }` → new empty chat                                                                                                                                                                                                                                       |
| `GET /api/chats/:id`                                                                           | Chat, messages (answers carry the user's `feedback`), `running`                                                                                                                                                                                                     |
| `PATCH /api/chats/:id`                                                                         | `{ title?, model?, pinned? }`                                                                                                                                                                                                                                       |
| `DELETE /api/chats/:id`                                                                        |                                                                                                                                                                                                                                                                     |
| `POST /api/chats/:id/messages`                                                                 | `{ content, model?, refs? }` (`refs`: up to 5 saved-code ids attached with @) → server-sent events (below). 403 `restricted`, 409 `busy`, 400 `model_unavailable`, 403 `premium_model`, 429 `limit_reached` (`window`, `resetsAt`), 503 `daily_cap` / `unavailable` |
| `POST /api/chats/:id/stop`                                                                     | Stop the answer in progress                                                                                                                                                                                                                                         |
| `PUT`/`DELETE /api/chats/:id/messages/:messageId/feedback`                                     | Rate an answer / take the rating back (see Feedback)                                                                                                                                                                                                                |
| `GET /api/artifacts?trash=1`                                                                   | Saved code with its trigger and latest version number; `trash=1` lists the trash instead. Also `keepDays`                                                                                                                                                           |
| `POST /api/artifacts/suggest-title`                                                            | `{ code, messageId? }` → `{ title }`, a name from `NAMING_MODEL` (falls back to the question's words; free to the user)                                                                                                                                             |
| `POST /api/artifacts`                                                                          | `{ title, code, language?, trigger?, messageId? }` → version 1. 409 `name_taken` (`existing`) if the user has saved code with that name                                                                                                                             |
| `GET /api/artifacts/:id`                                                                       | Artifact and every version, newest first                                                                                                                                                                                                                            |
| `POST /api/artifacts/:id/versions`                                                             | `{ code, note? }` → next version                                                                                                                                                                                                                                    |
| `POST /api/artifacts/:id/revert`                                                               | `{ version }` → a new version with that version's code                                                                                                                                                                                                              |
| `PATCH /api/artifacts/:id`                                                                     | `{ title?, trigger? }` (an empty trigger clears it; 409 `name_taken`)                                                                                                                                                                                               |
| `DELETE /api/artifacts/:id`; `POST /api/artifacts/trash` (`{ ids }`)                           | Move to the trash                                                                                                                                                                                                                                                   |
| `POST /api/artifacts/:id/restore` (`{ override? }`); `POST /api/artifacts/restore` (`{ ids }`) | Restore from the trash. One: 409 `name_taken` unless `override` (the other one goes to the trash). Several: name clashes stay in the trash, listed in `conflicts`                                                                                                   |
| `POST /api/artifacts/purge`                                                                    | `{ ids }`: delete from the trash for good                                                                                                                                                                                                                           |
| `POST /api/check`                                                                              | `{ code }` → `{ diagnostics }` (like `/check-code`)                                                                                                                                                                                                                 |
| `POST /api/simulate`                                                                           | `{ code, args? }` → `SimResult` (like `/simulate`, the user is the author)                                                                                                                                                                                          |

**Answer stream** (`text/event-stream`): `start` `{ userMessage }`, then `status` `{ status: searching | checking | repairing }`, `text` `{ delta }` and `reset` (drop the text shown so far), then `done` `{ message, cost }` or `error` `{ code, message }` (`stopped`, `validation`, `empty`, `provider_refused`, `rate_limited`, `failed`). The answer is saved even if the browser disconnects; failures are saved as `status: error` messages (not sent back to the model as history). One answer at a time per user. **The API keeps answers in progress in memory, so run one instance.**

## Saved code

Names are unique per user (case and spacing ignored) among saved code outside the trash. An optional `trigger` is the BDFD command trigger. Every save is a new version; the trash and replaced versions are kept `TRASH_DAYS` (30) days, purged hourly.

## Security

- `PROXY_SECRET` (optional, unused on the VPS): if set, every request except `/api/health` must carry it in `x-bdfd-proxy-secret`. Only for a frontend hosted elsewhere that proxies `/api`.
- `/api/internal/*` (the bot's routes): need `Authorization: Bearer <INTERNAL_API_TOKEN>` (shared `.env`), answer 404 when the token isn't set or the request came through the edge Caddy (it adds `X-Forwarded-For`), so only the compose network reaches them.
- CSRF: only JSON bodies are accepted (no `text/plain`, forms) and a state-changing request with an `Origin` other than `PUBLIC_URL` is refused; the cookie is SameSite=Lax.

## Re-ingest

The API runs the ingest (wiki, BDFD API and guide channels into Chroma, `src/reingest.ts`) so it reloads its own caches: **daily at midnight Israel time** (cron `REINGEST_CRON`, default `0 0 * * *`, in `REINGEST_TIMEZONE`, default `Asia/Jerusalem`; skipped if a run is already going; a failed run sends an ntfy alert and the next try is the next scheduled run; a run missed while the API was down is not made up), and when the bot's owner `/reingest` calls `POST /api/internal/reingest` (202 with the run, 409 with the one already running; `GET` returns the run in progress or the last one, with `progress` and then `outcome` or `error`). After a success it writes `json/bdscript-functions.json` (the shared `json/` mount must be writable by the container's `node` user, uid 1000), records the time (`bdfd-ai:reingest:last` in Redis) and publishes the outcome on Redis `bdfd-ai:reingest:done`; the bot reloads on that. The Discord guide channels come from `config.json` (mounted read-only) and `BOT_TOKEN`. One run at a time, in memory: run one instance.

## Alerts (ntfy)

To `NTFY_URL`/`NTFY_TOPIC`, each at most once per 6 hours: the OpenRouter key at `KEY_USAGE_ALERT_RATIO` of its limit, a balance under `LOW_BALANCE_USD` (both checked every 15 minutes), OpenRouter refusing a request (402/403), the daily cap reached, and a failed daily re-ingest.

## Run

Config is environment variables (`src/config.ts`, example: `.env.api.example` at the repo root). With Docker (repo root):

```sh
docker compose -f docker-compose.infra.yml --profile web up -d api   # VPS (networks infra + edge)
docker compose --profile web up -d api                               # local stack, port 127.0.0.1:3001
```

Migrations (`apps/api/drizzle`, Postgres schema `web`) run at startup; back up the `web` schema before deploying one. After changing `packages/db/src/web-schema.ts`: `cd apps/api && DATABASE_URL=… npx drizzle-kit generate --name <name>`. The first migration's `CREATE SCHEMA` was edited to `IF NOT EXISTS` (the migrator creates `web` for its own table first); do the same if drizzle-kit ever emits it again.

Local development: `yarn build:api`, then `node apps/api/dist/index.js` from the repo root (it reads `json/bdscript-functions.json` from the working directory, or `DATA_DIR`).
