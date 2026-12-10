FROM postgis/postgis:16-3.4-alpine

COPY infra/docker/init-postgis.sql /docker-entrypoint-initdb.d/01-init-postgis.sql
COPY infra/docker/postgres-entrypoint.sh /usr/local/bin/fleet-pg-entrypoint.sh
RUN sed -i 's/\r$//' /usr/local/bin/fleet-pg-entrypoint.sh /docker-entrypoint-initdb.d/01-init-postgis.sql \
  && chmod 755 /usr/local/bin/fleet-pg-entrypoint.sh

ENTRYPOINT ["/bin/sh", "/usr/local/bin/fleet-pg-entrypoint.sh"]
