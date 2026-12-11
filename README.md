# High Speed Transportation

Greenfield monorepo for customer booking, driver operations, and fleet management.

## Implemented foundation
- Arabic RTL responsive operations dashboard, customer trip booking, driver trip portal, and admin setup/booking review pages.
- NestJS API with registration/login using an HttpOnly session cookie, role-gated operations, database readiness, routes/trips, vehicle/driver setup, seat/full-vehicle bookings, flexible approval, and driver trip status updates.
- Prisma/PostgreSQL schema and initial PostGIS migration; serializable capacity checks for booking creation and approval.
- Docker Compose with persistent PostgreSQL volume, health checks, migration-on-start, non-root API/web containers, environment template, and Coolify/backup/rollback documentation.

## Start locally
### Visual preview on port 8988
The current environment cannot install the Next.js dependencies because its Node launcher is blocked while resolving paths under the Windows account directory. A standalone, clearly labelled multi-role UI preview (manager, driver, rider) is running at `http://localhost:8988`. To restart it later, run `powershell -ExecutionPolicy Bypass -File .\scripts\start-preview.ps1` from this project.

This preview is static; it does not start the NestJS API or connect to PostgreSQL.

### Coolify / Docker Compose (zero-config runtime)
`docker-compose.yml` and `compose.coolify.yml` both deploy the standalone `hst` service (`runtime/Dockerfile`, port `8988`, persistent `hst_data:/data` volume). On Coolify, connect the repository as a Docker Compose resource and click Deploy; Coolify binds the domain to port `8988` via `SERVICE_URL_HST_8988`. If `HST_SETUP_CODE` is unset on first boot, a one-time setup code is generated in `/data/setup-code.txt` and printed in container logs for `/setup`.

### Full local stack (monorepo in progress)
1. Install Node.js 20 and pnpm 9.
2. Copy `.env.example` to `.env`; set strong unique secrets. Keep the database password URL-safe (letters, digits, underscore, hyphen) for the Compose connection string.
3. Run `docker compose -f docker-compose.fullstack.yml up --build`.
4. Create the first administrator using `docs/ADMIN_SETUP.md`.
5. Visit the web service on port 3000. Configure the API host/CORS as documented before using browser sessions.

The web API URL is compiled into the Next.js browser bundle at image build time. Pass `NEXT_PUBLIC_API_URL` as a Compose build argument in the deployment environment. Never place private credentials in `NEXT_PUBLIC_*` variables.

## Important status
This is an implementation in progress, not production-ready. See `docs/IMPLEMENTATION_PLAN.md` and `docs/PROJECT_DISCOVERY.md`. The root dashboard still includes illustrative sample rows and a schematic map and labels them as demo data. The map is not live. Provider integrations, recurring route schedules, uploads, notifications, cash collection, customer cancellation, and several release controls still need implementation. Do not advertise the iTrack, map, or online payment integrations as active.

