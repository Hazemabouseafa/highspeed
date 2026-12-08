import { z } from 'zod';
import { PaymentMethod } from '../enums.js';
import { formatPiastersToDecimal, parseDecimalToPiasters } from '../utils/formatting.js';

const EGYPT_PHONE_INPUT_PATTERN = /^(?:\+20|0020|0)(1[0125]\d{8})$/;

function extractEgyptSubscriberNumber(input: string): string | null {
  const compacted = input.replace(/[\s()-]+/g, '');
  const match = EGYPT_PHONE_INPUT_PATTERN.exec(compacted);
  return match?.[1] ?? null;
}

/**
 * Normalizes an Egyptian mobile number (`01[0125]xxxxxxxx` or `+201[0125]xxxxxxxx`)
 * into canonical E.164 format (`+201[0125]xxxxxxxx`).
 */
export function normalizeEgyptPhone(input: string): string {
  const subscriber = extractEgyptSubscriberNumber(input);
  if (!subscriber) {
    throw new RangeError(`Invalid Egyptian mobile number: "${input}"`);
  }
  return `+20${subscriber}`;
}

/**
 * Formats a valid Egyptian mobile number into 11-digit local format (`01[0125]xxxxxxxx`).
 */
export function formatLocalEgyptPhone(input: string): string {
  const subscriber = extractEgyptSubscriberNumber(input);
  if (!subscriber) {
    throw new RangeError(`Invalid Egyptian mobile number: "${input}"`);
  }
  return `0${subscriber}`;
}

export const egyptPhoneSchema = z
  .string()
  .trim()
  .refine((val) => extractEgyptSubscriberNumber(val) !== null, {
    message: 'يرجى إدخال رقم هاتف مصري صحيح يبدأ بـ 010 أو 011 أو 012 أو 015',
  })
  .transform((val) => normalizeEgyptPhone(val));

export const decimalMoneySchema = z
  .union([z.string(), z.number()])
  .transform((val, ctx) => {
    try {
      const piasters = parseDecimalToPiasters(val);
      if (piasters < 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Monetary amount must be non-negative',
        });
        return z.NEVER;
      }
      return formatPiastersToDecimal(piasters);
    } catch {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Invalid non-negative 2-decimal EGP monetary amount',
      });
      return z.NEVER;
    }
  });

export const geoPointSchema = z
  .object({
    latitude: z.number().finite().min(-90).max(90),
    longitude: z.number().finite().min(-180).max(180),
  })
  .refine((pt) => !(pt.latitude === 0 && pt.longitude === 0), {
    message: 'Null Island (0, 0) coordinates are not permitted',
  });

const bookingCommonFields = {
  tripId: z.string().uuid(),
  preferredPaymentMethod: z.enum([PaymentMethod.CASH, PaymentMethod.ONLINE]).optional(),
  pickupStopId: z.string().uuid().optional(),
  dropoffStopId: z.string().uuid().optional(),
  notes: z.string().trim().max(500).optional(),
};

const seatBookingSchema = z.object({
  ...bookingCommonFields,
  bookingType: z.literal('SEAT'),
  seatCount: z.number().int().min(1).max(60),
});

const fullVehicleBookingSchema = z.object({
  ...bookingCommonFields,
  bookingType: z.literal('FULL_VEHICLE'),
  seatCount: z.unknown().optional(),
});

type StripFullVehicleSeatCount<T> = T extends { bookingType: 'FULL_VEHICLE' }
  ? Omit<T, 'seatCount'>
  : T;

function stripSeatCountOnFullVehicle<
  T extends
    | { bookingType: 'SEAT'; seatCount: number }
    | { bookingType: 'FULL_VEHICLE'; seatCount?: unknown },
>(data: T): StripFullVehicleSeatCount<T> {
  if (data.bookingType === 'FULL_VEHICLE') {
    const { seatCount: _ignored, ...rest } = data;
    return rest as StripFullVehicleSeatCount<T>;
  }
  return data as StripFullVehicleSeatCount<T>;
}

export const createBookingSchema = z
  .discriminatedUnion('bookingType', [seatBookingSchema, fullVehicleBookingSchema])
  .transform(stripSeatCountOnFullVehicle);
export type CreateBookingInput = z.infer<typeof createBookingSchema>;

const tripRequestCommonFields = {
  pickup: geoPointSchema,
  pickupAddress: z.string().trim().min(2).max(300),
  destination: geoPointSchema,
  destinationAddress: z.string().trim().min(2).max(300),
  preferredPaymentMethod: z.enum([PaymentMethod.CASH, PaymentMethod.ONLINE]).optional(),
  scheduledAt: z.string().datetime({ offset: true }).optional(),
  notes: z.string().trim().max(500).optional(),
};

const seatTripRequestSchema = z.object({
  ...tripRequestCommonFields,
  bookingType: z.literal('SEAT'),
  seatCount: z.number().int().min(1).max(60),
});

const fullVehicleTripRequestSchema = z.object({
  ...tripRequestCommonFields,
  bookingType: z.literal('FULL_VEHICLE'),
  seatCount: z.unknown().optional(),
});

export const createTripRequestSchema = z
  .discriminatedUnion('bookingType', [seatTripRequestSchema, fullVehicleTripRequestSchema])
  .transform(stripSeatCountOnFullVehicle);
export type CreateTripRequestInput = z.infer<typeof createTripRequestSchema>;

function isValidLogoUrl(value: string): boolean {
  if (value.startsWith('/uploads/')) {
    return value.length > '/uploads/'.length && !value.includes('..');
  }
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function isValidIanaTimezone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

export const systemSettingsUpdateSchema = z.object({
  companyName: z.string().trim().min(2).max(120),
  logoUrl: z
    .string()
    .trim()
    .refine(isValidLogoUrl, { message: 'Invalid logo URL or upload path' })
    .nullable()
    .optional(),
  contactPhone: egyptPhoneSchema.nullable().optional(),
  contactEmail: z.string().trim().email().max(160).nullable().optional(),
  supportWhatsapp: egyptPhoneSchema.nullable().optional(),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, 'Currency must be an ISO-4217 3-letter code')
    .default('EGP'),
  timezone: z
    .string()
    .trim()
    .min(1)
    .refine(isValidIanaTimezone, { message: 'Invalid IANA timezone identifier' })
    .default('Africa/Cairo'),
  holdTtlSeconds: z.number().int().min(60).max(3600).default(600),
  cancellationCutoffMinutes: z.number().int().min(0).max(1440).default(60),
});
export type SystemSettingsUpdateInput = z.infer<typeof systemSettingsUpdateSchema>;

export const systemSettingsPatchSchema = systemSettingsUpdateSchema.partial();
export type SystemSettingsPatchInput = z.infer<typeof systemSettingsPatchSchema>;
