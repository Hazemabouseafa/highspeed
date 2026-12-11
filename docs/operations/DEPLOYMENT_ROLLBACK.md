# Deployment Rollback

1. Stop the rollout and keep the current database volume intact.
2. Route traffic back to the last healthy application image in Coolify.
3. Inspect API logs, health/readiness, migration status, and database connectivity.
4. If the change included a schema migration, use a backward-compatible expand/contract migration. Do not reverse destructive schema changes automatically.
5. Restore a database backup only after assessing data loss and approval from the service owner; restore first to an isolated environment.
6. Record the failed release and verify health before retrying.

Never delete persistent volumes during rollback. This project has only an initial schema migration; production rollback has not been rehearsed.
