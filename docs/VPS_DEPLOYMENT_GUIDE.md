# VPS Deployment Guide

This guide describes the intended staging path for the HST Docker Compose project. A deployment has not yet been performed.

## Requirements
- Linux VPS with Docker/Compose support and a Coolify installation.
- Private GitHub repository and DNS records for the web and API hosts.
- Strong secrets for PostgreSQL and JWT, stored in Coolify environment variables.
- Off-server encrypted backup storage.

## Deploy
1. Push the project to GitHub.
2. Add it as a Docker Compose resource in Coolify using `docker-compose.fullstack.yml` (or use `docker-compose.yml` / `compose.coolify.yml` for the standalone runtime).
3. Set variables in `.env.example` through Coolify's secret environment UI. Set `CORS_ORIGINS` to the exact web origin, `NEXT_PUBLIC_API_URL` to the API HTTPS origin plus `/api`, and `NODE_ENV=production` on the API service.
4. Route web traffic to port 3000 and API traffic to port 4000. Do not expose Postgres publicly.
5. Deploy to staging. The API container runs `prisma migrate deploy` before starting; it does not reset or delete data.
6. Provision the first admin using `docs/ADMIN_SETUP.md` from a trusted shell.
7. Add vehicles and drivers, set assignment history, then create routes and trips through the admin interface.
8. Verify staging behavior, backups, restore, and a redeploy before production.

## Preserve data
The `postgres_data` named volume is persistent. Never include `-v` in routine compose shutdown commands, never remove the database volume during redeployment, and never run `prisma migrate reset` against production.

## Not yet available
No live iTrack or Google Maps connection, online payment, user file upload, notification service, worker, or production monitoring is configured. Complete those integrations against vendor docs and staging credentials before enabling related workflows.
