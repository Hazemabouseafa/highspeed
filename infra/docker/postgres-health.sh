#!/bin/sh
set -eu

if [ -r "/run/fleet-secrets/pg.env" ]; then
  # shellcheck disable=SC1091
  . "/run/fleet-secrets/pg.env"
fi

PG_USER="${POSTGRES_USER:-${FLEET_AUTO_PG_USER:-fleet_prod}}"
PG_DB="${POSTGRES_DB:-${FLEET_AUTO_PG_DB:-smart_fleet_prod}}"

exec pg_isready -h 127.0.0.1 -U "${PG_USER}" -d "${PG_DB}"
