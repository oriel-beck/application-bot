# Built from the repo root (monorepo): docker build -f apps/api/Dockerfile .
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
COPY apps/api apps/api
RUN yarn build:api

FROM node:22-alpine AS runner
LABEL org.opencontainers.image.source=https://github.com/oriel-beck/application-bot
LABEL org.opencontainers.image.description="BDFD AI website API"
ENV NODE_ENV=production
WORKDIR /app
# /app/dist (the API), /app/drizzle (its migrations), /app/json (the bot's function index,
# mounted). node_modules links @application-bot/bdfd-core to /app/packages/bdfd-core.
COPY --from=installer /app/node_modules node_modules
COPY --from=builder /app/packages/bdfd-core/package.json packages/bdfd-core/package.json
COPY --from=builder /app/packages/bdfd-core/dist packages/bdfd-core/dist
COPY --from=builder /app/packages/db/package.json packages/db/package.json
COPY --from=builder /app/packages/db/dist packages/db/dist
COPY --from=builder /app/apps/api/dist dist
COPY apps/api/package.json package.json
COPY apps/api/drizzle drizzle
COPY json json
USER node
EXPOSE 3001
CMD ["node", "dist/index.js"]
