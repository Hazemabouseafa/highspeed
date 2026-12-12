import { describe, expect, it } from 'vitest';
import {
  DriverManualCheckInSchema,
  VehicleManualLocationSchema,
  createBookingSchema,
  createTripRequestSchema,
  decimalMoneySchema,
  egyptPhoneSchema,
  formatLocalEgyptPhone,
  normalizeEgyptPhone,
  systemSettingsUpdateSchema,
} from '../src/schemas';

describe('Zod validation schemas (Egypt phone, money, bookings, trip requests, settings)', () => {
  const validTripId = '33333333-3333-4333-8333-333333333333';

  describe('egyptPhoneSchema & bidirectional normalization', () => {
    it.each([
      ['01012345678', '+201012345678'],
      ['+201012345678', '+201012345678'],
      ['01198765432', '+201198765432'],
      ['01255556666', '+201255556666'],
      ['01544443333', '+201544443333'],
      ['010 1234 5678', '+201012345678'],
      ['+20 10-1234-5678', '+201012345678'],
    ])('normalizes valid Egyptian mobile %s to %s', (raw, expected) => {
      expect(egyptPhoneSchema.parse(raw)).toBe(expected);
      expect(normalizeEgyptPhone(raw)).toBe(expected);
      expect(formatLocalEgyptPhone(expected)).toBe(`0${expected.slice(3)}`);
    });

    it.each(['01012', '01312345678', '+14155550100', '010123456789', '', 'abc'])(
      'rejects invalid phone number %s',
      (invalid) => {
        expect(egyptPhoneSchema.safeParse(invalid).success).toBe(false);
        expect(() => normalizeEgyptPhone(invalid)).toThrow();
      },
    );
  });

  describe('decimalMoneySchema', () => {
    it.each<[string | number, string]>([
      ['150', '150.00'],
      ['150.5', '150.50'],
      ['145.25', '145.25'],
      ['0', '0.00'],
      [0, '0.00'],
      [42.5, '42.50'],
      [1200, '1200.00'],
    ])('normalizes valid EGP monetary amount %s -> %s', (input, expected) => {
      expect(decimalMoneySchema.parse(input)).toBe(expected);
    });

    it.each<string | number>([
      '-10',
      '-0.01',
      -5,
      '10.123',
      10.999,
      'abc',
      '',
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ])('rejects invalid or over-precision money value %s', (invalid) => {
      expect(decimalMoneySchema.safeParse(invalid).success).toBe(false);
    });
  });

  describe('createBookingSchema', () => {
    it('enforces integer seatCount 1..60 for SEAT bookings', () => {
      const valid = createBookingSchema.parse({
        tripId: validTripId,
        bookingType: 'SEAT',
        seatCount: 3,
        preferredPaymentMethod: 'CASH',
      });
      expect(valid).toEqual({
        tripId: validTripId,
        bookingType: 'SEAT',
        seatCount: 3,
        preferredPaymentMethod: 'CASH',
      });

      expect(
        createBookingSchema.safeParse({ tripId: validTripId, bookingType: 'SEAT', seatCount: 60 })
          .success,
      ).toBe(true);

      // Missing, 0, negative, float, or > 60 rejected
      expect(createBookingSchema.safeParse({ tripId: validTripId, bookingType: 'SEAT' }).success).toBe(
        false,
      );
      expect(
        createBookingSchema.safeParse({ tripId: validTripId, bookingType: 'SEAT', seatCount: 0 })
          .success,
      ).toBe(false);
      expect(
        createBookingSchema.safeParse({ tripId: validTripId, bookingType: 'SEAT', seatCount: 61 })
          .success,
      ).toBe(false);
      expect(
        createBookingSchema.safeParse({ tripId: validTripId, bookingType: 'SEAT', seatCount: 2.5 })
          .success,
      ).toBe(false);
    });

    it('accepts FULL_VEHICLE bookings with seatCount omitted or ignored', () => {
      const withoutSeat = createBookingSchema.parse({
        tripId: validTripId,
        bookingType: 'FULL_VEHICLE',
      });
      expect(withoutSeat).toEqual({
        tripId: validTripId,
        bookingType: 'FULL_VEHICLE',
      });

      const withIgnoredSeat = createBookingSchema.parse({
        tripId: validTripId,
        bookingType: 'FULL_VEHICLE',
        seatCount: 5,
      });
      expect(withIgnoredSeat).toEqual({
        tripId: validTripId,
        bookingType: 'FULL_VEHICLE',
      });
      expect('seatCount' in withIgnoredSeat).toBe(false);
    });
  });

  describe('createTripRequestSchema', () => {
    it('validates flexible trip request with Cairo coordinates and rejects Null Island (0, 0)', () => {
      const parsed = createTripRequestSchema.parse({
        pickup: { latitude: 29.9602, longitude: 31.2569 },
        pickupAddress: 'المعادي، القاهرة',
        destination: { latitude: 30.0074, longitude: 31.4913 },
        destinationAddress: 'التجمع الخامس، القاهرة الجديدة',
        bookingType: 'SEAT',
        seatCount: 2,
        preferredPaymentMethod: 'ONLINE',
      });
      expect(parsed.bookingType).toBe('SEAT');

      const nullIslandResult = createTripRequestSchema.safeParse({
        pickup: { latitude: 0, longitude: 0 },
        pickupAddress: 'مكان غير معروف',
        destination: { latitude: 30.0074, longitude: 31.4913 },
        destinationAddress: 'التجمع الخامس',
        bookingType: 'FULL_VEHICLE',
      });
      expect(nullIslandResult.success).toBe(false);
    });
  });

  describe('systemSettingsUpdateSchema', () => {
    it('applies Egypt defaults (EGP, Africa/Cairo, holdTtlSeconds=600) and validates contacts/logo/timezone', () => {
      const minimal = systemSettingsUpdateSchema.parse({
        companyName: 'أسطول النيل للنقل الذكي',
      });
      expect(minimal.currency).toBe('EGP');
      expect(minimal.timezone).toBe('Africa/Cairo');
      expect(minimal.holdTtlSeconds).toBe(600);
      expect(minimal.cancellationCutoffMinutes).toBe(60);

      const full = systemSettingsUpdateSchema.parse({
        companyName: 'Smart Fleet Egypt',
        logoUrl: '/uploads/brand/logo.png',
        contactPhone: '01012345678',
        contactEmail: 'ops@smartfleet.eg',
        supportWhatsapp: '01122334455',
        currency: 'egp',
        timezone: 'Africa/Cairo',
        holdTtlSeconds: 900,
        cancellationCutoffMinutes: 120,
      });
      expect(full.contactPhone).toBe('+201012345678');
      expect(full.supportWhatsapp).toBe('+201122334455');
      expect(full.currency).toBe('EGP');

      expect(
        systemSettingsUpdateSchema.safeParse({
          companyName: 'Test',
          logoUrl: 'javascript:alert(1)',
        }).success,
      ).toBe(false);

      expect(
        systemSettingsUpdateSchema.safeParse({
          companyName: 'Test',
          timezone: 'Invalid/Zone_Name',
        }).success,
      ).toBe(false);
    });
  });

  describe('VehicleManualLocationSchema', () => {
    it('accepts valid manual coordinates with optional zone/flags or clearLocation=true', () => {
      const pinned = VehicleManualLocationSchema.parse({
        latitude: 30.0444,
        longitude: 31.2357,
        zoneNameAr: 'ميدان التحرير',
        markActive: true,
        isManualDispatchEnabled: true,
        notes: 'تحديث إداري',
      });
      expect(pinned).toMatchObject({
        latitude: 30.0444,
        longitude: 31.2357,
        zoneNameAr: 'ميدان التحرير',
        markActive: true,
        isManualDispatchEnabled: true,
      });

      const cleared = VehicleManualLocationSchema.parse({
        clearLocation: true,
        notes: 'مسح التمركز',
      });
      expect(cleared).toEqual({
        clearLocation: true,
        notes: 'مسح التمركز',
      });
    });

    it('rejects Null Island (0, 0), empty objects, and conflicting clearLocation+coords payloads', () => {
      expect(
        VehicleManualLocationSchema.safeParse({ latitude: 0, longitude: 0 }).success,
      ).toBe(false);
      expect(
        VehicleManualLocationSchema.safeParse({ latitude: 91, longitude: 31.2357 }).success,
      ).toBe(false);
      expect(VehicleManualLocationSchema.safeParse({}).success).toBe(false);
      expect(VehicleManualLocationSchema.safeParse({ clearLocation: false }).success).toBe(false);
      expect(
        VehicleManualLocationSchema.safeParse({
          clearLocation: true,
          latitude: 30.0444,
          longitude: 31.2357,
        }).success,
      ).toBe(false);
      expect(
        VehicleManualLocationSchema.safeParse({
          latitude: 30.0444,
          longitude: 31.2357,
          zoneNameAr: '   ',
        }).success,
      ).toBe(false);
    });
  });

  describe('DriverManualCheckInSchema', () => {
    it('accepts canonical hubCode presets or explicit device GPS coordinates', () => {
      const hubCheckIn = DriverManualCheckInSchema.parse({
        hubCode: 'maadi',
        notes: 'متمركز عند المحطة',
      });
      expect(hubCheckIn).toEqual({
        hubCode: 'MAADI',
        notes: 'متمركز عند المحطة',
      });

      const deviceCheckIn = DriverManualCheckInSchema.parse({
        useDeviceGps: true,
        latitude: 30.0626,
        longitude: 31.2467,
        accuracyMeters: 12,
      });
      expect(deviceCheckIn).toMatchObject({
        useDeviceGps: true,
        latitude: 30.0626,
        longitude: 31.2467,
        accuracyMeters: 12,
      });
    });

    it('rejects unknown hubCode, Null Island (0, 0), missing coords, whitespace zoneNameAr, out-of-range accuracyMeters, and mixed hub+device payloads', () => {
      expect(DriverManualCheckInSchema.safeParse({ hubCode: 'UNKNOWN_HUB' }).success).toBe(false);
      expect(
        DriverManualCheckInSchema.safeParse({
          useDeviceGps: true,
          latitude: 0,
          longitude: 0,
        }).success,
      ).toBe(false);
      expect(
        DriverManualCheckInSchema.safeParse({
          useDeviceGps: false,
          latitude: 30.0626,
          longitude: 31.2467,
        }).success,
      ).toBe(false);
      expect(DriverManualCheckInSchema.safeParse({ useDeviceGps: true }).success).toBe(false);
      expect(
        DriverManualCheckInSchema.safeParse({
          hubCode: 'MAADI',
          useDeviceGps: true,
          latitude: 30.0626,
          longitude: 31.2467,
        }).success,
      ).toBe(false);
      expect(
        DriverManualCheckInSchema.safeParse({
          hubCode: 'MAADI',
          latitude: 30.06,
          longitude: 31.24,
        }).success,
      ).toBe(false);
      expect(
        DriverManualCheckInSchema.safeParse({
          useDeviceGps: true,
          latitude: 30.0626,
          longitude: 31.2467,
          zoneNameAr: '   ',
        }).success,
      ).toBe(false);
      expect(
        DriverManualCheckInSchema.safeParse({
          useDeviceGps: true,
          latitude: 30.0626,
          longitude: 31.2467,
          accuracyMeters: -1,
        }).success,
      ).toBe(false);
      expect(
        DriverManualCheckInSchema.safeParse({
          useDeviceGps: true,
          latitude: 30.0626,
          longitude: 31.2467,
          accuracyMeters: 50_001,
        }).success,
      ).toBe(false);
      expect(
        DriverManualCheckInSchema.safeParse({
          useDeviceGps: true,
          latitude: 30.0626,
          longitude: 31.2467,
          accuracyMeters: Number.NaN,
        }).success,
      ).toBe(false);
      expect(DriverManualCheckInSchema.safeParse({}).success).toBe(false);
    });
  });
});
