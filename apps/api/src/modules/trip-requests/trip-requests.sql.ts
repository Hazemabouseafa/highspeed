import { Injectable } from '@nestjs/common';
import type { BookingType, PaymentMethod, Prisma } from '@prisma/client';

type RawCapableTx = Prisma.TransactionClient & {
  $queryRaw: <T = unknown>(query: TemplateStringsArray, ...values: unknown[]) => Promise<T>;
};

export interface FindEligibleFlexibleDriversSqlParams {
  minCapacity: number;
  includeManualCandidates: boolean;
  limit?: number;
}

export interface InsertTripRequestSqlParams {
  customerId: string;
  bookingType: BookingType;
  seatCount: number;
  pickupAddress: string;
  pickupLat: number;
  pickupLng: number;
  destinationAddress: string;
  destinationLat: number;
  destinationLng: number;
  requestedPickupAt: Date;
  preferredPaymentMethod: PaymentMethod;
  quotedPrice: string;
  notes: string | null;
  expiresAt: Date;
}

@Injectable()
export class TripRequestsSqlRepository {
  /**
   * Inserts a `trip_requests` row using parameterized PostGIS tagged-template SQL
   * for required `pickup_point` and `destination_point` geography columns and returns its UUID.
   */
  async insertTripRequest(
    tx: Prisma.TransactionClient,
    params: InsertTripRequestSqlParams,
  ): Promise<string> {
    const rawTx = tx as RawCapableTx;

    const rows = await rawTx.$queryRaw<Array<{ id: string }>>`
      INSERT INTO "trip_requests" (
        "customer_id",
        "booking_type",
        "seat_count",
        "status",
        "pickup_address",
        "pickup_lat",
        "pickup_lng",
        "pickup_point",
        "destination_address",
        "destination_lat",
        "destination_lng",
        "destination_point",
        "requested_pickup_at",
        "preferred_payment_method",
        "quoted_price",
        "notes",
        "expires_at",
        "version",
        "updated_at"
      ) VALUES (
        ${params.customerId}::uuid,
        CAST(${params.bookingType} AS "booking_type"),
        ${params.seatCount}::integer,
        'OPEN'::"trip_request_status",
        ${params.pickupAddress},
        ${params.pickupLat}::double precision,
        ${params.pickupLng}::double precision,
        ST_SetSRID(ST_MakePoint(${params.pickupLng}::double precision, ${params.pickupLat}::double precision), 4326)::geography,
        ${params.destinationAddress},
        ${params.destinationLat}::double precision,
        ${params.destinationLng}::double precision,
        ST_SetSRID(ST_MakePoint(${params.destinationLng}::double precision, ${params.destinationLat}::double precision), 4326)::geography,
        ${params.requestedPickupAt}::timestamptz,
        CAST(${params.preferredPaymentMethod} AS "payment_method"),
        CAST(${params.quotedPrice} AS DECIMAL(12, 2)),
        ${params.notes},
        ${params.expiresAt}::timestamptz,
        1,
        NOW()
      )
      RETURNING "id"
    `;

    const insertedId = rows[0]?.id;
    if (!insertedId) {
      throw new Error('Failed to retrieve inserted trip request id');
    }
    return insertedId;
  }

  /**
   * Resolves active flexible-eligible driver IDs whose assigned active vehicle meets seat capacity
   * and (in `GPS_PROVIDER=manual` mode) permits manual dispatch (`isManualDispatchEnabled = true`),
   * without dropping unpinned (`last_point IS NULL`) active vehicles.
   */
  async findEligibleFlexibleDriverIds(
    prisma: Prisma.DefaultPrismaClient,
    params: FindEligibleFlexibleDriversSqlParams,
  ): Promise<string[]> {
    if (typeof prisma.driver?.findMany !== 'function') {
      return [];
    }

    const eligibleDrivers = await prisma.driver.findMany({
      where: {
        status: 'ACTIVE',
        archivedAt: null,
        isAvailableForFlexible: true,
        user: { status: 'ACTIVE' },
        vehicleAssignments: {
          some: {
            isCurrent: true,
            vehicle: {
              status: 'ACTIVE',
              archivedAt: null,
              seatCapacity: { gte: Math.max(1, params.minCapacity) },
              ...(params.includeManualCandidates ? { isManualDispatchEnabled: true } : {}),
            },
          },
        },
      },
      select: { id: true },
      take: params.limit ?? 200,
    });

    return eligibleDrivers.map((d) => d.id);
  }
}
