import type { GpsSource, LocationFreshness } from '@smart-fleet/shared/enums';
import type { WorkerLogger } from './logger';
import { sanitizeErrorMessage } from './redact';

export const REDIS_REALTIME_CHANNEL = 'fleet:realtime:events';
export const REDIS_GPS_LATEST_KEY_PREFIX = 'gps:vehicle:latest:';
export const REDIS_GPS_LATEST_TTL_SECONDS = 3600;

export interface CachedVehicleGpsSnapshot {
  vehicleId: string;
  deviceId: string | null;
  externalDeviceId: string | null;
  latitude: number;
  longitude: number;
  speedKmh: number | null;
  headingDeg: number | null;
  locationFreshness: LocationFreshness;
  source: GpsSource | string;
  recordedAt: string;
  receivedAt: string;
}

export interface GpsPositionUpdatedRealtimeEvent {
  type: 'gps.position.updated';
  vehicleId: string;
  deviceId: string | null;
  externalDeviceId: string | null;
  latitude: number;
  longitude: number;
  speedKmh: number | null;
  headingDeg: number | null;
  locationFreshness: LocationFreshness;
  source: GpsSource | string;
  isSpikeFlagged: boolean;
  recordedAt: string;
  receivedAt: string;
}

export interface GpsFreshnessChangedRealtimeEvent {
  type: 'gps.freshness.changed';
  vehicleId: string;
  deviceId: string | null;
  previousFreshness: LocationFreshness;
  nextFreshness: LocationFreshness;
  lastGpsRecordedAt: string | null;
  evaluatedAt: string;
}

export interface GpsOutageRealtimeEvent {
  type: 'gps.outage.opened' | 'gps.outage.updated' | 'gps.outage.resolved';
  providerKey: string;
  outageId: string;
  errorCode: string;
  circuitState: string;
  consecutiveFailures: number;
  message: string;
  timestampUtc: string;
}

export interface BookingExpiredRealtimeEvent {
  type: 'booking.updated';
  bookingId: string;
  bookingCode: string;
  customerId: string;
  tripId: string;
  previousStatus: 'PENDING';
  status: 'EXPIRED';
  releasedSeats: number;
  expiredAt: string;
}

export interface TripRequestExpiredRealtimeEvent {
  type: 'trip_request.updated';
  tripRequestId: string;
  customerId: string;
  previousStatus: 'OPEN';
  status: 'EXPIRED';
  expiredAt: string;
}

export type WorkerRealtimeEvent =
  | GpsPositionUpdatedRealtimeEvent
  | GpsFreshnessChangedRealtimeEvent
  | GpsOutageRealtimeEvent
  | BookingExpiredRealtimeEvent
  | TripRequestExpiredRealtimeEvent;

export interface WorkerRedisClient {
  status?: string;
  get?: (key: string) => Promise<string | null>;
  set?: (key: string, val: string, mode: string, ttl: number) => Promise<unknown>;
  publish?: (channel: string, message: string) => Promise<number | unknown>;
}

function isRedisReady(redis: WorkerRedisClient | null | undefined): redis is WorkerRedisClient {
  if (!redis) return false;
  if (typeof redis.status === 'string' && redis.status !== 'ready') {
    return false;
  }
  return true;
}

export async function publishRealtimeEvent(
  redis: WorkerRedisClient | null | undefined,
  event: WorkerRealtimeEvent,
  logger?: WorkerLogger,
): Promise<boolean> {
  if (!isRedisReady(redis) || typeof redis.publish !== 'function') {
    return false;
  }
  try {
    await redis.publish(REDIS_REALTIME_CHANNEL, JSON.stringify(event));
    return true;
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Redis publish failure';
    logger?.warn(`Failed publishing realtime event: ${sanitizeErrorMessage(msg)}`);
    return false;
  }
}

export async function writeVehicleSnapshotCache(
  redis: WorkerRedisClient | null | undefined,
  snapshot: CachedVehicleGpsSnapshot,
  logger?: WorkerLogger,
): Promise<boolean> {
  if (!isRedisReady(redis) || typeof redis.set !== 'function') {
    return false;
  }
  try {
    await redis.set(
      `${REDIS_GPS_LATEST_KEY_PREFIX}${snapshot.vehicleId}`,
      JSON.stringify(snapshot),
      'EX',
      REDIS_GPS_LATEST_TTL_SECONDS,
    );
    return true;
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Redis snapshot write failure';
    logger?.warn(`Failed caching latest GPS snapshot: ${sanitizeErrorMessage(msg)}`);
    return false;
  }
}

export async function updateCachedVehicleFreshness(
  redis: WorkerRedisClient | null | undefined,
  vehicleId: string,
  nextFreshness: LocationFreshness,
  expectedLastGpsRecordedAt: Date | null,
  logger?: WorkerLogger,
): Promise<boolean> {
  if (
    !isRedisReady(redis) ||
    typeof redis.get !== 'function' ||
    typeof redis.set !== 'function'
  ) {
    return false;
  }
  try {
    const key = `${REDIS_GPS_LATEST_KEY_PREFIX}${vehicleId}`;
    const raw = await redis.get(key);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as CachedVehicleGpsSnapshot;
    const cachedMs = parsed.recordedAt ? Date.parse(parsed.recordedAt) : Number.NaN;
    if (
      expectedLastGpsRecordedAt === null ||
      (Number.isFinite(cachedMs) && cachedMs > expectedLastGpsRecordedAt.getTime())
    ) {
      return false;
    }
    parsed.locationFreshness = nextFreshness;
    await redis.set(key, JSON.stringify(parsed), 'EX', REDIS_GPS_LATEST_TTL_SECONDS);
    return true;
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Redis snapshot freshness update failure';
    logger?.warn(`Failed updating cached GPS freshness: ${sanitizeErrorMessage(msg)}`);
    return false;
  }
}
