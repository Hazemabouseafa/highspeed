#!/bin/sh
set -eu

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
