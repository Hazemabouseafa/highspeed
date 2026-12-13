# Coolify Deployment Setup Guide (`COOLIFY_SETUP.md`)

**Scope:** Step-by-step instructions to deploy Smart Fleet Platform on a VPS using **Coolify** connected to GitHub and [`docker-compose.prod.yml`](../docker-compose.prod.yml), including environment variables, build arguments, domain routing, persistent volumes, and zero-downtime redeploy discipline.

---

## 1. Prerequisites

1. A hardened Ubuntu VPS provisioned per [VPS_DEPLOYMENT_GUIDE.md](./VPS_DEPLOYMENT_GUIDE.md) with Coolify v4 installed and ports `80`/`443` managed by Coolify's edge proxy (Traefik or Caddy).
2. GitHub App or deploy key access configured in Coolify pointing to the `smart-fleet-platform` repository.
3. Production DNS `A`/`AAAA` record pointing your domain (e.g., `fleet.example.com`) to the VPS public IPv4/IPv6 address.
4. Validated environment variables prepared per [ENVIRONMENT_VARIABLES.md](./ENVIRONMENT_VARIABLES.md).

---

## 2. Creating the Docker Compose Resource in Coolify

1. In Coolify UI, open your **Project** -> **Environment** (`staging` or `production`) -> **+ Add New Resource**.
2. Choose **Git Repository (Private/Public)** -> select `smart-fleet-platform` and target branch (e.g., `main` or release tag).
3. Set **Build Pack** to **Docker Compose**.
4. Leave **Docker Compose Location** at Coolify's default **`/docker-compose.yml`** (or explicitly set `/docker-compose.prod.yml` — both files carry the identical zero-config production Coolify stack).
5. **Single-Entrypoint Routing (`nginx:80`):**
   - `docker-compose.yml` and `docker-compose.prod.yml` run `nginx` internally exposing port `80` (`expose: ["80"]` without host `ports:` binding), routing `/` -> `web:3000`, `/api/` -> `api:4000`, and `/socket.io/` -> `api:4000`.
   - Even with **zero manual environment variables** configured beforehand, first boot generates unique cryptographic secrets into persistent volumes `secrets_data` and `api_secrets_data`, uses relative `/api/v1` + same-origin Socket.IO defaults, and adapts `COOKIE_SECURE=auto` for HTTP previews or HTTPS domains.

---

## 3. Domain, TLS & Path-Based Proxy Routing

Coolify must route requests across three paths matching [`infra/nginx/default.conf`](../infra/nginx/default.conf):

| Path Pattern | Target Service & Port | Special Proxy Settings Required |
|---|---|---|
| `https://fleet.example.com/api/*` | `api:4000` | Forward `Host`, `X-Real-IP`, `X-Forwarded-For`, `X-Forwarded-Proto`; max body size `>= 10m` (`client_max_body_size 10m`); `60s` read/send timeout |
| `https://fleet.example.com/socket.io/*` | `api:4000` | WebSocket `Upgrade` / `Connection: upgrade` headers enabled; **long read/send timeouts (`86400s`)** so live GPS/trip sockets do not drop every 60s |
| `https://fleet.example.com/*` | `web:3000` | Next.js standalone frontend (SSR + assets) |

### Configuring Routing in Coolify
In Coolify's service domains / dynamic proxy labels for the Compose stack:
1. Assign `https://fleet.example.com` (with TLS / Let's Encrypt enabled) to the `web` service on internal port `3000`.
2. Assign `https://fleet.example.com/api` and `https://fleet.example.com/socket.io` (or custom Traefik labels / dynamic configuration matching `PathPrefix(\`/api/\`)` and `PathPrefix(\`/socket.io/\`)` with priority higher than `/`) to the `api` service on internal port `4000`.
3. Do **not** assign any public domain or host port to `postgres` (`5432`), `redis` (`6379`), or `worker` (`4001`).
4. Ensure TLS redirect (`http://` -> `https://`) is active so `COOKIE_SECURE=true` (`sf_refresh_token` `HttpOnly` cookie on `/api/v1/auth`) always travels over HTTPS.

---

## 4. Configuring Environment Variables & Build Args Safely

Open **Environment Variables** in the Coolify resource and add every required variable from [ENVIRONMENT_VARIABLES.md](./ENVIRONMENT_VARIABLES.md) (referencing `.env.production.example`).

### Critical Distinction: Build-Time `NEXT_PUBLIC_*` vs Runtime Secrets
`infra/docker/web.Dockerfile` and `docker-compose.prod.yml` pass three public frontend variables as Docker **`args:`** during `next build`:
- `NEXT_PUBLIC_API_URL` (e.g., `https://fleet.example.com/api/v1`)
- `NEXT_PUBLIC_SOCKET_URL` (e.g., `https://fleet.example.com`)
- `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` (browser key restricted by HTTP referrer)

In Coolify UI:
- Enable **"Available at Buildtime"** (and **"Available at Runtime"**) for those `NEXT_PUBLIC_*` variables.
- If you change `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SOCKET_URL`, or `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`, trigger a **Rebuild without build cache** of `web` (or full redeploy with build) because Next.js inlines `NEXT_PUBLIC_*` into client bundles at compile time.
- **NEVER** mark `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `ITRACK_*`, `GOOGLE_MAPS_SERVER_API_KEY`, or `PAYMENT_WEBHOOK_SECRET` as `NEXT_PUBLIC_*` or build args. Keep them **Runtime-only** secrets.

### Required Non-Secret Production Defaults
- `NODE_ENV=production`
- `APP_TIMEZONE=Africa/Cairo`
- `DEFAULT_CURRENCY=EGP`
- `DEFAULT_LOCALE=ar`
- `COOKIE_SECURE=true`
- `RUN_MIGRATIONS_ON_BOOT=true`
- `GPS_PROVIDER=manual` *(recommended default — runs Manual Operations Mode cleanly with zero external iTrack API keys; switch to `GPS_PROVIDER=itrack` only after supplying vendor credentials)*
- `ONLINE_PAYMENT_PROVIDER=none` (until a live gateway adapter is enabled)

---

## 5. Persistent Volumes Verification (`postgres_data`, `redis_data`, `uploads_data`)

`docker-compose.prod.yml` declares explicit named volumes:
- `postgres_data` -> `postgres:/var/lib/postgresql/data`
- `redis_data` -> `redis:/data`
- `uploads_data` -> `api:/data/uploads`

Verify in Coolify UI under **Storages / Volumes**:
1. All three named volumes are preserved across deployments.
2. Coolify is **NOT** configured to wipe volumes or execute `docker compose down -v` on redeploy (**NEVER** run `docker compose down -v`!).
3. Backups target `postgres_data` and `uploads_data` via `infra/scripts/backup.sh` (see [DATABASE_BACKUP_RESTORE.md](./DATABASE_BACKUP_RESTORE.md)).

---

## 6. Pre-Deploy Hook & Safe Redeploy Checklist

Configure Coolify's **Pre-deployment Command** (or run on the VPS before triggering deploy) to run:
```bash
bash infra/scripts/predeploy-check.sh --env-file .env
```
*(Or pass the path to Coolify's rendered `.env` file / exported environment variables.)*

### Safe Redeploy Checklist
1. Confirm `infra/scripts/predeploy-check.sh` passes (`exit 0`).
2. Run `bash infra/scripts/backup.sh` before any release containing new `apps/api/prisma/migrations/*` SQL files.
3. Verify `RUN_MIGRATIONS_ON_BOOT=true` so `infra/docker/api-entrypoint.sh` executes `prisma migrate deploy` non-destructively before `node dist/main.js` starts listening.
4. Wait for Docker healthchecks (`postgres`, `redis`, `api /api/v1/health`, `worker :4001/health`, `web :3000/`) to report `healthy`.
5. Confirm `GET https://<domain>/api/v1/ready` returns HTTP `200` and existing rows/uploads remain intact.
6. Confirm **Pending Staging/VPS Execution** items in [PRODUCTION_CHECKLIST.md](./PRODUCTION_CHECKLIST.md) are checked off on Staging before promoting the commit to Production.

---

## 6. Automatic Zero-SSH First-Boot Initial Admin Provisioning

To deploy cleanly on Coolify without opening an interactive container shell, set the optional bootstrap pair in **Coolify -> Service -> Environment Variables** before your first **Deploy**:

```env
ADMIN_BOOTSTRAP_PHONE=+2010XXXXXXXX
ADMIN_BOOTSTRAP_EMAIL=admin@yourdomain.com
ADMIN_BOOTSTRAP_FULL_NAME=مدير النظام
ADMIN_BOOTSTRAP_PASSWORD=<24-char-random-secret>
```

### How it behaves safely across Coolify deploys
- **First boot (empty database):** `AdminBootstrapStartupService` (`apps/api/src/modules/auth/admin-bootstrap.service.ts`) runs inside `AuthModule.onModuleInit()`, ensures RBAC roles/permissions and default `SystemSetting` rows exist, hashes `ADMIN_BOOTSTRAP_PASSWORD` with `scrypt`, creates the single `ADMIN` user, and records an `ADMIN_USER_BOOTSTRAPPED` audit entry (never logging the plaintext secret).
- **Every restart / redeploy afterwards:** Because an `ADMIN` already exists in PostgreSQL, `runAdminBootstrap(..., { allowAdditional: false })` immediately returns `skipped_existing_admin` and **never overwrites** passwords, emails, roles, or bookings.
- **Validation guards:** In `NODE_ENV=production`, `validateEnv()` and `infra/scripts/predeploy-check.sh` forbid mismatched `ADMIN_BOOTSTRAP_PHONE`/`ADMIN_BOOTSTRAP_PASSWORD` pairs, placeholder strings (`CHANGE_ME`, `REPLACE_WITH`, `fleet_dev_`), and passwords shorter than **12 characters**.
- **Best practice after first sign-in:** Log in at `/login?redirect=%2Fadmin` to open `/admin`, verify access, and optionally remove `ADMIN_BOOTSTRAP_PASSWORD` from Coolify's env UI or leave it harmlessly ignored until initial setup is complete.
