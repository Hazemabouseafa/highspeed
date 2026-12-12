import { describe, expect, it } from 'vitest';
import {
  CAIRO_HUB_PRESETS,
  DEFAULT_GPS_THRESHOLDS,
  classifyLocationFreshness,
  findCairoHubPreset,
  normalizeAndClassifyGpsFix,
  type GpsPositionDto,
  type NormalizedGpsPosition,
  type RawVendorPosition,
} from '../src/contracts/gps';
import { GpsErrorCode, GpsSource, LocationFreshness } from '../src/enums';

describe('GPS normalization & freshness classifier', () => {
  const nowUtc = new Date('2026-12-08T12:00:00.000Z');
  const vehicleId = '11111111-1111-4111-8111-111111111111';
  const deviceId = '22222222-2222-4222-8222-222222222222';

  const makeRaw = (overrides: Partial<RawVendorPosition> = {}): RawVendorPosition => ({
    externalDeviceId: 'IMEI-359881090000123',
    latitude: 30.0444,
    longitude: 31.2357,
    speed: 48,
    heading: 180,
    recordedAt: new Date(nowUtc.getTime() - 20_000),
    source: GpsSource.ITRACK_POLL,
    ...overrides,
  });

  it('classifies freshness accurately across LIVE (<=60s), STALE (61..300s), OFFLINE (>300s), and UNKNOWN', () => {
    expect(classifyLocationFreshness(null, nowUtc)).toBe(LocationFreshness.UNKNOWN);
    expect(classifyLocationFreshness(undefined, nowUtc)).toBe(LocationFreshness.UNKNOWN);

    expect(
      classifyLocationFreshness(new Date(nowUtc.getTime() - 15_000), nowUtc, DEFAULT_GPS_THRESHOLDS),
    ).toBe(LocationFreshness.LIVE);
    expect(
      classifyLocationFreshness(new Date(nowUtc.getTime() - 60_000), nowUtc, DEFAULT_GPS_THRESHOLDS),
    ).toBe(LocationFreshness.LIVE);

    expect(
      classifyLocationFreshness(new Date(nowUtc.getTime() - 61_000), nowUtc, DEFAULT_GPS_THRESHOLDS),
    ).toBe(LocationFreshness.STALE);
    expect(
      classifyLocationFreshness(new Date(nowUtc.getTime() - 300_000), nowUtc, DEFAULT_GPS_THRESHOLDS),
    ).toBe(LocationFreshness.STALE);

    expect(
      classifyLocationFreshness(new Date(nowUtc.getTime() - 301_000), nowUtc, DEFAULT_GPS_THRESHOLDS),
    ).toBe(LocationFreshness.OFFLINE);

    // Explicit device offline flag overrides recent timestamp
    expect(
      classifyLocationFreshness(
        new Date(nowUtc.getTime() - 5_000),
        nowUtc,
        DEFAULT_GPS_THRESHOLDS,
        true,
      ),
    ).toBe(LocationFreshness.OFFLINE);
  });

  it('normalizes valid Cairo GPS fixes and assigns LIVE / STALE / OFFLINE', () => {
    const liveResult = normalizeAndClassifyGpsFix(
      makeRaw({
        recordedAt: '2026-12-08T11:59:10.000Z',
        heading: 360,
        speed: 62.5,
      }),
      vehicleId,
      deviceId,
      nowUtc,
    );

    expect(liveResult.ok).toBe(true);
    if (liveResult.ok) {
      expect(liveResult.position.locationFreshness).toBe('LIVE');
      expect(liveResult.position.heading).toBe(0);
      expect(liveResult.position.speed).toBe(62.5);
      expect(liveResult.position.vehicleId).toBe(vehicleId);
      expect(liveResult.position.deviceId).toBe(deviceId);
      expect(liveResult.position.receivedAt).toEqual(nowUtc);
      expect(liveResult.flags).toEqual([]);
    }

    const staleResult = normalizeAndClassifyGpsFix(
      makeRaw({ recordedAt: new Date(nowUtc.getTime() - 180_000) }),
      vehicleId,
      deviceId,
      nowUtc,
    );
    expect(staleResult.ok).toBe(true);
    if (staleResult.ok) {
      expect(staleResult.position.locationFreshness).toBe('STALE');
    }

    const offlineResult = normalizeAndClassifyGpsFix(
      makeRaw({ recordedAt: new Date(nowUtc.getTime() - 600_000) }),
      vehicleId,
      deviceId,
      nowUtc,
    );
    expect(offlineResult.ok).toBe(true);
    if (offlineResult.ok) {
      expect(offlineResult.position.locationFreshness).toBe('OFFLINE');
    }
  });

  it('returns UNKNOWN freshness when null fix is supplied for a linked device', () => {
    const res = normalizeAndClassifyGpsFix(null, vehicleId, deviceId, nowUtc);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.locationFreshness).toBe(LocationFreshness.UNKNOWN);
    }
  });

  it('rejects Null Island (0, 0), NaN, Infinity, and out-of-bounds coordinates', () => {
    const badCoordinates: Array<Pick<RawVendorPosition, 'latitude' | 'longitude'>> = [
      { latitude: 0, longitude: 0 },
      { latitude: Number.NaN, longitude: 31.2357 },
      { latitude: 30.0444, longitude: Number.POSITIVE_INFINITY },
      { latitude: 95, longitude: 31.2357 },
      { latitude: -90.1, longitude: 31.2357 },
      { latitude: 30.0444, longitude: 181 },
      { latitude: 30.0444, longitude: -180.5 },
    ];

    for (const coords of badCoordinates) {
      const result = normalizeAndClassifyGpsFix(makeRaw(coords), vehicleId, deviceId, nowUtc);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errorCode).toBe(GpsErrorCode.GPS_INVALID_COORDINATES);
      }
    }
  });

  it('rejects future timestamps skewed beyond +120s while allowing minor skew <=120s', () => {
    const rejected = normalizeAndClassifyGpsFix(
      makeRaw({ recordedAt: new Date(nowUtc.getTime() + 121_000) }),
      vehicleId,
      deviceId,
      nowUtc,
    );
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) {
      expect(rejected.errorCode).toBe(GpsErrorCode.GPS_CLOCK_SKEW);
    }

    const accepted = normalizeAndClassifyGpsFix(
      makeRaw({ recordedAt: new Date(nowUtc.getTime() + 60_000) }),
      vehicleId,
      deviceId,
      nowUtc,
    );
    expect(accepted.ok).toBe(true);
    if (accepted.ok) {
      expect(accepted.position.locationFreshness).toBe('LIVE');
    }
  });

  it('normalizes negative speed to null, negative heading into [0, 360), and flags teleportation spikes >220 km/h', () => {
    const result = normalizeAndClassifyGpsFix(
      makeRaw({
        latitude: 31.2001, // Alexandria (~180km from Cairo) in 60s -> >10,000 km/h
        longitude: 29.9187,
        speed: -12,
        heading: -45,
        recordedAt: nowUtc,
      }),
      vehicleId,
      deviceId,
      nowUtc,
      {
        ...DEFAULT_GPS_THRESHOLDS,
        previousPosition: {
          latitude: 30.0444,
          longitude: 31.2357,
          recordedAt: new Date(nowUtc.getTime() - 60_000),
        },
      },
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.position.speed).toBeNull();
      expect(result.position.heading).toBe(315);
      expect(result.flags).toContain('TELEPORTATION_SPIKE');
    }
  });

  it('keeps manual admin/driver pins LIVE indefinitely while decaying hardware fixes normally', () => {
    const oldPin = new Date(nowUtc.getTime() - 48 * 60 * 60 * 1000);
    expect(
      classifyLocationFreshness(
        oldPin,
        nowUtc,
        DEFAULT_GPS_THRESHOLDS,
        false,
        GpsSource.MANUAL_ADMIN,
      ),
    ).toBe(LocationFreshness.LIVE);
    expect(
      classifyLocationFreshness(
        oldPin,
        nowUtc,
        DEFAULT_GPS_THRESHOLDS,
        false,
        GpsSource.MANUAL_DRIVER,
      ),
    ).toBe(LocationFreshness.LIVE);
    expect(
      classifyLocationFreshness(
        null,
        nowUtc,
        DEFAULT_GPS_THRESHOLDS,
        false,
        GpsSource.MANUAL_ADMIN,
      ),
    ).toBe(LocationFreshness.UNKNOWN);
    expect(
      classifyLocationFreshness(
        oldPin,
        nowUtc,
        DEFAULT_GPS_THRESHOLDS,
        false,
        GpsSource.ITRACK_POLL,
      ),
    ).toBe(LocationFreshness.OFFLINE);

    // isDeviceOffline: true does not downgrade explicit manual admin/driver pins
    expect(
      classifyLocationFreshness(
        oldPin,
        nowUtc,
        DEFAULT_GPS_THRESHOLDS,
        true,
        GpsSource.MANUAL_ADMIN,
      ),
    ).toBe(LocationFreshness.LIVE);
    expect(
      classifyLocationFreshness(
        oldPin,
        nowUtc,
        DEFAULT_GPS_THRESHOLDS,
        true,
        GpsSource.MANUAL_DRIVER,
      ),
    ).toBe(LocationFreshness.LIVE);
  });

  it('normalizes MANUAL_ADMIN GPS fixes with deviceId: null as LIVE', () => {
    const manualFix = normalizeAndClassifyGpsFix(
      makeRaw({
        source: GpsSource.MANUAL_ADMIN,
        recordedAt: new Date(nowUtc.getTime() - 24 * 60 * 60 * 1000),
        speed: null,
        heading: null,
        isDeviceOffline: true,
      }),
      vehicleId,
      null,
      nowUtc,
    );
    expect(manualFix.ok).toBe(true);
    if (manualFix.ok) {
      expect(manualFix.position.deviceId).toBeNull();
      expect(manualFix.position.source).toBe(GpsSource.MANUAL_ADMIN);
      expect(manualFix.position.locationFreshness).toBe(LocationFreshness.LIVE);
    }
  });

  it('exports >= 8 canonical Greater Cairo hub presets with valid non-zero coordinates and nullable deviceId DTOs', () => {
    expect(CAIRO_HUB_PRESETS.length).toBeGreaterThanOrEqual(8);
    const hubNamesEn = CAIRO_HUB_PRESETS.map((hub) => hub.nameEn.toLowerCase()).join(' | ');
    for (const requiredHub of [
      'ramses',
      'maadi',
      'nasr city',
      'fifth settlement',
      'sheikh zayed',
      '6th of october',
      'giza square',
      'cairo university',
      'dokki',
      'heliopolis',
    ]) {
      expect(hubNamesEn).toContain(requiredHub);
    }

    for (const hub of CAIRO_HUB_PRESETS) {
      expect(hub.code.length).toBeGreaterThan(0);
      expect(hub.nameAr.length).toBeGreaterThan(0);
      expect(hub.latitude).toBeGreaterThan(29.5);
      expect(hub.latitude).toBeLessThan(30.5);
      expect(hub.longitude).toBeGreaterThan(30.5);
      expect(hub.longitude).toBeLessThan(32.0);
    }

    expect(findCairoHubPreset('maadi')?.code).toBe('MAADI');
    expect(findCairoHubPreset('UNKNOWN_CODE')).toBeUndefined();

    const manualNormalized: NormalizedGpsPosition = {
      vehicleId,
      deviceId: null,
      externalDeviceId: null,
      latitude: 30.0444,
      longitude: 31.2357,
      speed: null,
      heading: null,
      recordedAt: nowUtc,
      receivedAt: nowUtc,
      source: GpsSource.MANUAL_ADMIN,
      locationFreshness: LocationFreshness.LIVE,
    };
    const manualDto: GpsPositionDto = {
      id: '33333333-3333-4333-8333-333333333333',
      vehicleId,
      deviceId: null,
      externalDeviceId: null,
      latitude: 30.0444,
      longitude: 31.2357,
      speedKmh: null,
      headingDeg: null,
      source: GpsSource.MANUAL_DRIVER,
      freshnessAtIngest: LocationFreshness.LIVE,
      isSpikeFlagged: false,
      rawPayloadHash: null,
      recordedAt: nowUtc,
      receivedAt: nowUtc,
    };
    expect(manualNormalized.deviceId).toBeNull();
    expect(manualDto.deviceId).toBeNull();
  });
});
