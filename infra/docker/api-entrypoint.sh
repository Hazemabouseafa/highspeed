#!/bin/sh
set -eu

RUN_MIGRATIONS_ON_BOOT="${RUN_MIGRATIONS_ON_BOOT:-true}"

if [ "${RUN_MIGRATIONS_ON_BOOT}" = "true" ]; then
  echo "[api-entrypoint] Running non-destructive Prisma migrations (prisma migrate deploy)..."
  npx prisma migrate deploy
fi

echo "[api-entrypoint] Starting API server..."
exec node dist/main.js
