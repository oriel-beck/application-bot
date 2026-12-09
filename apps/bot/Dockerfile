# Built from the repo root (monorepo): docker build -f apps/bot/Dockerfile .
FROM node:22 AS base
RUN corepack enable
WORKDIR /app

FROM base AS installer
COPY package.json yarn.lock .yarnrc.yml ./
COPY .yarn/releases .yarn/releases
# Every workspace's package.json must be here, or `--immutable` sees a lockfile change.
COPY apps/api/package.json apps/api/
COPY apps/bot/package.json apps/bot/
COPY apps/web/package.json apps/web/
COPY packages/bdfd-core/package.json packages/bdfd-core/
COPY packages/db/package.json packages/db/
RUN yarn install --immutable

FROM installer AS builder
COPY packages/bdfd-core packages/bdfd-core
COPY packages/db packages/db
COPY apps/bot apps/bot
RUN yarn build:bot

FROM node:22-alpine AS runner
LABEL org.opencontainers.image.source=https://github.com/oriel-beck/application-bot
LABEL org.opencontainers.image.description="Discord staff application bot"
WORKDIR /app
# Same layout as before the monorepo: /app/src, /app/json, /app/drizzle. node_modules links
# @application-bot/bdfd-core to /app/packages/bdfd-core, whose exports point at its dist/.
COPY --from=installer /app/node_modules node_modules
COPY --from=builder /app/packages/bdfd-core/package.json packages/bdfd-core/package.json
COPY --from=builder /app/packages/bdfd-core/dist packages/bdfd-core/dist
COPY --from=builder /app/packages/db/package.json packages/db/package.json
COPY --from=builder /app/packages/db/dist packages/db/dist
COPY --from=builder /app/apps/bot/dist/src src
COPY apps/bot/package.json package.json
COPY json json
COPY apps/bot/drizzle drizzle
CMD ["node", "src/index.js"]
