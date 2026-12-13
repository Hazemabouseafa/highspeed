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

API_ENV="/run/fleet-api-secrets/jwt.env"
if [ -d "/run/fleet-api-secrets" ] && [ -w "/run/fleet-api-secrets" ] && [ ! -s "${API_ENV}" ]; then
  if [ -r /proc/sys/kernel/random/uuid ]; then
    A1="$(cat /proc/sys/kernel/random/uuid)"
    A2="$(cat /proc/sys/kernel/random/uuid)"
    R1="$(cat /proc/sys/kernel/random/uuid)"
    R2="$(cat /proc/sys/kernel/random/uuid)"
    RAND_ACCESS="$(printf '%s%s' "${A1}" "${A2}" | tr -d '-\r\n')"
    RAND_REFRESH="$(printf '%s%s' "${R1}" "${R2}" | tr -d '-\r\n')"
  else
    RAND_ACCESS="$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n\r')"
    RAND_REFRESH="$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n\r')"
  fi
  TMP_ENV="${API_ENV}.tmp.$$"
  {
    printf 'FLEET_AUTO_JWT_ACCESS=%s\n' "${RAND_ACCESS}"
    printf 'FLEET_AUTO_JWT_REFRESH=%s\n' "${RAND_REFRESH}"
  } > "${TMP_ENV}"
  chmod 0600 "${TMP_ENV}"
  mv "${TMP_ENV}" "${API_ENV}"
fi
if [ -r "${API_ENV}" ]; then
  # shellcheck disable=SC1090
  . "${API_ENV}"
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

if [ -z "${JWT_ACCESS_SECRET:-}" ] && [ -n "${FLEET_AUTO_JWT_ACCESS:-}" ]; then
  export JWT_ACCESS_SECRET="${FLEET_AUTO_JWT_ACCESS}"
fi
if [ -z "${JWT_REFRESH_SECRET:-}" ] && [ -n "${FLEET_AUTO_JWT_REFRESH:-}" ]; then
  export JWT_REFRESH_SECRET="${FLEET_AUTO_JWT_REFRESH}"
fi

if [ -z "${CORS_ORIGINS:-}" ]; then
  COOLIFY_CANDIDATE="${COOLIFY_URL:-${SERVICE_URL_NGINX:-${SERVICE_FQDN_NGINX:-}}}"
  if [ -n "${COOLIFY_CANDIDATE}" ]; then
    RESOLVED_ORIGINS=""
    OLD_IFS="${IFS}"
    IFS=','
    for RAW_ENTRY in ${COOLIFY_CANDIDATE}; do
      ENTRY="$(printf '%s' "${RAW_ENTRY}" | tr -d '[:space:]')"
      [ -z "${ENTRY}" ] && continue
      case "${ENTRY}" in
        http://*|https://*)
          ADD_ITEM="${ENTRY}"
          ;;
        *)
          ADD_ITEM="https://${ENTRY},http://${ENTRY}"
          ;;
      esac
      if [ -z "${RESOLVED_ORIGINS}" ]; then
        RESOLVED_ORIGINS="${ADD_ITEM}"
      else
        RESOLVED_ORIGINS="${RESOLVED_ORIGINS},${ADD_ITEM}"
      fi
    done
    IFS="${OLD_IFS}"
    export CORS_ORIGINS="${RESOLVED_ORIGINS:-http://localhost:3000}"
  else
    export CORS_ORIGINS="http://localhost:3000"
  fi
fi

RUN_MIGRATIONS_ON_BOOT="${RUN_MIGRATIONS_ON_BOOT:-true}"

if [ "${RUN_MIGRATIONS_ON_BOOT}" = "true" ]; then
  echo "[api-entrypoint] Running non-destructive Prisma migrations (prisma migrate deploy)..."
  if [ -x "./node_modules/.bin/prisma" ]; then
    HOME=/tmp XDG_CACHE_HOME=/tmp/.cache ./node_modules/.bin/prisma migrate deploy
  else
    HOME=/tmp XDG_CACHE_HOME=/tmp/.cache npx --no-install prisma migrate deploy
  fi
fi

echo "[api-entrypoint] Starting API server..."
exec node dist/main.js
