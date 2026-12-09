# Deployment Rollback & Migration Safety Runbook (`DEPLOYMENT_ROLLBACK.md`)

**Goal:** Restore service availability quickly to a known-good Git commit or container image while guaranteeing **zero data loss** on `postgres_data`, `redis_data`, and `uploads_data`.

---

## 1. Backward-Compatible Prisma Migration Policy (Expand-and-Contract)

`infra/docker/api-entrypoint.sh` executes non-destructive **`prisma migrate deploy`** on startup when `RUN_MIGRATIONS_ON_BOOT=true`.

To ensure safe application rollbacks without database surgery:
1. **Expand-and-Contract Rule:** Every production schema change should first add nullable columns/new tables/indexes (`expand`) compatible with both the previous (`N-1`) and new (`N`) application builds.
2. Drop deprecated columns or tighten non-null constraints (`contract`) only in a subsequent release (`N+1`) after release `N` is stable and verified.
3. **Zero Destructive Boot Commands:** Production containers **NEVER** run `prisma migrate reset`, `prisma db push --force-reset`, or overwrite seed scripts.

---

## 2. Fast Application Rollback (No Destructive Schema Change)

Use this procedure when release `N` introduces an application bug in `web`, `api`, or `worker`, and any additive SQL migration from release `N` remains backward-compatible with release `N-1`:

### Option A: Rollback in Coolify
1. Open the resource in Coolify UI -> **Deployments**.
2. Select the previous healthy deployment commit/tag (release `N-1`) and click **Redeploy** (or revert the merge commit on the tracked Git branch and deploy).
3. Verify Coolify preserves named volumes `postgres_data`, `redis_data`, and `uploads_data`.
4. Confirm `api` boots cleanly (`prisma migrate deploy` reports no pending migrations), `GET /api/v1/ready` returns `200`, `worker` passes `:4001/health`, and `web` serves Arabic RTL cleanly.

### Option B: Rollback via Docker Compose CLI
1. Check out the previous verified Git commit/tag (`git checkout <GOOD_SHA>`).
2. Run pre-deploy safety checks:
   ```bash
   bash infra/scripts/predeploy-check.sh --env-file /etc/smart-fleet/.env.production
   ```
3. Rebuild and recreate only the application services without touching volumes:
   ```bash
   docker compose --env-file /etc/smart-fleet/.env.production -f docker-compose.prod.yml build api worker web
   docker compose --env-file /etc/smart-fleet/.env.production -f docker-compose.prod.yml up -d --no-deps api worker web
   ```
4. Verify:
   - `GET https://<domain>/api/v1/health` -> `200`
   - `GET https://<domain>/api/v1/ready` -> `200`
   - `docker compose -f docker-compose.prod.yml ps` -> all containers `(healthy)`

---

## 3. Handling a Failed Prisma Migration on Boot

If `api` enters a restart loop during `prisma migrate deploy`:
1. Inspect logs immediately:
   ```bash
   docker compose -f docker-compose.prod.yml logs --tail=150 api
   ```
2. Query `_prisma_migrations` inside `postgres` (read-only inspection):
   ```bash
   docker compose -f docker-compose.prod.yml exec -T postgres \
     psql -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" \
     -c "SELECT migration_name, started_at, finished_at, rolled_back_at FROM _prisma_migrations ORDER BY started_at DESC LIMIT 10;"
   ```
3. If the SQL failed cleanly before committing partial DDL changes, roll back code to `N-1` and mark the failed migration rolled back inside a one-off container or exec shell (`npx prisma migrate resolve --rolled-back <MIGRATION_NAME>`), OR if partial/destructive DDL modified live tables, escalate to Section 4 (Full Database Restore).

---

## 4. Database Restore Escalation Path (Bad Migration / Data Corruption)

If a release corrupted data or applied an irreversible breaking migration:
1. **Halt App Writers Immediately:**
   ```bash
   docker compose --env-file /etc/smart-fleet/.env.production -f docker-compose.prod.yml stop api worker web
   ```
   *(Keep `postgres` running; **NEVER** run `docker compose down -v`.)*
2. **Locate Pre-Deploy Snapshot:** Identify the pre-deployment `fleet_<TIMESTAMP>.dump` (plus `.sha256`) and optional `uploads_<TIMESTAMP>.tar.gz` created by `infra/scripts/backup.sh`.
3. **Execute Verified Restore Script:**
   ```bash
   bash infra/scripts/restore.sh \
     --confirm-restore \
     --env-file /etc/smart-fleet/.env.production \
     --file /var/backups/smart-fleet/fleet_<TIMESTAMP>.dump \
     --uploads-archive /var/backups/smart-fleet/uploads_<TIMESTAMP>.tar.gz
   ```
   `restore.sh` validates `.sha256` checksums, ensures `postgis`, executes `pg_restore --clean --if-exists --no-owner --no-acl`, and verifies PostGIS + public table count.
4. **Deploy Matching Release (`N-1`):**
   Check out the exact commit matching the restored schema (`N-1`), verify `predeploy-check.sh`, rebuild/start `api`, `worker`, `web`:
   ```bash
   docker compose --env-file /etc/smart-fleet/.env.production -f docker-compose.prod.yml up -d
   ```
5. **Post-Restore Verification:**
   Confirm `GET /api/v1/ready` (`200`), Worker `:4001/health` (`200`), active bookings/trips/payments counts, and Socket.IO connectivity.

---

## 5. Strictly Forbidden Rollback Actions

- **NEVER** run `docker compose down -v` — destroys `postgres_data`, `redis_data`, and `uploads_data`.
- **NEVER** run `prisma migrate reset` — wipes the database and loses production data.
- **NEVER** run `DROP DATABASE` on production.
- **NEVER** execute development/test overwrite seed scripts against a live database.
