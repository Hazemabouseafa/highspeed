# Production & Staging Deployment Guide (`DEPLOYMENT_GUIDE.md`)

**Scope:** End-to-end delivery flow from GitHub repository (`smart-fleet-platform`) through pre-deploy safety checks (`infra/scripts/predeploy-check.sh`), Docker Compose / Coolify builds (`docker-compose.prod.yml`), staging verification gates, and production cutover.  
**Related Runbooks:** [PRODUCTION_CHECKLIST.md](./PRODUCTION_CHECKLIST.md), [VPS_DEPLOYMENT_GUIDE.md](./VPS_DEPLOYMENT_GUIDE.md), [COOLIFY_SETUP.md](./COOLIFY_SETUP.md), [DOCKER_ARCHITECTURE.md](./DOCKER_ARCHITECTURE.md), [ENVIRONMENT_VARIABLES.md](./ENVIRONMENT_VARIABLES.md), [DATABASE_BACKUP_RESTORE.md](./DATABASE_BACKUP_RESTORE.md), [PRODUCTION_OPERATIONS.md](./PRODUCTION_OPERATIONS.md), [DEPLOYMENT_ROLLBACK.md](./DEPLOYMENT_ROLLBACK.md).

---

> [!IMPORTANT]
> **Honest Staging / VPS Execution Boundary — Pending Staging/VPS Execution**
> As of this repository commit, **no live Docker image build, Staging VPS deployment, Coolify rollout, live PostgreSQL 16 + PostGIS migration, Redis runtime execution, or live backup/restore drill has been executed yet on the local Windows build host** (which has no Docker Engine, PostgreSQL, or Redis server installed).
> Automated builds (`@smart-fleet/config`, `@smart-fleet/shared`, `@smart-fleet/api`, `@smart-fleet/worker`, `@smart-fleet/web`), static security audits, unit/integration suites, Playwright RTL E2E checks, and Git Bash validation of `infra/scripts/predeploy-check.sh` passed locally; all live container and VPS deployment gates below are marked **Pending Staging/VPS Execution** (`[ ]`) and MUST be executed on the Linux Staging/Production VPS before admitting public traffic.

---

## 1. Release Architecture & Deployment Pipeline

```
[GitHub Commit on Release Branch]
        │
        ▼
[1. CI / Build Host Checks]
  - node infra/tests/infra-config.test.mjs
  - pnpm -r typecheck && pnpm -r lint && pnpm -r test
  - pnpm -r build && pnpm --filter @smart-fleet/web test:e2e
        │
        ▼
[2. Pre-Deploy Safety Gate (Mandatory)]
  - bash infra/scripts/predeploy-check.sh --env-file /etc/smart-fleet/.env.production
  - Rejects GPS_PROVIDER=mock, CHANGE_ME placeholders, weak/identical JWT secrets,
    non-Africa/Cairo timezone, non-EGP currency, COOKIE_SECURE != true, dirty migrations
        │
        ▼
[3. Pre-Migration Backup Snapshot (Existing Environments)]
  - bash infra/scripts/backup.sh --env-file /etc/smart-fleet/.env.production
        │
        ▼
[4. Coolify / Docker Compose Prod Build & Rollout]
  - docker compose -f docker-compose.prod.yml build
  - docker compose -f docker-compose.prod.yml up -d
  - api-entrypoint.sh executes non-destructive `prisma migrate deploy` when
    RUN_MIGRATIONS_ON_BOOT=true, then starts `node dist/main.js`
        │
        ▼
[5. Post-Deploy Live Verification Gates]
  - Postgres + PostGIS + Redis healthy inside `fleet_internal`
  - GET /api/v1/health -> 200 ok
  - GET /api/v1/ready  -> 200 ok (DB, PostGIS, Redis, gpsConfig=ok)
  - Worker :4001/health & /tmp/worker-heartbeat fresh (< 90s)
  - Web :3000 RTL render + Socket.IO /socket.io/ handshake + smoke test
```

---

## 2. Topology Summary (`docker-compose.prod.yml`)

| Service | Image / Dockerfile | Internal Port | Public Host Ports | Persistent Volume / Mounts | Security Hardening |
|---|---|---:|---|---|---|
| `postgres` | `postgis/postgis:16-3.4-alpine` | `5432` | **None** (`fleet_internal` only) | `postgres_data:/var/lib/postgresql/data`, `infra/docker/init-postgis.sql` | Isolated internal bridge |
| `redis` | `redis:7.4-alpine` (`--appendonly yes --requirepass`) | `6379` | **None** (`fleet_internal` only) | `redis_data:/data` | Password-protected (`REDISCLI_AUTH`) |
| `api` | `infra/docker/api.Dockerfile` (`node:24-alpine`) | `4000` | Exposed only via proxy (`expose: ["4000"]`) | `uploads_data:/data/uploads` | UID `1001` (`node`), `read_only: true`, `tmpfs: /tmp`, `no-new-privileges:true` |
| `worker` | `infra/docker/worker.Dockerfile` (`node:24-alpine`) | `4001` (health only) | **None** (`fleet_internal` only) | None (`tmpfs: /tmp` for `/tmp/worker-heartbeat`) | UID `1001` (`node`), `read_only: true`, `no-new-privileges:true` |
| `web` | `infra/docker/web.Dockerfile` (`node:24-alpine` standalone) | `3000` | Exposed only via proxy (`expose: ["3000"]`) | None (`tmpfs: /tmp`, `/app/apps/web/.next/cache`) | UID `1001` (`nextjs`), `read_only: true`, `no-new-privileges:true` |
| `nginx` *(optional)* | `nginx:1.27-alpine` (`profiles: ["standalone-proxy"]`) | `80` | `80:80` (when profile active) | `./infra/nginx/default.conf:ro` | `no-new-privileges:true`, `server_tokens off`, `client_max_body_size 10m` |

---

## 3. Step-by-Step Deployment Procedure

### Step 1: Prepare Target Environment Configuration
1. Copy `.env.production.example` outside the repository (or populate variables directly inside Coolify UI; **never** commit `.env.production` to Git — `.dockerignore` and `.gitignore` exclude it).
2. Generate distinct cryptographic secrets (>= 32 bytes random hex) for `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `POSTGRES_PASSWORD`, and `REDIS_PASSWORD`:
   ```bash
   openssl rand -hex 32
   ```
3. Configure exact production domain URLs (`https://...`) for `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SOCKET_URL`, `CORS_ORIGINS`, `COOKIE_DOMAIN`, `PAYMENT_SUCCESS_URL`, and `PAYMENT_FAIL_URL` per [ENVIRONMENT_VARIABLES.md](./ENVIRONMENT_VARIABLES.md).
4. Keep `GPS_PROVIDER=manual` (default in `.env.production.example`, `docker-compose.yml`, and `docker-compose.prod.yml`) to run Manual Operations Mode with zero external GPS hardware dependencies, OR set `GPS_PROVIDER=itrack` and supply official company-provided `ITRACK_*` credentials once all 10 vendor contract specifications in [`docs/ITRACK_INTEGRATION_CONTRACT.md`](./ITRACK_INTEGRATION_CONTRACT.md#5-missing-vendor-specifications-required-before-live-itrack-implementation) are finalized.
   > **Current Code Reality:** In `manual` mode (`GPS_PROVIDER=manual`), `GET /api/v1/ready` returns `200` with healthy `checks.gps.provider = "manual"`, `checks.gps.healthy = true`, and `reasonCode = "MANUAL_OPERATIONS_MODE"`, while Admins and Drivers update vehicle positions manually via dashboard/1-tap check-ins. When switched to `GPS_PROVIDER=itrack`, `ITrackGpsAdapter` remains intentionally contract-gated (`ITRACK_CONTRACT_NOT_FINALIZED`) until official vendor endpoints are wired.

### Step 2: Run Pre-Deploy Safety Verification
Run `infra/scripts/predeploy-check.sh` against the deployment env file before building or starting containers:
```bash
bash infra/scripts/predeploy-check.sh --env-file /etc/smart-fleet/.env.production
```
Confirm exit code `0` and stdout `[predeploy] All production readiness checks passed.`

### Step 3: Snapshot Existing Data (Upgrades / Redeploys)
Before deploying a new release over an existing environment with live data, take a non-destructive backup:
```bash
bash infra/scripts/backup.sh --env-file /etc/smart-fleet/.env.production
```
Verify both `fleet_<TIMESTAMP>.dump` and `.sha256` (and `uploads_<TIMESTAMP>.tar.gz` if uploads exist) are written to `BACKUP_DIR`.

### Step 4: Deploy via Coolify or Standalone Docker Compose
- **Coolify Deployment (Recommended):** Follow [COOLIFY_SETUP.md](./COOLIFY_SETUP.md) so Coolify pulls the repository, injects env vars/build args, builds `api`, `worker`, and `web` from `docker-compose.prod.yml` without enabling `standalone-proxy`, and terminates TLS on your domain.
- **Direct Docker Compose (Behind Host Reverse Proxy / TLS):**
  ```bash
  docker compose --env-file /etc/smart-fleet/.env.production -f docker-compose.prod.yml build
  docker compose --env-file /etc/smart-fleet/.env.production -f docker-compose.prod.yml up -d
  ```
  If using the bundled Nginx reverse proxy (`infra/nginx/default.conf`) behind an upstream TLS terminator:
  ```bash
  docker compose --env-file /etc/smart-fleet/.env.production -f docker-compose.prod.yml --profile standalone-proxy up -d
  ```

### Step 5: Database Schema Migration & Idempotent Bootstrap Behavior
On container boot, `infra/docker/api-entrypoint.sh` checks `RUN_MIGRATIONS_ON_BOOT` (default `true`):
- Runs non-destructive `prisma migrate deploy` (`HOME=/tmp XDG_CACHE_HOME=/tmp/.cache ./node_modules/.bin/prisma migrate deploy`).
- On `OnModuleInit`, `RbacService.ensureCatalogSeeded()` idempotently upserts canonical permissions and creates missing system roles (`CUSTOMER`, `DRIVER`, `ADMIN`) without overwriting existing role-permission grants, and `SettingsService.ensureDefaultsIfMissing()` inserts `company.brand_and_policy` only if missing.
- **No production overwrite seed script exists or should ever be run** against production data. To provision the initial `ADMIN` operator account once PostgreSQL is up, execute the non-destructive `bootstrap-admin` CLI with explicit credentials or one-time generated password:
  ```bash
  docker compose -f docker-compose.prod.yml exec api node dist/scripts/bootstrap-admin.js \
    --phone "+2010XXXXXXXX" \
    --email "admin@example.com" \
    --name "مدير النظام" \
    --generate-password
  ```
  *(Pass `--password "<strong_secret_12+_chars>"` or `ADMIN_BOOTSTRAP_PASSWORD` instead of `--generate-password` if setting an explicit operator password; if an `ADMIN` account already exists, the script exits safely with `skipped_existing_admin` unless `--allow-additional` is specified.)*

### Step 6: Staging & Production Runtime Verification Gates (`Pending Staging/VPS Execution`)
- [ ] **Pending Staging/VPS Execution:** `docker compose -f docker-compose.prod.yml ps` reports `postgres`, `redis`, `api`, `worker`, and `web` all `(healthy)`.
- [ ] **Pending Staging/VPS Execution:** `GET https://<domain>/api/v1/health` returns HTTP `200` (`status: "ok"`).
- [ ] **Pending Staging/VPS Execution:** `GET https://<domain>/api/v1/ready` returns HTTP `200` with `database.status = "up"`, `postgis.status = "up"`, `redis.status = "up"`, `gpsConfig.status = "ok"`.
- [ ] **Pending Staging/VPS Execution:** `worker` container reports healthy (`:4001/health` returns `200` and `/tmp/worker-heartbeat` updates every 15s) and registers all 5 BullMQ queues (`gps-poll`, `gps-staleness-sweep`, `fixed-trip-scheduler`, `gps-retention-pruner`, `expiry-sweep`).
- [ ] **Pending Staging/VPS Execution:** Web frontend loads in Arabic RTL (`dir="rtl"`), authenticates via `POST /api/v1/auth/login` with `HttpOnly` `Secure` refresh cookie, and establishes `/socket.io/` WebSocket connection.
- [ ] **Pending Staging/VPS Execution:** Redeploying a release preserves `postgres_data`, `redis_data`, and `uploads_data` with zero data loss, and a full `backup.sh` -> `restore.sh --confirm-restore` drill succeeds on Staging.

---

## 4. Strictly Forbidden Production Commands

- **NEVER** run `docker compose down -v` in staging/production — `-v` destroys `postgres_data`, `redis_data`, and `uploads_data`.
- **NEVER** run `prisma migrate reset` against staging or production — it drops and recreates the entire database.
- **NEVER** run `DROP DATABASE` or destructive SQL truncations against production.
- **NEVER** run development/test seed scripts that overwrite `SystemSetting`, `RolePermission`, `User`, `Booking`, or `Payment` rows in production.
