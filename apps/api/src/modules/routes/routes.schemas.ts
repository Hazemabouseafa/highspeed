import type { Prisma } from '@prisma/client';
import { formatPiastersToDecimal, parseDecimalToPiasters } from '@smart-fleet/shared/utils';
import { z } from 'zod';

const STRICT_MONEY_STRING_PATTERN = /^\d+(?:\.\d{1,2})?$/;
const HH_MM_24H_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export const routeIdParamSchema = z.string().uuid('معرف المسار غير صالح');

export const moneyStringSchema = z
  .string({ message: 'المبلغ المالي يجب أن يكون نصاً عشرياً' })
  .trim()
  .refine((val) => STRICT_MONEY_STRING_PATTERN.test(val), {
    message: 'صيغة المبلغ غير صالحة (يجب أن يكون رقماً غير سالب بحد أقصى خانتين عشريتين)',
  })
  .transform((val, ctx) => {
    const [wholePart = ''] = val.split('.');
    if (wholePart.length > 10) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'المبلغ يتجاوز الحد الأقصى المسموح به (DECIMAL(12,2))',
      });
      return z.NEVER;
    }
    try {
      const piasters = parseDecimalToPiasters(val);
      if (piasters < 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'المبلغ المالي يجب أن يكون أكبر من أو يساوي صفر',
        });
        return z.NEVER;
      }
      return formatPiastersToDecimal(piasters);
    } catch {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'قيمة مالية غير صالحة',
      });
      return z.NEVER;
    }
  });

export const latitudeSchema = z
  .number({ message: 'خط العرض يجب أن يكون رقماً' })
  .finite()
  .min(-90, 'خط العرض يجب أن يكون بين -90 و 90')
  .max(90, 'خط العرض يجب أن يكون بين -90 و 90');

export const longitudeSchema = z
  .number({ message: 'خط الطول يجب أن يكون رقماً' })
  .finite()
  .min(-180, 'خط الطول يجب أن يكون بين -180 و 180')
  .max(180, 'خط الطول يجب أن يكون بين -180 و 180');

export const scheduleDaysSchema = z
  .array(
    z
      .number()
      .int('يوم الجدول يجب أن يكون عدداً صحيحاً')
      .min(0, 'يوم الجدول يجب أن يكون بين 0 و 6')
      .max(6, 'يوم الجدول يجب أن يكون بين 0 و 6'),
  )
  .refine((days) => new Set(days).size === days.length, {
    message: 'لا يمكن تكرار أيام الجدول',
  });

export const departureTimeSchema = z
  .string()
  .trim()
  .regex(HH_MM_24H_PATTERN, 'وقت المغادرة يجب أن يكون بصيغة HH:mm بنظام 24 ساعة');

export const departureTimesSchema = z
  .array(departureTimeSchema)
  .refine((times) => new Set(times).size === times.length, {
    message: 'لا يمكن تكرار أوقات المغادرة',
  });

export const routeStopInputSchema = z.object({
  stopOrder: z.number().int('ترتيب المحطة يجب أن يكون عدداً صحيحاً').min(1).max(1000),
  nameAr: z.string().trim().min(1, 'اسم المحطة بالعربية مطلوب').max(160),
  nameEn: z.string().trim().min(1).max(160).nullable().optional(),
  latitude: latitudeSchema,
  longitude: longitudeSchema,
  estimatedOffsetMinutes: z
    .number()
    .int('الزمن التقديري يجب أن يكون عدداً صحيحاً')
    .min(0, 'الزمن التقديري يجب أن يكون 0 أو أكثر')
    .max(10_080)
    .default(0),
  pickupAllowed: z.boolean().default(true),
  dropoffAllowed: z.boolean().default(true),
});

export type RouteStopInput = z.infer<typeof routeStopInputSchema>;

function validateAndSortOrderedStops(
  stops: RouteStopInput[],
  ctx: z.RefinementCtx,
  pathPrefix: (string | number)[],
): RouteStopInput[] {
  const seenOrders = new Set<number>();
  for (let i = 0; i < stops.length; i += 1) {
    const order = stops[i]!.stopOrder;
    if (seenOrders.has(order)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [...pathPrefix, i, 'stopOrder'],
        message: 'لا يمكن تكرار رقم ترتيب المحطة stopOrder',
      });
      return z.NEVER;
    }
    seenOrders.add(order);
  }

  const sorted = [...stops].sort((a, b) => a.stopOrder - b.stopOrder);
  for (let i = 0; i < sorted.length; i += 1) {
    const expectedOrder = i + 1;
    if (sorted[i]!.stopOrder !== expectedOrder) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: pathPrefix,
        message: `ترتيب المحطات stopOrder يجب أن يكون متسلسلاً من 1 إلى ${sorted.length}`,
      });
      return z.NEVER;
    }
    if (i > 0 && sorted[i]!.estimatedOffsetMinutes < sorted[i - 1]!.estimatedOffsetMinutes) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [...pathPrefix, i, 'estimatedOffsetMinutes'],
        message: 'الزمن التقديري للمحطات يجب أن يكون غير متناقص',
      });
      return z.NEVER;
    }
  }

  return sorted;
}

export const createRouteSchema = z
  .object({
    code: z.string().trim().min(2, 'كود المسار مطلوب').max(40),
    nameAr: z.string().trim().min(2, 'اسم المسار بالعربية مطلوب').max(160),
    nameEn: z.string().trim().min(1).max(160).nullable().optional(),
    originNameAr: z.string().trim().min(2, 'اسم نقطة البداية مطلوب').max(160),
    originLat: latitudeSchema,
    originLng: longitudeSchema,
    destinationNameAr: z.string().trim().min(2, 'اسم نقطة النهاية مطلوب').max(160),
    destinationLat: latitudeSchema,
    destinationLng: longitudeSchema,
    encodedPolyline: z.string().trim().min(1).max(20_000).nullable().optional(),
    estimatedDistanceMeters: z.number().int().min(0).max(5_000_000).nullable().optional(),
    estimatedDurationMinutes: z.number().int().min(1).max(10_080).nullable().optional(),
    seatPrice: moneyStringSchema,
    fullVehiclePrice: moneyStringSchema,
    defaultSeatCapacity: z
      .number()
      .int('سعة المقاعد يجب أن تكون عدداً صحيحاً')
      .min(1, 'سعة المقاعد يجب أن تكون 1 على الأقل')
      .max(100, 'سعة المقاعد يجب ألا تتجاوز 100'),
    scheduleDays: scheduleDaysSchema,
    departureTimes: departureTimesSchema,
    defaultVehicleId: z.string().uuid('معرف المركبة الافتراضية غير صالح').nullable().optional(),
    defaultDriverId: z.string().uuid('معرف السائق الافتراضي غير صالح').nullable().optional(),
    isActive: z.boolean().default(true),
    stops: z.array(routeStopInputSchema).max(200).optional(),
  })
  .transform((data, ctx) => {
    if (!data.stops) {
      return data;
    }
    const sortedStops = validateAndSortOrderedStops(data.stops, ctx, ['stops']);
    if (sortedStops === (z.NEVER as unknown)) {
      return z.NEVER;
    }
    return {
      ...data,
      stops: sortedStops,
    };
  });

export type CreateRouteInput = z.infer<typeof createRouteSchema>;

export const updateRouteSchema = z
  .object({
    code: z.string().trim().min(2).max(40).optional(),
    nameAr: z.string().trim().min(2).max(160).optional(),
    nameEn: z.string().trim().min(1).max(160).nullable().optional(),
    originNameAr: z.string().trim().min(2).max(160).optional(),
    originLat: latitudeSchema.optional(),
    originLng: longitudeSchema.optional(),
    destinationNameAr: z.string().trim().min(2).max(160).optional(),
    destinationLat: latitudeSchema.optional(),
    destinationLng: longitudeSchema.optional(),
    encodedPolyline: z.string().trim().min(1).max(20_000).nullable().optional(),
    estimatedDistanceMeters: z.number().int().min(0).max(5_000_000).nullable().optional(),
    estimatedDurationMinutes: z.number().int().min(1).max(10_080).nullable().optional(),
    seatPrice: moneyStringSchema.optional(),
    fullVehiclePrice: moneyStringSchema.optional(),
    defaultSeatCapacity: z.number().int().min(1).max(100).optional(),
    scheduleDays: scheduleDaysSchema.optional(),
    departureTimes: departureTimesSchema.optional(),
    defaultVehicleId: z.string().uuid('معرف المركبة الافتراضية غير صالح').nullable().optional(),
    defaultDriverId: z.string().uuid('معرف السائق الافتراضي غير صالح').nullable().optional(),
    isActive: z.boolean().optional(),
    archive: z.boolean().optional(),
    reason: z.string().trim().max(500).optional(),
  })
  .refine(
    ({ reason: _reason, ...updatable }) =>
      Object.values(updatable).some((entry) => entry !== undefined),
    {
      message: 'يجب توفير حقل واحد على الأقل للتحديث',
    },
  );

export type UpdateRouteInput = z.infer<typeof updateRouteSchema>;

export const archiveRouteSchema = z.preprocess(
  (val) => (val === undefined || val === null ? {} : val),
  z.object({
    reason: z.string().trim().max(500).optional(),
  }),
);

export type ArchiveRouteInput = z.infer<typeof archiveRouteSchema>;

export const replaceRouteStopsSchema = z
  .object({
    stops: z.array(routeStopInputSchema).max(200),
  })
  .transform((data, ctx) => {
    const sortedStops = validateAndSortOrderedStops(data.stops, ctx, ['stops']);
    if (sortedStops === (z.NEVER as unknown)) {
      return z.NEVER;
    }
    return {
      stops: sortedStops,
    };
  });

export type ReplaceRouteStopsInput = z.infer<typeof replaceRouteStopsSchema>;

const booleanQuerySchema = z.preprocess(
  (val) => (val === 'true' ? true : val === 'false' ? false : val),
  z.boolean().optional(),
);

export const listAdminRoutesQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  isActive: booleanQuerySchema,
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type ListAdminRoutesQuery = z.infer<typeof listAdminRoutesQuerySchema>;

export const listPublicRoutesQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type ListPublicRoutesQuery = z.infer<typeof listPublicRoutesQuerySchema>;

export const SAFE_ROUTE_STOP_SELECT = {
  id: true,
  routeId: true,
  stopOrder: true,
  nameAr: true,
  nameEn: true,
  latitude: true,
  longitude: true,
  estimatedOffsetMinutes: true,
  pickupAllowed: true,
  dropoffAllowed: true,
  createdAt: true,
  updatedAt: true,
} as const;

export const SAFE_ROUTE_SELECT = {
  id: true,
  code: true,
  nameAr: true,
  nameEn: true,
  originNameAr: true,
  originLat: true,
  originLng: true,
  destinationNameAr: true,
  destinationLat: true,
  destinationLng: true,
  encodedPolyline: true,
  estimatedDistanceMeters: true,
  estimatedDurationMinutes: true,
  seatPrice: true,
  fullVehiclePrice: true,
  defaultSeatCapacity: true,
  scheduleDays: true,
  departureTimes: true,
  defaultVehicleId: true,
  defaultDriverId: true,
  isActive: true,
  archivedAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

export const ROUTE_STOPS_ORDERED_SELECT = {
  stops: {
    select: SAFE_ROUTE_STOP_SELECT,
    orderBy: { stopOrder: 'asc' as const },
  },
} as const;

export interface RouteStopDto {
  id: string;
  routeId: string;
  stopOrder: number;
  nameAr: string;
  nameEn: string | null;
  latitude: number;
  longitude: number;
  estimatedOffsetMinutes: number;
  pickupAllowed: boolean;
  dropoffAllowed: boolean;
}

export interface AdminRouteDto {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string | null;
  originNameAr: string;
  originLat: number;
  originLng: number;
  destinationNameAr: string;
  destinationLat: number;
  destinationLng: number;
  encodedPolyline: string | null;
  estimatedDistanceMeters: number | null;
  estimatedDurationMinutes: number | null;
  seatPrice: string;
  fullVehiclePrice: string;
  defaultSeatCapacity: number;
  scheduleDays: number[];
  departureTimes: string[];
  defaultVehicleId: string | null;
  defaultDriverId: string | null;
  isActive: boolean;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  stops: RouteStopDto[];
}

export interface PublicRouteDto {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string | null;
  originNameAr: string;
  originLat: number;
  originLng: number;
  destinationNameAr: string;
  destinationLat: number;
  destinationLng: number;
  encodedPolyline: string | null;
  estimatedDistanceMeters: number | null;
  estimatedDurationMinutes: number | null;
  seatPrice: string;
  fullVehiclePrice: string;
  defaultSeatCapacity: number;
  scheduleDays: number[];
  departureTimes: string[];
  stops: RouteStopDto[];
}

export interface PaginatedAdminRoutesResponse {
  items: AdminRouteDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface PaginatedPublicRoutesResponse {
  items: PublicRouteDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface RouteStopRowForDto {
  id: string;
  routeId: string;
  stopOrder: number;
  nameAr: string;
  nameEn: string | null;
  latitude: number;
  longitude: number;
  estimatedOffsetMinutes: number;
  pickupAllowed: boolean;
  dropoffAllowed: boolean;
}

export interface RouteRowForDto {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string | null;
  originNameAr: string;
  originLat: number;
  originLng: number;
  destinationNameAr: string;
  destinationLat: number;
  destinationLng: number;
  encodedPolyline: string | null;
  estimatedDistanceMeters: number | null;
  estimatedDurationMinutes: number | null;
  seatPrice: Prisma.Decimal | string | number;
  fullVehiclePrice: Prisma.Decimal | string | number;
  defaultSeatCapacity: number;
  scheduleDays: number[];
  departureTimes: string[];
  defaultVehicleId: string | null;
  defaultDriverId: string | null;
  isActive: boolean;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  stops?: RouteStopRowForDto[];
}

export function serializeDecimalMoney(value: Prisma.Decimal | string | number): string {
  if (typeof value === 'string') {
    return formatPiastersToDecimal(parseDecimalToPiasters(value));
  }
  if (typeof value === 'number') {
    return formatPiastersToDecimal(parseDecimalToPiasters(value));
  }
  const maybeDecimal = value as { toFixed?: (dp?: number) => string } | null | undefined;
  if (maybeDecimal && typeof maybeDecimal.toFixed === 'function') {
    return maybeDecimal.toFixed(2);
  }
  throw new RangeError('Invalid monetary decimal value');
}

function toRouteStopDto(stop: RouteStopRowForDto): RouteStopDto {
  return {
    id: stop.id,
    routeId: stop.routeId,
    stopOrder: stop.stopOrder,
    nameAr: stop.nameAr,
    nameEn: stop.nameEn ?? null,
    latitude: stop.latitude,
    longitude: stop.longitude,
    estimatedOffsetMinutes: stop.estimatedOffsetMinutes,
    pickupAllowed: stop.pickupAllowed,
    dropoffAllowed: stop.dropoffAllowed,
  };
}

export function toAdminRouteDto(row: RouteRowForDto): AdminRouteDto {
  const orderedStops = [...(row.stops ?? [])].sort((a, b) => a.stopOrder - b.stopOrder);
  return {
    id: row.id,
    code: row.code,
    nameAr: row.nameAr,
    nameEn: row.nameEn ?? null,
    originNameAr: row.originNameAr,
    originLat: row.originLat,
    originLng: row.originLng,
    destinationNameAr: row.destinationNameAr,
    destinationLat: row.destinationLat,
    destinationLng: row.destinationLng,
    encodedPolyline: row.encodedPolyline ?? null,
    estimatedDistanceMeters: row.estimatedDistanceMeters ?? null,
    estimatedDurationMinutes: row.estimatedDurationMinutes ?? null,
    seatPrice: serializeDecimalMoney(row.seatPrice),
    fullVehiclePrice: serializeDecimalMoney(row.fullVehiclePrice),
    defaultSeatCapacity: row.defaultSeatCapacity,
    scheduleDays: [...row.scheduleDays],
    departureTimes: [...row.departureTimes],
    defaultVehicleId: row.defaultVehicleId ?? null,
    defaultDriverId: row.defaultDriverId ?? null,
    isActive: row.isActive,
    archivedAt: row.archivedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    stops: orderedStops.map(toRouteStopDto),
  };
}

export function toPublicRouteDto(row: RouteRowForDto): PublicRouteDto {
  const orderedStops = [...(row.stops ?? [])].sort((a, b) => a.stopOrder - b.stopOrder);
  return {
    id: row.id,
    code: row.code,
    nameAr: row.nameAr,
    nameEn: row.nameEn ?? null,
    originNameAr: row.originNameAr,
    originLat: row.originLat,
    originLng: row.originLng,
    destinationNameAr: row.destinationNameAr,
    destinationLat: row.destinationLat,
    destinationLng: row.destinationLng,
    encodedPolyline: row.encodedPolyline ?? null,
    estimatedDistanceMeters: row.estimatedDistanceMeters ?? null,
    estimatedDurationMinutes: row.estimatedDurationMinutes ?? null,
    seatPrice: serializeDecimalMoney(row.seatPrice),
    fullVehiclePrice: serializeDecimalMoney(row.fullVehiclePrice),
    defaultSeatCapacity: row.defaultSeatCapacity,
    scheduleDays: [...row.scheduleDays],
    departureTimes: [...row.departureTimes],
    stops: orderedStops.map(toRouteStopDto),
  };
}
