import type { SqlPool } from '../common/db';

export interface GpsRetentionPrunerOptions {
  db: SqlPool;
  retentionDays: number;
  batchSize?: number;
  maxBatches?: number;
  nowUtc?: Date;
}

export interface GpsRetentionPrunerResult {
  cutoffUtc: string;
  deletedCount: number;
  batchesExecuted: number;
  hasMore: boolean;
}

const MS_PER_DAY = 86_400_000;

export async function runGpsRetentionPrunerJob(
  options: GpsRetentionPrunerOptions,
): Promise<GpsRetentionPrunerResult> {
  const { db, nowUtc = new Date() } = options;
  const retentionDays = Math.min(3650, Math.max(1, Math.trunc(options.retentionDays)));
  const batchSize = Math.min(10_000, Math.max(1, Math.trunc(options.batchSize ?? 5_000)));
  const maxBatches = Math.min(1_000, Math.max(1, Math.trunc(options.maxBatches ?? 20)));

  const cutoffUtc = new Date(nowUtc.getTime() - retentionDays * MS_PER_DAY);

  let deletedCount = 0;
  let batchesExecuted = 0;
  let lastBatchDeleted = 0;

  while (batchesExecuted < maxBatches) {
    const res = await db.query(
      `WITH expired AS (
         SELECT "id"
         FROM "gps_positions"
         WHERE "received_at" < $1::timestamptz
           AND COALESCE("source"::text, '') NOT IN ('MANUAL_ADMIN', 'MANUAL_DRIVER')
         ORDER BY "received_at" ASC
         LIMIT $2::integer
       )
       DELETE FROM "gps_positions" p
       USING expired e
       WHERE p."id" = e."id"`,
      [cutoffUtc, batchSize],
    );

    const deleted = res.rowCount ?? 0;
    batchesExecuted += 1;
    deletedCount += deleted;
    lastBatchDeleted = deleted;

    if (deleted < batchSize) {
      break;
    }
  }

  return {
    cutoffUtc: cutoffUtc.toISOString(),
    deletedCount,
    batchesExecuted,
    hasMore: batchesExecuted >= maxBatches && lastBatchDeleted === batchSize,
  };
}
