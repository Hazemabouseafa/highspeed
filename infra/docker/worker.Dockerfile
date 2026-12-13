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
COPY apps/worker/package.json ./apps/worker/package.json
RUN NODE_ENV=development pnpm install --prod=false --frozen-lockfile --filter @smart-fleet/worker...

FROM deps AS builder
COPY packages/config ./packages/config
COPY packages/shared ./packages/shared
COPY apps/worker ./apps/worker

RUN NODE_ENV=development pnpm --filter @smart-fleet/config build \
  && NODE_ENV=development pnpm --filter @smart-fleet/shared build \
  && NODE_ENV=development pnpm --filter @smart-fleet/worker build

FROM node:24-alpine AS runner
RUN apk add --no-cache openssl
WORKDIR /app
ENV NODE_ENV=production
ENV WORKER_HEARTBEAT_FILE=/tmp/worker-heartbeat
ENV WORKER_HEALTH_PORT=4001

RUN (deluser node 2>/dev/null || true) \
  && (delgroup node 2>/dev/null || true) \
  && addgroup -g 1001 -S node \
  && adduser -u 1001 -S -G node node

COPY --from=builder --chown=node:node /app/package.json ./package.json
COPY --from=builder --chown=node:node /app/pnpm-workspace.yaml ./pnpm-workspace.yaml
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=builder --chown=node:node /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder --chown=node:node /app/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=builder --chown=node:node /app/apps/worker/package.json ./apps/worker/package.json
COPY --from=builder --chown=node:node /app/apps/worker/dist ./apps/worker/dist
COPY --from=builder --chown=node:node /app/apps/worker/node_modules ./apps/worker/node_modules
COPY --chown=node:node infra/docker/worker-entrypoint.sh /app/worker-entrypoint.sh
RUN sed -i 's/\r$//' /app/worker-entrypoint.sh && chmod +x /app/worker-entrypoint.sh

WORKDIR /app/apps/worker
USER node

HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
  CMD node -e "const fs=require('node:fs');const f=process.env.WORKER_HEARTBEAT_FILE||'/tmp/worker-heartbeat';if(fs.existsSync(f)){const age=Date.now()-fs.statSync(f).mtimeMs;if(age<90000)process.exit(0);}fetch('http://127.0.0.1:'+(process.env.WORKER_HEALTH_PORT||4001)+'/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1));"

ENTRYPOINT ["/app/worker-entrypoint.sh"]
