FROM redis:7.4-alpine

CMD ["sh", "-c", "PASS=\"${FLEET_OVERRIDE_REDIS_PASSWORD:-${REDISCLI_AUTH:-}}\"; if [ -n \"${PASS}\" ]; then export REDISCLI_AUTH=\"${PASS}\"; exec docker-entrypoint.sh redis-server --appendonly yes --requirepass \"${PASS}\"; fi; exec docker-entrypoint.sh redis-server --appendonly yes"]
