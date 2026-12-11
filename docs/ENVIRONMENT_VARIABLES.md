# Environment Variables

Copy `.env.example` to `.env` for a local Compose run and generate unique secrets. Never commit `.env`.

| Variable | Used by | Notes |
|---|---|---|
| `POSTGRES_DB` | database/API | Database name. |
| `POSTGRES_USER` | database/API | Database user; keep internal to the Docker network. |
| `POSTGRES_PASSWORD` | database/API | Required strong secret. |
| `JWT_SECRET` | API | Required signing secret; use at least 32 random bytes. Rotate with session invalidation. |
| `CORS_ORIGINS` | API | Comma-separated exact browser origins. No wildcard in production. |
| `NEXT_PUBLIC_API_URL` | web | Public HTTPS API base ending in `/api`; this value is public. |
| `PORT` | API/web | Container listener ports, default 4000 and 3000. |
| `NODE_ENV` | API | `production` enables Secure session cookie. |

Not yet configured: Google Maps server/client keys, iTrack credentials, online payment credentials, email/SMS provider credentials, external object storage. Add secrets only after providers are chosen; never expose server-side values through `NEXT_PUBLIC_*`.

