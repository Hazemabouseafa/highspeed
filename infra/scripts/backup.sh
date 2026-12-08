#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# Smart Fleet Platform — Non-Destructive Backup Script
# Creates verified PostgreSQL custom-format dumps + uploads archive, prunes
# backups older than BACKUP_RETENTION_DAYS, and optionally syncs via rclone.
# =============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
# shellcheck source=infra/scripts/lib.sh
. "${SCRIPT_DIR}/lib.sh"

ENV_FILE="${ENV_FILE:-}"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --env-file)
      if [ "$#" -lt 2 ] || [ -z "${2:-}" ]; then
        echo "[backup] --env-file requires a file path." >&2
        exit 1
      fi
      ENV_FILE="$2"
      shift 2
      ;;
    *)
      echo "[backup] Unknown argument: $1" >&2
      exit 1
      ;;
  esac
done

if [ -n "${ENV_FILE}" ]; then
  if [ ! -f "${ENV_FILE}" ]; then
    echo "[backup] Env file not found: ${ENV_FILE}" >&2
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
BACKUP_DIR="${BACKUP_DIR:-/var/backups/smart-fleet}"
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"
POSTGRES_USER="${POSTGRES_USER:-fleet_prod}"
POSTGRES_DB="${POSTGRES_DB:-smart_fleet_prod}"
UPLOADS_DIR="${UPLOADS_DIR:-/data/uploads}"
UPLOADS_VOLUME="${UPLOADS_VOLUME:-uploads_data}"
OFFSITE_RCLONE_REMOTE="${OFFSITE_RCLONE_REMOTE:-}"

mkdir -p "${BACKUP_DIR}"
BACKUP_DIR="$(cd "${BACKUP_DIR}" && pwd)"

TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DUMP_FILENAME="fleet_${TIMESTAMP}.dump"
DUMP_PATH="${BACKUP_DIR}/${DUMP_FILENAME}"
DUMP_TMP_PATH="${DUMP_PATH}.tmp"
UPLOADS_FILENAME="uploads_${TIMESTAMP}.tar.gz"
UPLOADS_PATH="${BACKUP_DIR}/${UPLOADS_FILENAME}"

cleanup() {
  rm -f "${DUMP_TMP_PATH}"
}
trap cleanup EXIT

use_compose_postgres() {
  command -v docker >/dev/null 2>&1 \
    && [ -f "${COMPOSE_FILE}" ] \
    && [ -n "$(docker compose -f "${COMPOSE_FILE}" ps -q postgres 2>/dev/null || true)" ]
}

echo "[backup] Verifying PostgreSQL reachability..."
if use_compose_postgres; then
  docker compose -f "${COMPOSE_FILE}" exec -T postgres \
    pg_isready -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" >/dev/null
  echo "[backup] Running pg_dump via Docker Compose postgres service..."
  docker compose -f "${COMPOSE_FILE}" exec -T postgres \
    pg_dump -Fc --no-owner --no-acl -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" > "${DUMP_TMP_PATH}"
else
  if ! command -v pg_isready >/dev/null 2>&1 || ! command -v pg_dump >/dev/null 2>&1; then
    echo "[backup] Neither running Compose postgres container nor local pg_isready/pg_dump found." >&2
    exit 1
  fi
  if [ -n "${DATABASE_URL:-}" ]; then
    LIBPQ_DATABASE_URL="$(strip_prisma_query_params "${DATABASE_URL}")"
    pg_isready -d "${LIBPQ_DATABASE_URL}" >/dev/null
    pg_dump -Fc --no-owner --no-acl "${LIBPQ_DATABASE_URL}" > "${DUMP_TMP_PATH}"
  else
    pg_isready -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" >/dev/null
    pg_dump -Fc --no-owner --no-acl -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" > "${DUMP_TMP_PATH}"
  fi
fi

if [ ! -s "${DUMP_TMP_PATH}" ]; then
  echo "[backup] Backup dump file is empty: ${DUMP_TMP_PATH}" >&2
  exit 1
fi

mv "${DUMP_TMP_PATH}" "${DUMP_PATH}"

(cd "${BACKUP_DIR}" && sha256sum "${DUMP_FILENAME}" > "${DUMP_FILENAME}.sha256")
echo "[backup] Database dump + SHA-256 written: ${DUMP_PATH}"

if command -v docker >/dev/null 2>&1 && docker volume inspect "${UPLOADS_VOLUME}" >/dev/null 2>&1; then
  echo "[backup] Archiving Docker volume '${UPLOADS_VOLUME}'..."
  docker run --rm \
    -v "${UPLOADS_VOLUME}:/data/uploads:ro" \
    -v "${BACKUP_DIR}:/backup" \
    alpine:3.20 \
    tar -czf "/backup/${UPLOADS_FILENAME}" -C /data uploads
  (cd "${BACKUP_DIR}" && sha256sum "${UPLOADS_FILENAME}" > "${UPLOADS_FILENAME}.sha256")
  echo "[backup] Uploads archive + SHA-256 written: ${UPLOADS_PATH}"
elif [ -d "${UPLOADS_DIR}" ]; then
  echo "[backup] Archiving local uploads directory '${UPLOADS_DIR}'..."
  tar -czf "${UPLOADS_PATH}" -C "$(dirname "${UPLOADS_DIR}")" "$(basename "${UPLOADS_DIR}")"
  (cd "${BACKUP_DIR}" && sha256sum "${UPLOADS_FILENAME}" > "${UPLOADS_FILENAME}.sha256")
  echo "[backup] Uploads archive + SHA-256 written: ${UPLOADS_PATH}"
else
  echo "[backup] No uploads volume or directory found; skipping uploads archive."
fi

echo "[backup] Pruning backups older than ${BACKUP_RETENTION_DAYS} days in ${BACKUP_DIR}..."
find "${BACKUP_DIR}" -maxdepth 1 -type f \( -name "fleet_*.dump*" -o -name "uploads_*.tar.gz*" \) -mtime +"${BACKUP_RETENTION_DAYS}" -delete

if [ -n "${OFFSITE_RCLONE_REMOTE}" ]; then
  if ! command -v rclone >/dev/null 2>&1; then
    echo "[backup] OFFSITE_RCLONE_REMOTE is set but 'rclone' is not installed." >&2
    exit 1
  fi
  echo "[backup] Syncing backups to offsite remote '${OFFSITE_RCLONE_REMOTE}'..."
  rclone copy "${BACKUP_DIR}" "${OFFSITE_RCLONE_REMOTE}" --transfers 4
fi

echo "[backup] Completed successfully at $(date -u +%Y-%m-%dT%H:%M:%SZ)."
