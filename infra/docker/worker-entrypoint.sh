#!/bin/sh
set -eu

if [ -r "/run/fleet-secrets/pg.env" ]; then
  # shellcheck disable=SC1091
  . "/run/fleet-secrets/pg.env" || true
fi

PG_USER_RESOLVED="${POSTGRES_USER:-${FLEET_AUTO_PG_USER:-fleet_prod}}"
PG_PASS_RESOLVED="${FLEET_OVERRIDE_POSTGRES_PASSWORD:-${FLEET_AUTO_PG_PASS:-${POSTGRES_PASSWORD:-}}}"
PG_DB_RESOLVED="${POSTGRES_DB:-${FLEET_AUTO_PG_DB:-smart_fleet_prod}}"

if [ -z "${DATABASE_URL:-}" ] && [ -n "${PG_USER_RESOLVED}" ] && [ -n "${PG_PASS_RESOLVED}" ] && [ -n "${PG_DB_RESOLVED}" ]; then
  export DATABASE_URL="$(node -e "const [u,p,d]=process.argv.slice(1); console.log('postgresql://' + encodeURIComponent(u) + ':' + encodeURIComponent(p) + '@postgres:5432/' + encodeURIComponent(d) + '?schema=public');" "${PG_USER_RESOLVED}" "${PG_PASS_RESOLVED}" "${PG_DB_RESOLVED}")"
fi

if [ -z "${DATABASE_URL:-}" ]; then
  echo "[worker-entrypoint] ERROR: DATABASE_URL could not be resolved." >&2
  exit 1
fi

RD_PASS_RESOLVED="${FLEET_OVERRIDE_REDIS_PASSWORD:-${REDIS_PASSWORD:-}}"
if [ -z "${REDIS_URL:-}" ]; then
  if [ -n "${RD_PASS_RESOLVED}" ]; then
    export REDIS_URL="$(node -e "const p=process.argv[1]; console.log('redis://:' + encodeURIComponent(p) + '@redis:6379');" "${RD_PASS_RESOLVED}")"
  else
    export REDIS_URL="redis://redis:6379"
  fi
fi

echo "[worker-entrypoint] Starting worker..."
exec node dist/main.js
