import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EtaSource, GeoPoint } from '@smart-fleet/shared/contracts/matching';
import { redactSensitiveText } from '../../common/utils/redact';
import type { AppEnv } from '../../config/env';
import type { MapsDegradedReason } from './matching.schemas';

export const GOOGLE_ROUTES_FETCH = Symbol('GOOGLE_ROUTES_FETCH');

const GOOGLE_ROUTES_MATRIX_URL =
  'https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix';
const DEFAULT_ROUTES_TIMEOUT_MS = 2_500;
const MAX_ORIGINS_PER_MATRIX_CALL = 25;
const FALLBACK_ROAD_FACTOR = 1.35;
const FALLBACK_AVG_SPEED_KMH = 35;
const EARTH_RADIUS_METERS = 6_371_000;

export interface RouteMatrixEntry {
  originIndex: number;
  destinationIndex: number;
  distanceMeters: number;
  durationSeconds: number;
  etaMinutes: number;
  etaSource: EtaSource;
}

export interface RouteMatrixResult {
  entries: RouteMatrixEntry[];
  etaSource: EtaSource;
  degradedMode: boolean;
  degradedReason: MapsDegradedReason | null;
}

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineDistanceMeters(from: GeoPoint, to: GeoPoint): number {
  const dLat = toRadians(to.latitude - from.latitude);
  const dLon = toRadians(to.longitude - from.longitude);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(from.latitude)) *
      Math.cos(toRadians(to.latitude)) *
      Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function computeBearingDegrees(from: GeoPoint, to: GeoPoint): number {
  const lat1 = toRadians(from.latitude);
  const lat2 = toRadians(to.latitude);
  const dLon = toRadians(to.longitude - from.longitude);
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  const deg = (Math.atan2(y, x) * 180) / Math.PI;
  return ((deg % 360) + 360) % 360;
}

export function estimateFallbackRoadLeg(
  from: GeoPoint,
  to: GeoPoint,
): { distanceMeters: number; durationSeconds: number; etaMinutes: number } {
  const straightMeters = haversineDistanceMeters(from, to);
  const distanceMeters = Math.round(straightMeters * FALLBACK_ROAD_FACTOR);
  if (distanceMeters <= 0) {
    return { distanceMeters: 0, durationSeconds: 0, etaMinutes: 0 };
  }
  const durationSeconds = Math.max(
    1,
    Math.round((distanceMeters / (FALLBACK_AVG_SPEED_KMH * 1_000)) * 3_600),
  );
  const etaMinutes = Math.max(1, Math.round(durationSeconds / 60));
  return { distanceMeters, durationSeconds, etaMinutes };
}

function parseGoogleDurationSeconds(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
    return Math.round(raw);
  }
  if (typeof raw === 'string') {
    const match = /^(\d+(?:\.\d+)?)s$/i.exec(raw.trim());
    if (match) {
      const parsed = Number(match[1]);
      if (Number.isFinite(parsed) && parsed >= 0) {
        return Math.round(parsed);
      }
    }
  }
  return null;
}

function isMockedFetch(fn: unknown): fn is typeof fetch {
  return (
    typeof fn === 'function' &&
    ('mock' in fn || typeof (fn as { getMockName?: unknown }).getMockName === 'function')
  );
}

@Injectable()
export class GoogleMapsService {
  private readonly logger = new Logger(GoogleMapsService.name);

  constructor(
    @Optional()
    @Inject(ConfigService)
    private readonly configService?: ConfigService<AppEnv>,
    @Optional()
    @Inject(GOOGLE_ROUTES_FETCH)
    private readonly fetchFn?: typeof fetch,
  ) {}

  getConfigStatus(): { configured: boolean; degradedReason: MapsDegradedReason | null } {
    const key = this.getApiKey();
    if (!key) {
      return { configured: false, degradedReason: 'MAPS_KEY_MISSING' };
    }
    return { configured: true, degradedReason: null };
  }

  async computeRouteMatrix(
    origins: readonly GeoPoint[],
    destinations: readonly GeoPoint[],
  ): Promise<RouteMatrixResult> {
    const apiKey = this.getApiKey();

    if (origins.length === 0 || destinations.length === 0) {
      return {
        entries: [],
        etaSource: apiKey ? 'GOOGLE_ROUTES' : 'ESTIMATED_FALLBACK',
        degradedMode: !apiKey,
        degradedReason: apiKey ? null : 'MAPS_KEY_MISSING',
      };
    }

    if (!apiKey) {
      return this.buildFallbackMatrix(origins, destinations, 'MAPS_KEY_MISSING');
    }

    const effectiveFetch = this.resolveFetchFn();
    if (!effectiveFetch) {
      return this.buildFallbackMatrix(origins, destinations, 'MAPS_API_UNAVAILABLE');
    }

    const entries: RouteMatrixEntry[] = [];
    let hadFallback = false;

    for (let offset = 0; offset < origins.length; offset += MAX_ORIGINS_PER_MATRIX_CALL) {
      const originChunk = origins.slice(offset, offset + MAX_ORIGINS_PER_MATRIX_CALL);
      const chunkResult = await this.executeComputeRouteMatrixChunk(
        originChunk,
        destinations,
        apiKey,
        effectiveFetch,
      );
      if (chunkResult.degradedMode) {
        hadFallback = true;
      }
      for (const entry of chunkResult.entries) {
        entries.push({
          ...entry,
          originIndex: offset + entry.originIndex,
        });
      }
    }

    return {
      entries,
      etaSource: hadFallback ? 'ESTIMATED_FALLBACK' : 'GOOGLE_ROUTES',
      degradedMode: hadFallback,
      degradedReason: hadFallback ? 'MAPS_API_UNAVAILABLE' : null,
    };
  }

  private async executeComputeRouteMatrixChunk(
    origins: readonly GeoPoint[],
    destinations: readonly GeoPoint[],
    apiKey: string,
    effectiveFetch: typeof fetch,
  ): Promise<RouteMatrixResult> {
    const controller = new AbortController();
    const timeoutHandle = setTimeout(() => controller.abort(), DEFAULT_ROUTES_TIMEOUT_MS);

    try {
      const response = await effectiveFetch(GOOGLE_ROUTES_MATRIX_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask':
            'originIndex,destinationIndex,status,condition,distanceMeters,duration',
        },
        body: JSON.stringify({
          origins: origins.map((pt) => ({
            waypoint: {
              location: {
                latLng: { latitude: pt.latitude, longitude: pt.longitude },
              },
            },
          })),
          destinations: destinations.map((pt) => ({
            waypoint: {
              location: {
                latLng: { latitude: pt.latitude, longitude: pt.longitude },
              },
            },
          })),
          travelMode: 'DRIVE',
          routingPreference: 'TRAFFIC_AWARE',
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`Google Routes API HTTP ${response.status}`);
      }

      const rawJson: unknown = await response.json();
      if (!Array.isArray(rawJson)) {
        throw new Error('Google Routes API returned non-array matrix payload');
      }

      const byPair = new Map<string, RouteMatrixEntry>();
      for (const item of rawJson) {
        if (typeof item !== 'object' || item === null) continue;
        const rec = item as Record<string, unknown>;
        const originIndex = rec.originIndex;
        const destinationIndex = rec.destinationIndex;
        const distanceMeters = rec.distanceMeters;
        const durationSeconds = parseGoogleDurationSeconds(rec.duration);
        const condition = rec.condition;

        if (
          typeof originIndex !== 'number' ||
          typeof destinationIndex !== 'number' ||
          !Number.isInteger(originIndex) ||
          !Number.isInteger(destinationIndex) ||
          originIndex < 0 ||
          originIndex >= origins.length ||
          destinationIndex < 0 ||
          destinationIndex >= destinations.length ||
          (condition !== undefined && condition !== 'ROUTE_EXISTS') ||
          typeof distanceMeters !== 'number' ||
          !Number.isFinite(distanceMeters) ||
          distanceMeters < 0 ||
          durationSeconds === null
        ) {
          continue;
        }

        byPair.set(`${originIndex}:${destinationIndex}`, {
          originIndex,
          destinationIndex,
          distanceMeters: Math.round(distanceMeters),
          durationSeconds,
          etaMinutes:
            durationSeconds <= 0 ? 0 : Math.max(1, Math.round(durationSeconds / 60)),
          etaSource: 'GOOGLE_ROUTES',
        });
      }

      const entries: RouteMatrixEntry[] = [];
      let hadMissingPair = false;
      for (let oi = 0; oi < origins.length; oi += 1) {
        for (let di = 0; di < destinations.length; di += 1) {
          const hit = byPair.get(`${oi}:${di}`);
          if (hit) {
            entries.push(hit);
          } else {
            hadMissingPair = true;
            const fallback = estimateFallbackRoadLeg(origins[oi]!, destinations[di]!);
            entries.push({
              originIndex: oi,
              destinationIndex: di,
              distanceMeters: fallback.distanceMeters,
              durationSeconds: fallback.durationSeconds,
              etaMinutes: fallback.etaMinutes,
              etaSource: 'ESTIMATED_FALLBACK',
            });
          }
        }
      }

      if (hadMissingPair) {
        return {
          entries,
          etaSource: 'ESTIMATED_FALLBACK',
          degradedMode: true,
          degradedReason: 'MAPS_API_UNAVAILABLE',
        };
      }

      return {
        entries,
        etaSource: 'GOOGLE_ROUTES',
        degradedMode: false,
        degradedReason: null,
      };
    } catch (error) {
      const rawMessage =
        error instanceof Error ? error.message : 'Google Routes API request failed';
      this.logger.warn(
        `Google Routes computeRouteMatrix degraded to Haversine fallback: ${redactSensitiveText(rawMessage, [apiKey])}`,
      );
      return this.buildFallbackMatrix(origins, destinations, 'MAPS_API_UNAVAILABLE');
    } finally {
      clearTimeout(timeoutHandle);
    }
  }

  private buildFallbackMatrix(
    origins: readonly GeoPoint[],
    destinations: readonly GeoPoint[],
    reason: MapsDegradedReason,
  ): RouteMatrixResult {
    const entries: RouteMatrixEntry[] = [];
    for (let oi = 0; oi < origins.length; oi += 1) {
      for (let di = 0; di < destinations.length; di += 1) {
        const leg = estimateFallbackRoadLeg(origins[oi]!, destinations[di]!);
        entries.push({
          originIndex: oi,
          destinationIndex: di,
          distanceMeters: leg.distanceMeters,
          durationSeconds: leg.durationSeconds,
          etaMinutes: leg.etaMinutes,
          etaSource: 'ESTIMATED_FALLBACK',
        });
      }
    }

    return {
      entries,
      etaSource: 'ESTIMATED_FALLBACK',
      degradedMode: true,
      degradedReason: reason,
    };
  }

  private getApiKey(): string | undefined {
    if (this.configService) {
      const val = this.configService.get('googleMapsServerApiKey', { infer: true });
      return typeof val === 'string' && val.trim().length > 0 ? val.trim() : undefined;
    }
    const envVal = process.env.GOOGLE_MAPS_SERVER_API_KEY;
    return typeof envVal === 'string' && envVal.trim().length > 0 ? envVal.trim() : undefined;
  }

  private getNodeEnv(): string {
    if (this.configService) {
      return this.configService.get('nodeEnv', { infer: true }) ?? 'development';
    }
    return process.env.NODE_ENV ?? 'development';
  }

  private resolveFetchFn(): typeof fetch | undefined {
    if (this.fetchFn) {
      return this.fetchFn;
    }
    const nodeEnv = this.getNodeEnv();
    if (nodeEnv !== 'test') {
      return typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : undefined;
    }
    return isMockedFetch(globalThis.fetch) ? globalThis.fetch : undefined;
  }
}
