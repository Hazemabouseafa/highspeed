# Production Go-Live Checklist (`PRODUCTION_CHECKLIST.md`)

**Purpose:** Mandatory pre-cutover verification and sign-off checklist prior to routing real passenger, driver, or admin traffic to production.  
**Reference Docs:** [DEPLOYMENT_GUIDE.md](./DEPLOYMENT_GUIDE.md), [ENVIRONMENT_VARIABLES.md](./ENVIRONMENT_VARIABLES.md), [DATABASE_BACKUP_RESTORE.md](./DATABASE_BACKUP_RESTORE.md).

---

> [!IMPORTANT]
> **Current Status — Local Checks Complete; Live Container & VPS Gates Pending Staging/VPS Execution**
> No live Docker daemon, PostgreSQL 16 + PostGIS instance, Redis server, or Coolify VPS was attached to the local Windows build host. Section 1 reflects verified local CI/build checks; Sections 2–7 contain **Pending Staging/VPS Execution** (`[ ]`) operational items that MUST be verified and checked off on the real Linux Staging/Production VPS before launch.

---

## 1. Local Build, Test & Static Security Gates (Build Host)

- [x] `node infra/tests/infra-config.test.mjs` passes with 0 failures (Dockerfiles, Compose prod persistence, Nginx routing, LF + `bash -n`, `predeploy-check.sh` synthetic fixtures, `restore.sh` guard, Phase 7 runbooks).
- [x] `pnpm.cmd -r typecheck` (`tsc --noEmit`) passes across all 5 workspaces (`config`, `shared`, `api`, `worker`, `web`).
- [x] `pnpm.cmd -r lint` (`eslint . --max-warnings 0`) passes with 0 errors and 0 warnings across all 5 workspaces.
- [x] `pnpm.cmd -r test` passes across all unit/integration test suites (`config`, `shared`, `api`, `worker`, `web`).
- [x] Production builds succeed for `@smart-fleet/config`, `@smart-fleet/shared`, `@smart-fleet/api`, `@smart-fleet/worker`, and `@smart-fleet/web`.
- [x] `pnpm.cmd --filter @smart-fleet/web test:e2e` passes across all 10 portrait viewports + mobile landscape (`320..1440` & `844x390`) in Arabic RTL with 0 horizontal overflow and 0 console/page errors.

---

## 2. Secrets, Auth, Domain & Pre-Deploy Gate (`Pending Staging/VPS Execution`)

- [ ] **Pending Staging/VPS Execution:** `NODE_ENV=production`, `APP_TIMEZONE=Africa/Cairo`, `DEFAULT_CURRENCY=EGP`, `DEFAULT_LOCALE=ar`.
- [ ] **Pending Staging/VPS Execution:** `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` are distinct cryptographic random strings `>= 32` characters (generated via `openssl rand -hex 32`), with zero `CHANGE_ME*`, `REPLACE_WITH*`, or `dev_local_only*` values.
- [ ] **Pending Staging/VPS Execution:** `POSTGRES_PASSWORD` and `REDIS_PASSWORD` are strong unique passwords matching `DATABASE_URL` and `REDIS_URL`, with zero `fleet_dev_password` or `fleet_dev_redis_password` leftovers.
- [ ] **Pending Staging/VPS Execution:** `COOKIE_SECURE=true`, `COOKIE_DOMAIN` matches the production host (e.g., `fleet.example.com`), and `CORS_ORIGINS` lists explicit `https://` origins (wildcard `*` strictly forbidden).
- [ ] **Pending Staging/VPS Execution:** `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_SOCKET_URL` match the public `https://` domain and were present at `web` Docker image **build time**.
- [ ] **Pending Staging/VPS Execution:** `bash infra/scripts/predeploy-check.sh --env-file /etc/smart-fleet/.env.production` exits `0` (`All production readiness checks passed.`) with clean `apps/api/prisma/migrations` and no local `dev.db*` files.

---

## 3. GPS (`iTrack`), Google Maps & Payments Configuration (`Pending Staging/VPS Execution`)

- [ ] **Pending Staging/VPS Execution:** `GPS_PROVIDER=manual` (recommended manual operations default; zero external GPS hardware required) **or** `GPS_PROVIDER=itrack` when vendor credentials are active (`ALLOW_MOCK_GPS_IN_PRODUCTION` must stay unset or `false`).
- [ ] **Optional / Only if `GPS_PROVIDER=itrack`:** Official iTrack vendor documentation and production credentials (`ITRACK_BASE_URL`, `ITRACK_AUTH_MODE`, `ITRACK_API_KEY` or `ITRACK_USERNAME`/`ITRACK_PASSWORD`, `ITRACK_WEBHOOK_SECRET`) are configured and live `ITrackGpsAdapter` implementation satisfies all 10 contract items in [`docs/ITRACK_INTEGRATION_CONTRACT.md`](./ITRACK_INTEGRATION_CONTRACT.md#5-missing-vendor-specifications-required-before-live-itrack-implementation).
- [ ] **Pending Staging/VPS Execution:** `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` is HTTP-referrer restricted to the production domain(s) and `GOOGLE_MAPS_SERVER_API_KEY` is VPS-IP restricted (Routes API enabled, billing alert configured).
- [ ] **Pending Staging/VPS Execution:** Payment gateway configured:
  - If Cash-only launch: `ONLINE_PAYMENT_PROVIDER=none` verified (`CASH` bookings/collection succeed; `ONLINE` cleanly returns `503 PAYMENT_PROVIDER_UNCONFIGURED`).
  - If Online payments enabled: real `OnlinePaymentProvider` adapter registered, strong `PAYMENT_WEBHOOK_SECRET` set, `PAYMENT_SUCCESS_URL` & `PAYMENT_FAIL_URL` point to `https://<domain>/bookings/payment-return?...`, and raw-body HMAC webhook tested in sandbox.

---

## 4. VPS, Network Firewall, TLS & Persistence (`Pending Staging/VPS Execution`)

- [ ] **Pending Staging/VPS Execution:** UFW firewall allows only `22/tcp` (SSH hardened), `80/tcp`, and `443/tcp`; PostgreSQL `5432` and Redis `6379` are **closed to the public internet** and reachable only inside `fleet_internal`.
- [ ] **Pending Staging/VPS Execution:** Valid HTTPS/TLS certificate (Let's Encrypt via Coolify Traefik/Caddy or host proxy) terminates cleanly for `/` -> `web:3000`, `/api/` -> `api:4000`, and `/socket.io/` -> `api:4000` (WebSocket `Upgrade` + `86400s` timeouts).
- [ ] **Pending Staging/VPS Execution:** Persistent Docker volumes `postgres_data`, `redis_data`, and `uploads_data` exist and survive container recreation/redeploy without data loss.
- [ ] **Pending Staging/VPS Execution:** Host NTP clock synchronization active (`timedatectl status` shows synchronized UTC time for GPS freshness and webhook `[-300s, +120s]` replay windows).

---

## 5. Live Runtime, Migrations, Realtime & Worker Gates (`Pending Staging/VPS Execution`)

- [ ] **Pending Staging/VPS Execution:** `infra/docker/init-postgis.sql` extensions (`postgis`, `pgcrypto`, `uuid-ossp`, `btree_gist`) and `prisma migrate deploy` applied cleanly on `postgres_data`.
- [ ] **Pending Staging/VPS Execution:** `GET /api/v1/health` returns `200 { "status": "ok", "service": "api" }`.
- [ ] **Pending Staging/VPS Execution:** `GET /api/v1/ready` returns `200` with `database: up`, `postgis: up`, `redis: up`, `gpsConfig: ok`, and expected `gps` telemetry.
- [ ] **Pending Staging/VPS Execution:** `worker` container is `(healthy)`: internal `:4001/health` returns `200`, `/tmp/worker-heartbeat` updates every 15s, and all 5 BullMQ queues (`gps-poll`, `gps-staleness-sweep`, `fixed-trip-scheduler`, `gps-retention-pruner`, `expiry-sweep`) are registered in Redis.
- [ ] **Pending Staging/VPS Execution:** Live PostgreSQL concurrent booking test confirms zero oversell and PostGIS `EXCLUDE USING gist` / `FOR UPDATE` row-lock protection on `SEAT` and `FULL_VEHICLE`.
- [ ] **Pending Staging/VPS Execution:** Socket.IO `/socket.io/` authenticated connection delivers live GPS / booking / trip updates and reconnect snapshot sync.
- [ ] **Pending Staging/VPS Execution:** Playwright or manual smoke check succeeds against the live Staging URL (`/` -> `/book`, `/driver`, `/admin`).

---

## 6. Backup & Recovery Drill Sign-Off (`Pending Staging/VPS Execution`)

- [ ] **Pending Staging/VPS Execution:** Automated scheduled execution of `infra/scripts/backup.sh` configured (cron / systemd timer) writing `fleet_*.dump`, `uploads_*.tar.gz`, and `.sha256` files to `BACKUP_DIR` (`/var/backups/smart-fleet`) with `BACKUP_RETENTION_DAYS=30`.
- [ ] **Pending Staging/VPS Execution:** Offsite backup sync configured (`OFFSITE_RCLONE_REMOTE`) and tested (`rclone ls <remote>`).
- [ ] **Pending Staging/VPS Execution:** Initial production/staging baseline backup taken and **verified restore drill** executed on a disposable staging DB using `infra/scripts/restore.sh --confirm-restore --file ... --uploads-archive ...`.

---

## 7. Strictly Prohibited Production Operations

- **NEVER** execute `docker compose down -v` in staging or production.
- **NEVER** execute `prisma migrate reset` in staging or production.
- **NEVER** execute `DROP DATABASE` or destructive table truncations in staging or production.
- **NEVER** deploy with `GPS_PROVIDER=mock` or placeholder `CHANGE_ME*` credentials.
