#!/bin/sh
set -eu

if [ -r "/run/fleet-secrets/pg.env" ]; then
  # shellcheck disable=SC1091
  . "/run/fleet-secrets/pg.env" || true
fi

mkdir -p /tmp/.cache /tmp/.config /tmp/.local/share /tmp/.npm
export HOME=/tmp
export XDG_CACHE_HOME=/tmp/.cache
export XDG_CONFIG_HOME=/tmp/.config
export XDG_DATA_HOME=/tmp/.local/share
export npm_config_cache=/tmp/.npm
export CHECKPOINT_DISABLE=1
export PRISMA_HIDE_UPDATE_MESSAGE=1

API_ENV="/run/fleet-api-secrets/jwt.env"
load_existing_jwt_env() {
  if [ -r "${API_ENV}" ]; then
    # shellcheck disable=SC1090
    . "${API_ENV}" || true
  fi
}

load_existing_jwt_env

if [ -d "/run/fleet-api-secrets" ] && [ -w "/run/fleet-api-secrets" ]; then
  NEED_JWT_GEN=0
  if [ ! -s "${API_ENV}" ] \
    || [ -z "${FLEET_AUTO_JWT_ACCESS:-}" ] \
    || [ -z "${FLEET_AUTO_JWT_REFRESH:-}" ] \
    || [ "${#FLEET_AUTO_JWT_ACCESS}" -lt 32 ] \
    || [ "${#FLEET_AUTO_JWT_REFRESH}" -lt 32 ] \
    || [ "${FLEET_AUTO_JWT_ACCESS}" = "${FLEET_AUTO_JWT_REFRESH}" ]; then
    NEED_JWT_GEN=1
  fi

  if [ "${NEED_JWT_GEN}" = "1" ]; then
    SECRETS_OUT="$(node -e "const c=require('node:crypto'); console.log(c.randomBytes(32).toString('hex') + ' ' + c.randomBytes(32).toString('hex'));")"
    RAND_ACCESS="${SECRETS_OUT%% *}"
    RAND_REFRESH="${SECRETS_OUT#* }"
    TMP_ENV="${API_ENV}.tmp.$$"
    {
      printf 'FLEET_AUTO_JWT_ACCESS=%s\n' "${RAND_ACCESS}"
      printf 'FLEET_AUTO_JWT_REFRESH=%s\n' "${RAND_REFRESH}"
    } > "${TMP_ENV}"
    chmod 0600 "${TMP_ENV}"
    mv "${TMP_ENV}" "${API_ENV}"
    export FLEET_AUTO_JWT_ACCESS="${RAND_ACCESS}"
    export FLEET_AUTO_JWT_REFRESH="${RAND_REFRESH}"
  fi
fi

PG_USER_RESOLVED="${POSTGRES_USER:-${FLEET_AUTO_PG_USER:-fleet_prod}}"
PG_PASS_RESOLVED="${FLEET_OVERRIDE_POSTGRES_PASSWORD:-${FLEET_AUTO_PG_PASS:-${POSTGRES_PASSWORD:-}}}"
PG_DB_RESOLVED="${POSTGRES_DB:-${FLEET_AUTO_PG_DB:-smart_fleet_prod}}"

if [ -z "${DATABASE_URL:-}" ] && [ -n "${PG_USER_RESOLVED}" ] && [ -n "${PG_PASS_RESOLVED}" ] && [ -n "${PG_DB_RESOLVED}" ]; then
  export DATABASE_URL="$(node -e "const [u,p,d]=process.argv.slice(1); console.log('postgresql://' + encodeURIComponent(u) + ':' + encodeURIComponent(p) + '@postgres:5432/' + encodeURIComponent(d) + '?schema=public');" "${PG_USER_RESOLVED}" "${PG_PASS_RESOLVED}" "${PG_DB_RESOLVED}")"
fi

if [ -z "${DATABASE_URL:-}" ]; then
  echo "[api-entrypoint] ERROR: DATABASE_URL could not be resolved (check POSTGRES_PASSWORD / /run/fleet-secrets/pg.env)." >&2
  exit 1
fi

RD_PASS_RESOLVED="${FLEET_OVERRIDE_REDIS_PASSWORD:-${REDIS_PASSWORD:-}}"
if [ -z "${REDIS_URL:-}" ]; then
  if [ -n "${RD_PASS_RESOLVED}" ]; then
    export REDIS_URL="$(node -e "const p=process.argv[1]; console.log('redis://:' + encodeURIComponent(p) + '@redis:6379');" "${RD_PASS_RESOLVED}")"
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

if [ -z "${JWT_ACCESS_SECRET:-}" ] || [ -z "${JWT_REFRESH_SECRET:-}" ]; then
  echo "[api-entrypoint] ERROR: JWT_ACCESS_SECRET or JWT_REFRESH_SECRET is empty and /run/fleet-api-secrets is not writable." >&2
  exit 1
fi

if [ -z "${CORS_ORIGINS:-}" ]; then
  COOLIFY_CANDIDATE="${COOLIFY_URL:-${SERVICE_URL_NGINX:-${SERVICE_FQDN_NGINX:-}}}"
  export CORS_ORIGINS="$(node -e '
    const raw = process.argv[1] || "";
    const out = new Set();
    for (const token of raw.split(/[\s,]+/)) {
      const entry = token.trim();
      if (!entry) continue;
      const candidates = /^https?:\/\//i.test(entry) ? [entry] : ["https://" + entry, "http://" + entry];
      for (const c of candidates) {
        try {
          const u = new URL(c);
          if (u.protocol === "http:" || u.protocol === "https:") out.add(u.origin);
        } catch {}
      }
    }
    if (out.size === 0) out.add("http://localhost:3000");
    console.log(Array.from(out).join(","));
  ' "${COOLIFY_CANDIDATE}")"
fi

RUN_MIGRATIONS_ON_BOOT="${RUN_MIGRATIONS_ON_BOOT:-true}"

if [ "${RUN_MIGRATIONS_ON_BOOT}" = "true" ]; then
  echo "[api-entrypoint] Running non-destructive Prisma migrations (prisma migrate deploy)..."
  if [ -x "./node_modules/.bin/prisma" ]; then
    HOME=/tmp XDG_CACHE_HOME=/tmp/.cache ./node_modules/.bin/prisma migrate deploy || {
      echo "[api-entrypoint] ERROR: prisma migrate deploy failed." >&2
      exit 1
    }
  else
    HOME=/tmp XDG_CACHE_HOME=/tmp/.cache npx --no-install prisma migrate deploy || {
      echo "[api-entrypoint] ERROR: prisma migrate deploy failed." >&2
      exit 1
    }
  fi
fi

echo "[api-entrypoint] Starting API server on port ${PORT:-4000}..."
exec node dist/main.js
