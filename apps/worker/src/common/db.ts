import { Pool } from 'pg';

export interface QueryResultRow {
  [column: string]: unknown;
}

export interface SqlQueryResult<T extends QueryResultRow = QueryResultRow> {
  rows: T[];
  rowCount: number | null;
}

export interface SqlClient {
  query<T extends QueryResultRow = QueryResultRow>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<SqlQueryResult<T>>;
}

export interface SqlPoolClient extends SqlClient {
  release(err?: Error | boolean): void;
}

export interface SqlPool extends SqlClient {
  connect(): Promise<SqlPoolClient>;
  end(): Promise<void>;
}

/**
 * Removes Prisma-specific `?schema=...` query parameter from `DATABASE_URL`
 * while preserving PostgreSQL connection parameters (e.g. `sslmode`).
 */
export function stripPrismaSchemaParam(databaseUrl: string): string {
  const parsed = new URL(databaseUrl);
  parsed.searchParams.delete('schema');
  return parsed.toString();
}

export function createWorkerPgPool(databaseUrl: string): SqlPool {
  const pool = new Pool({
    connectionString: stripPrismaSchemaParam(databaseUrl),
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });

  return {
    async query<T extends QueryResultRow = QueryResultRow>(
      sql: string,
      params?: readonly unknown[],
    ): Promise<SqlQueryResult<T>> {
      const res = await pool.query<T>(sql, params ? [...params] : undefined);
      return { rows: res.rows, rowCount: res.rowCount };
    },
    async connect(): Promise<SqlPoolClient> {
      const client = await pool.connect();
      return {
        async query<T extends QueryResultRow = QueryResultRow>(
          sql: string,
          params?: readonly unknown[],
        ): Promise<SqlQueryResult<T>> {
          const res = await client.query<T>(sql, params ? [...params] : undefined);
          return { rows: res.rows, rowCount: res.rowCount };
        },
        release(err?: Error | boolean): void {
          client.release(err);
        },
      };
    },
    async end(): Promise<void> {
      await pool.end();
    },
  };
}

export async function withTransaction<T>(
  pool: SqlPool,
  fn: (client: SqlClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let rollbackNeeded = true;
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    rollbackNeeded = false;
    return result;
  } catch (error) {
    if (rollbackNeeded) {
      await client.query('ROLLBACK').catch(() => undefined);
    }
    throw error;
  } finally {
    client.release();
  }
}
