# Architecture

## Shape
A TypeScript monorepo with a modular NestJS backend. Keep domain rules in backend modules and use adapters for external services. Do not split into microservices without a demonstrated operational need.

## Applications
- `apps/web`: Next.js customer, driver, and admin experiences; Arabic RTL; Tailwind and shadcn/ui.
- `apps/api`: NestJS REST API, authentication, RBAC, ownership checks, domain services, persistence.
- `apps/worker`: scheduled work and queues only where required (GPS polling after vendor limits are known, notifications, trip generation).

## Shared packages
- `packages/shared`: DTOs, validation schemas, enums, and API contracts that do not contain server secrets.
- `packages/config`: shared lint/type/build settings.

## Domain modules
Identity and access; customers; drivers; vehicles and assignment history; fixed routes and stops; trips; flexible trip requests; booking and inventory; payments; GPS provider adapters and normalized positions; notifications; admin operations.

## Data and integrity
PostgreSQL with PostGIS for geospatial queries. Prisma owns schema changes. Use transactions and database constraints for capacity and acceptance invariants. A flexible request must be claimed atomically so two drivers cannot win. Whole-vehicle bookings conflict with all seat allocations for the same vehicle/time window. Keep Route (template) separate from Trip (scheduled occurrence). Preserve driver/vehicle assignment history.

## Integrations
- iTrack: adapter boundary only until official docs establish auth, endpoints, limits, payloads, and freshness semantics.
- Maps: Google Maps adapter/configuration; never expose server keys to the browser. No key supplied.
- Payment: provider interface; cash workflow can be recorded independently. Online charge/refund flows remain provider-specific.
- Realtime: Socket.IO emits authorized, scoped updates; REST remains the source of persisted truth.

## Deployment
Dockerized web, API, and worker; PostgreSQL/PostGIS and optional Redis on a private network; persistent volumes for database and uploads. Coolify manages ingress and TLS. Migrations use `prisma migrate deploy`; routine deploys never remove volumes. Staging must validate health, migrations, backup/restore, and redeploy persistence before production.

## Security baseline
Backend RBAC and ownership checks on every protected operation; secrets only in deployment environment; secure cookies and HTTPS; constrained CORS; input validation; audit logs for sensitive admin and payment actions; no credentials in client bundles or logs.
