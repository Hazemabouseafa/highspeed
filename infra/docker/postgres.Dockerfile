FROM postgis/postgis:16-3.4-alpine

COPY infra/docker/init-postgis.sql /docker-entrypoint-initdb.d/01-init-postgis.sql
RUN sed -i 's/\r$//' /docker-entrypoint-initdb.d/01-init-postgis.sql
