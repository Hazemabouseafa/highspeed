# Docker Architecture

- `web`: Next.js standalone build, port 3000, non-root runtime.
- `api`: NestJS + Prisma, port 4000, non-root runtime; applies committed Prisma migrations at container start.
- `db`: PostgreSQL 16 with PostGIS, private to the Compose network, persistent named volume.
- Coolify provides the external TLS proxy and routes domain traffic to web and API.

The supplied Compose file does not publish database ports. API credentials are environment variables. Health checks use `/` for web and `/api/ready` for API. The API readiness check fails when PostgreSQL cannot answer.

Redis and a separate worker are not currently enabled because no background job implementation is ready. Add them when the documented GPS polling, notification, or schedule-generation work is implemented and provider limits are known.
