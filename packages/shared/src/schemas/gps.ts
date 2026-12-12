import { z } from 'zod';
import { CAIRO_HUB_PRESETS } from '../contracts/gps.js';

const CAIRO_HUB_CODES_SET: ReadonlySet<string> = new Set(
  CAIRO_HUB_PRESETS.map((hub) => hub.code),
);

const coordinateFields = {
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
};

const clearVehicleManualLocationSchema = z
  .object({
    clearLocation: z.literal(true),
    isManualDispatchEnabled: z.boolean().optional(),
    notes: z.string().trim().max(500).nullable().optional(),
  })
  .passthrough()
  .superRefine((val, ctx) => {
    if (val.latitude !== undefined || val.longitude !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['clearLocation'],
        message: 'Cannot provide latitude/longitude when clearLocation is true',
      });
    }
  })
  .transform(({ clearLocation, isManualDispatchEnabled, notes }) => ({
    clearLocation,
    ...(isManualDispatchEnabled !== undefined ? { isManualDispatchEnabled } : {}),
    ...(notes !== undefined ? { notes } : {}),
  }));

const setVehicleManualLocationSchema = z
  .object({
    clearLocation: z.literal(false).optional(),
    ...coordinateFields,
    zoneNameAr: z.string().trim().min(1).max(120).nullable().optional(),
    markActive: z.boolean().optional(),
    isManualDispatchEnabled: z.boolean().optional(),
    notes: z.string().trim().max(500).nullable().optional(),
  })
  .refine((pt) => !(pt.latitude === 0 && pt.longitude === 0), {
    message: 'Null Island (0, 0) coordinates are not permitted',
  });

/**
 * Validates admin manual vehicle location pinning or clearing.
 */
export const VehicleManualLocationSchema = z.union([
  clearVehicleManualLocationSchema,
  setVehicleManualLocationSchema,
]);
export const vehicleManualLocationSchema = VehicleManualLocationSchema;
export type VehicleManualLocationInput = z.infer<typeof VehicleManualLocationSchema>;

const driverHubCheckInSchema = z
  .object({
    hubCode: z
      .string()
      .trim()
      .min(1, 'كود المحطة مطلوب')
      .transform((code) => code.toUpperCase())
      .refine((code) => CAIRO_HUB_CODES_SET.has(code), {
        message: 'كود المحطة غير معروف ضمن محطات القاهرة المعتمدة',
      }),
    notes: z.string().trim().max(500).nullable().optional(),
  })
  .passthrough()
  .superRefine((val, ctx) => {
    if (
      val.useDeviceGps !== undefined ||
      val.latitude !== undefined ||
      val.longitude !== undefined
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['hubCode'],
        message: 'Cannot combine hubCode check-in with device GPS coordinates',
      });
    }
  })
  .transform(({ hubCode, notes }) => ({
    hubCode,
    ...(notes !== undefined ? { notes } : {}),
  }));

const driverDeviceGpsCheckInSchema = z
  .object({
    useDeviceGps: z.literal(true),
    ...coordinateFields,
    accuracyMeters: z.number().finite().min(0).max(50_000).optional(),
    zoneNameAr: z.string().trim().min(1).max(120).nullable().optional(),
    notes: z.string().trim().max(500).nullable().optional(),
  })
  .passthrough()
  .superRefine((val, ctx) => {
    if (val.latitude === 0 && val.longitude === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['latitude'],
        message: 'Null Island (0, 0) coordinates are not permitted',
      });
    }
    if (val.hubCode !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['hubCode'],
        message: 'Cannot combine useDeviceGps with hubCode',
      });
    }
  })
  .transform(({ useDeviceGps, latitude, longitude, accuracyMeters, zoneNameAr, notes }) => ({
    useDeviceGps,
    latitude,
    longitude,
    ...(accuracyMeters !== undefined ? { accuracyMeters } : {}),
    ...(zoneNameAr !== undefined ? { zoneNameAr } : {}),
    ...(notes !== undefined ? { notes } : {}),
  }));

/**
 * Validates driver 1-tap hub preset check-in or device GPS check-in.
 */
export const DriverManualCheckInSchema = z.union([
  driverHubCheckInSchema,
  driverDeviceGpsCheckInSchema,
]);
export const driverManualCheckInSchema = DriverManualCheckInSchema;
export type DriverManualCheckInInput = z.infer<typeof DriverManualCheckInSchema>;
