import { withTransaction, type SqlPool } from '../common/db';
import {
  publishRealtimeEvent,
  type BookingExpiredRealtimeEvent,
  type TripRequestExpiredRealtimeEvent,
  type WorkerRedisClient,
} from '../common/events';
import type { WorkerLogger } from '../common/logger';

export interface ExpirySweepOptions {
  db: SqlPool;
  redis?: WorkerRedisClient | null;
  batchSize?: number;
  maxBatches?: number;
  nowUtc?: Date;
  logger?: WorkerLogger;
}

export interface ExpirySweepResult {
  expiredBookingsCount: number;
  expiredTripRequestsCount: number;
  bookingBatchesExecuted: number;
  tripRequestBatchesExecuted: number;
}

interface ExpiredBookingRow {
  id: string;
  booking_code: string;
  customer_id: string;
  trip_id: string;
  booking_type: string;
  seat_count: number;
  [column: string]: unknown;
}

interface ExpiredTripRequestRow {
  id: string;
  customer_id: string;
  booking_type: string;
  seat_count: number;
  [column: string]: unknown;
}

export async function runExpirySweepJob(
  options: ExpirySweepOptions,
): Promise<ExpirySweepResult> {
  const { db, redis, nowUtc = new Date(), logger } = options;
  const batchSize = Math.min(500, Math.max(1, Math.trunc(options.batchSize ?? 100)));
  const maxBatches = Math.min(100, Math.max(1, Math.trunc(options.maxBatches ?? 20)));

  let expiredBookingsCount = 0;
  let bookingBatchesExecuted = 0;

  while (bookingBatchesExecuted < maxBatches) {
    const batch = await withTransaction(db, async (tx) => {
      const selected = await tx.query<{ id: string }>(
        `SELECT "id"
         FROM "bookings"
         WHERE "status" = 'PENDING'::"booking_status"
           AND "hold_expires_at" IS NOT NULL
           AND "hold_expires_at" <= $1::timestamptz
         ORDER BY "hold_expires_at" ASC, "id" ASC
         LIMIT $2::integer
         FOR UPDATE SKIP LOCKED`,
        [nowUtc, batchSize],
      );

      if (selected.rows.length === 0) {
        return { selectedCount: 0, events: [] as BookingExpiredRealtimeEvent[] };
      }

      const selectedIds = selected.rows.map((r) => r.id);

      const updated = await tx.query<ExpiredBookingRow>(
        `UPDATE "bookings"
         SET "status" = 'EXPIRED'::"booking_status", "updated_at" = $2::timestamptz
         WHERE "id" = ANY($1::uuid[])
           AND "status" = 'PENDING'::"booking_status"
         RETURNING
           "id",
           "booking_code",
           "customer_id",
           "trip_id",
           "booking_type"::text AS "booking_type",
           "seat_count"`,
        [selectedIds, nowUtc],
      );

      if (updated.rows.length === 0) {
        return {
          selectedCount: selected.rows.length,
          events: [] as BookingExpiredRealtimeEvent[],
        };
      }

      const bookingIds = updated.rows.map((r) => r.id);

      await tx.query(
        `UPDATE "booking_seats"
         SET "is_active" = false, "released_at" = $2::timestamptz
         WHERE "booking_id" = ANY($1::uuid[])
           AND "is_active" = true`,
        [bookingIds, nowUtc],
      );

      await tx.query(
        `UPDATE "booking_vehicles"
         SET "is_active" = false, "released_at" = $2::timestamptz
         WHERE "booking_id" = ANY($1::uuid[])
           AND "is_active" = true`,
        [bookingIds, nowUtc],
      );

      const seatsByTrip = new Map<string, number>();
      for (const row of updated.rows) {
        seatsByTrip.set(row.trip_id, (seatsByTrip.get(row.trip_id) ?? 0) + Number(row.seat_count));
      }
      const sortedTripEntries = Array.from(seatsByTrip.entries()).sort(([a], [b]) =>
        a.localeCompare(b),
      );
      if (sortedTripEntries.length > 0) {
        await tx.query(
          `SELECT "id" FROM "trips" WHERE "id" = ANY($1::uuid[]) ORDER BY "id" ASC FOR UPDATE`,
          [sortedTripEntries.map(([tripId]) => tripId)],
        );
        for (const [tripId, seatsToRelease] of sortedTripEntries) {
          await tx.query(
            `UPDATE "trips"
             SET
               "booked_seats_count" = GREATEST(0, "booked_seats_count" - $2::integer),
               "updated_at" = $3::timestamptz
             WHERE "id" = $1::uuid`,
            [tripId, seatsToRelease, nowUtc],
          );
        }
      }

      await tx.query(
        `INSERT INTO "booking_status_history" (
           "booking_id",
           "from_status",
           "to_status",
           "changed_by_user_id",
           "actor_role",
           "reason",
           "created_at"
         )
         SELECT
           u."booking_id",
           'PENDING'::"booking_status",
           'EXPIRED'::"booking_status",
           NULL,
           NULL,
           $2,
           $3::timestamptz
         FROM UNNEST($1::uuid[]) AS u("booking_id")`,
        [bookingIds, 'Booking hold expired', nowUtc],
      );

      const events: BookingExpiredRealtimeEvent[] = updated.rows.map((row) => ({
        type: 'booking.updated',
        bookingId: row.id,
        bookingCode: row.booking_code,
        customerId: row.customer_id,
        tripId: row.trip_id,
        previousStatus: 'PENDING',
        status: 'EXPIRED',
        releasedSeats: Number(row.seat_count),
        expiredAt: nowUtc.toISOString(),
      }));

      return { selectedCount: selected.rows.length, events };
    });

    if (batch.events.length === 0) {
      break;
    }

    bookingBatchesExecuted += 1;
    expiredBookingsCount += batch.events.length;

    for (const evt of batch.events) {
      await publishRealtimeEvent(redis, evt, logger);
    }

    if (batch.selectedCount < batchSize) {
      break;
    }
  }

  let expiredTripRequestsCount = 0;
  let tripRequestBatchesExecuted = 0;

  while (tripRequestBatchesExecuted < maxBatches) {
    const batch = await withTransaction(db, async (tx) => {
      const selected = await tx.query<{ id: string }>(
        `SELECT "id"
         FROM "trip_requests"
         WHERE "status" = 'OPEN'::"trip_request_status"
           AND "expires_at" <= $1::timestamptz
         ORDER BY "expires_at" ASC, "id" ASC
         LIMIT $2::integer
         FOR UPDATE SKIP LOCKED`,
        [nowUtc, batchSize],
      );

      if (selected.rows.length === 0) {
        return { selectedCount: 0, events: [] as TripRequestExpiredRealtimeEvent[] };
      }

      const selectedIds = selected.rows.map((r) => r.id);

      const updated = await tx.query<ExpiredTripRequestRow>(
        `UPDATE "trip_requests"
         SET
           "status" = 'EXPIRED'::"trip_request_status",
           "version" = "version" + 1,
           "updated_at" = $2::timestamptz
         WHERE "id" = ANY($1::uuid[])
           AND "status" = 'OPEN'::"trip_request_status"
         RETURNING "id", "customer_id", "booking_type"::text AS "booking_type", "seat_count"`,
        [selectedIds, nowUtc],
      );

      if (updated.rows.length === 0) {
        return {
          selectedCount: selected.rows.length,
          events: [] as TripRequestExpiredRealtimeEvent[],
        };
      }

      const events: TripRequestExpiredRealtimeEvent[] = updated.rows.map((row) => ({
        type: 'trip_request.updated',
        tripRequestId: row.id,
        customerId: row.customer_id,
        previousStatus: 'OPEN',
        status: 'EXPIRED',
        expiredAt: nowUtc.toISOString(),
      }));

      return { selectedCount: selected.rows.length, events };
    });

    if (batch.events.length === 0) {
      break;
    }

    tripRequestBatchesExecuted += 1;
    expiredTripRequestsCount += batch.events.length;

    for (const evt of batch.events) {
      await publishRealtimeEvent(redis, evt, logger);
    }

    if (batch.selectedCount < batchSize) {
      break;
    }
  }

  return {
    expiredBookingsCount,
    expiredTripRequestsCount,
    bookingBatchesExecuted,
    tripRequestBatchesExecuted,
  };
}
