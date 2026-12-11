# Coolify and VPS Setup

## Current deployment shape
Docker Compose defines Next.js, NestJS API, and PostgreSQL/PostGIS. PostgreSQL is on a private network and persists in the named `postgres_data` volume. Coolify should expose the web service on the customer domain and route the API hostname to the API service on port 4000. The API is not published as a host port by the sample Compose file.

## Staging first
1. Push this repository to a private GitHub repository.
2. In Coolify, create a Docker Compose resource from that repository and choose `docker-compose.fullstack.yml` (for the fullstack NestJS/Next.js build, or use `docker-compose.yml` / `compose.coolify.yml` for the standalone runtime).
3. Set all required variables from `docs/ENVIRONMENT_VARIABLES.md` in Coolify.
4. Configure `NEXT_PUBLIC_API_URL` to the public HTTPS API URL followed by `/api` and set exact `CORS_ORIGINS` to the web origin.
5. Route web to container port 3000 and API to container port 4000. Keep `db` private.
6. Deploy to staging. Confirm `/api/health`, `/api/ready`, browser session cookie security, and the app routes.
7. Verify that the initial migration applies and database contents survive a new image deployment and container restart.
8. Configure external backups and perform a restore rehearsal before production.

## Persistence
The named `postgres_data` volume stores the database. Do not delete it during app updates. Do not deploy with `docker compose down -v`, `prisma migrate reset`, or volume cleanup. Uploaded file storage is not implemented yet; do not use container-local storage for production user uploads.

## Current limitations
The application has no configured domain, VPS, Coolify credentials, TLS routing, external backup destination, or provider secrets. No production deployment has been performed. The current UI still contains clearly marked illustrative operations data in its dashboard map/table.
