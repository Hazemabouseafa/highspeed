#!/bin/sh
set -eu

mkdir -p /run/fleet-secrets
RD_ENV="/run/fleet-secrets/redis.env"

generate_secret() {
  if [ -r /proc/sys/kernel/random/uuid ]; then
    U1="$(cat /proc/sys/kernel/random/uuid)"
    U2="$(cat /proc/sys/kernel/random/uuid)"
    printf '%s%s' "${U1}" "${U2}" | tr -d '-\r\n'
  else
    head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n\r'
  fi
}

if [ ! -s "${RD_ENV}" ] || ! grep -q '^FLEET_AUTO_REDIS_PASS=' "${RD_ENV}"; then
  RAND_PASS="$(generate_secret)"
  TMP_ENV="${RD_ENV}.tmp.$$"
  printf 'FLEET_AUTO_REDIS_PASS=%s\n' "${RAND_PASS}" > "${TMP_ENV}"
  chmod 0644 "${TMP_ENV}"
  mv "${TMP_ENV}" "${RD_ENV}"
fi

# shellcheck disable=SC1090
. "${RD_ENV}"

PASS="${REDIS_PASSWORD:-${FLEET_AUTO_REDIS_PASS}}"
export REDISCLI_AUTH="${PASS}"

echo "[redis-entrypoint] starting Redis with AOF persistence" >&2
exec docker-entrypoint.sh redis-server --appendonly yes --requirepass "${PASS}"
