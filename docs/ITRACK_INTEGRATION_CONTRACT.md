# iTrack Integration Contract — Pending Vendor Documentation

No iTrack API document or account details were supplied. This file defines only an internal boundary; it does not specify or assume vendor routes, authentication, or payloads.

## Internal normalized position
- `vehicleId`: internal vehicle identifier
- `deviceId`: provider device identifier
- `latitude`, `longitude`: validated coordinates
- `speed`, `heading`: optional normalized measurements
- `recordedAt`: provider measurement time
- `receivedAt`: platform receipt time
- `source`: provider identifier (`itrack`)
- `freshness`: `LIVE | STALE | OFFLINE | UNKNOWN`

## Adapter responsibilities
Authenticate securely; map configured device IDs to internal vehicles; fetch or receive positions using only documented mechanisms; validate coordinates/timestamps; normalize data; report provider health; handle timeouts and rate limits; avoid credentials and sensitive payloads in logs.

## Vendor questions blocking implementation
1. Official API base URL/version and supported auth/token lifecycle.
2. Vehicle/device listing and position retrieval schemas.
3. Webhook availability, verification, retry behavior, and event schema.
4. Rate limits, pagination, quotas, and polling recommendations.
5. Timestamp timezone/precision, coordinate format, speed/heading units.
6. Account permissions, sandbox access, and data retention requirements.

## Safe implementation decision
Do not send requests or create a mock adapter that implies live vendor connectivity. Once docs arrive, record the verified contract, then implement and validate against an authorized sandbox/account.
