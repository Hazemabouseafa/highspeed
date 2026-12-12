#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# Smart Fleet Platform — Pre-Deploy Safety Verification
# Validates production environment variables, rejects mock GPS or placeholder
# secrets in production, and checks Prisma migration directory cleanliness.
# =============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
ENV_FILE="${ENV_FILE:-}"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --env-file)
      if [ "$#" -lt 2 ] || [ -z "${2:-}" ]; then
        echo "[predeploy] --env-file requires a file path." >&2
        exit 1
      fi
      ENV_FILE="$2"
      shift 2
      ;;
    *)
      echo "[predeploy] Unknown argument: $1" >&2
      exit 1
      ;;
  esac
done

if [ -n "${ENV_FILE}" ]; then
  if [ ! -f "${ENV_FILE}" ]; then
    echo "[predeploy] Env file not found: ${ENV_FILE}" >&2
    exit 1
  fi
  set -a
  # shellcheck disable=SC1090
  . "${ENV_FILE}"
  set +a
elif [ -f "${REPO_ROOT}/.env.production" ]; then
  set -a
  # shellcheck disable=SC1091
  . "${REPO_ROOT}/.env.production"
  set +a
fi

ERRORS=0
fail() {
  echo "[predeploy] ERROR: $1" >&2
  ERRORS=$((ERRORS + 1))
}

REQUIRED_VARS=(
  NODE_ENV
  APP_TIMEZONE
  DEFAULT_CURRENCY
  DEFAULT_LOCALE
  POSTGRES_USER
  POSTGRES_PASSWORD
  POSTGRES_DB
  DATABASE_URL
  REDIS_PASSWORD
  REDIS_URL
  CORS_ORIGINS
  NEXT_PUBLIC_API_URL
  NEXT_PUBLIC_SOCKET_URL
  JWT_ACCESS_SECRET
  JWT_REFRESH_SECRET
  COOKIE_DOMAIN
  COOKIE_SECURE
  GPS_PROVIDER
)

for var_name in "${REQUIRED_VARS[@]}"; do
  val="${!var_name:-}"
  if [ -z "${val}" ]; then
    fail "Missing or empty required env var: ${var_name}"
  fi
done

if [ "${NODE_ENV:-}" != "production" ]; then
  fail "NODE_ENV must be 'production' (got '${NODE_ENV:-}')."
fi

gps_provider_lc="$(printf '%s' "${GPS_PROVIDER:-}" | tr '[:upper:]' '[:lower:]')"
if [ "${NODE_ENV:-}" = "production" ] && [ "${gps_provider_lc}" = "mock" ]; then
  fail "GPS_PROVIDER=mock is strictly forbidden when NODE_ENV=production."
elif [ "${gps_provider_lc}" != "manual" ] && [ "${gps_provider_lc}" != "itrack" ]; then
  fail "GPS_PROVIDER must be 'manual' or 'itrack' in production (got '${GPS_PROVIDER:-}')."
fi

if [ "${APP_TIMEZONE:-}" != "Africa/Cairo" ]; then
  fail "APP_TIMEZONE must be 'Africa/Cairo' (got '${APP_TIMEZONE:-}')."
fi

if [ "${DEFAULT_CURRENCY:-}" != "EGP" ]; then
  fail "DEFAULT_CURRENCY must be 'EGP' (got '${DEFAULT_CURRENCY:-}')."
fi

if [ "${COOKIE_SECURE:-}" != "true" ]; then
  fail "COOKIE_SECURE must be 'true' in production."
fi

SECRET_VARS=(
  POSTGRES_PASSWORD
  REDIS_PASSWORD
  JWT_ACCESS_SECRET
  JWT_REFRESH_SECRET
  DATABASE_URL
  REDIS_URL
)

for secret_name in "${SECRET_VARS[@]}"; do
  secret_val="${!secret_name:-}"
  if echo "${secret_val}" | grep -qE 'CHANGE_ME|REPLACE_WITH|dev_local_only|fleet_dev_password|fleet_dev_redis_password'; then
    fail "${secret_name} still contains a default/placeholder value."
  fi
done

jwt_access="${JWT_ACCESS_SECRET:-}"
jwt_refresh="${JWT_REFRESH_SECRET:-}"

if [ "${#jwt_access}" -lt 32 ]; then
  fail "JWT_ACCESS_SECRET must be at least 32 characters."
fi

if [ "${#jwt_refresh}" -lt 32 ]; then
  fail "JWT_REFRESH_SECRET must be at least 32 characters."
fi

if [ -n "${jwt_access}" ] && [ "${jwt_access}" = "${jwt_refresh}" ]; then
  fail "JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct."
fi

if [ "${gps_provider_lc}" = "itrack" ]; then
  for itrack_var in ITRACK_BASE_URL ITRACK_AUTH_MODE; do
    if [ -z "${!itrack_var:-}" ]; then
      fail "${itrack_var} must be configured when GPS_PROVIDER=itrack."
    fi
  done
  for itrack_secret in ITRACK_API_KEY ITRACK_PASSWORD ITRACK_WEBHOOK_SECRET; do
    val="${!itrack_secret:-}"
    if [ -n "${val}" ] && echo "${val}" | grep -qE 'CHANGE_ME|REPLACE_WITH'; then
      fail "${itrack_secret} still contains a placeholder value."
    fi
  done
fi

if [ -n "${PAYMENT_WEBHOOK_SECRET:-}" ] && echo "${PAYMENT_WEBHOOK_SECRET}" | grep -qE 'CHANGE_ME|REPLACE_WITH'; then
  fail "PAYMENT_WEBHOOK_SECRET still contains a placeholder value."
fi

if [ -n "${ADMIN_BOOTSTRAP_PASSWORD:-}" ]; then
  if echo "${ADMIN_BOOTSTRAP_PASSWORD}" | grep -qE 'CHANGE_ME|REPLACE_WITH|dev_local_only|fleet_dev_'; then
    fail "ADMIN_BOOTSTRAP_PASSWORD still contains a default/placeholder value."
  fi
  if [ "${#ADMIN_BOOTSTRAP_PASSWORD}" -lt 12 ]; then
    fail "ADMIN_BOOTSTRAP_PASSWORD must be at least 12 characters."
  fi
  if [ -z "${ADMIN_BOOTSTRAP_PHONE:-}" ]; then
    fail "ADMIN_BOOTSTRAP_PHONE must be configured when ADMIN_BOOTSTRAP_PASSWORD is set."
  fi
fi

if [ -n "${ADMIN_BOOTSTRAP_PHONE:-}" ] && [ -z "${ADMIN_BOOTSTRAP_PASSWORD:-}" ]; then
  fail "ADMIN_BOOTSTRAP_PASSWORD must be configured when ADMIN_BOOTSTRAP_PHONE is set."
fi

# Check migration directory cleanliness
MIGRATIONS_DIR="${REPO_ROOT}/apps/api/prisma/migrations"
if [ -d "${MIGRATIONS_DIR}" ]; then
  if find "${REPO_ROOT}/apps/api/prisma" -maxdepth 1 -name 'dev.db*' | grep -q .; then
    fail "Unexpected local SQLite dev.db* artifact found in apps/api/prisma."
  fi
  if command -v git >/dev/null 2>&1 && git -C "${REPO_ROOT}" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    DIRTY_MIGRATIONS="$(git -C "${REPO_ROOT}" status --porcelain -- apps/api/prisma/migrations || true)"
    if [ -n "${DIRTY_MIGRATIONS}" ]; then
      fail "Uncommitted changes detected in apps/api/prisma/migrations."
    fi
  fi
fi

if [ "${ERRORS}" -gt 0 ]; then
  echo "[predeploy] Failed with ${ERRORS} error(s)." >&2
  exit 1
fi

echo "[predeploy] All production readiness checks passed."
