FROM redis:7.4-alpine

COPY infra/docker/redis-entrypoint.sh /usr/local/bin/fleet-redis-entrypoint.sh
RUN sed -i 's/\r$//' /usr/local/bin/fleet-redis-entrypoint.sh \
  && chmod 755 /usr/local/bin/fleet-redis-entrypoint.sh

ENTRYPOINT ["/bin/sh", "/usr/local/bin/fleet-redis-entrypoint.sh"]
