#!/bin/sh
set -eu

mkdir -p /run/fleet-secrets
PG_ENV="/run/fleet-secrets/pg.env"
if [ -r "${PG_ENV}" ]; then
  # shellcheck disable=SC1090
  . "${PG_ENV}" || true
fi

# Remove stale redis secret file if left behind by older container revisions.
rm -f /run/fleet-secrets/redis.env || true

USER_RESOLVED="${POSTGRES_USER:-fleet_prod}"
DB_RESOLVED="${POSTGRES_DB:-smart_fleet_prod}"
PASS_RESOLVED="${FLEET_OVERRIDE_POSTGRES_PASSWORD:-${POSTGRES_PASSWORD:-${FLEET_AUTO_PG_PASS:-}}}"

if [ -z "${PASS_RESOLVED}" ]; then
  PASS_RESOLVED="$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n\r')"
fi

TMP_ENV="${PG_ENV}.tmp.$$"
{
  printf 'FLEET_AUTO_PG_USER=%s\n' "${USER_RESOLVED}"
  printf 'FLEET_AUTO_PG_DB=%s\n' "${DB_RESOLVED}"
  printf 'FLEET_AUTO_PG_PASS=%s\n' "${PASS_RESOLVED}"
} > "${TMP_ENV}"
chmod 0644 "${TMP_ENV}"
mv "${TMP_ENV}" "${PG_ENV}"

export POSTGRES_USER="${USER_RESOLVED}"
export POSTGRES_DB="${DB_RESOLVED}"
export POSTGRES_PASSWORD="${PASS_RESOLVED}"

rm -f /tmp/.fleet-pg-synced

# Non-destructive credential & extension reconciliation:
# Waits until TCP 127.0.0.1:5432 is accepting connections (i.e., after initdb completes),
# verifies TCP password auth, and if an existing volume holds a different role password
# from an earlier deploy, aligns it idempotently over the local Unix socket with zero data loss.
(
  i=0
  while [ "$i" -lt 120 ]; do
    if pg_isready -h 127.0.0.1 -U "${POSTGRES_USER}" -d postgres >/dev/null 2>&1; then
      if PGPASSWORD="${POSTGRES_PASSWORD}" psql -h 127.0.0.1 -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -tAc "SELECT 1" >/dev/null 2>&1; then
        touch /tmp/.fleet-pg-synced
        exit 0
      fi

      SOCKET_RUNNER=""
      AUTH_SOCKET_USER=""
      if psql -h /var/run/postgresql -U "${POSTGRES_USER}" -d postgres -tAc "SELECT 1" >/dev/null 2>&1; then
        SOCKET_RUNNER="direct"
        AUTH_SOCKET_USER="${POSTGRES_USER}"
      elif psql -h /var/run/postgresql -U postgres -d postgres -tAc "SELECT 1" >/dev/null 2>&1; then
        SOCKET_RUNNER="direct"
        AUTH_SOCKET_USER="postgres"
      elif command -v su-exec >/dev/null 2>&1 && su-exec postgres psql -h /var/run/postgresql -U postgres -d postgres -tAc "SELECT 1" >/dev/null 2>&1; then
        SOCKET_RUNNER="suexec"
        AUTH_SOCKET_USER="postgres"
      fi

      run_socket_sql() {
        db_target="$1"
        shift
        if [ "${SOCKET_RUNNER}" = "suexec" ]; then
          su-exec postgres psql -v ON_ERROR_STOP=1 -h /var/run/postgresql -U "${AUTH_SOCKET_USER}" -d "${db_target}" "$@"
        else
          psql -v ON_ERROR_STOP=1 -h /var/run/postgresql -U "${AUTH_SOCKET_USER}" -d "${db_target}" "$@"
        fi
      }

      if [ -n "${AUTH_SOCKET_USER}" ]; then
        run_socket_sql postgres -v pg_user="${POSTGRES_USER}" -v pg_pass="${POSTGRES_PASSWORD}" <<'SQL' >/dev/null 2>&1 || true
SELECT format('CREATE ROLE %I WITH LOGIN SUPERUSER PASSWORD %L', :'pg_user', :'pg_pass')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'pg_user') \gexec
SELECT format('ALTER ROLE %I WITH LOGIN SUPERUSER PASSWORD %L', :'pg_user', :'pg_pass') \gexec
SQL
        run_socket_sql postgres -v pg_db="${POSTGRES_DB}" -v pg_user="${POSTGRES_USER}" <<'SQL' >/dev/null 2>&1 || true
SELECT format('CREATE DATABASE %I OWNER %I', :'pg_db', :'pg_user')
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'pg_db') \gexec
SQL
        run_socket_sql "${POSTGRES_DB}" <<'SQL' >/dev/null 2>&1 || true
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS btree_gist;
SQL
      fi

      if PGPASSWORD="${POSTGRES_PASSWORD}" psql -h 127.0.0.1 -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -tAc "SELECT 1" >/dev/null 2>&1; then
        touch /tmp/.fleet-pg-synced
        exit 0
      fi
    fi
    i=$((i + 1))
    sleep 1
  done
  echo "[postgres-entrypoint] ERROR: Timed out verifying PostgreSQL TCP password authentication." >&2
) &

if [ "$#" -gt 0 ]; then
  exec docker-entrypoint.sh "$@"
fi
exec docker-entrypoint.sh postgres
