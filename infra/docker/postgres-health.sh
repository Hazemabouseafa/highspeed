#!/bin/sh
set -eu

if [ -r "/run/fleet-secrets/pg.env" ]; then
  # shellcheck disable=SC1091
  . "/run/fleet-secrets/pg.env"
fi

PG_USER="${POSTGRES_USER:-${FLEET_AUTO_PG_USER:-fleet_prod}}"
PG_DB="${POSTGRES_DB:-${FLEET_AUTO_PG_DB:-smart_fleet_prod}}"
PG_PASS="${FLEET_OVERRIDE_POSTGRES_PASSWORD:-${POSTGRES_PASSWORD:-${FLEET_AUTO_PG_PASS:-}}}"

pg_isready -h 127.0.0.1 -U "${PG_USER}" -d "${PG_DB}" >/dev/null 2>&1
[ -f /tmp/.fleet-pg-synced ] || exit 1
[ -n "${PG_PASS}" ] || exit 1
PGPASSWORD="${PG_PASS}" psql -h 127.0.0.1 -U "${PG_USER}" -d "${PG_DB}" -tAc "SELECT 1" | grep -q '^1$'
