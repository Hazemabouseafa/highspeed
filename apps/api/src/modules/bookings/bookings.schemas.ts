import type {
  BookingStatus,
  BookingType,
  PaymentMethod,
  PaymentStatus,
  Prisma,
  TripKind,
  TripStatus,
  UserRole,
} from '@prisma/client';
import {
  BOOKING_STATUSES,
  BOOKING_TYPES,
  BookingType as SharedBookingType,
  PAYMENT_STATUSES,
  PaymentMethod as SharedPaymentMethod,
  TRIP_KINDS,
} from '@smart-fleet/shared/enums';
import { geoPointSchema } from '@smart-fleet/shared/schemas/booking';
import { formatPiastersToDecimal, parseDecimalToPiasters } from '@smart-fleet/shared/utils';
import { z } from 'zod';
import {
  SAFE_TRIP_ROUTE_SUMMARY_SELECT,
  resolveTripDateFilterRange,
  type TripRouteSummaryDto,
} from '../trips/trips.schemas';
import { serializeDecimalMoney } from '../routes/routes.schemas';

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

const booleanQuerySchema = z.preprocess(
  (val) => (val === 'true' ? true : val === 'false' ? false : val),
  z.boolean().optional(),
);

export const bookingIdParamSchema = z.string().uuid('معرف الحجز غير صالح');
export const pricingRuleIdParamSchema = z.string().uuid('معرف قاعدة التسعير غير صالح');

function hasControlCharacter(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

export const idempotencyKeyHeaderSchema = z
  .string({ message: 'مفتاح عدم التكرار Idempotency-Key مطلوب في الترويسة' })
  .trim()
  .min(1, 'مفتاح عدم التكرار Idempotency-Key لا يمكن أن يكون فارغاً')
  .max(128, 'مفتاح عدم التكرار Idempotency-Key يجب ألا يتجاوز 128 حرفاً')
  .refine((val) => !hasControlCharacter(val), {
    message: 'مفتاح عدم التكرار يحتوي على محارف غير صالحة',
  });

const bookingCommonFields = {
  tripId: z.string().uuid('معرف الرحلة غير صالح'),
  paymentMethod: z.enum([SharedPaymentMethod.CASH, SharedPaymentMethod.ONLINE]).optional(),
  preferredPaymentMethod: z
    .enum([SharedPaymentMethod.CASH, SharedPaymentMethod.ONLINE])
    .optional(),
  pickupStopId: z.string().uuid('معرف محطة الركوب غير صالح').optional(),
  dropoffStopId: z.string().uuid('معرف محطة النزول غير صالح').optional(),
  notes: z.string().trim().max(500).optional(),
};

const seatBookingBodySchema = z
  .object({
    ...bookingCommonFields,
    bookingType: z.literal('SEAT'),
    seatCount: z.number().int().min(1).max(60),
  })
  .strict();

const fullVehicleBookingBodySchema = z
  .object({
    ...bookingCommonFields,
    bookingType: z.literal('FULL_VEHICLE'),
    seatCount: z.unknown().optional(),
  })
  .strict();

export const createBookingBodySchema = z
  .discriminatedUnion('bookingType', [seatBookingBodySchema, fullVehicleBookingBodySchema])
  .superRefine((data, ctx) => {
    if (
      data.paymentMethod !== undefined &&
      data.preferredPaymentMethod !== undefined &&
      data.paymentMethod !== data.preferredPaymentMethod
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['paymentMethod'],
        message: 'تعارض بين paymentMethod و preferredPaymentMethod',
      });
    }
  })
  .transform((data) => {
    const paymentMethod: PaymentMethod =
      data.paymentMethod ?? data.preferredPaymentMethod ?? SharedPaymentMethod.ONLINE;
    if (data.bookingType === 'FULL_VEHICLE') {
      return {
        tripId: data.tripId,
        bookingType: SharedBookingType.FULL_VEHICLE,
        paymentMethod,
        ...(data.pickupStopId !== undefined ? { pickupStopId: data.pickupStopId } : {}),
        ...(data.dropoffStopId !== undefined ? { dropoffStopId: data.dropoffStopId } : {}),
        ...(data.notes !== undefined ? { notes: data.notes } : {}),
      };
    }
    return {
      tripId: data.tripId,
      bookingType: SharedBookingType.SEAT,
      seatCount: data.seatCount,
      paymentMethod,
      ...(data.pickupStopId !== undefined ? { pickupStopId: data.pickupStopId } : {}),
      ...(data.dropoffStopId !== undefined ? { dropoffStopId: data.dropoffStopId } : {}),
      ...(data.notes !== undefined ? { notes: data.notes } : {}),
    };
  });

export type CreateBookingBodyInput = z.infer<typeof createBookingBodySchema>;

const quoteFixedSeatSchema = z
  .object({
    tripId: z.string().uuid('معرف الرحلة غير صالح'),
    tripKind: z.literal('FIXED_ROUTE').optional(),
    bookingType: z.literal('SEAT'),
    seatCount: z.number().int().min(1).max(60),
    pickupStopId: z.string().uuid('معرف محطة الركوب غير صالح').optional(),
    dropoffStopId: z.string().uuid('معرف محطة النزول غير صالح').optional(),
  })
  .strict();

const quoteFixedFullSchema = z
  .object({
    tripId: z.string().uuid('معرف الرحلة غير صالح'),
    tripKind: z.literal('FIXED_ROUTE').optional(),
    bookingType: z.literal('FULL_VEHICLE'),
    seatCount: z.unknown().optional(),
    pickupStopId: z.string().uuid('معرف محطة الركوب غير صالح').optional(),
    dropoffStopId: z.string().uuid('معرف محطة النزول غير صالح').optional(),
  })
  .strict();

const quoteFlexibleSchema = z
  .object({
    tripKind: z.literal('FLEXIBLE_TRIP'),
    bookingType: z.enum(BOOKING_TYPES),
    seatCount: z.number().int().min(1).max(60).optional(),
    distanceMeters: z.number().int().min(0).max(5_000_000).optional(),
    pickup: geoPointSchema.optional(),
    destination: geoPointSchema.optional(),
    vehicleType: z.string().trim().min(1).max(40).optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const hasCoords = data.pickup !== undefined && data.destination !== undefined;
    if (data.distanceMeters === undefined && !hasCoords) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['distanceMeters'],
        message: 'يجب توفير المسافة أو نقطتي الانطلاق والوصول لحساب التسعير المرن',
      });
    }
  });

export const quoteBookingBodySchema = z
  .union([quoteFixedSeatSchema, quoteFixedFullSchema, quoteFlexibleSchema])
  .transform((data) => {
    if ('tripId' in data) {
      if (data.bookingType === 'FULL_VEHICLE') {
        return {
          mode: 'FIXED_TRIP' as const,
          tripId: data.tripId,
          bookingType: SharedBookingType.FULL_VEHICLE,
          ...(data.pickupStopId !== undefined ? { pickupStopId: data.pickupStopId } : {}),
          ...(data.dropoffStopId !== undefined ? { dropoffStopId: data.dropoffStopId } : {}),
        };
      }
      return {
        mode: 'FIXED_TRIP' as const,
        tripId: data.tripId,
        bookingType: SharedBookingType.SEAT,
        seatCount: data.seatCount,
        ...(data.pickupStopId !== undefined ? { pickupStopId: data.pickupStopId } : {}),
        ...(data.dropoffStopId !== undefined ? { dropoffStopId: data.dropoffStopId } : {}),
      };
    }

    return {
      mode: 'FLEXIBLE_TRIP' as const,
      bookingType: data.bookingType,
      seatCount: data.bookingType === 'FULL_VEHICLE' ? 1 : (data.seatCount ?? 1),
      ...(data.distanceMeters !== undefined ? { distanceMeters: data.distanceMeters } : {}),
      ...(data.pickup !== undefined ? { pickup: data.pickup } : {}),
      ...(data.destination !== undefined ? { destination: data.destination } : {}),
      ...(data.vehicleType !== undefined ? { vehicleType: data.vehicleType } : {}),
    };
  });

export type QuoteBookingBodyInput = z.infer<typeof quoteBookingBodySchema>;

export const cancelBookingBodySchema = z.preprocess(
  (val) => (val === undefined || val === null ? {} : val),
  z
    .object({
      reason: z.string().trim().min(1).max(500).optional(),
    })
    .strict(),
);

export type CancelBookingBodyInput = z.infer<typeof cancelBookingBodySchema>;

export const adminCancelBookingBodySchema = z
  .object({
    reason: z.string().trim().min(1, 'سبب الإلغاء مطلوب').max(500),
    waivePenalty: z.boolean().default(false),
  })
  .strict();

export type AdminCancelBookingBodyInput = z.infer<typeof adminCancelBookingBodySchema>;

export const listCustomerBookingsQuerySchema = z.object({
  status: z.enum(BOOKING_STATUSES).optional(),
  bookingType: z.enum(BOOKING_TYPES).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type ListCustomerBookingsQuery = z.infer<typeof listCustomerBookingsQuerySchema>;

export const listDriverTripBookingsQuerySchema = z.object({
  status: z.enum(BOOKING_STATUSES).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export type ListDriverTripBookingsQuery = z.infer<typeof listDriverTripBookingsQuerySchema>;

export const listAdminBookingsQuerySchema = z
  .object({
    status: z.enum(BOOKING_STATUSES).optional(),
    paymentStatus: z.enum(PAYMENT_STATUSES).optional(),
    bookingType: z.enum(BOOKING_TYPES).optional(),
    tripId: z.string().uuid('معرف الرحلة غير صالح').optional(),
    customerId: z.string().uuid('معرف العميل غير صالح').optional(),
    search: z.string().trim().max(64).optional(),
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

export type ListAdminBookingsQuery = z.infer<typeof listAdminBookingsQuerySchema>;

export const pricingMoneySchema = z
  .union([z.string(), z.number()])
  .transform((val, ctx) => {
    try {
      const piasters = parseDecimalToPiasters(val);
      if (piasters < 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'المبلغ المالي يجب أن يكون أكبر من أو يساوي صفر',
        });
        return z.NEVER;
      }
      const formatted = formatPiastersToDecimal(piasters);
      const [whole = '0'] = formatted.split('.');
      if (whole.length > 10) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'المبلغ يتجاوز الحد الأقصى المسموح به (DECIMAL(12,2))',
        });
        return z.NEVER;
      }
      return formatted;
    } catch {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'قيمة مالية غير صالحة',
      });
      return z.NEVER;
    }
  });

function createPositiveMultiplierSchema(maxWholeDigits: number, maxFractionDigits: number) {
  const pattern = new RegExp(`^\\d{1,${maxWholeDigits}}(?:\\.\\d{1,${maxFractionDigits}})?$`);
  return z
    .union([z.string(), z.number()])
    .transform((val, ctx) => {
      const raw = typeof val === 'number' ? (Number.isFinite(val) ? String(val) : '') : val.trim();
      if (!pattern.test(raw)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `صيغة المعامل غير صالحة (حد أقصى ${maxWholeDigits} خانات صحيحة و ${maxFractionDigits} خانات عشرية)`,
        });
        return z.NEVER;
      }
      const num = Number(raw);
      if (!Number.isFinite(num) || num <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'المعامل يجب أن يكون أكبر من صفر',
        });
        return z.NEVER;
      }
      const [whole = '0', frac = ''] = raw.split('.');
      return `${whole}.${frac.padEnd(maxFractionDigits, '0')}`;
    });
}

const pricingRuleFieldsShape = {
  nameAr: z.string().trim().min(2, 'اسم القاعدة بالعربية مطلوب').max(160),
  nameEn: z.string().trim().min(1).max(160).nullable().optional(),
  tripKind: z.enum(TRIP_KINDS),
  routeId: z.string().uuid('معرف المسار غير صالح').nullable().optional(),
  vehicleType: z.string().trim().min(1).max(40).nullable().optional(),
  baseFare: pricingMoneySchema,
  perKmRate: pricingMoneySchema,
  minimumFare: pricingMoneySchema,
  fullVehicleMultiplier: createPositiveMultiplierSchema(2, 4).default('1.0000'),
  peakMultiplier: createPositiveMultiplierSchema(3, 2).default('1.00'),
  effectiveFrom: z.string().datetime({ offset: true }).optional(),
  effectiveTo: z.string().datetime({ offset: true }).nullable().optional(),
  isActive: z.boolean().default(true),
};

export const createPricingRuleSchema = z
  .object(pricingRuleFieldsShape)
  .strict()
  .superRefine((data, ctx) => {
    if (data.tripKind === 'FLEXIBLE_TRIP' && data.routeId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['routeId'],
        message: 'لا يمكن ربط قاعدة تسعير مرنة بمسار ثابت',
      });
    }
    if (data.effectiveFrom && data.effectiveTo) {
      if (new Date(data.effectiveTo).getTime() <= new Date(data.effectiveFrom).getTime()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['effectiveTo'],
          message: 'تاريخ انتهاء السريان يجب أن يكون بعد تاريخ البداية',
        });
      }
    }
  });

export type CreatePricingRuleInput = z.infer<typeof createPricingRuleSchema>;

export const updatePricingRuleSchema = z
  .object(pricingRuleFieldsShape)
  .partial()
  .strict()
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: 'يجب توفير حقل واحد على الأقل للتحديث',
  })
  .superRefine((data, ctx) => {
    if (data.tripKind === 'FLEXIBLE_TRIP' && data.routeId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['routeId'],
        message: 'لا يمكن ربط قاعدة تسعير مرنة بمسار ثابت',
      });
    }
    if (data.effectiveFrom && data.effectiveTo) {
      if (new Date(data.effectiveTo).getTime() <= new Date(data.effectiveFrom).getTime()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['effectiveTo'],
          message: 'تاريخ انتهاء السريان يجب أن يكون بعد تاريخ البداية',
        });
      }
    }
  });

export type UpdatePricingRuleInput = z.infer<typeof updatePricingRuleSchema>;

export const listPricingRulesQuerySchema = z.object({
  tripKind: z.enum(TRIP_KINDS).optional(),
  isActive: booleanQuerySchema,
  routeId: z.string().uuid('معرف المسار غير صالح').optional(),
  vehicleType: z.string().trim().max(40).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type ListPricingRulesQuery = z.infer<typeof listPricingRulesQuerySchema>;

export const SAFE_BOOKING_STOP_SELECT = {
  id: true,
  stopOrder: true,
  nameAr: true,
  nameEn: true,
  latitude: true,
  longitude: true,
  estimatedOffsetMinutes: true,
} as const;

export const SAFE_BOOKING_TRIP_FOR_CUSTOMER_SELECT = {
  id: true,
  tripKind: true,
  status: true,
  routeId: true,
  originNameAr: true,
  originLat: true,
  originLng: true,
  destinationNameAr: true,
  destinationLat: true,
  destinationLng: true,
  scheduledDepartureAt: true,
  scheduledArrivalAt: true,
  totalSeatCapacity: true,
  bookedSeatsCount: true,
  route: {
    select: SAFE_TRIP_ROUTE_SUMMARY_SELECT,
  },
} as const;

export const SAFE_BOOKING_TRIP_FOR_ADMIN_SELECT = {
  ...SAFE_BOOKING_TRIP_FOR_CUSTOMER_SELECT,
  driverId: true,
  vehicleId: true,
} as const;

export const SAFE_BOOKING_SEAT_SELECT = {
  id: true,
  seatNumber: true,
  isActive: true,
  releasedAt: true,
} as const;

export const SAFE_BOOKING_VEHICLE_SELECT = {
  id: true,
  reservedFrom: true,
  reservedTo: true,
  isActive: true,
  releasedAt: true,
} as const;

export const SAFE_BOOKING_HISTORY_CUSTOMER_SELECT = {
  id: true,
  fromStatus: true,
  toStatus: true,
  actorRole: true,
  reason: true,
  createdAt: true,
} as const;

export const SAFE_BOOKING_HISTORY_ADMIN_SELECT = {
  id: true,
  fromStatus: true,
  toStatus: true,
  changedByUserId: true,
  actorRole: true,
  reason: true,
  createdAt: true,
} as const;

export interface BookingStopSummaryDto {
  id: string;
  stopOrder: number;
  nameAr: string;
  nameEn: string | null;
  latitude: number;
  longitude: number;
  estimatedOffsetMinutes: number;
}

export interface BookingStatusHistoryDto {
  id: string;
  fromStatus: BookingStatus | null;
  toStatus: BookingStatus;
  actorRole: UserRole | null;
  reason: string | null;
  createdAt: string;
  changedByUserId?: string | null;
}

export interface CustomerBookingTripDto {
  id: string;
  tripKind: TripKind;
  status: TripStatus;
  routeId: string | null;
  originNameAr: string;
  originLat: number;
  originLng: number;
  destinationNameAr: string;
  destinationLat: number;
  destinationLng: number;
  scheduledDepartureAt: string;
  scheduledArrivalAt: string | null;
  totalSeatCapacity: number;
  bookedSeatsCount: number;
  availableSeats: number;
  route: TripRouteSummaryDto | null;
}

export interface CancellationQuoteDto {
  penaltyPercent: number;
  penaltyEgp: string;
  refundEligibleEgp: string;
  policyHoursBeforeDeparture: number;
}

export interface CustomerBookingSummaryDto {
  id: string;
  bookingCode: string;
  customerId: string;
  tripId: string;
  tripRequestId: string | null;
  bookingType: BookingType;
  status: BookingStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  seatCount: number;
  unitPrice: string;
  totalAmount: string;
  currency: string;
  pickupStopId: string | null;
  dropoffStopId: string | null;
  pickupAddress: string | null;
  dropoffAddress: string | null;
  notes: string | null;
  holdExpiresAt: string | null;
  confirmedAt: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  createdAt: string;
  updatedAt: string;
  seatNumbers: number[];
  trip: CustomerBookingTripDto | null;
}

export interface CustomerBookingDetailDto extends CustomerBookingSummaryDto {
  pickupStop: BookingStopSummaryDto | null;
  dropoffStop: BookingStopSummaryDto | null;
  vehicleAllocation: {
    id: string;
    reservedFrom: string;
    reservedTo: string;
    isActive: boolean;
    releasedAt: string | null;
  } | null;
  statusHistory: BookingStatusHistoryDto[];
  cancellationQuote: CancellationQuoteDto | null;
}

export interface AdminBookingDetailDto extends Omit<CustomerBookingDetailDto, 'trip'> {
  cancelledByUserId: string | null;
  customer: {
    id: string;
    fullName: string;
    phone: string;
    email: string | null;
  } | null;
  trip: (CustomerBookingTripDto & {
    driverId: string | null;
    vehicleId: string | null;
  }) | null;
}

export interface DriverManifestBookingDto {
  bookingId: string;
  bookingCode: string;
  bookingType: BookingType;
  status: BookingStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  seatCount: number;
  seatNumbers: number[];
  totalAmount: string;
  currency: string;
  notes: string | null;
  pickupAddress: string | null;
  dropoffAddress: string | null;
  pickupStop: BookingStopSummaryDto | null;
  dropoffStop: BookingStopSummaryDto | null;
  confirmedAt: string | null;
  createdAt: string;
  passenger: {
    fullName: string;
    phone: string;
  };
}

export interface PricingRuleDto {
  id: string;
  nameAr: string;
  nameEn: string | null;
  tripKind: TripKind;
  routeId: string | null;
  vehicleType: string | null;
  baseFare: string;
  perKmRate: string;
  minimumFare: string;
  fullVehicleMultiplier: string;
  peakMultiplier: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BookingQuoteResponseDto {
  pricingSource: 'FIXED_TRIP' | 'PRICING_RULE' | 'DEFAULT_FALLBACK';
  pricingRuleId: string | null;
  tripId: string | null;
  tripKind: TripKind;
  bookingType: BookingType;
  seatCount: number;
  unitPrice: string;
  totalAmount: string;
  currency: string;
  availableSeats: number | null;
  distanceKm: string | null;
}

export interface PaginatedCustomerBookingsResponse {
  items: CustomerBookingSummaryDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface PaginatedDriverManifestResponse {
  tripId: string;
  items: DriverManifestBookingDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface PaginatedAdminBookingsResponse {
  items: AdminBookingDetailDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface PaginatedPricingRulesResponse {
  items: PricingRuleDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface BookingRowForDto {
  id: string;
  bookingCode: string;
  customerId: string;
  tripId: string;
  tripRequestId: string | null;
  bookingType: BookingType;
  status: BookingStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  seatCount: number;
  unitPrice: Prisma.Decimal | string | number;
  totalAmount: Prisma.Decimal | string | number;
  currency: string;
  pickupStopId: string | null;
  dropoffStopId: string | null;
  pickupAddress: string | null;
  dropoffAddress: string | null;
  notes: string | null;
  holdExpiresAt: Date | null;
  confirmedAt: Date | null;
  cancelledAt: Date | null;
  cancelledByUserId?: string | null;
  cancellationReason: string | null;
  createdAt: Date;
  updatedAt: Date;
  customer?: {
    id: string;
    fullName: string;
    phone: string;
    email: string | null;
  } | null;
  trip?: {
    id: string;
    tripKind: TripKind;
    status: TripStatus;
    routeId: string | null;
    driverId?: string | null;
    vehicleId?: string | null;
    originNameAr: string;
    originLat: number;
    originLng: number;
    destinationNameAr: string;
    destinationLat: number;
    destinationLng: number;
    scheduledDepartureAt: Date;
    scheduledArrivalAt: Date | null;
    totalSeatCapacity: number;
    bookedSeatsCount: number;
    route?: TripRouteSummaryDto | null;
  } | null;
  pickupStop?: BookingStopSummaryDto | null;
  dropoffStop?: BookingStopSummaryDto | null;
  seatAllocations?: Array<{
    id: string;
    seatNumber: number;
    isActive: boolean;
    releasedAt: Date | null;
  }>;
  vehicleAllocation?: {
    id: string;
    reservedFrom: Date;
    reservedTo: Date;
    isActive: boolean;
    releasedAt: Date | null;
  } | null;
  statusHistory?: Array<{
    id: string;
    fromStatus: BookingStatus | null;
    toStatus: BookingStatus;
    actorRole: UserRole | null;
    reason: string | null;
    createdAt: Date;
    changedByUserId?: string | null;
  }>;
}

export interface PricingRuleRowForDto {
  id: string;
  nameAr: string;
  nameEn: string | null;
  tripKind: TripKind;
  routeId: string | null;
  vehicleType: string | null;
  baseFare: Prisma.Decimal | string | number;
  perKmRate: Prisma.Decimal | string | number;
  minimumFare: Prisma.Decimal | string | number;
  fullVehicleMultiplier: Prisma.Decimal | string | number;
  peakMultiplier: Prisma.Decimal | string | number;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

function toIso(date: Date | string): string {
  return date instanceof Date ? date.toISOString() : String(date);
}

function toIsoOrNull(date: Date | string | null | undefined): string | null {
  if (!date) return null;
  return date instanceof Date ? date.toISOString() : String(date);
}

function serializeDecimalPlaces(
  value: Prisma.Decimal | string | number,
  decimalPlaces: number,
): string {
  const numStr =
    typeof value === 'object' && value !== null && 'toFixed' in value
      ? (value as { toFixed: (dp: number) => string }).toFixed(decimalPlaces)
      : Number(value).toFixed(decimalPlaces);
  return numStr;
}

function mapCustomerTripDto(trip: BookingRowForDto['trip']): CustomerBookingTripDto | null {
  if (!trip) return null;
  return {
    id: trip.id,
    tripKind: trip.tripKind,
    status: trip.status,
    routeId: trip.routeId ?? null,
    originNameAr: trip.originNameAr,
    originLat: trip.originLat,
    originLng: trip.originLng,
    destinationNameAr: trip.destinationNameAr,
    destinationLat: trip.destinationLat,
    destinationLng: trip.destinationLng,
    scheduledDepartureAt: toIso(trip.scheduledDepartureAt),
    scheduledArrivalAt: toIsoOrNull(trip.scheduledArrivalAt),
    totalSeatCapacity: trip.totalSeatCapacity,
    bookedSeatsCount: trip.bookedSeatsCount,
    availableSeats: Math.max(0, trip.totalSeatCapacity - trip.bookedSeatsCount),
    route: trip.route ?? null,
  };
}

export function extractBookingSeatNumbers(
  seatAllocations: ReadonlyArray<{ seatNumber: number; isActive: boolean }> | undefined,
  status: BookingStatus,
): number[] {
  return (seatAllocations ?? [])
    .filter((s) => s.isActive || status === 'CANCELLED' || status === 'EXPIRED')
    .map((s) => s.seatNumber)
    .sort((a, b) => a - b);
}

export function toCustomerBookingSummaryDto(row: BookingRowForDto): CustomerBookingSummaryDto {
  const seatNumbers = extractBookingSeatNumbers(row.seatAllocations, row.status);

  return {
    id: row.id,
    bookingCode: row.bookingCode,
    customerId: row.customerId,
    tripId: row.tripId,
    tripRequestId: row.tripRequestId ?? null,
    bookingType: row.bookingType,
    status: row.status,
    paymentMethod: row.paymentMethod,
    paymentStatus: row.paymentStatus,
    seatCount: row.seatCount,
    unitPrice: serializeDecimalMoney(row.unitPrice),
    totalAmount: serializeDecimalMoney(row.totalAmount),
    currency: row.currency,
    pickupStopId: row.pickupStopId ?? null,
    dropoffStopId: row.dropoffStopId ?? null,
    pickupAddress: row.pickupAddress ?? null,
    dropoffAddress: row.dropoffAddress ?? null,
    notes: row.notes ?? null,
    holdExpiresAt: toIsoOrNull(row.holdExpiresAt),
    confirmedAt: toIsoOrNull(row.confirmedAt),
    cancelledAt: toIsoOrNull(row.cancelledAt),
    cancellationReason: row.cancellationReason ?? null,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
    seatNumbers,
    trip: mapCustomerTripDto(row.trip),
  };
}

export function toCustomerBookingDetailDto(
  row: BookingRowForDto,
  cancellationQuote: CancellationQuoteDto | null = null,
): CustomerBookingDetailDto {
  const summary = toCustomerBookingSummaryDto(row);
  return {
    ...summary,
    pickupStop: row.pickupStop ?? null,
    dropoffStop: row.dropoffStop ?? null,
    vehicleAllocation: row.vehicleAllocation
      ? {
          id: row.vehicleAllocation.id,
          reservedFrom: toIso(row.vehicleAllocation.reservedFrom),
          reservedTo: toIso(row.vehicleAllocation.reservedTo),
          isActive: row.vehicleAllocation.isActive,
          releasedAt: toIsoOrNull(row.vehicleAllocation.releasedAt),
        }
      : null,
    statusHistory: (row.statusHistory ?? []).map((h) => ({
      id: h.id,
      fromStatus: h.fromStatus ?? null,
      toStatus: h.toStatus,
      actorRole: h.actorRole ?? null,
      reason: h.reason ?? null,
      createdAt: toIso(h.createdAt),
    })),
    cancellationQuote,
  };
}

export function toAdminBookingDetailDto(
  row: BookingRowForDto,
  cancellationQuote: CancellationQuoteDto | null = null,
): AdminBookingDetailDto {
  const detail = toCustomerBookingDetailDto(row, cancellationQuote);
  return {
    ...detail,
    cancelledByUserId: row.cancelledByUserId ?? null,
    customer: row.customer
      ? {
          id: row.customer.id,
          fullName: row.customer.fullName,
          phone: row.customer.phone,
          email: row.customer.email ?? null,
        }
      : null,
    trip:
      detail.trip && row.trip
        ? {
            ...detail.trip,
            driverId: row.trip.driverId ?? null,
            vehicleId: row.trip.vehicleId ?? null,
          }
        : null,
    statusHistory: (row.statusHistory ?? []).map((h) => ({
      id: h.id,
      fromStatus: h.fromStatus ?? null,
      toStatus: h.toStatus,
      actorRole: h.actorRole ?? null,
      reason: h.reason ?? null,
      createdAt: toIso(h.createdAt),
      changedByUserId: h.changedByUserId ?? null,
    })),
  };
}

export function toPricingRuleDto(row: PricingRuleRowForDto): PricingRuleDto {
  return {
    id: row.id,
    nameAr: row.nameAr,
    nameEn: row.nameEn ?? null,
    tripKind: row.tripKind,
    routeId: row.routeId ?? null,
    vehicleType: row.vehicleType ?? null,
    baseFare: serializeDecimalMoney(row.baseFare),
    perKmRate: serializeDecimalMoney(row.perKmRate),
    minimumFare: serializeDecimalMoney(row.minimumFare),
    fullVehicleMultiplier: serializeDecimalPlaces(row.fullVehicleMultiplier, 4),
    peakMultiplier: serializeDecimalPlaces(row.peakMultiplier, 2),
    effectiveFrom: toIso(row.effectiveFrom),
    effectiveTo: toIsoOrNull(row.effectiveTo),
    isActive: row.isActive,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}
