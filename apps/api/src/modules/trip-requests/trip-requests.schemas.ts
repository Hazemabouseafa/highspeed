import type {
  BookingStatus,
  BookingType,
  DriverStatus,
  PaymentMethod,
  PaymentStatus,
  Prisma,
  TripKind,
  TripRequestStatus,
  TripStatus,
  UserRole,
} from '@prisma/client';
import type { EtaSource, GeoPoint } from '@smart-fleet/shared/contracts/matching';
import {
  BOOKING_TYPES,
  PaymentMethod as SharedPaymentMethod,
  TRIP_REQUEST_STATUSES,
} from '@smart-fleet/shared/enums';
import { createTripRequestSchema } from '@smart-fleet/shared/schemas/booking';
import { z } from 'zod';
import { serializeDecimalMoney } from '../routes/routes.schemas';
import { resolveTripDateFilterRange } from '../trips/trips.schemas';

const CAIRO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function isValidDateOrIsoString(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (CAIRO_DATE_PATTERN.test(trimmed)) {
    const [y, m, d] = trimmed.split('-').map(Number);
    const check = new Date(Date.UTC(y!, m! - 1, d!));
    return (
      check.getUTCFullYear() === y &&
      check.getUTCMonth() === m! - 1 &&
      check.getUTCDate() === d
    );
  }
  const parsed = new Date(trimmed);
  return !Number.isNaN(parsed.getTime());
}

const dateOrIsoQuerySchema = z
  .string()
  .trim()
  .min(1)
  .refine(isValidDateOrIsoString, {
    message: 'صيغة التاريخ غير صالحة (استخدم YYYY-MM-DD أو ISO-8601)',
  });

export const tripRequestIdParamSchema = z.string().uuid('معرف طلب الرحلة غير صالح');

const ALLOWED_CREATE_TRIP_REQUEST_KEYS = new Set<string>([
  'pickup',
  'pickupAddress',
  'destination',
  'destinationAddress',
  'bookingType',
  'seatCount',
  'preferredPaymentMethod',
  'scheduledAt',
  'requestedPickupAt',
  'notes',
]);

const isoOffsetDatetimeSchema = z.string().datetime({ offset: true });

export type CreateTripRequestBodyInput =
  | {
      bookingType: 'SEAT';
      seatCount: number;
      pickup: GeoPoint;
      pickupAddress: string;
      destination: GeoPoint;
      destinationAddress: string;
      preferredPaymentMethod: PaymentMethod;
      scheduledAt?: string;
      notes?: string;
    }
  | {
      bookingType: 'FULL_VEHICLE';
      pickup: GeoPoint;
      pickupAddress: string;
      destination: GeoPoint;
      destinationAddress: string;
      preferredPaymentMethod: PaymentMethod;
      scheduledAt?: string;
      notes?: string;
    };

export const createTripRequestBodySchema = z
  .unknown()
  .transform((raw, ctx): CreateTripRequestBodyInput => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'بيانات طلب الرحلة يجب أن تكون كائناً صالحاً',
      });
      return z.NEVER;
    }

    const record = raw as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (!ALLOWED_CREATE_TRIP_REQUEST_KEYS.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [key],
          message: `حقل غير مسموح به في طلب الرحلة: ${key}`,
        });
        return z.NEVER;
      }
    }

    let resolvedScheduledAt = record.scheduledAt;
    if (record.requestedPickupAt !== undefined) {
      const parsedAlias = isoOffsetDatetimeSchema.safeParse(record.requestedPickupAt);
      if (!parsedAlias.success) {
        for (const issue of parsedAlias.error.issues) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['requestedPickupAt', ...issue.path],
            message: issue.message,
          });
        }
        return z.NEVER;
      }

      if (typeof record.scheduledAt === 'string') {
        const scheduledMs = new Date(record.scheduledAt).getTime();
        const requestedMs = new Date(parsedAlias.data).getTime();
        if (
          !Number.isNaN(scheduledMs) &&
          !Number.isNaN(requestedMs) &&
          scheduledMs !== requestedMs
        ) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['requestedPickupAt'],
            message: 'تعارض بين scheduledAt و requestedPickupAt',
          });
          return z.NEVER;
        }
      } else if (record.scheduledAt === undefined) {
        resolvedScheduledAt = parsedAlias.data;
      }
    }

    const { requestedPickupAt: _ignoredAlias, ...rest } = record;
    const candidate = {
      ...rest,
      ...(resolvedScheduledAt !== undefined ? { scheduledAt: resolvedScheduledAt } : {}),
    };

    const parsed = createTripRequestSchema.safeParse(candidate);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: issue.path,
          message: issue.message,
        });
      }
      return z.NEVER;
    }

    const preferredPaymentMethod: PaymentMethod =
      parsed.data.preferredPaymentMethod ?? SharedPaymentMethod.CASH;

    if (parsed.data.bookingType === 'FULL_VEHICLE') {
      return {
        bookingType: 'FULL_VEHICLE',
        pickup: parsed.data.pickup,
        pickupAddress: parsed.data.pickupAddress,
        destination: parsed.data.destination,
        destinationAddress: parsed.data.destinationAddress,
        preferredPaymentMethod,
        ...(parsed.data.scheduledAt !== undefined ? { scheduledAt: parsed.data.scheduledAt } : {}),
        ...(parsed.data.notes !== undefined ? { notes: parsed.data.notes } : {}),
      };
    }

    return {
      bookingType: 'SEAT',
      seatCount: parsed.data.seatCount,
      pickup: parsed.data.pickup,
      pickupAddress: parsed.data.pickupAddress,
      destination: parsed.data.destination,
      destinationAddress: parsed.data.destinationAddress,
      preferredPaymentMethod,
      ...(parsed.data.scheduledAt !== undefined ? { scheduledAt: parsed.data.scheduledAt } : {}),
      ...(parsed.data.notes !== undefined ? { notes: parsed.data.notes } : {}),
    };
  });

export const cancelTripRequestBodySchema = z.preprocess(
  (val) => (val === undefined || val === null ? {} : val),
  z
    .object({
      reason: z.string().trim().min(1).max(500).optional(),
    })
    .strict(),
);

export type CancelTripRequestBodyInput = z.infer<typeof cancelTripRequestBodySchema>;

export const driverAcceptTripRequestBodySchema = z.preprocess(
  (val) => (val === undefined || val === null ? {} : val),
  z.object({}).strict(),
);

export type DriverAcceptTripRequestBodyInput = z.infer<typeof driverAcceptTripRequestBodySchema>;

export const driverRejectTripRequestBodySchema = z.preprocess(
  (val) => (val === undefined || val === null ? {} : val),
  z
    .object({
      reason: z.string().trim().min(1).max(500).optional(),
    })
    .strict(),
);

export type DriverRejectTripRequestBodyInput = z.infer<typeof driverRejectTripRequestBodySchema>;

export const adminAssignTripRequestBodySchema = z
  .object({
    driverId: z.string().uuid('معرف السائق غير صالح'),
    vehicleId: z.string().uuid('معرف المركبة غير صالح'),
  })
  .strict();

export type AdminAssignTripRequestBodyInput = z.infer<typeof adminAssignTripRequestBodySchema>;

export const adminRejectTripRequestBodySchema = z
  .object({
    reason: z.string().trim().min(1, 'سبب الرفض مطلوب').max(500),
  })
  .strict();

export type AdminRejectTripRequestBodyInput = z.infer<typeof adminRejectTripRequestBodySchema>;

export const listCustomerTripRequestsQuerySchema = z.object({
  status: z.enum(TRIP_REQUEST_STATUSES).optional(),
  bookingType: z.enum(BOOKING_TYPES).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type ListCustomerTripRequestsQuery = z.infer<typeof listCustomerTripRequestsQuerySchema>;

export const listDriverOpenTripRequestsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type ListDriverOpenTripRequestsQuery = z.infer<typeof listDriverOpenTripRequestsQuerySchema>;

export const listAdminTripRequestsQuerySchema = z
  .object({
    status: z.enum(TRIP_REQUEST_STATUSES).optional(),
    bookingType: z.enum(BOOKING_TYPES).optional(),
    customerId: z.string().uuid('معرف العميل غير صالح').optional(),
    acceptedByDriverId: z.string().uuid('معرف السائق غير صالح').optional(),
    search: z.string().trim().max(120).optional(),
    from: dateOrIsoQuerySchema.optional(),
    to: dateOrIsoQuerySchema.optional(),
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .superRefine((query, ctx) => {
    if (query.from && query.to) {
      const range = resolveTripDateFilterRange(query.from, query.to);
      if (range?.gte && range?.lte && range.gte.getTime() > range.lte.getTime()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['from'],
          message: 'تاريخ البداية يجب أن يسبق تاريخ النهاية',
        });
      }
    }
  });

export type ListAdminTripRequestsQuery = z.infer<typeof listAdminTripRequestsQuerySchema>;

export const SAFE_TRIP_REQUEST_BOOKING_SUMMARY_SELECT = {
  id: true,
  bookingCode: true,
  status: true,
  paymentMethod: true,
  paymentStatus: true,
  seatCount: true,
  totalAmount: true,
  currency: true,
  holdExpiresAt: true,
  confirmedAt: true,
} as const;

export const SAFE_CUSTOMER_TRIP_REQUEST_SELECT = {
  id: true,
  customerId: true,
  bookingType: true,
  seatCount: true,
  status: true,
  pickupAddress: true,
  pickupLat: true,
  pickupLng: true,
  destinationAddress: true,
  destinationLat: true,
  destinationLng: true,
  requestedPickupAt: true,
  preferredPaymentMethod: true,
  quotedPrice: true,
  notes: true,
  expiresAt: true,
  acceptedByDriverId: true,
  acceptedAt: true,
  rejectionReason: true,
  tripId: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  booking: {
    select: SAFE_TRIP_REQUEST_BOOKING_SUMMARY_SELECT,
  },
} as const;

export const SAFE_DRIVER_OPEN_TRIP_REQUEST_SELECT = {
  id: true,
  bookingType: true,
  seatCount: true,
  status: true,
  pickupAddress: true,
  pickupLat: true,
  pickupLng: true,
  destinationAddress: true,
  destinationLat: true,
  destinationLng: true,
  requestedPickupAt: true,
  preferredPaymentMethod: true,
  quotedPrice: true,
  notes: true,
  expiresAt: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  customer: {
    select: {
      fullName: true,
    },
  },
} as const;

export const SAFE_ADMIN_TRIP_REQUEST_SELECT = {
  ...SAFE_CUSTOMER_TRIP_REQUEST_SELECT,
  reviewedByUserId: true,
  customer: {
    select: {
      id: true,
      fullName: true,
      phone: true,
      email: true,
    },
  },
  acceptedByDriver: {
    select: {
      id: true,
      userId: true,
      licenseNumber: true,
      status: true,
      user: {
        select: {
          id: true,
          fullName: true,
          phone: true,
        },
      },
    },
  },
  reviewedByUser: {
    select: {
      id: true,
      fullName: true,
      primaryRole: true,
    },
  },
  trip: {
    select: {
      id: true,
      tripKind: true,
      status: true,
      vehicleId: true,
      driverId: true,
      scheduledDepartureAt: true,
      scheduledArrivalAt: true,
      totalSeatCapacity: true,
      bookedSeatsCount: true,
    },
  },
} as const;

export interface TripRequestRouteEstimateDto {
  distanceMeters: number;
  distanceKm: string;
  etaMinutes: number;
  etaSource: EtaSource;
  pricingSource: 'PRICING_RULE' | 'DEFAULT_FALLBACK';
  pricingRuleId: string | null;
}

export interface TripRequestBookingSummaryDto {
  id: string;
  bookingCode: string;
  status: BookingStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  seatCount: number;
  totalAmount: string;
  currency: string;
  holdExpiresAt: string | null;
  confirmedAt: string | null;
}

export interface CustomerTripRequestDto {
  id: string;
  customerId: string;
  bookingType: BookingType;
  seatCount: number;
  status: TripRequestStatus;
  pickupAddress: string;
  pickupLat: number;
  pickupLng: number;
  destinationAddress: string;
  destinationLat: number;
  destinationLng: number;
  requestedPickupAt: string;
  preferredPaymentMethod: PaymentMethod;
  quotedPrice: string;
  currency: string;
  notes: string | null;
  expiresAt: string;
  driverAssigned: boolean;
  acceptedAt: string | null;
  rejectionReason: string | null;
  tripId: string | null;
  booking: TripRequestBookingSummaryDto | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  routeEstimate?: TripRequestRouteEstimateDto;
}

export interface DriverOpenTripRequestItemDto {
  id: string;
  bookingType: BookingType;
  seatCount: number;
  status: TripRequestStatus;
  pickupAddress: string;
  pickupLat: number;
  pickupLng: number;
  destinationAddress: string;
  destinationLat: number;
  destinationLng: number;
  requestedPickupAt: string;
  preferredPaymentMethod: PaymentMethod;
  quotedPrice: string;
  currency: string;
  notes: string | null;
  expiresAt: string;
  version: number;
  createdAt: string;
  customerName: string | null;
  distanceToPickupKm: string | null;
}

export interface DriverOpenTripRequestsResponse {
  eligible: boolean;
  ineligibilityReason: string | null;
  items: DriverOpenTripRequestItemDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface DriverTripRequestDto {
  id: string;
  bookingType: BookingType;
  seatCount: number;
  status: TripRequestStatus;
  pickupAddress: string;
  pickupLat: number;
  pickupLng: number;
  destinationAddress: string;
  destinationLat: number;
  destinationLng: number;
  requestedPickupAt: string;
  preferredPaymentMethod: PaymentMethod;
  quotedPrice: string;
  currency: string;
  notes: string | null;
  expiresAt: string;
  acceptedByDriverId: string | null;
  acceptedAt: string | null;
  tripId: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminTripRequestDto {
  id: string;
  customerId: string;
  bookingType: BookingType;
  seatCount: number;
  status: TripRequestStatus;
  pickupAddress: string;
  pickupLat: number;
  pickupLng: number;
  destinationAddress: string;
  destinationLat: number;
  destinationLng: number;
  requestedPickupAt: string;
  preferredPaymentMethod: PaymentMethod;
  quotedPrice: string;
  currency: string;
  notes: string | null;
  expiresAt: string;
  acceptedByDriverId: string | null;
  reviewedByUserId: string | null;
  acceptedAt: string | null;
  rejectionReason: string | null;
  tripId: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  customer: {
    id: string;
    fullName: string;
    phone: string;
    email: string | null;
  } | null;
  acceptedByDriver: {
    id: string;
    userId: string;
    licenseNumber: string;
    status: DriverStatus;
    user: {
      id: string;
      fullName: string;
      phone: string;
    } | null;
  } | null;
  reviewedByUser: {
    id: string;
    fullName: string;
    primaryRole: UserRole;
  } | null;
  trip: {
    id: string;
    tripKind: TripKind;
    status: TripStatus;
    vehicleId: string | null;
    driverId: string | null;
    scheduledDepartureAt: string;
    scheduledArrivalAt: string | null;
    totalSeatCapacity: number;
    bookedSeatsCount: number;
  } | null;
  booking: TripRequestBookingSummaryDto | null;
}

export interface PaginatedCustomerTripRequestsResponse {
  items: CustomerTripRequestDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface PaginatedAdminTripRequestsResponse {
  items: AdminTripRequestDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface TripRequestBookingSummaryRow {
  id: string;
  bookingCode: string;
  status: BookingStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  seatCount: number;
  totalAmount: Prisma.Decimal | string | number;
  currency: string;
  holdExpiresAt: Date | null;
  confirmedAt: Date | null;
}

export interface TripRequestRowForDto {
  id: string;
  customerId: string;
  bookingType: BookingType;
  seatCount: number;
  status: TripRequestStatus;
  pickupAddress: string;
  pickupLat: number;
  pickupLng: number;
  destinationAddress: string;
  destinationLat: number;
  destinationLng: number;
  requestedPickupAt: Date;
  preferredPaymentMethod: PaymentMethod;
  quotedPrice: Prisma.Decimal | string | number;
  notes: string | null;
  expiresAt: Date;
  acceptedByDriverId?: string | null;
  reviewedByUserId?: string | null;
  acceptedAt: Date | null;
  rejectionReason: string | null;
  tripId: string | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  customer?: {
    id?: string;
    fullName: string;
    phone?: string;
    email?: string | null;
  } | null;
  acceptedByDriver?: {
    id: string;
    userId: string;
    licenseNumber: string;
    status: DriverStatus;
    user: {
      id: string;
      fullName: string;
      phone: string;
    } | null;
  } | null;
  reviewedByUser?: {
    id: string;
    fullName: string;
    primaryRole: UserRole;
  } | null;
  trip?: {
    id: string;
    tripKind: TripKind;
    status: TripStatus;
    vehicleId: string | null;
    driverId: string | null;
    scheduledDepartureAt: Date;
    scheduledArrivalAt: Date | null;
    totalSeatCapacity: number;
    bookedSeatsCount: number;
  } | null;
  booking?: TripRequestBookingSummaryRow | null;
}

function toIso(date: Date | string): string {
  return date instanceof Date ? date.toISOString() : String(date);
}

function toIsoOrNull(date: Date | string | null | undefined): string | null {
  if (!date) return null;
  return date instanceof Date ? date.toISOString() : String(date);
}

export function toTripRequestBookingSummaryDto(
  row: TripRequestBookingSummaryRow | null | undefined,
): TripRequestBookingSummaryDto | null {
  if (!row) return null;
  return {
    id: row.id,
    bookingCode: row.bookingCode,
    status: row.status,
    paymentMethod: row.paymentMethod,
    paymentStatus: row.paymentStatus,
    seatCount: row.seatCount,
    totalAmount: serializeDecimalMoney(row.totalAmount),
    currency: row.currency,
    holdExpiresAt: toIsoOrNull(row.holdExpiresAt),
    confirmedAt: toIsoOrNull(row.confirmedAt),
  };
}

export function toCustomerTripRequestDto(
  row: TripRequestRowForDto,
  currency: string,
  routeEstimate?: TripRequestRouteEstimateDto,
): CustomerTripRequestDto {
  return {
    id: row.id,
    customerId: row.customerId,
    bookingType: row.bookingType,
    seatCount: row.seatCount,
    status: row.status,
    pickupAddress: row.pickupAddress,
    pickupLat: row.pickupLat,
    pickupLng: row.pickupLng,
    destinationAddress: row.destinationAddress,
    destinationLat: row.destinationLat,
    destinationLng: row.destinationLng,
    requestedPickupAt: toIso(row.requestedPickupAt),
    preferredPaymentMethod: row.preferredPaymentMethod,
    quotedPrice: serializeDecimalMoney(row.quotedPrice),
    currency,
    notes: row.notes ?? null,
    expiresAt: toIso(row.expiresAt),
    driverAssigned: Boolean(row.acceptedByDriverId),
    acceptedAt: toIsoOrNull(row.acceptedAt),
    rejectionReason: row.rejectionReason ?? null,
    tripId: row.tripId ?? null,
    booking: toTripRequestBookingSummaryDto(row.booking),
    version: row.version,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
    ...(routeEstimate ? { routeEstimate } : {}),
  };
}

export function toDriverTripRequestDto(
  row: TripRequestRowForDto,
  currency: string,
): DriverTripRequestDto {
  return {
    id: row.id,
    bookingType: row.bookingType,
    seatCount: row.seatCount,
    status: row.status,
    pickupAddress: row.pickupAddress,
    pickupLat: row.pickupLat,
    pickupLng: row.pickupLng,
    destinationAddress: row.destinationAddress,
    destinationLat: row.destinationLat,
    destinationLng: row.destinationLng,
    requestedPickupAt: toIso(row.requestedPickupAt),
    preferredPaymentMethod: row.preferredPaymentMethod,
    quotedPrice: serializeDecimalMoney(row.quotedPrice),
    currency,
    notes: row.notes ?? null,
    expiresAt: toIso(row.expiresAt),
    acceptedByDriverId: row.acceptedByDriverId ?? null,
    acceptedAt: toIsoOrNull(row.acceptedAt),
    tripId: row.tripId ?? null,
    version: row.version,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}

export function toAdminTripRequestDto(
  row: TripRequestRowForDto,
  currency: string,
): AdminTripRequestDto {
  return {
    id: row.id,
    customerId: row.customerId,
    bookingType: row.bookingType,
    seatCount: row.seatCount,
    status: row.status,
    pickupAddress: row.pickupAddress,
    pickupLat: row.pickupLat,
    pickupLng: row.pickupLng,
    destinationAddress: row.destinationAddress,
    destinationLat: row.destinationLat,
    destinationLng: row.destinationLng,
    requestedPickupAt: toIso(row.requestedPickupAt),
    preferredPaymentMethod: row.preferredPaymentMethod,
    quotedPrice: serializeDecimalMoney(row.quotedPrice),
    currency,
    notes: row.notes ?? null,
    expiresAt: toIso(row.expiresAt),
    acceptedByDriverId: row.acceptedByDriverId ?? null,
    reviewedByUserId: row.reviewedByUserId ?? null,
    acceptedAt: toIsoOrNull(row.acceptedAt),
    rejectionReason: row.rejectionReason ?? null,
    tripId: row.tripId ?? null,
    version: row.version,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
    customer:
      row.customer && row.customer.id
        ? {
            id: row.customer.id,
            fullName: row.customer.fullName,
            phone: row.customer.phone ?? '',
            email: row.customer.email ?? null,
          }
        : null,
    acceptedByDriver: row.acceptedByDriver
      ? {
          id: row.acceptedByDriver.id,
          userId: row.acceptedByDriver.userId,
          licenseNumber: row.acceptedByDriver.licenseNumber,
          status: row.acceptedByDriver.status,
          user: row.acceptedByDriver.user
            ? {
                id: row.acceptedByDriver.user.id,
                fullName: row.acceptedByDriver.user.fullName,
                phone: row.acceptedByDriver.user.phone,
              }
            : null,
        }
      : null,
    reviewedByUser: row.reviewedByUser
      ? {
          id: row.reviewedByUser.id,
          fullName: row.reviewedByUser.fullName,
          primaryRole: row.reviewedByUser.primaryRole,
        }
      : null,
    trip: row.trip
      ? {
          id: row.trip.id,
          tripKind: row.trip.tripKind,
          status: row.trip.status,
          vehicleId: row.trip.vehicleId ?? null,
          driverId: row.trip.driverId ?? null,
          scheduledDepartureAt: toIso(row.trip.scheduledDepartureAt),
          scheduledArrivalAt: toIsoOrNull(row.trip.scheduledArrivalAt),
          totalSeatCapacity: row.trip.totalSeatCapacity,
          bookedSeatsCount: row.trip.bookedSeatsCount,
        }
      : null,
    booking: toTripRequestBookingSummaryDto(row.booking),
  };
}
