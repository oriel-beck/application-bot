# VPS shared services

The VPS (`ssh bothost`) runs application-bot (checkout `/root/bdfd-bot`, `docker-compose.infra.yml`
at the repo root) on top of these shared services. Each folder is its own compose project and this
folder is their source. Postgres, edge and portainer still run from older copies in
`/root/infra/<folder>` (the same files plus the `.env`): edit here, copy the change there and run
`docker compose up -d` in that folder. Redis was started from `/root/ai-bot/deploy/redis`, which no
longer exists; manage it from `deploy/vps/redis` in the checkout. The compose project names match
(`ai-bot-*`), so a service can move here with `docker compose down` there and `up -d` here (its
volume is kept; copy its `.env` first).

| Folder       | Container             | What                                                                                                                                               |
| ------------ | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `postgres/`  | `ai-bot-postgres`     | TimescaleDB 18, network `infra` (`postgres:5432`). Database `appbot`                                                                               |
| `redis/`     | `ai-bot-redis`        | Redis 8, network `infra` (`redis:6379`)                                                                                                            |
| `edge/`      | `ai-bot-edge-caddy-1` | Caddy on ports 80/443 for every site (`Caddyfile`), network `edge`: the BDFD AI site `bdfd-ai.com` (application-bot's `api` + `web`) and Portainer |
| `portainer/` | `ai-bot-portainer`    | Portainer EE at `portainer.bdfd-ai.duckdns.org`                                                                                                    |

Order on a fresh host: `docker network create infra && docker network create edge`, then
postgres, redis, the apps, edge, portainer.

These came from the Nabu project's deploy (`oriel-beck/assistant`, shut down on 2026-12-08). The
compose project and volume names (`ai-bot-*`) were kept on purpose so the running containers and
their data are adopted; don't rename them without migrating the volumes.

`.env` files here are not committed: `postgres/.env` holds `POSTGRES_PASSWORD` (the same one as in
application-bot's `DATABASE_URL`), `portainer/.env` optionally `PORTAINER_LICENSE_KEY`.
