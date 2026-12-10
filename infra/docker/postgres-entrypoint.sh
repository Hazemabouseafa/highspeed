#!/bin/sh
set -eu

mkdir -p /run/fleet-secrets
PG_ENV="/run/fleet-secrets/pg.env"

if [ ! -s "${PG_ENV}" ]; then
  RAND_PASS="$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n\r')"
  TMP_ENV="${PG_ENV}.tmp.$$"
  {
    printf 'FLEET_AUTO_PG_USER=%s\n' 'fleet_prod'
    printf 'FLEET_AUTO_PG_DB=%s\n' 'smart_fleet_prod'
    printf 'FLEET_AUTO_PG_PASS=%s\n' "${RAND_PASS}"
  } > "${TMP_ENV}"
  chmod 0644 "${TMP_ENV}"
  mv "${TMP_ENV}" "${PG_ENV}"
fi

# shellcheck disable=SC1090
. "${PG_ENV}"

export POSTGRES_USER="${POSTGRES_USER:-${FLEET_AUTO_PG_USER}}"
export POSTGRES_DB="${POSTGRES_DB:-${FLEET_AUTO_PG_DB}}"
export POSTGRES_PASSWORD="${POSTGRES_PASSWORD:-${FLEET_AUTO_PG_PASS}}"

exec docker-entrypoint.sh postgres "$@"
