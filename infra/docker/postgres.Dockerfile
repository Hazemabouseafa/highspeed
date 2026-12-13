FROM postgis/postgis:16-3.4-alpine

COPY infra/docker/init-postgis.sql /docker-entrypoint-initdb.d/01-init-postgis.sql
COPY infra/docker/postgres-entrypoint.sh /usr/local/bin/fleet-pg-entrypoint.sh
COPY infra/docker/postgres-health.sh /usr/local/bin/fleet-pg-health.sh
RUN sed -i 's/\r$//' /docker-entrypoint-initdb.d/01-init-postgis.sql /usr/local/bin/fleet-pg-entrypoint.sh /usr/local/bin/fleet-pg-health.sh \
  && chmod 755 /usr/local/bin/fleet-pg-entrypoint.sh /usr/local/bin/fleet-pg-health.sh

ENTRYPOINT ["/usr/local/bin/fleet-pg-entrypoint.sh"]
CMD ["postgres"]
