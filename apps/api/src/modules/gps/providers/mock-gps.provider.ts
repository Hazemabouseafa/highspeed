import { createHash } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GpsErrorCode, GpsSource } from '@smart-fleet/shared/enums';
import type { AppEnv, NodeEnvironment } from '../../../config/env';
import {
  GpsProviderError,
  type ExternalDeviceRecord,
  type GpsProviderAdapter,
  type GpsProviderCapabilities,
  type GpsProviderHealth,
  type RawVendorPosition,
} from '../gps-provider.interface';

export type MockDeviceScenario = 'LIVE' | 'STALE' | 'OFFLINE';

interface CorridorPoint {
  latitude: number;
  longitude: number;
  heading: number;
  speed: number;
}

interface MockDeviceState {
  externalDeviceId: string;
  label: string;
  imei?: string;
  plateNumber?: string;
  scenario: MockDeviceScenario;
  stepIndex: number;
  lastEmittedRecordedAtMs?: number;
  corridor: readonly CorridorPoint[];
  customCoords?: {
    latitude: number;
    longitude: number;
    speed?: number | null;
    heading?: number | null;
    recordedAt?: Date;
  };
  history: RawVendorPosition[];
}

const CAIRO_TRANSIT_CORRIDOR: readonly CorridorPoint[] = [
  { latitude: 30.0444, longitude: 31.2357, heading: 35, speed: 44 }, // Tahrir
  { latitude: 30.0626, longitude: 31.2497, heading: 70, speed: 52 }, // Ramses
  { latitude: 30.0725, longitude: 31.2812, heading: 95, speed: 58 }, // Abbassiya
  { latitude: 30.0561, longitude: 31.3301, heading: 110, speed: 61 }, // Nasr City
  { latitude: 30.0911, longitude: 31.3249, heading: 20, speed: 49 }, // Heliopolis
];

const GIZA_CORRIDOR: readonly CorridorPoint[] = [
  { latitude: 30.0131, longitude: 31.2089, heading: 15, speed: 38 }, // Giza Square
  { latitude: 30.0385, longitude: 31.2122, heading: 5, speed: 42 }, // Dokki
  { latitude: 30.0609, longitude: 31.2197, heading: 340, speed: 46 }, // Mohandessin
];

const MAADI_CORRIDOR: readonly CorridorPoint[] = [
  { latitude: 29.9602, longitude: 31.2569, heading: 180, speed: 0 }, // Maadi
];

function computeCanonicalPayloadHash(payload: {
  externalDeviceId: string;
  latitude: number;
  longitude: number;
  recordedAtIso: string;
}): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

@Injectable()
export class MockGpsProvider implements GpsProviderAdapter {
  readonly providerKey = 'mock';

  private readonly devices = new Map<string, MockDeviceState>();
  private lastSuccessfulSyncAt: Date | null = null;
  private lastErrorAt: Date | null = null;
  private lastErrorCode: string | null = null;
  private consecutiveFailures = 0;
  private circuitState: 'CLOSED' | 'OPEN' | 'HALF_OPEN' = 'CLOSED';

  constructor(
    @Optional()
    @Inject(ConfigService)
    private readonly configService?: ConfigService<AppEnv>,
  ) {
    this.seedDefaultDevices();
  }

  isAllowedInCurrentEnv(): boolean {
    const nodeEnv: NodeEnvironment | string =
      this.configService?.get('nodeEnv', { infer: true }) ??
      process.env.NODE_ENV ??
      'development';
    const allowMockInProd =
      this.configService?.get('allowMockGpsInProduction', { infer: true }) ??
      process.env.ALLOW_MOCK_GPS_IN_PRODUCTION === 'true';

    return nodeEnv !== 'production' || allowMockInProd;
  }

  assertAllowedInCurrentEnv(): void {
    if (!this.isAllowedInCurrentEnv()) {
      this.lastErrorAt = new Date();
      this.lastErrorCode = 'GPS_MOCK_FORBIDDEN_IN_PRODUCTION';
      throw new GpsProviderError(
        'GPS_MOCK_FORBIDDEN_IN_PRODUCTION: MockGpsProvider is strictly forbidden when NODE_ENV=production unless ALLOW_MOCK_GPS_IN_PRODUCTION=true.',
        GpsErrorCode.GPS_PROVIDER_AUTH_FAILED,
        { contractStatus: 'GPS_MOCK_FORBIDDEN_IN_PRODUCTION' },
      );
    }
  }

  getCapabilities(): GpsProviderCapabilities {
    return {
      supportsWebhooks: false,
      supportsBulkPositions: true,
      supportsHistory: true,
      recommendedPollIntervalSeconds: 15,
      maxRequestsPerMinute: 120,
    };
  }

  async authenticate(): Promise<void> {
    this.assertAllowedInCurrentEnv();
  }

  async fetchDevices(): Promise<ExternalDeviceRecord[]> {
    this.assertAllowedInCurrentEnv();
    return Array.from(this.devices.values()).map((d) => ({
      externalDeviceId: d.externalDeviceId,
      label: d.label,
      ...(d.plateNumber ? { plateNumber: d.plateNumber } : {}),
      ...(d.imei ? { imei: d.imei } : {}),
      isActive: true,
      metadata: { simulatedScenario: d.scenario },
    }));
  }

  async fetchLatestPositions(externalDeviceIds?: string[]): Promise<RawVendorPosition[]> {
    this.assertAllowedInCurrentEnv();
    const nowUtc = new Date();

    const targetIds =
      externalDeviceIds && externalDeviceIds.length > 0
        ? externalDeviceIds
        : Array.from(this.devices.keys());

    const results: RawVendorPosition[] = [];
    for (const externalDeviceId of targetIds) {
      let state = this.devices.get(externalDeviceId);
      if (!state) {
        state = {
          externalDeviceId,
          label: `Mock Unit ${externalDeviceId}`,
          scenario: 'LIVE',
          stepIndex: 0,
          corridor: CAIRO_TRANSIT_CORRIDOR,
          history: [],
        };
        this.devices.set(externalDeviceId, state);
      }

      const position = this.buildPositionForState(state, nowUtc);
      state.stepIndex = (state.stepIndex + 1) % state.corridor.length;
      state.history.push(position);
      if (state.history.length > 50) {
        state.history.shift();
      }
      results.push(position);
    }

    this.lastSuccessfulSyncAt = nowUtc;
    this.lastErrorCode = null;
    this.consecutiveFailures = 0;
    this.circuitState = 'CLOSED';

    return results;
  }

  async fetchPositionHistory(
    externalDeviceId: string,
    fromUtc: Date,
    toUtc: Date,
  ): Promise<RawVendorPosition[]> {
    this.assertAllowedInCurrentEnv();
    const state = this.devices.get(externalDeviceId);
    if (!state) {
      return [];
    }
    return state.history.filter((entry) => {
      const ts = new Date(entry.recordedAt).getTime();
      return ts >= fromUtc.getTime() && ts <= toUtc.getTime();
    });
  }

  async healthCheck(): Promise<GpsProviderHealth> {
    if (!this.isAllowedInCurrentEnv()) {
      return {
        provider: this.providerKey,
        healthy: false,
        lastSuccessfulSyncAt: null,
        lastErrorAt: this.lastErrorAt ?? new Date(),
        lastErrorCode: 'GPS_MOCK_FORBIDDEN_IN_PRODUCTION',
        consecutiveFailures: Math.max(1, this.consecutiveFailures),
        circuitState: 'OPEN',
      };
    }

    return {
      provider: this.providerKey,
      healthy: this.circuitState !== 'OPEN',
      lastSuccessfulSyncAt: this.lastSuccessfulSyncAt,
      lastErrorAt: this.lastErrorAt,
      lastErrorCode: this.lastErrorCode,
      consecutiveFailures: this.consecutiveFailures,
      circuitState: this.circuitState,
    };
  }

  setDeviceScenario(
    externalDeviceId: string,
    scenario: MockDeviceScenario,
    customCoords?: MockDeviceState['customCoords'],
  ): void {
    const existing = this.devices.get(externalDeviceId);
    const next: MockDeviceState = existing ?? {
      externalDeviceId,
      label: `Mock Unit ${externalDeviceId}`,
      scenario,
      stepIndex: 0,
      corridor: CAIRO_TRANSIT_CORRIDOR,
      history: [],
    };
    next.scenario = scenario;
    if (customCoords !== undefined) {
      next.customCoords = customCoords;
    }
    this.devices.set(externalDeviceId, next);
  }

  resetScenarios(): void {
    this.devices.clear();
    this.seedDefaultDevices();
  }

  private seedDefaultDevices(): void {
    this.devices.set('MOCK-CAI-LIVE-01', {
      externalDeviceId: 'MOCK-CAI-LIVE-01',
      label: 'Cairo Tahrir-Nasr City Express (LIVE)',
      imei: '359881090001001',
      scenario: 'LIVE',
      stepIndex: 0,
      corridor: CAIRO_TRANSIT_CORRIDOR,
      history: [],
    });
    this.devices.set('MOCK-CAI-STALE-01', {
      externalDeviceId: 'MOCK-CAI-STALE-01',
      label: 'Giza-Dokki Feeder (STALE)',
      imei: '359881090001002',
      scenario: 'STALE',
      stepIndex: 0,
      corridor: GIZA_CORRIDOR,
      history: [],
    });
    this.devices.set('MOCK-CAI-OFFLINE-01', {
      externalDeviceId: 'MOCK-CAI-OFFLINE-01',
      label: 'Maadi Depot Unit (OFFLINE)',
      imei: '359881090001003',
      scenario: 'OFFLINE',
      stepIndex: 0,
      corridor: MAADI_CORRIDOR,
      history: [],
    });
  }

  private buildPositionForState(state: MockDeviceState, nowUtc: Date): RawVendorPosition {
    const point = state.corridor[state.stepIndex % state.corridor.length] ?? CAIRO_TRANSIT_CORRIDOR[0]!;
    const latitude = state.customCoords?.latitude ?? point.latitude;
    const longitude = state.customCoords?.longitude ?? point.longitude;
    const speed = state.customCoords?.speed !== undefined ? state.customCoords.speed : point.speed;
    const heading =
      state.customCoords?.heading !== undefined ? state.customCoords.heading : point.heading;

    let recordedAt: Date;
    let isDeviceOffline = false;
    if (state.customCoords?.recordedAt) {
      recordedAt = state.customCoords.recordedAt;
    } else if (state.scenario === 'LIVE') {
      const candidateMs = nowUtc.getTime() - 5_000;
      const monotonicMs =
        state.lastEmittedRecordedAtMs !== undefined
          ? Math.max(candidateMs, Math.min(nowUtc.getTime(), state.lastEmittedRecordedAtMs + 1))
          : candidateMs;
      recordedAt = new Date(monotonicMs);
    } else if (state.scenario === 'STALE') {
      recordedAt = new Date(nowUtc.getTime() - 150_000);
    } else {
      recordedAt = new Date(nowUtc.getTime() - 420_000);
      isDeviceOffline = true;
    }
    state.lastEmittedRecordedAtMs = recordedAt.getTime();

    return {
      externalDeviceId: state.externalDeviceId,
      latitude,
      longitude,
      speed,
      heading,
      recordedAt,
      receivedAt: nowUtc,
      source: GpsSource.MOCK_DEV,
      isDeviceOffline,
      rawPayloadHash: computeCanonicalPayloadHash({
        externalDeviceId: state.externalDeviceId,
        latitude,
        longitude,
        recordedAtIso: recordedAt.toISOString(),
      }),
      metadata: {
        simulatedScenario: state.scenario,
      },
    };
  }
}
