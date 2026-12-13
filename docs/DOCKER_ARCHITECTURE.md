# Docker & Compose Architecture (`DOCKER_ARCHITECTURE.md`)

**Authoritative Source Files Inspected:**
- [`docker-compose.yml`](../docker-compose.yml) (Coolify default / zero-config production stack)
- [`docker-compose.dev.yml`](../docker-compose.dev.yml) (local development)
- [`docker-compose.prod.yml`](../docker-compose.prod.yml) (production Compose alias)
- [`docker-compose.standalone.yml`](../docker-compose.standalone.yml) (optional standalone host port `80:80` override)
- [`infra/docker/web.Dockerfile`](../infra/docker/web.Dockerfile)
- [`infra/docker/api.Dockerfile`](../infra/docker/api.Dockerfile)
- [`infra/docker/api-entrypoint.sh`](../infra/docker/api-entrypoint.sh)
- [`infra/docker/postgres-entrypoint.sh`](../infra/docker/postgres-entrypoint.sh)
- [`infra/docker/redis-entrypoint.sh`](../infra/docker/redis-entrypoint.sh)
- [`infra/docker/worker.Dockerfile`](../infra/docker/worker.Dockerfile)
- [`infra/docker/worker-entrypoint.sh`](../infra/docker/worker-entrypoint.sh)
- [`infra/docker/init-postgis.sql`](../infra/docker/init-postgis.sql)
- [`infra/docker/postgres.Dockerfile`](../infra/docker/postgres.Dockerfile)
- [`infra/docker/redis.Dockerfile`](../infra/docker/redis.Dockerfile)
- [`infra/docker/nginx.Dockerfile`](../infra/docker/nginx.Dockerfile)
- [`infra/nginx/default.conf`](../infra/nginx/default.conf)
- [`.dockerignore`](../.dockerignore)

---

## 1. Common Build & Hardening Standards

All three application Dockerfiles (`web`, `api`, `worker`) enforce the following invariants:
1. **Base Image & Package Manager:** `FROM node:24-alpine AS base` with `corepack enable && corepack prepare pnpm@10.34.9 --activate`.
2. **4-Stage Build Pipeline:**
   - `base`: Node 24 Alpine + `pnpm@10.34.9` (+ `openssl` on `api` and `worker` for Prisma/TLS).
   - `deps`: Copies root `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `.npmrc`, and filtered workspace `package.json` files, then runs `pnpm install --frozen-lockfile --filter <pkg>...`.
   - `builder`: Compiles `@smart-fleet/config`, `@smart-fleet/shared`, and the target service (`prisma generate` + `tsc` for `api`; `tsc` for `worker`; `NEXT_OUTPUT_STANDALONE=true next build` for `web`).
   - `runner`: Minimal production `node:24-alpine` runtime copying only built artifacts and runtime dependencies.
3. **Non-Root UID `1001`:**
   - `web`: user `nextjs` (`UID 1001`), group `nodejs` (`GID 1001`).
   - `api` & `worker`: recreates `node` user/group at `UID 1001` / `GID 1001`.
4. **Build Context Exclusions (`.dockerignore`):** Excludes `node_modules`, `.next`, `dist`, `build`, `out`, `.turbo`, `coverage`, `.git`, `.superpowers`, `.env`, `.env.local`, `.env.production`, `.env.*.local`, logs, Playwright artifacts, and `apps/api/prisma/dev.db*` so secrets and host build caches never leak into images.
5. **Production Container Hardening (`docker-compose.prod.yml`):**
   - `read_only: true` on `api`, `worker`, and `web`.
   - `security_opt: ["no-new-privileges:true"]` on `api`, `worker`, `web`, and `nginx`.
   - `tmpfs` mounts: `/tmp` on `api` and `worker`; `/tmp` and `/app/apps/web/.next/cache` on `web`.
   - `restart: unless-stopped` on all services.

---

## 2. Per-Service Dockerfile & Entrypoint Specification

### 2.1 `web` (`infra/docker/web.Dockerfile`)
- **Build Args:** `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SOCKET_URL`, `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`.
- **Standalone Build:** Sets `ENV NEXT_OUTPUT_STANDALONE=true`, which matches `apps/web/next.config.ts` (`output: 'standalone'`), producing `.next/standalone` + `.next/static`.
- **Runtime:** Runs as `USER nextjs` (UID `1001`), `PORT=3000`, `HOSTNAME="0.0.0.0"`, `NODE_ENV=production`, `NEXT_TELEMETRY_DISABLED=1`, `CMD ["node", "apps/web/server.js"]`.
- **Healthcheck:** `fetch('http://127.0.0.1:3000/')` (Compose prod: `interval: 15s`, `timeout: 5s`, `retries: 5`, `start_period: 25s`).

### 2.2 `api` (`infra/docker/api.Dockerfile` & `infra/docker/api-entrypoint.sh`)
- **System Dependency:** `apk add --no-cache openssl` in `base` and `runner` (required by Prisma Client query engine).
- **Build:** Builds `@smart-fleet/config`, `@smart-fleet/shared`, runs `prisma generate`, and builds `@smart-fleet/api`.
- **Writable Data Path:** Creates `/data/uploads` owned by `node:node` (`1001:1001`), mounted to persistent volume `uploads_data` (`UPLOADS_DIR=/data/uploads`).
- **Entrypoint (`infra/docker/api-entrypoint.sh`):**
  ```sh
  #!/bin/sh
  set -eu
  RUN_MIGRATIONS_ON_BOOT="${RUN_MIGRATIONS_ON_BOOT:-true}"
  if [ "${RUN_MIGRATIONS_ON_BOOT}" = "true" ]; then
    # Runs under /tmp because container rootfs is read_only: true
    HOME=/tmp XDG_CACHE_HOME=/tmp/.cache ./node_modules/.bin/prisma migrate deploy
  fi
  exec node dist/main.js
  ```
  - Note: Because `api` runs with `read_only: true` and `tmpfs: /tmp`, `HOME=/tmp` and `XDG_CACHE_HOME=/tmp/.cache` prevent Prisma CLI from failing on a read-only home directory.
  - **NEVER** uses `prisma migrate reset` or destructive seeding.
- **Healthcheck:** `fetch('http://127.0.0.1:4000/api/v1/health')` (Compose prod: `interval: 15s`, `timeout: 5s`, `retries: 5`, `start_period: 30s`).

### 2.3 `worker` (`infra/docker/worker.Dockerfile`)
- **Zero Prisma Runtime:** Connects to PostgreSQL via `pg` parameterized SQL (`apps/worker/src/common/db.ts`) and to Redis/BullMQ via `ioredis`/`bullmq`.
- **Runtime:** Runs as `USER node` (UID `1001`), `WORKDIR /app/apps/worker`, `CMD ["node", "dist/main.js"]`, `WORKER_HEARTBEAT_FILE=/tmp/worker-heartbeat`, `WORKER_HEALTH_PORT=4001`.
- **Healthcheck:** Evaluates `/tmp/worker-heartbeat` mtime (`age < 90000` ms) first, or falls back to `fetch('http://127.0.0.1:4001/health')` (`WorkerHealthServer`). Compose prod: `interval: 20s`, `timeout: 5s`, `retries: 5`, `start_period: 30s`.

### 2.4 `postgres` & `init-postgis.sql`
- **Image:** `postgis/postgis:16-3.4-alpine`.
- **Initialization:** Mounts `./infra/docker/init-postgis.sql:/docker-entrypoint-initdb.d/01-init-postgis.sql:ro`, idempotently creating:
  - `postgis`
  - `pgcrypto`
  - `"uuid-ossp"`
  - `btree_gist` (required by `booking_vehicles_active_vehicle_range_excl` `EXCLUDE USING gist` constraint)
- **Healthcheck:** `pg_isready -U ${POSTGRES_USER} -d ${POSTGRES_DB}` (`interval: 10s`, `timeout: 5s`, `retries: 5`, `start_period: 20s` in prod).

### 2.5 `redis`
- **Image:** `redis:7.4-alpine`.
- **Command:** `redis-server --appendonly yes --requirepass ${REDIS_PASSWORD}` (AOF persistence enabled + password required).
- **Healthcheck:** Uses `REDISCLI_AUTH` env var with `redis-cli ping` so credentials are not leaked in `ps` healthcheck command strings.

### 2.6 `nginx` (`infra/nginx/default.conf`, active single entrypoint `expose: ["80"]`)
- **Image:** `nginx:1.27-alpine`, exposing container port `80` inside `fleet_internal` without binding host ports (Coolify Traefik/Caddy routes external HTTP/HTTPS traffic cleanly to `nginx:80`; standalone bare-VPS setups can add `-f docker-compose.standalone.yml` to bind `80:80`).
- **Routing:**
  - `/nginx-health` -> `200 "ok\n"` (`access_log off`)
  - `/api/` -> `http://api:4000` (`60s` read/send timeouts, preserves `$forwarded_proto`)
  - `/socket.io/` -> `http://api:4000` (`Upgrade`, `Connection "upgrade"`, `86400s` read/send timeouts, preserves `$forwarded_proto`)
  - `/` -> `http://web:3000`
- **Security & Limits:** `server_tokens off;`, `client_max_body_size 10m;`, `X-Content-Type-Options "nosniff"`, `X-Frame-Options "SAMEORIGIN"`, `Referrer-Policy "strict-origin-when-cross-origin"`.

---

## 3. Networking, Dependency Graph & Volumes

### Development (`docker-compose.dev.yml`) vs Production (`docker-compose.yml` / `docker-compose.prod.yml`)

| Aspect | `docker-compose.dev.yml` (Local Dev) | `docker-compose.yml` / `docker-compose.prod.yml` (Coolify / Staging / Production) |
|---|---|---|
| **DB/Redis Ports** | `127.0.0.1:5432:5432`, `127.0.0.1:6379:6379` | **Zero host ports** (strictly internal on `fleet_internal`) |
| **App Services** | Under `profiles: ["full"]` (local `pnpm dev` uses host processes) | Always started (`api`, `worker`, `web`, `nginx` `expose: ["80"]`) |
| **Volumes** | `postgres_dev_data`, `redis_dev_data`, `uploads_dev_data` | `postgres_data`, `redis_data`, `uploads_data`, `secrets_data`, `api_secrets_data` |
| **GPS Default** | `GPS_PROVIDER=${GPS_PROVIDER:-mock}` | `GPS_PROVIDER=${GPS_PROVIDER:-manual}` (`manual` out of the box; `itrack` optional later; `mock` rejected by predeploy + runtime guards) |
| **Security Opts** | Standard dev containers | `read_only: true`, `no-new-privileges:true`, `tmpfs: /tmp` |

### Startup Dependency Chain in `docker-compose.yml` / `docker-compose.prod.yml`
```
postgres (service_healthy) ─┬─► api (service_healthy) ──► web (service_healthy) ─┬─► nginx (expose 80)
redis    (service_healthy) ─┴─► worker (depends_on)                              │
                                 ▲_______________________________________________┘
```
All services share the single bridge network `fleet_internal` (`driver: bridge`).
