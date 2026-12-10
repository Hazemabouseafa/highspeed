#!/bin/sh
set -eu

mkdir -p /run/fleet-secrets
RD_ENV="/run/fleet-secrets/redis.env"

if [ ! -s "${RD_ENV}" ]; then
  U1="$(cat /proc/sys/kernel/random/uuid)"
  U2="$(cat /proc/sys/kernel/random/uuid)"
  RAND_PASS="$(printf '%s%s' "${U1}" "${U2}" | tr -d '-\r\n')"
  TMP_ENV="${RD_ENV}.tmp.$$"
  printf 'FLEET_AUTO_REDIS_PASS=%s\n' "${RAND_PASS}" > "${TMP_ENV}"
  chmod 0644 "${TMP_ENV}"
  mv "${TMP_ENV}" "${RD_ENV}"
fi

# shellcheck disable=SC1090
. "${RD_ENV}"

PASS="${REDIS_PASSWORD:-${FLEET_AUTO_REDIS_PASS}}"
export REDISCLI_AUTH="${PASS}"

exec docker-entrypoint.sh redis-server --appendonly yes --requirepass "${PASS}"
