#!/bin/sh
set -eu

mkdir -p /run/fleet-secrets
RD_ENV="/run/fleet-secrets/redis.env"

if [ ! -s "${RD_ENV}" ]; then
  RAND_PASS="$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n\r')"
  TMP_ENV="${RD_ENV}.tmp.$$"
  printf 'FLEET_AUTO_REDIS_PASS=%s\n' "${RAND_PASS}" > "${TMP_ENV}"
  chmod 0644 "${TMP_ENV}"
  mv "${TMP_ENV}" "${RD_ENV}"
fi

# shellcheck disable=SC1090
. "${RD_ENV}"

PASS="${REDIS_PASSWORD:-${FLEET_AUTO_REDIS_PASS}}"
export REDISCLI_AUTH="${PASS}"

exec redis-server --appendonly yes --requirepass "${PASS}"
