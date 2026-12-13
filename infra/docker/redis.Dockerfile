FROM redis:7.4-alpine

CMD ["sh", "-c", "if [ -n \"${REDISCLI_AUTH:-}\" ]; then exec docker-entrypoint.sh redis-server --appendonly yes --requirepass \"${REDISCLI_AUTH}\"; fi; exec docker-entrypoint.sh redis-server --appendonly yes"]
