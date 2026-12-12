import {
  BOOKING_STATUSES,
  LOCATION_FRESHNESS_VALUES,
  PAYMENT_STATUSES,
  TRIP_REQUEST_STATUSES,
} from '@smart-fleet/shared/enums';
import { z } from 'zod';

export const subscribeTripPayloadSchema = z.object({
  tripId: z.string({ message: 'معرف الرحلة مطلوب' }).uuid('معرف الرحلة غير صالح'),
});

export type SubscribeTripPayload = z.infer<typeof subscribeTripPayloadSchema>;

export const subscribeBookingPayloadSchema = z.object({
  bookingId: z.string({ message: 'معرف الحجز مطلوب' }).uuid('معرف الحجز غير صالح'),
});

export type SubscribeBookingPayload = z.infer<typeof subscribeBookingPayloadSchema>;

export const syncSnapshotPayloadSchema = z.preprocess(
  (value) => (value === undefined || value === null ? {} : value),
  z.object({}),
);

export type SyncSnapshotPayload = z.infer<typeof syncSnapshotPayloadSchema>;

const isoDateOrDateSchema = z.union([z.string().min(1), z.date()]).transform((val) => {
  if (val instanceof Date) {
    return val.toISOString();
  }
  return val;
});

const nullableIsoDateOrDateSchema = z
  .union([z.string().min(1), z.date(), z.null()])
  .transform((val) => {
    if (val === null) return null;
    if (val instanceof Date) return val.toISOString();
    return val;
  });

export const workerGpsPositionUpdatedSchema = z.object({
  type: z.literal('gps.position.updated'),
  vehicleId: z.string().min(1),
  deviceId: z.string().min(1).nullable(),
  externalDeviceId: z.string().min(1).nullable(),
  latitude: z.number().finite(),
  longitude: z.number().finite(),
  speedKmh: z.number().finite().nullable(),
  headingDeg: z.number().finite().nullable(),
  locationFreshness: z.enum(LOCATION_FRESHNESS_VALUES),
  source: z.string().min(1),
  isSpikeFlagged: z.boolean(),
  recordedAt: isoDateOrDateSchema,
  receivedAt: isoDateOrDateSchema,
});

export const workerGpsFreshnessChangedSchema = z.object({
  type: z.literal('gps.freshness.changed'),
  vehicleId: z.string().min(1),
  deviceId: z.string().min(1).nullable(),
  previousFreshness: z.enum(LOCATION_FRESHNESS_VALUES),
  nextFreshness: z.enum(LOCATION_FRESHNESS_VALUES),
  lastGpsRecordedAt: nullableIsoDateOrDateSchema,
  evaluatedAt: isoDateOrDateSchema,
});

const workerGpsOutageBaseFields = {
  providerKey: z.string().min(1),
  outageId: z.string().min(1),
  errorCode: z.string().min(1),
  circuitState: z.string().min(1),
  consecutiveFailures: z.number().int().min(0),
  message: z.string(),
  timestampUtc: isoDateOrDateSchema,
};

export const workerGpsOutageOpenedSchema = z.object({
  type: z.literal('gps.outage.opened'),
  ...workerGpsOutageBaseFields,
});

export const workerGpsOutageUpdatedSchema = z.object({
  type: z.literal('gps.outage.updated'),
  ...workerGpsOutageBaseFields,
});

export const workerGpsOutageResolvedSchema = z.object({
  type: z.literal('gps.outage.resolved'),
  ...workerGpsOutageBaseFields,
});

export const workerBookingUpdatedSchema = z.object({
  type: z.literal('booking.updated'),
  bookingId: z.string().min(1),
  bookingCode: z.string().min(1),
  customerId: z.string().min(1),
  tripId: z.string().min(1),
  previousStatus: z.enum(BOOKING_STATUSES).optional(),
  status: z.enum(BOOKING_STATUSES),
  paymentStatus: z.enum(PAYMENT_STATUSES).optional(),
  releasedSeats: z.number().int().min(0).optional(),
  expiredAt: z.string().min(1).optional(),
  updatedAt: z.string().min(1).optional(),
});

export const workerTripRequestUpdatedSchema = z.object({
  type: z.literal('trip_request.updated'),
  tripRequestId: z.string().min(1),
  customerId: z.string().min(1),
  previousStatus: z.enum(TRIP_REQUEST_STATUSES).optional(),
  status: z.enum(TRIP_REQUEST_STATUSES),
  acceptedByDriverId: z.string().min(1).nullable().optional(),
  tripId: z.string().min(1).nullable().optional(),
  expiredAt: z.string().min(1).optional(),
  updatedAt: z.string().min(1).optional(),
});

export const workerRealtimeEventSchema = z.discriminatedUnion('type', [
  workerGpsPositionUpdatedSchema,
  workerGpsFreshnessChangedSchema,
  workerGpsOutageOpenedSchema,
  workerGpsOutageUpdatedSchema,
  workerGpsOutageResolvedSchema,
  workerBookingUpdatedSchema,
  workerTripRequestUpdatedSchema,
]);

export type ValidatedWorkerRealtimeEvent = z.infer<typeof workerRealtimeEventSchema>;
