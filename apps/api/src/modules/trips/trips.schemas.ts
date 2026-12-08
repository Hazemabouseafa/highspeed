import type { Prisma, TripKind, TripStatus } from '@prisma/client';
import { TRIP_KINDS, TRIP_STATUSES } from '@smart-fleet/shared/enums';
import { z } from 'zod';
import {
  moneyStringSchema,
  serializeDecimalMoney,
} from '../routes/routes.schemas';
import {
  SAFE_DRIVER_SUMMARY_USER_SELECT,
  SAFE_VEHICLE_SELECT,
} from '../vehicles/vehicles.schemas';

const CAIRO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const HH_MM_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const CAIRO_PARTS_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Africa/Cairo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

export function parseCairoCalendarDate(dateStr: string): {
  year: number;
  month: number;
  day: number;
} {
  const match = CAIRO_DATE_PATTERN.exec(dateStr);
  if (!match) {
    throw new RangeError(`Invalid Cairo date format: "${dateStr}"`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new RangeError(`Invalid calendar date: "${dateStr}"`);
  }
  return { year, month, day };
}

export function addCairoDays(dateStr: string, offsetDays: number): string {
  const { year, month, day } = parseCairoCalendarDate(dateStr);
  const shifted = new Date(Date.UTC(year, month - 1, day + offsetDays));
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Returns Cairo weekday index (0 = Sunday .. 6 = Saturday) for a calendar date `YYYY-MM-DD`.
 */
export function getCairoWeekday(dateStr: string): number {
  const { year, month, day } = parseCairoCalendarDate(dateStr);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

function getCairoOffsetMs(utcMs: number): number {
  const parts = CAIRO_PARTS_FORMATTER.formatToParts(new Date(utcMs));
  const lookup: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      lookup[part.type] = Number(part.value);
    }
  }
  const cairoAsUtcMs = Date.UTC(
    lookup.year ?? 0,
    (lookup.month ?? 1) - 1,
    lookup.day ?? 1,
    lookup.hour ?? 0,
    lookup.minute ?? 0,
    lookup.second ?? 0,
    0,
  );
  return cairoAsUtcMs - utcMs;
}

/**
 * Converts a Cairo local calendar date (`YYYY-MM-DD`) and time (`HH:mm`) into a UTC `Date`
 * using `Intl` `Africa/Cairo` tzdata so Egypt DST transitions (EET UTC+2 / EEST UTC+3) are exact.
 */
export function cairoLocalToUtc(dateStr: string, timeStr: string): Date {
  const { year, month, day } = parseCairoCalendarDate(dateStr);
  const timeMatch = HH_MM_PATTERN.exec(timeStr);
  if (!timeMatch) {
    throw new RangeError(`Invalid HH:mm departure time: "${timeStr}"`);
  }
  const [hourStr = '0', minStr = '0'] = timeStr.split(':');
  const hour = Number(hourStr);
  const minute = Number(minStr);

  const targetUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const pass1UtcMs = targetUtcMs - getCairoOffsetMs(targetUtcMs);
  const pass2UtcMs = targetUtcMs - getCairoOffsetMs(pass1UtcMs);
  return new Date(pass2UtcMs);
}

/**
 * Returns the UTC `[startUtc, endUtc)` bounds for a Cairo local calendar day `YYYY-MM-DD`.
 */
export function getCairoDayBounds(dateStr: string): { startUtc: Date; endUtc: Date } {
  const startUtc = cairoLocalToUtc(dateStr, '00:00');
  const endUtc = cairoLocalToUtc(addCairoDays(dateStr, 1), '00:00');
  return { startUtc, endUtc };
}

export const tripIdParamSchema = z.string().uuid('معرف الرحلة غير صالح');

export const cairoDateStringSchema = z
  .string()
  .trim()
  .refine(
    (val) => {
      try {
        parseCairoCalendarDate(val);
        return true;
      } catch {
        return false;
      }
    },
    { message: 'التاريخ يجب أن يكون بصيغة YYYY-MM-DD صالحة' },
  );

function parseDateBoundary(value: string, boundary: 'from' | 'to'): Date | null {
  const trimmed = value.trim();
  if (CAIRO_DATE_PATTERN.test(trimmed)) {
    try {
      const bounds = getCairoDayBounds(trimmed);
      return boundary === 'from'
        ? bounds.startUtc
        : new Date(bounds.endUtc.getTime() - 1);
    } catch {
      return null;
    }
  }
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

const dateOrIsoQuerySchema = z
  .string()
  .trim()
  .min(1)
  .refine((val) => parseDateBoundary(val, 'from') !== null, {
    message: 'صيغة التاريخ غير صالحة (استخدم YYYY-MM-DD أو ISO-8601)',
  });

export const generateTripsBodySchema = z.object({
  fromDate: cairoDateStringSchema,
  days: z
    .number()
    .int('عدد الأيام يجب أن يكون عدداً صحيحاً')
    .min(1, 'عدد الأيام يجب أن يكون 1 على الأقل')
    .max(31, 'عدد الأيام يجب ألا يتجاوز 31'),
});

export type GenerateTripsBodyInput = z.infer<typeof generateTripsBodySchema>;

export const listAdminTripsQuerySchema = z
  .object({
    status: z.enum(TRIP_STATUSES).optional(),
    tripKind: z.enum(TRIP_KINDS).optional(),
    routeId: z.string().uuid().optional(),
    driverId: z.string().uuid().optional(),
    vehicleId: z.string().uuid().optional(),
    from: dateOrIsoQuerySchema.optional(),
    to: dateOrIsoQuerySchema.optional(),
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .superRefine((query, ctx) => {
    if (query.from && query.to) {
      const fromDate = parseDateBoundary(query.from, 'from');
      const toDate = parseDateBoundary(query.to, 'to');
      if (fromDate && toDate && fromDate.getTime() > toDate.getTime()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['from'],
          message: 'تاريخ البداية يجب أن يسبق تاريخ النهاية',
        });
      }
    }
  });

export type ListAdminTripsQuery = z.infer<typeof listAdminTripsQuerySchema>;

export function resolveTripDateFilterRange(from?: string, to?: string): {
  gte?: Date;
  lte?: Date;
} | undefined {
  const gte = from ? parseDateBoundary(from, 'from') ?? undefined : undefined;
  const lte = to ? parseDateBoundary(to, 'to') ?? undefined : undefined;
  if (!gte && !lte) return undefined;
  return {
    ...(gte ? { gte } : {}),
    ...(lte ? { lte } : {}),
  };
}

export const updateTripSchema = z
  .object({
    vehicleId: z.string().uuid('معرف المركبة غير صالح').nullable().optional(),
    driverId: z.string().uuid('معرف السائق غير صالح').nullable().optional(),
    seatPrice: moneyStringSchema.optional(),
    fullVehiclePrice: moneyStringSchema.optional(),
    totalSeatCapacity: z
      .number()
      .int('سعة المقاعد يجب أن تكون عدداً صحيحاً')
      .min(1, 'سعة المقاعد يجب أن تكون 1 على الأقل')
      .max(100, 'سعة المقاعد يجب ألا تتجاوز 100')
      .optional(),
    allowSeatBooking: z.boolean().optional(),
    allowFullVehicleBooking: z.boolean().optional(),
    reason: z.string().trim().max(500).optional(),
  })
  .refine(
    ({ reason: _reason, ...updatable }) =>
      Object.values(updatable).some((entry) => entry !== undefined),
    {
      message: 'يجب توفير حقل واحد على الأقل للتحديث',
    },
  );

export type UpdateTripInput = z.infer<typeof updateTripSchema>;

export const adminTransitionTripStatusSchema = z
  .object({
    status: z.enum(TRIP_STATUSES),
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.status === 'CANCELLED' && (!data.reason || data.reason.trim().length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['reason'],
        message: 'سبب الإلغاء مطلوب عند إلغاء الرحلة',
      });
    }
  });

export type AdminTransitionTripStatusInput = z.infer<typeof adminTransitionTripStatusSchema>;

export const listDriverTripsQuerySchema = z
  .object({
    status: z.enum(TRIP_STATUSES).optional(),
    from: dateOrIsoQuerySchema.optional(),
    to: dateOrIsoQuerySchema.optional(),
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .superRefine((query, ctx) => {
    if (query.from && query.to) {
      const fromDate = parseDateBoundary(query.from, 'from');
      const toDate = parseDateBoundary(query.to, 'to');
      if (fromDate && toDate && fromDate.getTime() > toDate.getTime()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['from'],
          message: 'تاريخ البداية يجب أن يسبق تاريخ النهاية',
        });
      }
    }
  });

export type ListDriverTripsQuery = z.infer<typeof listDriverTripsQuerySchema>;

export const DRIVER_ALLOWED_TARGET_STATUSES = ['READY', 'IN_PROGRESS', 'COMPLETED'] as const;

export const driverTransitionTripStatusSchema = z
  .object({
    status: z.enum(DRIVER_ALLOWED_TARGET_STATUSES),
  })
  .strict();

export type DriverTransitionTripStatusInput = z.infer<typeof driverTransitionTripStatusSchema>;

export const searchPublicTripsQuerySchema = z.object({
  routeId: z.string().uuid('معرف المسار غير صالح').optional(),
  date: cairoDateStringSchema.optional(),
  seats: z.coerce.number().int().min(1).max(100).default(1),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type SearchPublicTripsQuery = z.infer<typeof searchPublicTripsQuerySchema>;

export const SAFE_TRIP_SCALAR_SELECT = {
  id: true,
  tripKind: true,
  status: true,
  routeId: true,
  vehicleId: true,
  driverId: true,
  originNameAr: true,
  originLat: true,
  originLng: true,
  destinationNameAr: true,
  destinationLat: true,
  destinationLng: true,
  scheduledDepartureAt: true,
  scheduledArrivalAt: true,
  actualDepartureAt: true,
  actualArrivalAt: true,
  totalSeatCapacity: true,
  bookedSeatsCount: true,
  seatPrice: true,
  fullVehiclePrice: true,
  allowSeatBooking: true,
  allowFullVehicleBooking: true,
  cancellationReason: true,
  createdAt: true,
  updatedAt: true,
} as const;

export const SAFE_TRIP_ROUTE_SUMMARY_SELECT = {
  id: true,
  code: true,
  nameAr: true,
  nameEn: true,
  estimatedDurationMinutes: true,
} as const;

export const ADMIN_TRIP_SELECT = {
  ...SAFE_TRIP_SCALAR_SELECT,
  route: {
    select: SAFE_TRIP_ROUTE_SUMMARY_SELECT,
  },
  vehicle: {
    select: SAFE_VEHICLE_SELECT,
  },
  driver: {
    select: {
      id: true,
      userId: true,
      licenseNumber: true,
      status: true,
      user: {
        select: SAFE_DRIVER_SUMMARY_USER_SELECT,
      },
    },
  },
} as const;

export const PUBLIC_TRIP_SELECT = {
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
  seatPrice: true,
  fullVehiclePrice: true,
  allowSeatBooking: true,
  allowFullVehicleBooking: true,
  route: {
    select: SAFE_TRIP_ROUTE_SUMMARY_SELECT,
  },
} as const;

export interface TripRouteSummaryDto {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string | null;
  estimatedDurationMinutes: number | null;
}

export interface AdminTripDto {
  id: string;
  tripKind: TripKind;
  status: TripStatus;
  routeId: string | null;
  vehicleId: string | null;
  driverId: string | null;
  originNameAr: string;
  originLat: number;
  originLng: number;
  destinationNameAr: string;
  destinationLat: number;
  destinationLng: number;
  scheduledDepartureAt: Date;
  scheduledArrivalAt: Date | null;
  actualDepartureAt: Date | null;
  actualArrivalAt: Date | null;
  totalSeatCapacity: number;
  bookedSeatsCount: number;
  availableSeats: number;
  seatPrice: string;
  fullVehiclePrice: string;
  allowSeatBooking: boolean;
  allowFullVehicleBooking: boolean;
  cancellationReason: string | null;
  createdAt: Date;
  updatedAt: Date;
  route: TripRouteSummaryDto | null;
  vehicle: Record<string, unknown> | null;
  driver: Record<string, unknown> | null;
}

export interface DriverTripDto {
  id: string;
  tripKind: TripKind;
  status: TripStatus;
  routeId: string | null;
  vehicleId: string | null;
  driverId: string | null;
  originNameAr: string;
  originLat: number;
  originLng: number;
  destinationNameAr: string;
  destinationLat: number;
  destinationLng: number;
  scheduledDepartureAt: Date;
  scheduledArrivalAt: Date | null;
  actualDepartureAt: Date | null;
  actualArrivalAt: Date | null;
  totalSeatCapacity: number;
  bookedSeatsCount: number;
  availableSeats: number;
  seatPrice: string;
  fullVehiclePrice: string;
  allowSeatBooking: boolean;
  allowFullVehicleBooking: boolean;
  cancellationReason: string | null;
  route: TripRouteSummaryDto | null;
  vehicle: Record<string, unknown> | null;
}

export interface PublicTripDto {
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
  scheduledDepartureAt: Date;
  scheduledArrivalAt: Date | null;
  totalSeatCapacity: number;
  availableSeats: number;
  seatPrice: string;
  fullVehiclePrice: string;
  allowSeatBooking: boolean;
  allowFullVehicleBooking: boolean;
  route: TripRouteSummaryDto | null;
}

export interface PaginatedAdminTripsResponse {
  items: AdminTripDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface PaginatedDriverTripsResponse {
  items: DriverTripDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface PaginatedPublicTripsResponse {
  items: PublicTripDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface TripRowForDto {
  id: string;
  tripKind: TripKind;
  status: TripStatus;
  routeId: string | null;
  vehicleId?: string | null;
  driverId?: string | null;
  originNameAr: string;
  originLat: number;
  originLng: number;
  destinationNameAr: string;
  destinationLat: number;
  destinationLng: number;
  scheduledDepartureAt: Date;
  scheduledArrivalAt: Date | null;
  actualDepartureAt?: Date | null;
  actualArrivalAt?: Date | null;
  totalSeatCapacity: number;
  bookedSeatsCount: number;
  seatPrice: Prisma.Decimal | string | number;
  fullVehiclePrice: Prisma.Decimal | string | number;
  allowSeatBooking: boolean;
  allowFullVehicleBooking: boolean;
  cancellationReason?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
  route?: TripRouteSummaryDto | null;
  vehicle?: Record<string, unknown> | null;
  driver?: Record<string, unknown> | null;
}

export function toAdminTripDto(row: TripRowForDto): AdminTripDto {
  return {
    id: row.id,
    tripKind: row.tripKind,
    status: row.status,
    routeId: row.routeId ?? null,
    vehicleId: row.vehicleId ?? null,
    driverId: row.driverId ?? null,
    originNameAr: row.originNameAr,
    originLat: row.originLat,
    originLng: row.originLng,
    destinationNameAr: row.destinationNameAr,
    destinationLat: row.destinationLat,
    destinationLng: row.destinationLng,
    scheduledDepartureAt: row.scheduledDepartureAt,
    scheduledArrivalAt: row.scheduledArrivalAt ?? null,
    actualDepartureAt: row.actualDepartureAt ?? null,
    actualArrivalAt: row.actualArrivalAt ?? null,
    totalSeatCapacity: row.totalSeatCapacity,
    bookedSeatsCount: row.bookedSeatsCount,
    availableSeats: Math.max(0, row.totalSeatCapacity - row.bookedSeatsCount),
    seatPrice: serializeDecimalMoney(row.seatPrice),
    fullVehiclePrice: serializeDecimalMoney(row.fullVehiclePrice),
    allowSeatBooking: row.allowSeatBooking,
    allowFullVehicleBooking: row.allowFullVehicleBooking,
    cancellationReason: row.cancellationReason ?? null,
    createdAt: row.createdAt ?? new Date(0),
    updatedAt: row.updatedAt ?? new Date(0),
    route: row.route ?? null,
    vehicle: row.vehicle ?? null,
    driver: row.driver ?? null,
  };
}

export function toDriverTripDto(row: TripRowForDto): DriverTripDto {
  return {
    id: row.id,
    tripKind: row.tripKind,
    status: row.status,
    routeId: row.routeId ?? null,
    vehicleId: row.vehicleId ?? null,
    driverId: row.driverId ?? null,
    originNameAr: row.originNameAr,
    originLat: row.originLat,
    originLng: row.originLng,
    destinationNameAr: row.destinationNameAr,
    destinationLat: row.destinationLat,
    destinationLng: row.destinationLng,
    scheduledDepartureAt: row.scheduledDepartureAt,
    scheduledArrivalAt: row.scheduledArrivalAt ?? null,
    actualDepartureAt: row.actualDepartureAt ?? null,
    actualArrivalAt: row.actualArrivalAt ?? null,
    totalSeatCapacity: row.totalSeatCapacity,
    bookedSeatsCount: row.bookedSeatsCount,
    availableSeats: Math.max(0, row.totalSeatCapacity - row.bookedSeatsCount),
    seatPrice: serializeDecimalMoney(row.seatPrice),
    fullVehiclePrice: serializeDecimalMoney(row.fullVehiclePrice),
    allowSeatBooking: row.allowSeatBooking,
    allowFullVehicleBooking: row.allowFullVehicleBooking,
    cancellationReason: row.cancellationReason ?? null,
    route: row.route ?? null,
    vehicle: row.vehicle ?? null,
  };
}

export function toPublicTripDto(row: TripRowForDto): PublicTripDto {
  return {
    id: row.id,
    tripKind: row.tripKind,
    status: row.status,
    routeId: row.routeId ?? null,
    originNameAr: row.originNameAr,
    originLat: row.originLat,
    originLng: row.originLng,
    destinationNameAr: row.destinationNameAr,
    destinationLat: row.destinationLat,
    destinationLng: row.destinationLng,
    scheduledDepartureAt: row.scheduledDepartureAt,
    scheduledArrivalAt: row.scheduledArrivalAt ?? null,
    totalSeatCapacity: row.totalSeatCapacity,
    availableSeats: Math.max(0, row.totalSeatCapacity - row.bookedSeatsCount),
    seatPrice: serializeDecimalMoney(row.seatPrice),
    fullVehiclePrice: serializeDecimalMoney(row.fullVehiclePrice),
    allowSeatBooking: row.allowSeatBooking,
    allowFullVehicleBooking: row.allowFullVehicleBooking,
    route: row.route ?? null,
  };
}
