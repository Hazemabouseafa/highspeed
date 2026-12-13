# Environment Variables Reference (`ENVIRONMENT_VARIABLES.md`)

**Authoritative Sources Cross-Checked:**
- [`.env.example`](../.env.example) & [`.env.production.example`](../.env.production.example)
- [`apps/api/src/config/env.ts`](../apps/api/src/config/env.ts) (`validateEnv`, `assertProductionSafety`)
- [`apps/worker/src/config/env.ts`](../apps/worker/src/config/env.ts) (`validateWorkerEnv`, `assertWorkerProductionSafety`)
- [`apps/web/next.config.ts`](../apps/web/next.config.ts), [`apps/web/src/lib/api-client.ts`](../apps/web/src/lib/api-client.ts), [`apps/web/src/lib/realtime-client.ts`](../apps/web/src/lib/realtime-client.ts), [`apps/web/src/components/map/FleetMap.tsx`](../apps/web/src/components/map/FleetMap.tsx)
- [`docker-compose.yml`](../docker-compose.yml), [`docker-compose.dev.yml`](../docker-compose.dev.yml), [`docker-compose.prod.yml`](../docker-compose.prod.yml)
- [`infra/scripts/predeploy-check.sh`](../infra/scripts/predeploy-check.sh), [`infra/scripts/backup.sh`](../infra/scripts/backup.sh), [`infra/scripts/restore.sh`](../infra/scripts/restore.sh)

---

## 1. Security Classification & Prohibited Production Values

- **Public-Client (`NEXT_PUBLIC_*`):** Inlined into the Next.js client bundle during `docker build` (`infra/docker/web.Dockerfile` `ARG`/`ENV`). **NEVER** store private credentials, iTrack keys, JWT secrets, or server-only Google Maps keys in `NEXT_PUBLIC_*` variables.
- **Server-Secret:** Must live strictly in runtime server/Coolify secrets (`api`, `worker`, `postgres`, `redis`), never committed to Git and never passed as Docker build args.
- **Strictly Prohibited in Production:**
  - `GPS_PROVIDER=mock` (rejected by `predeploy-check.sh`, `assertProductionSafety()`, and `assertWorkerProductionSafety()`).
  - Placeholder/dev tokens matching `CHANGE_ME`, `REPLACE_WITH`, `dev_local_only`, `fleet_dev_password`, or `fleet_dev_redis_password`.
  - Short (`< 32` chars) or identical `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`.
  - Wildcard `CORS_ORIGINS=*` (forbidden by `assertProductionSafety()`).
  - `COOKIE_SECURE=false` (rejected by `predeploy-check.sh`).
  - Non-`Africa/Cairo` `APP_TIMEZONE` or non-`EGP` `DEFAULT_CURRENCY` (rejected by `predeploy-check.sh`).

---

## 2. Runtime, Localization & Ports

| Variable | Classification | Used By | Required in Prod | Dev Default | Production Rule / Notes |
|---|---|---|---|---|---|
| `NODE_ENV` | Server-Config | API, Worker, Web, `predeploy-check.sh` | Yes (`production`) | `development` | Must be `production`; activates fail-closed safety guards |
| `APP_TIMEZONE` | Server-Config | API, Worker, Web, `predeploy-check.sh` | Yes (`Africa/Cairo`) | `Africa/Cairo` | Validated IANA zone in Zod; strictly `Africa/Cairo` in `predeploy-check.sh` |
| `DEFAULT_CURRENCY` | Server-Config | API, Worker, Web, `predeploy-check.sh` | Yes (`EGP`) | `EGP` | 3-letter ISO-4217 uppercase in Zod; strictly `EGP` in `predeploy-check.sh` |
| `DEFAULT_LOCALE` | Server-Config | API, Web, `predeploy-check.sh` | Yes (`ar`) | `ar` | `ar` \| `en` |
| `API_PORT` | Server-Config | API (`env.ts` fallback), Compose | Recommended (`4000`) | `4000` | Mapped to `PORT` inside `api` container |
| `PORT` | Server-Config | API (`4000`), Web (`3000`) | Set by Dockerfile | `4000` / `3000` | Overrides `API_PORT` in `apps/api/src/config/env.ts` |
| `WEB_PORT` | Server-Config | Compose (`web` `PORT`) | Recommended (`3000`) | `3000` | Internal port `3000` exposed on `fleet_internal` |
| `HOSTNAME` | Server-Config | `web.Dockerfile` | Set by Dockerfile | `0.0.0.0` | Next.js standalone bind address |
| `NEXT_TELEMETRY_DISABLED` | Server-Config | `web.Dockerfile` | `1` | `1` | Disables Next.js build/runtime telemetry |
| `NEXT_OUTPUT_STANDALONE` | Build-Config | `web.Dockerfile`, `apps/web/next.config.ts` | `true` (Docker) | Platform-auto | Enables `.next/standalone` emission (`true` in `web.Dockerfile`) |

---

## 3. PostgreSQL, PostGIS & Redis

| Variable | Classification | Used By | Required in Prod | Dev Default | Production Rule / Notes |
|---|---|---|---|---|---|
| `POSTGRES_USER` | Server-Config | Compose `postgres`, `backup.sh`, `restore.sh`, `predeploy-check.sh` | Yes | `fleet` | Prod template uses `fleet_prod` |
| `POSTGRES_PASSWORD` | Server-Secret | Compose `postgres`, `predeploy-check.sh` | Yes | `fleet_dev_password` | Strong random secret; placeholders forbidden |
| `POSTGRES_DB` | Server-Config | Compose `postgres`, `backup.sh`, `restore.sh`, `predeploy-check.sh` | Yes | `smart_fleet` | Prod template uses `smart_fleet_prod` |
| `DATABASE_URL` | Server-Secret | API (Prisma), Worker (`pg`), `backup.sh`, `restore.sh`, `predeploy-check.sh` | Yes | `postgresql://fleet:...@127.0.0.1:5432/smart_fleet?schema=public` | In Compose prod, host is `postgres` (`@postgres:5432/...`); `infra/scripts/lib.sh` strips `?schema=public` for `libpq` tools |
| `REDIS_PASSWORD` | Server-Secret | Compose `redis`, `predeploy-check.sh` | Yes | `fleet_dev_redis_password` | Passed to `redis-server --requirepass` and `REDISCLI_AUTH` inside container |
| `REDISCLI_AUTH` | Server-Secret | Compose `redis` container | Auto-mapped from `REDIS_PASSWORD` | Same as `REDIS_PASSWORD` | Allows container `redis-cli ping` healthcheck without CLI password exposure |
| `REDIS_URL` | Server-Secret | API (`RedisService`, `RedisIoAdapter`), Worker (`ioredis` + BullMQ), `predeploy-check.sh` | Yes | `redis://:fleet_dev_redis_password@127.0.0.1:6379` | Must start with `redis://` or `rediss://`; Compose prod host is `@redis:6379` |

---

## 4. Public Frontend Build Args, CORS, Auth & Rate Limiting

| Variable | Classification | Used By | Required in Prod | Dev Default | Production Rule / Notes |
|---|---|---|---|---|---|
| `NEXT_PUBLIC_API_URL` | Public-Client (Build Arg) | `web.Dockerfile`, `docker-compose.prod.yml`, `api-client.ts`, `predeploy-check.sh` | Yes | `http://localhost:4000/api/v1` | Must be `https://<domain>/api/v1`; requires `web` image rebuild on change |
| `NEXT_PUBLIC_SOCKET_URL` | Public-Client (Build Arg) | `web.Dockerfile`, `docker-compose.prod.yml`, `realtime-client.ts`, `predeploy-check.sh` | Yes | `http://localhost:4000` | Must be `https://<domain>`; requires `web` image rebuild on change |
| `CORS_ORIGINS` | Server-Config | API (`bootstrap.ts`, `RedisIoAdapter`, `AuthController`), `predeploy-check.sh` | Yes | `http://localhost:3000,http://127.0.0.1:3000` | Comma-separated explicit origins (`https://...`); `*` throws in prod |
| `JWT_ACCESS_SECRET` | Server-Secret | API (`JwtTokenService`), `predeploy-check.sh` | Yes | `dev_local_only_access_...` | `>= 32` chars random hex; distinct from refresh secret |
| `JWT_REFRESH_SECRET` | Server-Secret | API (`JwtTokenService`), `predeploy-check.sh` | Yes | `dev_local_only_refresh_...` | `>= 32` chars random hex; distinct from access secret |
| `JWT_ACCESS_TTL` | Server-Config | API (`env.ts`, `JwtTokenService`) | No (`15m`) | `15m` | Duration string (`ms\|s\|m\|h\|d`) |
| `JWT_REFRESH_TTL` | Server-Config | API (`env.ts`, `JwtTokenService`, cookies) | No (`30d`) | `30d` | Duration string (`ms\|s\|m\|h\|d`) |
| `COOKIE_DOMAIN` | Server-Config | API (`AuthController`), `docker-compose.prod.yml`, `predeploy-check.sh` | Yes | `localhost` | Domain for `sf_refresh_token` (`HttpOnly`, path `/api/v1/auth`) and `sf_csrf_token` (`path: /`) |
| `COOKIE_SECURE` | Server-Config | API (`AuthController`), `predeploy-check.sh` | Yes (`true`) | `false` | Enforced `true` in production |
| `THROTTLE_TTL_MS` | Server-Config | API (`AppModule` `ThrottlerModule`) | No (`60000`) | `60000` | Positive integer milliseconds |
| `THROTTLE_LIMIT` | Server-Config | API (`AppModule` `ThrottlerModule`) | No (`120`) | `120` | Positive integer max requests per window |
| `RUN_MIGRATIONS_ON_BOOT` | Server-Config | `api.Dockerfile`, `api-entrypoint.sh` | No (`true`) | `true` | Runs `prisma migrate deploy` when `'true'` |

---

## 5. GPS (`iTrack`), Google Maps & Payments

| Variable | Classification | Used By | Required in Prod | Dev Default | Production Rule / Notes |
|---|---|---|---|---|---|
| `GPS_PROVIDER` | Server-Config | API, Worker, `predeploy-check.sh` | Yes (`manual` or `itrack`) | `mock` | Defaults to `manual` in production (`itrack` optional when vendor creds exist; `mock` fails predeploy & runtime guards) |
| `ALLOW_MOCK_GPS_IN_PRODUCTION` | Server-Config | API (`env.ts`), Worker (`env.ts`) | **Keep unset/`false`** | `false` | Emergency code-level override only; `predeploy-check.sh` still rejects `GPS_PROVIDER=mock` |
| `ITRACK_BASE_URL` | Server-Config | API & Worker `ITrackGpsAdapter`, `predeploy-check.sh` | Yes (when `itrack`) | *(empty)* | Required non-empty by `predeploy-check.sh` when `GPS_PROVIDER=itrack` |
| `ITRACK_AUTH_MODE` | Server-Config | API & Worker `ITrackGpsAdapter`, `predeploy-check.sh` | Yes (when `itrack`) | *(empty)* | Required non-empty by `predeploy-check.sh` when `GPS_PROVIDER=itrack` |
| `ITRACK_API_KEY` | Server-Secret | API & Worker `ITrackGpsAdapter`, log redactor | Per auth mode | *(empty)* | Placeholders rejected; scrubbed from logs (`extraSecrets`) |
| `ITRACK_USERNAME` | Server-Secret | API & Worker `ITrackGpsAdapter`, log redactor | Per auth mode | *(empty)* | Scrubbed from logs |
| `ITRACK_PASSWORD` | Server-Secret | API & Worker `ITrackGpsAdapter`, log redactor | Per auth mode | *(empty)* | Placeholders rejected; scrubbed from logs |
| `ITRACK_WEBHOOK_SECRET` | Server-Secret | API & Worker `ITrackGpsAdapter`, log redactor | When webhooks active | *(empty)* | Placeholders rejected; scrubbed from logs |
| `GPS_HISTORY_RETENTION_DAYS` | Server-Config | Worker (`runGpsRetentionPrunerJob`) | No (`90`) | `90` | Integer `1..3650` |
| `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` | Public-Client (Build Arg) | `web.Dockerfile`, `FleetMap.tsx` | Optional (maps degrade gracefully if empty) | *(empty)* | HTTP-referrer restricted browser key; requires `web` rebuild on change |
| `GOOGLE_MAPS_SERVER_API_KEY` | Server-Secret | API (`GoogleMapsService`), Worker env | Optional (falls back to Haversine ETA if empty) | *(empty)* | VPS-IP restricted server key; never expose to `apps/web` |
| `ONLINE_PAYMENT_PROVIDER` | Server-Config | API (`OnlinePaymentProviderRegistry`, `ConfiguredOnlinePaymentProvider`) | No (`none`) | `none` | `none` keeps Cash active (`ONLINE` returns `503 PAYMENT_PROVIDER_UNCONFIGURED`) |
| `PAYMENT_WEBHOOK_SECRET` | Server-Secret | API (`ConfiguredOnlinePaymentProvider`), `predeploy-check.sh` | When online provider enabled | *(empty)* | Placeholders rejected; verified over raw wire `req.rawBody` via `HMAC-SHA256` |
| `PAYMENT_SUCCESS_URL` | Server-Config | API (`PaymentsService`) | Recommended | `http://localhost:3000/bookings/payment-return?status=success` | HTTPS return URL (triggers status poll, never confirms payment) |
| `PAYMENT_FAIL_URL` | Server-Config | API (`PaymentsService`) | Recommended | `http://localhost:3000/bookings/payment-return?status=failed` | HTTPS return URL for failed/cancelled checkout |

---

## 6. Worker Operations, Backups, Uploads & Dry-Run Flags

| Variable | Classification | Used By | Required in Prod | Default | Notes |
|---|---|---|---|---|---|
| `WORKER_HEARTBEAT_FILE` | Server-Config | Worker (`health.ts`, `worker.Dockerfile`), Compose `healthcheck` | No | `/tmp/worker-heartbeat` | Must sit on writable `tmpfs: /tmp` because `worker` uses `read_only: true` |
| `WORKER_HEALTH_PORT` | Server-Config | Worker (`WorkerHealthServer`, `worker.Dockerfile`) | No | `4001` | Internal container HTTP port (`1..65535`) serving `GET /health` |
| `FIXED_TRIP_HORIZON_DAYS` | Server-Config | Worker (`runFixedTripSchedulerJob`) | No | `14` | Integer `1..31` days ahead materialized for active fixed `Route`s |
| `UPLOADS_DIR` | Server-Config | API (`api.Dockerfile`), `docker-compose.prod.yml`, `backup.sh`, `restore.sh` | Yes (`/data/uploads`) | `/data/uploads` | Backed by persistent volume `uploads_data` |
| `BACKUP_DIR` | Ops-Script | `infra/scripts/backup.sh` | Ops host | `/var/backups/smart-fleet` (`./backups` in `.env.example`) | Host directory receiving `.dump`, `.tar.gz`, and `.sha256` artifacts |
| `BACKUP_RETENTION_DAYS` | Ops-Script | `infra/scripts/backup.sh` | Ops host | `30` | Prunes local `fleet_*.dump*` and `uploads_*.tar.gz*` older than N days |
| `OFFSITE_RCLONE_REMOTE` | Ops-Script | `infra/scripts/backup.sh` | Optional (Recommended) | *(empty)* | When non-empty, executes `rclone copy "${BACKUP_DIR}" "${OFFSITE_RCLONE_REMOTE}" --transfers 4` |
| `UPLOADS_VOLUME` | Ops-Script | `infra/scripts/backup.sh`, `infra/scripts/restore.sh` | No | `uploads_data` | Docker volume name archived/restored via ephemeral `alpine:3.20` container |
| `COMPOSE_FILE` | Ops-Script | `infra/scripts/backup.sh`, `infra/scripts/restore.sh` | No | `docker-compose.prod.yml` | Compose file used to detect running `postgres` service |
| `ENV_FILE` | Ops-Script | `predeploy-check.sh`, `backup.sh`, `restore.sh` | Optional | `.env.production` if present | Alternate path via `--env-file <path>` |
| `SKIP_DB_CONNECT_ON_BOOT` | CI / Smoke Only | API (`PrismaService`, `RedisService`, `RbacService`, `SettingsService`, `RedisIoAdapter`, `RealtimeBridgeService`) | **MUST be `false`/unset** | `false` | Allows NestJS `dist` compilation smoke check without live DB/Redis |
| `SKIP_WORKER_CONNECT_ON_BOOT` | CI / Smoke Only | Worker (`worker.runtime.ts`) | **MUST be `false`/unset** | `false` | Allows worker `--dry-run` boot smoke check without live DB/Redis |
| `WORKER_DRY_RUN` | CI / Smoke Only | Worker (`apps/worker/src/main.ts`) | **MUST be `false`/unset** | `false` | Same as `--dry-run` CLI flag |
| `ADMIN_BOOTSTRAP_PHONE` | One-Time CLI Only | `apps/api/src/scripts/bootstrap-admin.ts` | Optional (or `--phone`) | *(unset)* | Egyptian phone (`+201XXXXXXXXX` / `01XXXXXXXXX`) for initial `ADMIN` creation |
| `ADMIN_BOOTSTRAP_EMAIL` | One-Time CLI Only | `apps/api/src/scripts/bootstrap-admin.ts` | Optional (or `--email`) | *(unset)* | Optional administrator email for `bootstrap-admin` |
| `ADMIN_BOOTSTRAP_FULL_NAME` | One-Time CLI Only | `apps/api/src/scripts/bootstrap-admin.ts` | Optional (or `--name`) | `مدير النظام` | Optional administrator display name for `bootstrap-admin` |
| `ADMIN_BOOTSTRAP_PASSWORD` | Secret (Coolify Env / CLI Bootstrap) | `apps/api/src/modules/auth/admin-bootstrap.service.ts`, `apps/api/src/scripts/bootstrap-admin.ts` | Optional (set paired with `ADMIN_BOOTSTRAP_PHONE` for zero-SSH first-boot provisioning, or pass `--password`/`--generate-password` to CLI) | *(unset — never committed)* | Initial admin password (`>= 12` chars in prod, `>= 8` in dev); idempotently skipped on boot once an `ADMIN` already exists |
