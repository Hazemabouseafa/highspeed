import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  DEFAULT_GPS_THRESHOLDS,
  classifyLocationFreshness,
  normalizeAndClassifyGpsFix,
  type FreshnessThresholds,
  type NormalizedGpsPosition,
  type PreviousGpsReference,
  type RawVendorPosition,
} from '@smart-fleet/shared/contracts/gps';
import {
  GpsErrorCode,
  GpsSource,
  LocationFreshness,
  isManualGpsSource,
} from '@smart-fleet/shared/enums';
import type { GpsSource as PrismaGpsSource } from '@prisma/client';
import { lockRowForUpdate } from '../../common/utils/prisma-locks';
import { sanitizeErrorMessage } from '../../common/utils/redact';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { GpsEventsService } from './gps.events';
import {
  GPS_FRESHNESS_THRESHOLDS_SETTING_KEY,
  SAFE_GPS_VEHICLE_SUMMARY_SELECT,
  gpsThresholdsSettingSchema,
} from './gps.schemas';
import { GpsSqlRepository } from './gps.sql';

const REDIS_LATEST_KEY_PREFIX = 'gps:vehicle:latest:';
const REDIS_LATEST_TTL_SECONDS = 3600;

export interface CachedVehicleGpsSnapshot {
  vehicleId: string;
  deviceId: string | null;
  externalDeviceId: string | null;
  latitude: number;
  longitude: number;
  speedKmh: number | null;
  headingDeg: number | null;
  locationFreshness: LocationFreshness;
  source: string;
  recordedAt: string;
  receivedAt: string;
}

export interface IngestPositionResult {
  accepted: boolean;
  status:
    | 'INGESTED'
    | 'SPIKE_FLAGGED'
    | 'REJECTED_INVALID'
    | 'STALE_TIMESTAMP_IGNORED'
    | 'DEVICE_UNLINKED'
    | 'DEVICE_INACTIVE'
    | 'DEVICE_REBOUND'
    | 'VEHICLE_ARCHIVED';
  vehicleId: string | null;
  deviceId: string | null;
  positionId?: string;
  isSpikeFlagged: boolean;
  errorCode?: string;
  reason?: string;
  position?: NormalizedGpsPosition;
}

export interface IngestBatchResult {
  total: number;
  ingested: number;
  rejected: number;
  spikesFlagged: number;
  skippedOldTimestamp: number;
  unlinked: number;
  results: IngestPositionResult[];
}

export interface StalenessSweepTransition {
  vehicleId: string;
  deviceId: string | null;
  previousFreshness: LocationFreshness;
  nextFreshness: LocationFreshness;
}

export interface StalenessSweepResult {
  evaluated: number;
  transitionedToLive: number;
  transitionedToStale: number;
  transitionedToOffline: number;
  transitionedToUnknown: number;
  transitions: StalenessSweepTransition[];
}

@Injectable()
export class GpsIngestionService {
  private readonly logger = new Logger(GpsIngestionService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RedisService) private readonly redis: RedisService,
    @Inject(GpsSqlRepository) private readonly gpsSql: GpsSqlRepository,
    @Inject(GpsEventsService) private readonly gpsEvents: GpsEventsService,
  ) {}

  async getFreshnessThresholds(pollIntervalSeconds?: number): Promise<FreshnessThresholds> {
    let base: FreshnessThresholds = { ...DEFAULT_GPS_THRESHOLDS };

    try {
      if (typeof this.prisma.systemSetting?.findUnique === 'function') {
        const setting = await this.prisma.systemSetting.findUnique({
          where: { key: GPS_FRESHNESS_THRESHOLDS_SETTING_KEY },
        });
        if (setting && setting.value !== undefined) {
          const parsed = gpsThresholdsSettingSchema.safeParse(setting.value);
          if (parsed.success) {
            base = { ...parsed.data };
          }
        }
      }
    } catch {
      base = { ...DEFAULT_GPS_THRESHOLDS };
    }

    let liveThresholdSeconds = base.liveThresholdSeconds;
    if (pollIntervalSeconds && pollIntervalSeconds > 0) {
      liveThresholdSeconds = Math.max(
        liveThresholdSeconds,
        Math.ceil(1.5 * pollIntervalSeconds),
      );
    }
    const staleThresholdSeconds = Math.max(base.staleThresholdSeconds, liveThresholdSeconds + 1);

    return {
      ...base,
      liveThresholdSeconds,
      staleThresholdSeconds,
    };
  }

  async ingestRawPositions(
    providerKey: string,
    rawPositions: readonly RawVendorPosition[],
    options?: { nowUtc?: Date; pollIntervalSeconds?: number },
  ): Promise<IngestBatchResult> {
    const nowUtc = options?.nowUtc ?? new Date();
    const thresholds = await this.getFreshnessThresholds(options?.pollIntervalSeconds);

    const results: IngestPositionResult[] = [];
    let ingested = 0;
    let rejected = 0;
    let spikesFlagged = 0;
    let skippedOldTimestamp = 0;
    let unlinked = 0;

    for (const raw of rawPositions) {
      const outcome = await this.ingestSinglePosition(providerKey, raw, {
        nowUtc,
        thresholds,
      });
      results.push(outcome);

      if (outcome.accepted) {
        ingested += 1;
        if (outcome.isSpikeFlagged) {
          spikesFlagged += 1;
        }
      } else if (outcome.status === 'STALE_TIMESTAMP_IGNORED') {
        skippedOldTimestamp += 1;
      } else if (outcome.status === 'DEVICE_UNLINKED' || outcome.status === 'DEVICE_INACTIVE') {
        unlinked += 1;
        rejected += 1;
      } else {
        rejected += 1;
      }
    }

    return {
      total: rawPositions.length,
      ingested,
      rejected,
      spikesFlagged,
      skippedOldTimestamp,
      unlinked,
      results,
    };
  }

  async ingestSinglePosition(
    providerKey: string,
    raw: RawVendorPosition,
    options?: { nowUtc?: Date; thresholds?: FreshnessThresholds },
  ): Promise<IngestPositionResult> {
    const nowUtc = options?.nowUtc ?? new Date();
    const thresholds = options?.thresholds ?? (await this.getFreshnessThresholds());

    const deviceLookup = await this.prisma.gPSDevice.findUnique({
      where: {
        providerKey_externalDeviceId: {
          providerKey,
          externalDeviceId: raw.externalDeviceId,
        },
      },
      select: {
        id: true,
        isActive: true,
        vehicleId: true,
      },
    });

    if (!deviceLookup || !deviceLookup.vehicleId) {
      return {
        accepted: false,
        status: 'DEVICE_UNLINKED',
        vehicleId: null,
        deviceId: deviceLookup?.id ?? null,
        isSpikeFlagged: false,
        errorCode: GpsErrorCode.GPS_DEVICE_UNLINKED,
        reason: 'GPS device is not registered or not linked to a vehicle',
      };
    }

    if (!deviceLookup.isActive) {
      return {
        accepted: false,
        status: 'DEVICE_INACTIVE',
        vehicleId: deviceLookup.vehicleId,
        deviceId: deviceLookup.id,
        isSpikeFlagged: false,
        errorCode: GpsErrorCode.GPS_DEVICE_UNLINKED,
        reason: 'GPS device is marked inactive',
      };
    }

    const maxRebindAttempts = 2;
    let targetVehicleId = deviceLookup.vehicleId;
    let txResult: IngestPositionResult | null = null;

    for (let attempt = 0; attempt < maxRebindAttempts; attempt += 1) {
      const attemptOutcome = await this.executeSinglePositionAttempt(
        deviceLookup.id,
        targetVehicleId,
        raw,
        nowUtc,
        thresholds,
      );

      if (attemptOutcome.kind === 'DONE') {
        txResult = attemptOutcome.result;
        break;
      }

      if (attempt + 1 < maxRebindAttempts) {
        targetVehicleId = attemptOutcome.nextVehicleId;
        continue;
      }

      txResult = {
        accepted: false,
        status: 'DEVICE_REBOUND',
        vehicleId: attemptOutcome.nextVehicleId,
        deviceId: deviceLookup.id,
        isSpikeFlagged: false,
        errorCode: 'GPS_DEVICE_REBOUND',
        reason: 'GPS device was concurrently rebound to another vehicle during ingestion',
      };
    }

    const finalResult = txResult!;
    if (finalResult.accepted && finalResult.position) {
      if (!finalResult.isSpikeFlagged) {
        await this.writeVehicleSnapshotCache(finalResult.position);
      }

      this.gpsEvents.emitPositionUpdated({
        vehicleId: finalResult.position.vehicleId,
        deviceId: finalResult.position.deviceId,
        externalDeviceId: finalResult.position.externalDeviceId ?? null,
        latitude: finalResult.position.latitude,
        longitude: finalResult.position.longitude,
        speedKmh: finalResult.position.speed,
        headingDeg: finalResult.position.heading,
        locationFreshness: finalResult.position.locationFreshness,
        source: finalResult.position.source,
        isSpikeFlagged: finalResult.isSpikeFlagged,
        recordedAt: finalResult.position.recordedAt,
        receivedAt: finalResult.position.receivedAt,
      });
    }

    return finalResult;
  }

  /**
   * Executes one locked `vehicles -> gps_devices` transaction attempt for position ingestion,
   * signaling a clean retry if the device was concurrently rebound to a different vehicle.
   */
  private async executeSinglePositionAttempt(
    deviceId: string,
    expectedVehicleId: string,
    raw: RawVendorPosition,
    nowUtc: Date,
    thresholds: FreshnessThresholds,
  ): Promise<
    | { kind: 'DONE'; result: IngestPositionResult }
    | { kind: 'RETRY_REBOUND'; nextVehicleId: string }
  > {
    return this.prisma.$transaction(async (tx) => {
      await lockRowForUpdate(tx, 'vehicles', expectedVehicleId);
      await lockRowForUpdate(tx, 'gps_devices', deviceId);

      const device = await tx.gPSDevice.findUnique({
        where: { id: deviceId },
        select: {
          id: true,
          isActive: true,
          vehicleId: true,
        },
      });
      if (!device || !device.vehicleId) {
        return {
          kind: 'DONE',
          result: {
            accepted: false,
            status: 'DEVICE_UNLINKED',
            vehicleId: null,
            deviceId,
            isSpikeFlagged: false,
            errorCode: GpsErrorCode.GPS_DEVICE_UNLINKED,
            reason: 'GPS device is not linked to a vehicle',
          },
        };
      }
      if (!device.isActive) {
        return {
          kind: 'DONE',
          result: {
            accepted: false,
            status: 'DEVICE_INACTIVE',
            vehicleId: device.vehicleId,
            deviceId: device.id,
            isSpikeFlagged: false,
            errorCode: GpsErrorCode.GPS_DEVICE_UNLINKED,
            reason: 'GPS device is marked inactive',
          },
        };
      }
      if (device.vehicleId !== expectedVehicleId) {
        return {
          kind: 'RETRY_REBOUND',
          nextVehicleId: device.vehicleId,
        };
      }

      const vehicle = await tx.vehicle.findUnique({
        where: { id: device.vehicleId },
        select: SAFE_GPS_VEHICLE_SUMMARY_SELECT,
      });
      if (!vehicle || vehicle.status === 'ARCHIVED') {
        return {
          kind: 'DONE',
          result: {
            accepted: false,
            status: 'VEHICLE_ARCHIVED',
            vehicleId: device.vehicleId,
            deviceId: device.id,
            isSpikeFlagged: false,
            errorCode: 'VEHICLE_ARCHIVED',
            reason: 'Vehicle is missing or archived',
          },
        };
      }

      const previousPosition: PreviousGpsReference | null =
        vehicle.lastLatitude !== null &&
        vehicle.lastLongitude !== null &&
        vehicle.lastGpsRecordedAt !== null
          ? {
              latitude: vehicle.lastLatitude,
              longitude: vehicle.lastLongitude,
              recordedAt: vehicle.lastGpsRecordedAt,
            }
          : null;

      const normalized = normalizeAndClassifyGpsFix(raw, vehicle.id, device.id, nowUtc, {
        ...thresholds,
        previousPosition,
      });

      if (!normalized.ok) {
        return {
          kind: 'DONE',
          result: {
            accepted: false,
            status: 'REJECTED_INVALID',
            vehicleId: vehicle.id,
            deviceId: device.id,
            isSpikeFlagged: false,
            errorCode: normalized.errorCode,
            reason: normalized.reason,
          },
        };
      }

      if (
        vehicle.lastGpsRecordedAt &&
        normalized.position.recordedAt.getTime() <= vehicle.lastGpsRecordedAt.getTime()
      ) {
        return {
          kind: 'DONE',
          result: {
            accepted: false,
            status: 'STALE_TIMESTAMP_IGNORED',
            vehicleId: vehicle.id,
            deviceId: device.id,
            isSpikeFlagged: false,
            errorCode: 'GPS_STALE_TIMESTAMP',
            reason: 'Incoming GPS recordedAt is older than or equal to vehicle.lastGpsRecordedAt',
          },
        };
      }

      const isSpikeFlagged = normalized.flags.includes('TELEPORTATION_SPIKE');
      const positionId = await this.gpsSql.insertGpsPosition(tx, {
        vehicleId: vehicle.id,
        deviceId: device.id,
        latitude: normalized.position.latitude,
        longitude: normalized.position.longitude,
        speedKmh: normalized.position.speed,
        headingDeg: normalized.position.heading,
        source: normalized.position.source,
        freshnessAtIngest: normalized.position.locationFreshness,
        isSpikeFlagged,
        rawPayloadHash: normalized.position.rawPayloadHash ?? null,
        recordedAt: normalized.position.recordedAt,
        receivedAt: normalized.position.receivedAt,
      });

      if (!isSpikeFlagged) {
        await this.gpsSql.updateVehicleLatestPosition(tx, {
          vehicleId: vehicle.id,
          latitude: normalized.position.latitude,
          longitude: normalized.position.longitude,
          speedKmh: normalized.position.speed,
          headingDeg: normalized.position.heading,
          recordedAt: normalized.position.recordedAt,
          receivedAt: normalized.position.receivedAt,
          locationFreshness: normalized.position.locationFreshness,
          source: normalized.position.source as PrismaGpsSource,
        });

        await tx.gPSDevice.update({
          where: { id: device.id },
          data: {
            lastSeenAt: normalized.position.recordedAt,
            lastFreshness: normalized.position.locationFreshness,
          },
        });
      }

      return {
        kind: 'DONE',
        result: {
          accepted: true,
          status: isSpikeFlagged ? 'SPIKE_FLAGGED' : 'INGESTED',
          vehicleId: vehicle.id,
          deviceId: device.id,
          positionId,
          isSpikeFlagged,
          position: normalized.position,
        },
      };
    });
  }

  async sweepStaleness(
    nowUtc: Date = new Date(),
    pollIntervalSeconds?: number,
  ): Promise<StalenessSweepResult> {
    const thresholds = await this.getFreshnessThresholds(pollIntervalSeconds);
    const vehicles = await this.prisma.vehicle.findMany({
      where: {
        status: { not: 'ARCHIVED' },
        archivedAt: null,
        OR: [
          { positionSource: null },
          {
            positionSource: {
              notIn: [
                GpsSource.MANUAL_ADMIN as PrismaGpsSource,
                GpsSource.MANUAL_DRIVER as PrismaGpsSource,
              ],
            },
          },
        ],
      },
      select: {
        id: true,
        lastGpsRecordedAt: true,
        locationFreshness: true,
        positionSource: true,
        gpsDevice: {
          select: {
            id: true,
            lastFreshness: true,
          },
        },
      },
    });

    const transitions: StalenessSweepTransition[] = [];
    let transitionedToLive = 0;
    let transitionedToStale = 0;
    let transitionedToOffline = 0;
    let transitionedToUnknown = 0;

    for (const vehicle of vehicles) {
      if (isManualGpsSource(vehicle.positionSource)) {
        continue;
      }

      const computed = classifyLocationFreshness(
        vehicle.lastGpsRecordedAt,
        nowUtc,
        thresholds,
        false,
        vehicle.positionSource as GpsSource | null,
      );
      const targetFreshness: LocationFreshness =
        vehicle.locationFreshness === LocationFreshness.OFFLINE &&
        computed !== LocationFreshness.UNKNOWN
          ? LocationFreshness.OFFLINE
          : computed;

      const vehicleChanged = targetFreshness !== vehicle.locationFreshness;
      const deviceChanged = Boolean(
        vehicle.gpsDevice && vehicle.gpsDevice.lastFreshness !== targetFreshness,
      );

      if (!vehicleChanged && !deviceChanged) {
        continue;
      }

      const sweepOutcome = await this.applyFreshnessSweepTransitionTx(
        vehicle,
        targetFreshness,
        vehicleChanged,
        deviceChanged,
      );

      if (!sweepOutcome.applied) {
        continue;
      }

      if (vehicleChanged) {
        await this.updateCachedFreshness(
          vehicle.id,
          targetFreshness,
          vehicle.lastGpsRecordedAt,
        );

        if (targetFreshness === LocationFreshness.LIVE) transitionedToLive += 1;
        else if (targetFreshness === LocationFreshness.STALE) transitionedToStale += 1;
        else if (targetFreshness === LocationFreshness.OFFLINE) transitionedToOffline += 1;
        else transitionedToUnknown += 1;

        transitions.push({
          vehicleId: vehicle.id,
          deviceId: vehicle.gpsDevice?.id ?? null,
          previousFreshness: vehicle.locationFreshness as LocationFreshness,
          nextFreshness: targetFreshness,
        });

        this.gpsEvents.emitFreshnessChanged({
          vehicleId: vehicle.id,
          deviceId: vehicle.gpsDevice?.id ?? null,
          previousFreshness: vehicle.locationFreshness as LocationFreshness,
          nextFreshness: targetFreshness,
          lastGpsRecordedAt: vehicle.lastGpsRecordedAt,
          evaluatedAt: nowUtc,
        });
      }
    }

    return {
      evaluated: vehicles.length,
      transitionedToLive,
      transitionedToStale,
      transitionedToOffline,
      transitionedToUnknown,
      transitions,
    };
  }

  /**
   * Atomically applies a staleness freshness transition under `vehicles -> gps_devices` row locks
   * and optimistic `lastGpsRecordedAt`/`locationFreshness` predicates so newer fixes are never regressed.
   */
  private async applyFreshnessSweepTransitionTx(
    vehicle: {
      id: string;
      lastGpsRecordedAt: Date | null;
      locationFreshness: string;
      gpsDevice: { id: string; lastFreshness: string } | null;
    },
    targetFreshness: LocationFreshness,
    vehicleChanged: boolean,
    deviceChanged: boolean,
  ): Promise<{ applied: boolean }> {
    return this.prisma.$transaction(async (tx) => {
      await lockRowForUpdate(tx, 'vehicles', vehicle.id);
      if (vehicle.gpsDevice) {
        await lockRowForUpdate(tx, 'gps_devices', vehicle.gpsDevice.id);
      }

      if (vehicleChanged) {
        const updated = await tx.vehicle.updateMany({
          where: {
            id: vehicle.id,
            lastGpsRecordedAt: vehicle.lastGpsRecordedAt,
            locationFreshness: vehicle.locationFreshness as LocationFreshness,
            status: { not: 'ARCHIVED' },
            archivedAt: null,
            OR: [
              { positionSource: null },
              {
                positionSource: {
                  notIn: [
                    GpsSource.MANUAL_ADMIN as PrismaGpsSource,
                    GpsSource.MANUAL_DRIVER as PrismaGpsSource,
                  ],
                },
              },
            ],
          },
          data: { locationFreshness: targetFreshness },
        });
        if (updated.count === 0) {
          return { applied: false };
        }
      } else {
        const currentVehicle = await tx.vehicle.findUnique({
          where: { id: vehicle.id },
          select: {
            lastGpsRecordedAt: true,
            locationFreshness: true,
            positionSource: true,
            status: true,
            archivedAt: true,
          },
        });
        const currentRecordedMs = currentVehicle?.lastGpsRecordedAt?.getTime() ?? null;
        const snapshotRecordedMs = vehicle.lastGpsRecordedAt?.getTime() ?? null;
        if (
          !currentVehicle ||
          currentVehicle.status === 'ARCHIVED' ||
          currentVehicle.archivedAt !== null ||
          isManualGpsSource(currentVehicle.positionSource) ||
          currentVehicle.locationFreshness !== vehicle.locationFreshness ||
          currentRecordedMs !== snapshotRecordedMs
        ) {
          return { applied: false };
        }
      }

      if (deviceChanged && vehicle.gpsDevice) {
        await tx.gPSDevice.updateMany({
          where: {
            id: vehicle.gpsDevice.id,
            vehicleId: vehicle.id,
            lastFreshness: vehicle.gpsDevice.lastFreshness as LocationFreshness,
          },
          data: { lastFreshness: targetFreshness },
        });
      }

      return { applied: true };
    });
  }

  async readVehicleSnapshotCache(vehicleId: string): Promise<CachedVehicleGpsSnapshot | null> {
    const client = this.getReadyRedisClient();
    if (!client) {
      return null;
    }
    try {
      const raw = await client.get(`${REDIS_LATEST_KEY_PREFIX}${vehicleId}`);
      if (!raw) return null;
      return JSON.parse(raw) as CachedVehicleGpsSnapshot;
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Redis read failure';
      this.logger.warn(`Failed reading cached GPS snapshot: ${sanitizeErrorMessage(msg)}`);
      return null;
    }
  }

  async cacheManualVehicleSnapshot(snapshot: CachedVehicleGpsSnapshot): Promise<void> {
    await this.writeSnapshotPayload(snapshot.vehicleId, snapshot);
  }

  async deleteVehicleSnapshotCache(vehicleId: string): Promise<void> {
    const client = this.getReadyRedisClient();
    if (!client?.del) {
      return;
    }
    try {
      await client.del(`${REDIS_LATEST_KEY_PREFIX}${vehicleId}`);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Redis delete failure';
      this.logger.warn(`Failed clearing cached GPS snapshot: ${sanitizeErrorMessage(msg)}`);
    }
  }

  private async writeVehicleSnapshotCache(position: NormalizedGpsPosition): Promise<void> {
    const payload: CachedVehicleGpsSnapshot = {
      vehicleId: position.vehicleId,
      deviceId: position.deviceId,
      externalDeviceId: position.externalDeviceId ?? null,
      latitude: position.latitude,
      longitude: position.longitude,
      speedKmh: position.speed,
      headingDeg: position.heading,
      locationFreshness: position.locationFreshness,
      source: position.source,
      recordedAt: position.recordedAt.toISOString(),
      receivedAt: position.receivedAt.toISOString(),
    };
    await this.writeSnapshotPayload(position.vehicleId, payload);
  }

  private async writeSnapshotPayload(
    vehicleId: string,
    payload: CachedVehicleGpsSnapshot,
  ): Promise<void> {
    const client = this.getReadyRedisClient();
    if (!client) {
      return;
    }
    try {
      await client.set(
        `${REDIS_LATEST_KEY_PREFIX}${vehicleId}`,
        JSON.stringify(payload),
        'EX',
        REDIS_LATEST_TTL_SECONDS,
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Redis write failure';
      this.logger.warn(`Failed caching latest GPS snapshot: ${sanitizeErrorMessage(msg)}`);
    }
  }

  private async updateCachedFreshness(
    vehicleId: string,
    nextFreshness: LocationFreshness,
    expectedLastGpsRecordedAt?: Date | null,
  ): Promise<void> {
    const client = this.getReadyRedisClient();
    if (!client) {
      return;
    }
    try {
      const key = `${REDIS_LATEST_KEY_PREFIX}${vehicleId}`;
      const raw = await client.get(key);
      if (!raw) return;
      const parsed = JSON.parse(raw) as CachedVehicleGpsSnapshot;
      if (expectedLastGpsRecordedAt !== undefined) {
        const cachedMs = parsed.recordedAt ? Date.parse(parsed.recordedAt) : Number.NaN;
        if (
          expectedLastGpsRecordedAt === null ||
          (Number.isFinite(cachedMs) && cachedMs > expectedLastGpsRecordedAt.getTime())
        ) {
          return;
        }
      }
      parsed.locationFreshness = nextFreshness;
      await client.set(key, JSON.stringify(parsed), 'EX', REDIS_LATEST_TTL_SECONDS);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Redis freshness update failure';
      this.logger.warn(`Failed updating cached GPS freshness: ${sanitizeErrorMessage(msg)}`);
    }
  }

  private getReadyRedisClient(): {
    get: (key: string) => Promise<string | null>;
    set: (key: string, val: string, mode: string, ttl: number) => Promise<unknown>;
    del?: (key: string) => Promise<unknown>;
  } | null {
    if (typeof this.redis?.getClient !== 'function') {
      return null;
    }
    const client = this.redis.getClient() as unknown as {
      status?: string;
      get?: (key: string) => Promise<string | null>;
      set?: (key: string, val: string, mode: string, ttl: number) => Promise<unknown>;
      del?: (key: string) => Promise<unknown>;
    };
    if (!client || typeof client.get !== 'function' || typeof client.set !== 'function') {
      return null;
    }
    if (typeof client.status === 'string' && client.status !== 'ready') {
      return null;
    }
    return {
      get: client.get.bind(client),
      set: client.set.bind(client),
      ...(typeof client.del === 'function' ? { del: client.del.bind(client) } : {}),
    };
  }
}
