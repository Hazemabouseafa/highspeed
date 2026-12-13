#!/bin/sh
set -eu

if [ -r "/run/fleet-secrets/redis.env" ]; then
  # shellcheck disable=SC1091
  . "/run/fleet-secrets/redis.env"
fi

PASS="${REDIS_PASSWORD:-${FLEET_AUTO_REDIS_PASS:-}}"
export REDISCLI_AUTH="${PASS}"

[ "$(redis-cli ping)" = "PONG" ]
