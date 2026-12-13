#!/bin/sh
set -eu

if [ -r "/run/fleet-secrets/pg.env" ]; then
  # shellcheck disable=SC1091
  . "/run/fleet-secrets/pg.env"
fi
if [ -r "/run/fleet-secrets/redis.env" ]; then
  # shellcheck disable=SC1091
  . "/run/fleet-secrets/redis.env"
fi

PG_USER_RESOLVED="${POSTGRES_USER:-${FLEET_AUTO_PG_USER:-fleet_prod}}"
PG_PASS_RESOLVED="${POSTGRES_PASSWORD:-${FLEET_AUTO_PG_PASS:-}}"
PG_DB_RESOLVED="${POSTGRES_DB:-${FLEET_AUTO_PG_DB:-smart_fleet_prod}}"
if [ -z "${DATABASE_URL:-}" ] && [ -n "${PG_USER_RESOLVED}" ] && [ -n "${PG_PASS_RESOLVED}" ] && [ -n "${PG_DB_RESOLVED}" ]; then
  export DATABASE_URL="postgresql://${PG_USER_RESOLVED}:${PG_PASS_RESOLVED}@postgres:5432/${PG_DB_RESOLVED}?schema=public"
fi

RD_PASS_RESOLVED="${REDIS_PASSWORD:-${FLEET_AUTO_REDIS_PASS:-}}"
if [ -z "${REDIS_URL:-}" ]; then
  if [ -n "${RD_PASS_RESOLVED}" ]; then
    export REDIS_URL="redis://:${RD_PASS_RESOLVED}@redis:6379"
  else
    export REDIS_URL="redis://redis:6379"
  fi
fi

echo "[worker-entrypoint] Starting worker..."
exec node dist/main.js
