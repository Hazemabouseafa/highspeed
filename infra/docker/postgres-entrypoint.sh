#!/bin/sh
set -eu

mkdir -p /run/fleet-secrets
PG_ENV="/run/fleet-secrets/pg.env"

if [ ! -s "${PG_ENV}" ]; then
  U1="$(cat /proc/sys/kernel/random/uuid)"
  U2="$(cat /proc/sys/kernel/random/uuid)"
  RAND_PASS="$(printf '%s%s' "${U1}" "${U2}" | tr -d '-\r\n')"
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
