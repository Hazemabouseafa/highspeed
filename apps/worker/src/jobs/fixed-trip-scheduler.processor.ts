import {
  addCairoDays,
  cairoLocalToUtc,
  formatDateInCairo,
  getCairoWeekday,
} from '../common/cairo-time';
import type { SqlPool } from '../common/db';
import type { WorkerLogger } from '../common/logger';

export interface FixedTripSchedulerOptions {
  db: SqlPool;
  nowUtc?: Date;
  fromDate?: string;
  days?: number;
  logger?: WorkerLogger;
}

export interface FixedTripSchedulerResult {
  routesScanned: number;
  created: number;
  skipped: number;
  tripIds: string[];
}

interface ActiveRouteRow {
  id: string;
  code: string;
  origin_name_ar: string;
  origin_lat: number;
  origin_lng: number;
  destination_name_ar: string;
  destination_lat: number;
  destination_lng: number;
  estimated_duration_minutes: number | null;
  seat_price: string | number;
  full_vehicle_price: string | number;
  default_seat_capacity: number;
  schedule_days: number[] | null;
  departure_times: string[] | null;
  default_vehicle_id: string | null;
  default_driver_id: string | null;
  default_vehicle_status: string | null;
  default_vehicle_seat_capacity: number | null;
  default_driver_status: string | null;
  default_driver_user_status: string | null;
  [column: string]: unknown;
}

function normalizeMoney(val: string | number): string {
  const num = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(num) || num < 0) {
    throw new RangeError(`Invalid monetary value on route: ${String(val)}`);
  }
  return num.toFixed(2);
}

export async function runFixedTripSchedulerJob(
  options: FixedTripSchedulerOptions,
): Promise<FixedTripSchedulerResult> {
  const { db, nowUtc = new Date(), logger } = options;
  const days = Math.min(31, Math.max(1, Math.trunc(options.days ?? 14)));
  const startDate = options.fromDate ?? formatDateInCairo(nowUtc);

  const routesRes = await db.query<ActiveRouteRow>(
    `SELECT
       r."id",
       r."code",
       r."origin_name_ar",
       r."origin_lat",
       r."origin_lng",
       r."destination_name_ar",
       r."destination_lat",
       r."destination_lng",
       r."estimated_duration_minutes",
       r."seat_price"::text AS "seat_price",
       r."full_vehicle_price"::text AS "full_vehicle_price",
       r."default_seat_capacity",
       r."schedule_days",
       r."departure_times",
       r."default_vehicle_id",
       r."default_driver_id",
       v."status"::text AS "default_vehicle_status",
       v."seat_capacity" AS "default_vehicle_seat_capacity",
       d."status"::text AS "default_driver_status",
       u."status"::text AS "default_driver_user_status"
     FROM "routes" r
     LEFT JOIN "vehicles" v ON v."id" = r."default_vehicle_id" AND v."archived_at" IS NULL
     LEFT JOIN "drivers" d ON d."id" = r."default_driver_id" AND d."archived_at" IS NULL
     LEFT JOIN "users" u ON u."id" = d."user_id" AND u."archived_at" IS NULL
     WHERE r."is_active" = true
       AND r."archived_at" IS NULL
     ORDER BY r."id" ASC`,
  );

  let created = 0;
  let skipped = 0;
  const tripIds: string[] = [];

  for (const route of routesRes.rows) {
    const scheduleDaysSet = new Set(route.schedule_days ?? []);
    const sortedDepartureTimes = [...(route.departure_times ?? [])].sort((a, b) =>
      a.localeCompare(b),
    );
    if (scheduleDaysSet.size === 0 || sortedDepartureTimes.length === 0) {
      continue;
    }

    const effectiveVehicleId =
      route.default_vehicle_id && route.default_vehicle_status === 'ACTIVE'
        ? route.default_vehicle_id
        : null;

    const effectiveDriverId =
      route.default_driver_id &&
      route.default_driver_status &&
      route.default_driver_status !== 'ARCHIVED' &&
      route.default_driver_status !== 'SUSPENDED' &&
      route.default_driver_user_status === 'ACTIVE'
        ? route.default_driver_id
        : null;

    const totalSeatCapacity =
      effectiveVehicleId && route.default_vehicle_seat_capacity !== null
        ? Math.min(route.default_seat_capacity, route.default_vehicle_seat_capacity)
        : route.default_seat_capacity;

    const seatPrice = normalizeMoney(route.seat_price);
    const fullVehiclePrice = normalizeMoney(route.full_vehicle_price);

    for (let dayOffset = 0; dayOffset < days; dayOffset += 1) {
      const cairoDate = addCairoDays(startDate, dayOffset);
      const weekday = getCairoWeekday(cairoDate);
      if (!scheduleDaysSet.has(weekday)) {
        continue;
      }

      for (const departureTime of sortedDepartureTimes) {
        let scheduledDepartureAt: Date;
        try {
          scheduledDepartureAt = cairoLocalToUtc(cairoDate, departureTime);
        } catch {
          logger?.warn(`Skipping invalid departure_time on route ${route.code}: ${departureTime}`);
          skipped += 1;
          continue;
        }

        if (scheduledDepartureAt.getTime() <= nowUtc.getTime()) {
          skipped += 1;
          continue;
        }

        const scheduledArrivalAt =
          route.estimated_duration_minutes !== null && route.estimated_duration_minutes !== undefined
            ? new Date(scheduledDepartureAt.getTime() + route.estimated_duration_minutes * 60_000)
            : null;

        const insertRes = await db.query<{ id: string }>(
          `INSERT INTO "trips" (
             "trip_kind",
             "status",
             "route_id",
             "vehicle_id",
             "driver_id",
             "origin_name_ar",
             "origin_lat",
             "origin_lng",
             "origin_point",
             "destination_name_ar",
             "destination_lat",
             "destination_lng",
             "destination_point",
             "scheduled_departure_at",
             "scheduled_arrival_at",
             "total_seat_capacity",
             "booked_seats_count",
             "seat_price",
             "full_vehicle_price",
             "allow_seat_booking",
             "allow_full_vehicle_booking",
             "updated_at"
           ) VALUES (
             'FIXED_ROUTE'::"trip_kind",
             'SCHEDULED'::"trip_status",
             $1::uuid,
             $2::uuid,
             $3::uuid,
             $4,
             $5::double precision,
             $6::double precision,
             ST_SetSRID(ST_MakePoint($6::double precision, $5::double precision), 4326)::geography,
             $7,
             $8::double precision,
             $9::double precision,
             ST_SetSRID(ST_MakePoint($9::double precision, $8::double precision), 4326)::geography,
             $10::timestamptz,
             $11::timestamptz,
             $12::integer,
             0,
             CAST($13 AS DECIMAL(12, 2)),
             CAST($14 AS DECIMAL(12, 2)),
             true,
             true,
             NOW()
           )
           ON CONFLICT ("route_id", "scheduled_departure_at") DO NOTHING
           RETURNING "id"`,
          [
            route.id,
            effectiveVehicleId,
            effectiveDriverId,
            route.origin_name_ar,
            route.origin_lat,
            route.origin_lng,
            route.destination_name_ar,
            route.destination_lat,
            route.destination_lng,
            scheduledDepartureAt,
            scheduledArrivalAt,
            totalSeatCapacity,
            seatPrice,
            fullVehiclePrice,
          ],
        );

        const insertedId = insertRes.rows[0]?.id;
        if (insertedId) {
          created += 1;
          tripIds.push(insertedId);
        } else {
          skipped += 1;
        }
      }
    }
  }

  return {
    routesScanned: routesRes.rows.length,
    created,
    skipped,
    tripIds,
  };
}
