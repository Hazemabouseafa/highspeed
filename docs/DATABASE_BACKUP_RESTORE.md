# Database & Uploads Backup and Restore Guide (`DATABASE_BACKUP_RESTORE.md`)

**Authoritative Scripts Inspected:**
- [`infra/scripts/backup.sh`](../infra/scripts/backup.sh)
- [`infra/scripts/restore.sh`](../infra/scripts/restore.sh)
- [`infra/scripts/lib.sh`](../infra/scripts/lib.sh) (`strip_prisma_query_params`)

---

> [!IMPORTANT]
> **Honest Verification Boundary — Pending Staging/VPS Execution**
> While `infra/scripts/backup.sh`, `infra/scripts/restore.sh`, and `infra/scripts/lib.sh` pass Bash syntax (`bash -n`), LF line-ending checks, flag-guard tests (`restore.sh` refuses execution without `--confirm-restore`), and query-stripping unit tests in `infra/tests/infra-config.test.mjs`, **no live PostgreSQL 16 + PostGIS backup or restore drill has been executed yet on the local Windows build host** (no Docker Engine or PostgreSQL server locally). Executing the full backup + restore drill on a disposable Staging database is **Pending Staging/VPS Execution** (`[ ]` in Section 5) and is mandatory before trusting production backups.

---

## 1. Automated Non-Destructive Backup (`infra/scripts/backup.sh`)

### What `backup.sh` Does
1. Sources `--env-file <path>` (or `${REPO_ROOT}/.env.production` if present).
2. Resolves target PostgreSQL:
   - If Docker Compose (`docker-compose.prod.yml` or `COMPOSE_FILE`) has a running `postgres` container, executes `pg_isready` and `pg_dump -Fc --no-owner --no-acl -U "${POSTGRES_USER}" -d "${POSTGRES_DB}"` inside `postgres` via `docker compose exec -T`.
   - Otherwise uses local `pg_isready` / `pg_dump` with `DATABASE_URL` passed through `strip_prisma_query_params` (stripping `?schema=public` while preserving `sslmode=require` etc.).
3. Writes atomically to `fleet_${TIMESTAMP}.dump.tmp`, verifies non-empty (`-s`), renames to `fleet_${TIMESTAMP}.dump`, and writes `fleet_${TIMESTAMP}.dump.sha256`.
4. Archives persistent uploads:
   - If Docker volume `uploads_data` (`UPLOADS_VOLUME`) exists, archives `/data/uploads` using `alpine:3.20` into `uploads_${TIMESTAMP}.tar.gz` + `.sha256`.
   - Otherwise archives local `UPLOADS_DIR` if present.
5. Prunes local `fleet_*.dump*` and `uploads_*.tar.gz*` files older than `BACKUP_RETENTION_DAYS` (default `30` days).
6. If `OFFSITE_RCLONE_REMOTE` is configured, executes:
   `rclone copy "${BACKUP_DIR}" "${OFFSITE_RCLONE_REMOTE}" --transfers 4`

### Manual Pre-Migration / On-Demand Execution
```bash
bash infra/scripts/backup.sh --env-file /etc/smart-fleet/.env.production
```

### Recommended Production Backup Schedule (Cron / Systemd Timer)
Run daily at `01:30 UTC` (`03:30 Africa/Cairo`, staggered cleanly after the worker's `03:15` Cairo `gps-retention-pruner` run) under `/etc/cron.d/smart-fleet-backup`:
```cron
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
30 1 * * * root /opt/smart-fleet-platform/infra/scripts/backup.sh --env-file /etc/smart-fleet/.env.production >> /var/log/smart-fleet-backup.log 2>&1
```
*(Adjust `/opt/smart-fleet-platform` to the active checkout path on your VPS, and configure `OFFSITE_RCLONE_REMOTE` in `/etc/smart-fleet/.env.production` so backups survive host disk failure.)*

---

## 2. Verified Restore Workflow (`infra/scripts/restore.sh`)

### Safety Guardrails Built into `restore.sh`
1. **Explicit Confirmation Flag Required:** Refuses to run without `--confirm-restore`.
2. **Mandatory SHA-256 Verification:** Requires both `--file /path/to/fleet_<TIMESTAMP>.dump` and its companion `.dump.sha256` (and `.tar.gz.sha256` if `--uploads-archive` is supplied), running `sha256sum -c` before modifying PostgreSQL or `/data/uploads`.
3. **PostGIS Pre-Create & Restore Verification:** Ensures `CREATE EXTENSION IF NOT EXISTS postgis;`, executes `pg_restore --clean --if-exists --no-owner --no-acl`, and verifies both `postgis` extension presence and `information_schema.tables` count afterwards.

### Restore Command Syntax
Before restoring production, stop write traffic (`api` and `worker`) while keeping `postgres` running:
```bash
docker compose --env-file /etc/smart-fleet/.env.production -f docker-compose.prod.yml stop api worker web
```
Then execute:
```bash
bash infra/scripts/restore.sh \
  --confirm-restore \
  --env-file /etc/smart-fleet/.env.production \
  --file /var/backups/smart-fleet/fleet_20261209T013000Z.dump \
  --uploads-archive /var/backups/smart-fleet/uploads_20261209T013000Z.tar.gz
```
Restart services afterwards:
```bash
docker compose --env-file /etc/smart-fleet/.env.production -f docker-compose.prod.yml up -d
```

---

## 3. Mandatory Staging Recovery Drill Procedure

Never assume a backup works until a full restore drill succeeds on a **disposable staging database** (never run drills directly over live production):
1. Run `bash infra/scripts/backup.sh --env-file /etc/smart-fleet/.env.staging` on Staging.
2. Verify `.dump`, `.dump.sha256`, `uploads_*.tar.gz`, and `.tar.gz.sha256` exist in `BACKUP_DIR` (and on `OFFSITE_RCLONE_REMOTE` if configured).
3. Insert or note a known canary record (or row counts across `users`, `vehicles`, `routes`, `trips`, `bookings`, `payments`, `gps_positions`).
4. Run `infra/scripts/restore.sh --confirm-restore --env-file /etc/smart-fleet/.env.staging --file <dump> --uploads-archive <uploads_tar_gz>`.
5. Verify script output confirms PostGIS extension (`postgis`) and non-zero public table count.
6. Verify `GET /api/v1/ready` returns `200` (`postgis: up`) and run a read check on `bookings`, `routes` PostGIS geometry, and uploaded files.

---

## 4. Prohibited Destructive Recovery Shortcuts

- **NEVER** run `docker compose down -v` — deleting volumes wipes `postgres_data`, `redis_data`, and `uploads_data` permanently.
- **NEVER** run `prisma migrate reset` on staging or production databases.
- **NEVER** run `DROP DATABASE` on production as a manual restore shortcut; rely on `restore.sh` (`pg_restore --clean --if-exists`) or restore into a fresh staging verification DB first.

---

## 5. Pending Staging/VPS Execution Checklist

- [ ] **Pending Staging/VPS Execution:** Run `infra/scripts/backup.sh` against live Staging `docker-compose.prod.yml` `postgres` + `uploads_data`.
- [ ] **Pending Staging/VPS Execution:** Verify offsite sync via `rclone` (`OFFSITE_RCLONE_REMOTE`).
- [ ] **Pending Staging/VPS Execution:** Execute full `infra/scripts/restore.sh --confirm-restore --file ... --uploads-archive ...` drill on a disposable Staging database and record PostGIS + table verification output.
