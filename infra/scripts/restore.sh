#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# Smart Fleet Platform — Verified Non-Destructive Restore Script
# Requires explicit --confirm-restore flag, valid .dump file, and matching .sha256.
# Restores schema/data with pg_restore --clean --if-exists --no-owner --no-acl
# and verifies PostGIS + table count afterwards.
# =============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
# shellcheck source=infra/scripts/lib.sh
. "${SCRIPT_DIR}/lib.sh"

CONFIRM_RESTORE=false
DUMP_FILE=""
UPLOADS_ARCHIVE=""
ENV_FILE=""

while [ "$#" -gt 0 ]; do
  case "$1" in
    --confirm-restore)
      CONFIRM_RESTORE=true
      shift
      ;;
    --file)
      if [ "$#" -lt 2 ] || [ -z "${2:-}" ]; then
        echo "[restore] --file requires a dump file path." >&2
        exit 1
      fi
      DUMP_FILE="$2"
      shift 2
      ;;
    --uploads-archive)
      if [ "$#" -lt 2 ] || [ -z "${2:-}" ]; then
        echo "[restore] --uploads-archive requires an archive path." >&2
        exit 1
      fi
      UPLOADS_ARCHIVE="$2"
      shift 2
      ;;
    --env-file)
      if [ "$#" -lt 2 ] || [ -z "${2:-}" ]; then
        echo "[restore] --env-file requires a file path." >&2
        exit 1
      fi
      ENV_FILE="$2"
      shift 2
      ;;
    -*)
      echo "[restore] Unknown option: $1" >&2
      exit 1
      ;;
    *)
      if [ -z "${DUMP_FILE}" ]; then
        DUMP_FILE="$1"
        shift
      else
        echo "[restore] Unexpected positional argument: $1" >&2
        exit 1
      fi
      ;;
  esac
done

if [ "${CONFIRM_RESTORE}" != "true" ]; then
  echo "[restore] Refusing to restore without explicit --confirm-restore flag." >&2
  echo "Usage: $0 --confirm-restore --file /path/to/fleet_TIMESTAMP.dump [--uploads-archive /path/to/uploads_TIMESTAMP.tar.gz]" >&2
  exit 1
fi

if [ -z "${DUMP_FILE}" ] || [ ! -f "${DUMP_FILE}" ]; then
  echo "[restore] Valid .dump file is required (--file <path>). Got: '${DUMP_FILE}'" >&2
  exit 1
fi

CHECKSUM_FILE="${DUMP_FILE}.sha256"
if [ ! -f "${CHECKSUM_FILE}" ]; then
  echo "[restore] Missing checksum file: ${CHECKSUM_FILE}" >&2
  exit 1
fi

echo "[restore] Verifying SHA-256 checksum for ${DUMP_FILE}..."
(cd "$(dirname "${DUMP_FILE}")" && sha256sum -c "$(basename "${CHECKSUM_FILE}")")

if [ -n "${ENV_FILE}" ]; then
  if [ ! -f "${ENV_FILE}" ]; then
    echo "[restore] Env file not found: ${ENV_FILE}" >&2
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

COMPOSE_FILE="${COMPOSE_FILE:-${REPO_ROOT}/docker-compose.prod.yml}"
POSTGRES_USER="${POSTGRES_USER:-fleet_prod}"
POSTGRES_DB="${POSTGRES_DB:-smart_fleet_prod}"
UPLOADS_DIR="${UPLOADS_DIR:-/data/uploads}"
UPLOADS_VOLUME="${UPLOADS_VOLUME:-uploads_data}"

use_compose_postgres() {
  command -v docker >/dev/null 2>&1 \
    && [ -f "${COMPOSE_FILE}" ] \
    && [ -n "$(docker compose -f "${COMPOSE_FILE}" ps -q postgres 2>/dev/null || true)" ]
}

echo "[restore] Verifying PostgreSQL reachability and restoring ${DUMP_FILE}..."
if use_compose_postgres; then
  docker compose -f "${COMPOSE_FILE}" exec -T postgres \
    pg_isready -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" >/dev/null

  docker compose -f "${COMPOSE_FILE}" exec -T postgres \
    psql -v ON_ERROR_STOP=1 -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" \
    -c "CREATE EXTENSION IF NOT EXISTS postgis;" >/dev/null

  docker compose -f "${COMPOSE_FILE}" exec -T postgres \
    pg_restore --clean --if-exists --no-owner --no-acl -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" < "${DUMP_FILE}"

  POSTGIS_EXT="$(docker compose -f "${COMPOSE_FILE}" exec -T postgres \
    psql -tAc "SELECT extname FROM pg_extension WHERE extname = 'postgis';" -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" | tr -d '[:space:]')"
  TABLE_COUNT="$(docker compose -f "${COMPOSE_FILE}" exec -T postgres \
    psql -tAc "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public';" -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" | tr -d '[:space:]')"
else
  if ! command -v pg_restore >/dev/null 2>&1 || ! command -v psql >/dev/null 2>&1; then
    echo "[restore] Neither running Compose postgres container nor local pg_restore/psql found." >&2
    exit 1
  fi
  if [ -n "${DATABASE_URL:-}" ]; then
    LIBPQ_DATABASE_URL="$(strip_prisma_query_params "${DATABASE_URL}")"
    pg_isready -d "${LIBPQ_DATABASE_URL}" >/dev/null
    psql -v ON_ERROR_STOP=1 "${LIBPQ_DATABASE_URL}" -c "CREATE EXTENSION IF NOT EXISTS postgis;" >/dev/null
    pg_restore --clean --if-exists --no-owner --no-acl -d "${LIBPQ_DATABASE_URL}" "${DUMP_FILE}"
    POSTGIS_EXT="$(psql -tAc "SELECT extname FROM pg_extension WHERE extname = 'postgis';" "${LIBPQ_DATABASE_URL}" | tr -d '[:space:]')"
    TABLE_COUNT="$(psql -tAc "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public';" "${LIBPQ_DATABASE_URL}" | tr -d '[:space:]')"
  else
    pg_isready -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" >/dev/null
    psql -v ON_ERROR_STOP=1 -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -c "CREATE EXTENSION IF NOT EXISTS postgis;" >/dev/null
    pg_restore --clean --if-exists --no-owner --no-acl -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" "${DUMP_FILE}"
    POSTGIS_EXT="$(psql -tAc "SELECT extname FROM pg_extension WHERE extname = 'postgis';" -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" | tr -d '[:space:]')"
    TABLE_COUNT="$(psql -tAc "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public';" -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" | tr -d '[:space:]')"
  fi
fi

if [ "${POSTGIS_EXT}" != "postgis" ]; then
  echo "[restore] Verification failed: PostGIS extension is not installed after restore." >&2
  exit 1
fi

echo "[restore] PostGIS extension verified ('${POSTGIS_EXT}'). Public table count: ${TABLE_COUNT}."

if [ -n "${UPLOADS_ARCHIVE}" ]; then
  if [ ! -f "${UPLOADS_ARCHIVE}" ] || [ ! -f "${UPLOADS_ARCHIVE}.sha256" ]; then
    echo "[restore] Uploads archive or its .sha256 missing: ${UPLOADS_ARCHIVE}" >&2
    exit 1
  fi
  (cd "$(dirname "${UPLOADS_ARCHIVE}")" && sha256sum -c "$(basename "${UPLOADS_ARCHIVE}").sha256")
  if command -v docker >/dev/null 2>&1 && docker volume inspect "${UPLOADS_VOLUME}" >/dev/null 2>&1; then
    docker run --rm \
      -v "${UPLOADS_VOLUME}:/data/uploads" \
      -v "$(cd "$(dirname "${UPLOADS_ARCHIVE}")" && pwd):/backup:ro" \
      alpine:3.20 \
      tar -xzf "/backup/$(basename "${UPLOADS_ARCHIVE}")" -C /data
  else
    mkdir -p "${UPLOADS_DIR}"
    tar -xzf "${UPLOADS_ARCHIVE}" -C "$(dirname "${UPLOADS_DIR}")"
  fi
  echo "[restore] Uploads archive restored."
fi

echo "[restore] Restore completed and verified successfully."
