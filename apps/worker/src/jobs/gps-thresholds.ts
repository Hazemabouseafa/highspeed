import { DEFAULT_GPS_THRESHOLDS, type FreshnessThresholds } from '@smart-fleet/shared/contracts/gps';
import { z } from 'zod';
import type { SqlClient } from '../common/db';

export const GPS_FRESHNESS_THRESHOLDS_SETTING_KEY = 'gps.freshness_thresholds';

const gpsThresholdsSettingSchema = z.object({
  liveThresholdSeconds: z.number().int().min(10).max(600).default(60),
  staleThresholdSeconds: z.number().int().min(30).max(3600).default(300),
  maxClockSkewSeconds: z.number().int().min(10).max(600).default(120),
  maxSpeedKmh: z.number().min(60).max(400).default(220),
});

export async function loadGpsFreshnessThresholds(
  db: SqlClient,
  pollIntervalSeconds?: number,
): Promise<FreshnessThresholds> {
  let base: FreshnessThresholds = { ...DEFAULT_GPS_THRESHOLDS };

  try {
    const res = await db.query<{ value: unknown }>(
      'SELECT "value" FROM "system_settings" WHERE "key" = $1 LIMIT 1',
      [GPS_FRESHNESS_THRESHOLDS_SETTING_KEY],
    );
    const rawValue = res.rows[0]?.value;
    if (rawValue !== undefined && rawValue !== null) {
      const parsed = gpsThresholdsSettingSchema.safeParse(rawValue);
      if (parsed.success) {
        base = { ...parsed.data };
      }
    }
  } catch {
    base = { ...DEFAULT_GPS_THRESHOLDS };
  }

  let liveThresholdSeconds = base.liveThresholdSeconds;
  if (pollIntervalSeconds && pollIntervalSeconds > 0) {
    liveThresholdSeconds = Math.max(
      liveThresholdSeconds,
      Math.ceil(1.5 * pollIntervalSeconds),
    );
  }
  const staleThresholdSeconds = Math.max(base.staleThresholdSeconds, liveThresholdSeconds + 1);

  return {
    ...base,
    liveThresholdSeconds,
    staleThresholdSeconds,
  };
}
