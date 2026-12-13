# syntax=docker/dockerfile:1

FROM node:24-alpine AS base
RUN apk add --no-cache openssl
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@10.34.9 --activate
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY packages/config/package.json ./packages/config/package.json
COPY packages/shared/package.json ./packages/shared/package.json
COPY apps/api/package.json ./apps/api/package.json
RUN NODE_ENV=development pnpm install --prod=false --frozen-lockfile --filter @smart-fleet/api...

FROM deps AS builder
COPY packages/config ./packages/config
COPY packages/shared ./packages/shared
COPY apps/api ./apps/api

RUN NODE_ENV=development pnpm --filter @smart-fleet/config build \
  && NODE_ENV=development pnpm --filter @smart-fleet/shared build \
  && node -e "const fs=require('node:fs'),path=require('node:path');const p=require.resolve('prisma/package.json',{paths:['/app/apps/api']});const e=require.resolve('@prisma/engines/scripts/postinstall.js',{paths:[path.dirname(p),'/app/node_modules']});if(fs.existsSync(e))require(e);" \
  && NODE_ENV=development pnpm --filter @smart-fleet/api exec prisma generate \
  && NODE_ENV=development pnpm --filter @smart-fleet/api build \
  && find /app/node_modules -name 'schema-engine-*' -type f -exec chmod +x {} + \
  && test -n "$(find /app/node_modules -name 'schema-engine-*' -type f)"

FROM node:24-alpine AS runner
RUN apk add --no-cache openssl
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=4000
ENV UPLOADS_DIR=/data/uploads
ENV RUN_MIGRATIONS_ON_BOOT=true
ENV CHECKPOINT_DISABLE=1
ENV PRISMA_HIDE_UPDATE_MESSAGE=1

RUN (deluser node 2>/dev/null || true) \
  && (delgroup node 2>/dev/null || true) \
  && addgroup -g 1001 -S node \
  && adduser -u 1001 -S -G node node \
  && mkdir -p /data/uploads /run/fleet-api-secrets \
  && chown -R node:node /data/uploads /run/fleet-api-secrets

COPY --from=builder --chown=node:node /app/package.json ./package.json
COPY --from=builder --chown=node:node /app/pnpm-workspace.yaml ./pnpm-workspace.yaml
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=builder --chown=node:node /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder --chown=node:node /app/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=builder --chown=node:node /app/apps/api/package.json ./apps/api/package.json
COPY --from=builder --chown=node:node /app/apps/api/dist ./apps/api/dist
COPY --from=builder --chown=node:node /app/apps/api/prisma ./apps/api/prisma
COPY --from=builder --chown=node:node /app/apps/api/node_modules ./apps/api/node_modules
COPY --chown=node:node infra/docker/api-entrypoint.sh /app/api-entrypoint.sh
RUN sed -i 's/\r$//' /app/api-entrypoint.sh && chmod +x /app/api-entrypoint.sh

WORKDIR /app/apps/api
USER node
EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/api/v1/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/app/api-entrypoint.sh"]
