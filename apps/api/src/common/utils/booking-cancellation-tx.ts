import type { BookingStatus, PaymentStatus, Prisma } from '@prisma/client';
import type { UserRole } from '@smart-fleet/shared/enums';
import { assertBookingTransition } from '@smart-fleet/shared/state-machines';
import type { AuditService } from '../../modules/audit/audit.service';
import type { BookingUpdatedPayload } from '../../modules/realtime/realtime.types';

export const CANCELLABLE_BOOKING_STATUSES: readonly BookingStatus[] = [
  'PENDING',
  'AWAITING_APPROVAL',
  'CONFIRMED',
  'IN_PROGRESS',
];

export interface BookingCancellationActorContext {
  userId?: string | null;
  actorRole?: UserRole | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  traceId?: string | null;
}

export interface CascadeCancelTripBookingsParams {
  tx: Prisma.TransactionClient;
  auditService: AuditService;
  tripId: string;
  driverId: string | null;
  reason: string;
  nowUtc: Date;
  actor: BookingCancellationActorContext;
}

interface ActiveTripBookingRow {
  id: string;
  bookingCode: string;
  customerId: string;
  tripId: string;
  status: BookingStatus;
  paymentStatus: PaymentStatus;
  seatCount: number;
}

/**
 * Cancels all active (`PENDING`, `AWAITING_APPROVAL`, `CONFIRMED`, `IN_PROGRESS`) bookings
 * for `tripId` inside an active row-locked transaction, releases seat & full-vehicle locks,
 * records immutable `BookingStatusHistory` + `AuditLog` entries, resets `trip.bookedSeatsCount`
 * to `0`, and returns post-commit realtime event payloads.
 */
export async function cascadeCancelTripBookingsInTx(
  params: CascadeCancelTripBookingsParams,
): Promise<BookingUpdatedPayload[]> {
  const { tx, auditService, tripId, driverId, reason, nowUtc, actor } = params;

  if (typeof tx.booking?.findMany !== 'function') {
    return [];
  }

  const activeBookings = (await tx.booking.findMany({
    where: {
      tripId,
      status: { in: [...CANCELLABLE_BOOKING_STATUSES] },
    },
    select: {
      id: true,
      bookingCode: true,
      customerId: true,
      tripId: true,
      status: true,
      paymentStatus: true,
      seatCount: true,
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })) as ActiveTripBookingRow[];

  if (activeBookings.length === 0) {
    if (typeof tx.trip?.update === 'function') {
      await tx.trip.update({
        where: { id: tripId },
        data: { bookedSeatsCount: 0 },
      });
    }
    return [];
  }

  for (const booking of activeBookings) {
    assertBookingTransition(booking.status, 'CANCELLED');
  }

  const bookingIds = activeBookings.map((b) => b.id);
  const trimmedReason = reason.trim().slice(0, 500);

  await tx.booking.updateMany({
    where: {
      id: { in: bookingIds },
      status: { in: [...CANCELLABLE_BOOKING_STATUSES] },
    },
    data: {
      status: 'CANCELLED',
      cancelledAt: nowUtc,
      cancelledByUserId: actor.userId ?? null,
      cancellationReason: trimmedReason,
    },
  });

  if (typeof tx.bookingSeat?.updateMany === 'function') {
    await tx.bookingSeat.updateMany({
      where: {
        bookingId: { in: bookingIds },
        isActive: true,
      },
      data: {
        isActive: false,
        releasedAt: nowUtc,
      },
    });
  }

  if (typeof tx.bookingVehicle?.updateMany === 'function') {
    await tx.bookingVehicle.updateMany({
      where: {
        bookingId: { in: bookingIds },
        isActive: true,
      },
      data: {
        isActive: false,
        releasedAt: nowUtc,
      },
    });
  }

  if (typeof tx.bookingStatusHistory?.createMany === 'function') {
    await tx.bookingStatusHistory.createMany({
      data: activeBookings.map((b) => ({
        bookingId: b.id,
        fromStatus: b.status,
        toStatus: 'CANCELLED' as const,
        changedByUserId: actor.userId ?? null,
        actorRole: actor.actorRole ?? null,
        reason: trimmedReason,
        createdAt: nowUtc,
      })),
    });
  }

  await tx.trip.update({
    where: { id: tripId },
    data: { bookedSeatsCount: 0 },
  });

  const events: BookingUpdatedPayload[] = [];
  for (const booking of activeBookings) {
    await auditService.record(
      {
        actorUserId: actor.userId ?? null,
        actorRole: actor.actorRole ?? null,
        action: 'BOOKING_CANCELLED',
        entityType: 'Booking',
        entityId: booking.id,
        beforeState: {
          status: booking.status,
          paymentStatus: booking.paymentStatus,
        },
        afterState: {
          status: 'CANCELLED',
          cancelledAt: nowUtc.toISOString(),
          reason: trimmedReason,
          cascadeFromTripId: tripId,
        },
        ipAddress: actor.ipAddress ?? null,
        userAgent: actor.userAgent ?? null,
        traceId: actor.traceId ?? null,
      },
      tx,
    );

    events.push({
      bookingId: booking.id,
      bookingCode: booking.bookingCode,
      customerId: booking.customerId,
      tripId: booking.tripId,
      driverId,
      previousStatus: booking.status,
      status: 'CANCELLED',
      paymentStatus: booking.paymentStatus,
      releasedSeats: booking.seatCount,
      updatedAt: nowUtc.toISOString(),
    });
  }

  return events;
}
