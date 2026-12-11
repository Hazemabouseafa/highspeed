# Implementation Status

## Available in the current code
- Login API, customer registration API, HttpOnly cookie sessions, backend role checks.
- Public trip listing; admin creation of vehicles, drivers, routes, assignments, and scheduled trips.
- Customer booking for seats or full vehicle; fixed-route auto confirmation; flexible trip approval by assigned driver or admin; serializable transaction for booking capacity; customer history and pending-request cancellation.
- Driver trip listing, flexible request decision, trip start/complete status transitions, and cash collection recording.
- Admin booking review, vehicle/driver setup, route setup, and trip scheduling screens.
- Arabic RTL responsive web pages and mobile driver navigation.
- Initial schema migration, PostGIS enabled in Postgres, Docker/Coolify starter and ops documents.

## Not implemented or not configured
- iTrack API connection (vendor API documents and account access absent); Google Maps integration/key; online payment provider.
- Flexible request matching when no trip exists, route recurrence/schedule generation, route editing/deactivation and stop editing.
- Cash collection recording, cancellation/refund policy, notifications, uploads/object storage, background worker/Redis, Socket.IO.
- Full admin user/role management, account recovery, MFA, audit log, structured log/monitoring, and a production session recovery process. API requests have basic throttling.
- Live fleet map and production data binding for all dashboard metrics. The overview retains clearly labelled example visuals and rows.
- Automated tests, responsive device checks, build verification, staging deploy, backup/restore rehearsal, and production rollout.

## External decisions and evidence needed
Official iTrack API docs/sandbox and credentials; Google Maps keys; payment provider/country; currency and tax behavior; cancellation/refund policy; jurisdiction and privacy/GPS retention rules; VPS/domain and staging access; business-confirmed route durations and operations procedures.

