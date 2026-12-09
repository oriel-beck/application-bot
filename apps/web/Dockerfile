# Built from the repo root (monorepo): docker build -f apps/web/Dockerfile .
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
ENV NEXT_TELEMETRY_DISABLED=1
# Optional: overrides the invite link shown to people who aren't in the BDFD server.
ARG NEXT_PUBLIC_DISCORD_INVITE=
ENV NEXT_PUBLIC_DISCORD_INVITE=$NEXT_PUBLIC_DISCORD_INVITE
COPY apps/web apps/web
RUN yarn build:web

FROM node:22-alpine AS runner
LABEL org.opencontainers.image.source=https://github.com/oriel-beck/application-bot
LABEL org.opencontainers.image.description="BDFD AI website frontend"
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
# Next's standalone output: a minimal server.js with only the files it needs.
COPY --from=builder /app/apps/web/.next/standalone ./
COPY --from=builder /app/apps/web/.next/static apps/web/.next/static
COPY --from=builder /app/apps/web/public apps/web/public
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
