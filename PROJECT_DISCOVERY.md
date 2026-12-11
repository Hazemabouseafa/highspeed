# Project Discovery — High Speed Transportation

## Outcome
The working directory contained no repository, source files, package manifests, or prior project decisions. This is a greenfield build. The supplied master prompt is the product brief; the company name is **High Speed Transportation**.

## Confirmed requirements
- One platform for customers, drivers, and admins; Arabic RTL and mobile-first.
- Fixed routes and flexible trips; seat and whole-vehicle booking.
- Fixed-route bookings may auto-confirm when eligible. Flexible requests require authorized approval, with race-safe single acceptance.
- Cash and online payment through a provider abstraction. No provider selected.
- GPS vendor adapter for iTrack; no vendor API documentation or credentials were supplied.
- Modular monolith: Next.js + TypeScript + Tailwind + shadcn/ui; NestJS REST API; PostgreSQL/PostGIS + Prisma; Socket.IO; worker; Redis/BullMQ when justified.
- VPS deployment with Docker/Compose and Coolify; persistent data, backups, health checks, and rollback documentation.

## Reusable assets and project context
- No existing code, data, branding assets, or repository configuration were present.
- No iTrack API documentation was provided. Authentication, endpoints, rate limits, position schema, webhooks, and polling policy remain unknown.
- No payment provider, Google Maps key, domain, or production credentials were provided.

## Skills availability
Impeccable and MotionSites instructions are available. Impeccable's launcher could not run because its engine is absent and setup requires network access and write access outside the project. UI UX Pro Max, Superpowers, and Unslop were not present in the available skill catalog. No unavailable skill or external API use is claimed.

## Risks and gates
1. Do not invent iTrack endpoints or claim live tracking before vendor documentation and authorized credentials exist.
2. Do not submit real online payments before a provider is chosen and configured.
3. Do not deploy production services without the VPS/domain/secrets and a staging environment.
4. Confirm jurisdiction, currency, cancellation/refund rules, privacy/retention policy, and operational pricing before launch.
5. Treat this discovery packet as the baseline; revise decisions when the user supplies evidence.

## Immediate next implementation slice
Establish the monorepo and domain contracts for users, drivers, vehicles, routes, trips, bookings, payments, and GPS positions; then implement transactional booking rules and role/ownership guards before connecting external providers.
