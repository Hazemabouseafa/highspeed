# Production Operations

## Endpoints
- `GET /api/health`: process liveness.
- `GET /api/ready`: checks database readiness.

## Logs and alerts
The API writes application logs to stdout/stderr for collection by Docker/Coolify. Configure retention and alerting at the host/service level. Add redaction before recording any provider payloads. Monitor container health, database disk usage, backup age, migration failures, API errors, and provider connection status after integrations are configured.

## Current gaps before production
No error monitoring, structured logger, GPS provider monitoring, worker process, file storage, email/SMS notifications, rate limiting, administrator provisioning workflow, or tested recovery is configured. These are release blockers, not implied capabilities.
