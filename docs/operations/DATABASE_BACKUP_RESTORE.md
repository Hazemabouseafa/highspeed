# Database Backup and Restore

## Backup
Use encrypted, off-server storage and least-privilege credentials. Example logical backup from the deployment host:

```sh
docker compose exec -T db pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom > hst-$(date -u +%Y%m%dT%H%M%SZ).dump
```

Upload the dump to the configured private backup destination and verify its checksum. Set a retention schedule appropriate to the business and privacy requirements before launch.

## Restore rehearsal
1. Start an isolated staging database with the same Postgres/PostGIS major versions.
2. Restore into the empty staging database:

```sh
cat hst-backup.dump | docker compose exec -T db pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists
```

3. Run migrations, check record counts and representative bookings, and confirm the API readiness endpoint.
4. Record restore duration and any errors. Never run `--clean` against the live production database as part of routine deployment.

No backup destination or scheduled backup job is configured in this starter project. Do not call the service production-ready until restore has been rehearsed.
