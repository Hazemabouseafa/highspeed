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
import { GpsErrorCode, LocationFreshness } from '@smart-fleet/shared/enums';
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
  deviceId: string;
  externalDeviceId: string;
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

    const txResult = await this.prisma.$transaction(async (tx): Promise<IngestPositionResult> => {
      await lockRowForUpdate(tx, 'vehicles', deviceLookup.vehicleId!);
      await lockRowForUpdate(tx, 'gps_devices', deviceLookup.id);

      const device = await tx.gPSDevice.findUnique({
        where: { id: deviceLookup.id },
        select: {
          id: true,
          isActive: true,
          vehicleId: true,
        },
      });
      if (!device || !device.vehicleId) {
        return {
          accepted: false,
          status: 'DEVICE_UNLINKED',
          vehicleId: null,
          deviceId: deviceLookup.id,
          isSpikeFlagged: false,
          errorCode: GpsErrorCode.GPS_DEVICE_UNLINKED,
          reason: 'GPS device is not linked to a vehicle',
        };
      }
      if (!device.isActive) {
        return {
          accepted: false,
          status: 'DEVICE_INACTIVE',
          vehicleId: device.vehicleId,
          deviceId: device.id,
          isSpikeFlagged: false,
          errorCode: GpsErrorCode.GPS_DEVICE_UNLINKED,
          reason: 'GPS device is marked inactive',
        };
      }

      const vehicle = await tx.vehicle.findUnique({
        where: { id: device.vehicleId },
        select: SAFE_GPS_VEHICLE_SUMMARY_SELECT,
      });
      if (!vehicle || vehicle.status === 'ARCHIVED') {
        return {
          accepted: false,
          status: 'VEHICLE_ARCHIVED',
          vehicleId: device.vehicleId,
          deviceId: device.id,
          isSpikeFlagged: false,
          errorCode: 'VEHICLE_ARCHIVED',
          reason: 'Vehicle is missing or archived',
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
          accepted: false,
          status: 'REJECTED_INVALID',
          vehicleId: vehicle.id,
          deviceId: device.id,
          isSpikeFlagged: false,
          errorCode: normalized.errorCode,
          reason: normalized.reason,
        };
      }

      if (
        vehicle.lastGpsRecordedAt &&
        normalized.position.recordedAt.getTime() <= vehicle.lastGpsRecordedAt.getTime()
      ) {
        return {
          accepted: false,
          status: 'STALE_TIMESTAMP_IGNORED',
          vehicleId: vehicle.id,
          deviceId: device.id,
          isSpikeFlagged: false,
          errorCode: 'GPS_STALE_TIMESTAMP',
          reason: 'Incoming GPS recordedAt is older than or equal to vehicle.lastGpsRecordedAt',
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
        accepted: true,
        status: isSpikeFlagged ? 'SPIKE_FLAGGED' : 'INGESTED',
        vehicleId: vehicle.id,
        deviceId: device.id,
        positionId,
        isSpikeFlagged,
        position: normalized.position,
      };
    });

    if (txResult.accepted && txResult.position) {
      if (!txResult.isSpikeFlagged) {
        await this.writeVehicleSnapshotCache(txResult.position);
      }

      this.gpsEvents.emitPositionUpdated({
        vehicleId: txResult.position.vehicleId,
        deviceId: txResult.position.deviceId,
        externalDeviceId: txResult.position.externalDeviceId,
        latitude: txResult.position.latitude,
        longitude: txResult.position.longitude,
        speedKmh: txResult.position.speed,
        headingDeg: txResult.position.heading,
        locationFreshness: txResult.position.locationFreshness,
        source: txResult.position.source,
        isSpikeFlagged: txResult.isSpikeFlagged,
        recordedAt: txResult.position.recordedAt,
        receivedAt: txResult.position.receivedAt,
      });
    }

    return txResult;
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
      },
      select: {
        id: true,
        lastGpsRecordedAt: true,
        locationFreshness: true,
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
      const computed = classifyLocationFreshness(
        vehicle.lastGpsRecordedAt,
        nowUtc,
        thresholds,
        false,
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

      await this.prisma.$transaction(async (tx) => {
        if (vehicleChanged) {
          await tx.vehicle.update({
            where: { id: vehicle.id },
            data: { locationFreshness: targetFreshness },
          });
        }
        if (deviceChanged && vehicle.gpsDevice) {
          await tx.gPSDevice.update({
            where: { id: vehicle.gpsDevice.id },
            data: { lastFreshness: targetFreshness },
          });
        }
      });

      if (vehicleChanged) {
        await this.updateCachedFreshness(vehicle.id, targetFreshness);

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

  private async writeVehicleSnapshotCache(position: NormalizedGpsPosition): Promise<void> {
    const client = this.getReadyRedisClient();
    if (!client) {
      return;
    }
    const payload: CachedVehicleGpsSnapshot = {
      vehicleId: position.vehicleId,
      deviceId: position.deviceId,
      externalDeviceId: position.externalDeviceId,
      latitude: position.latitude,
      longitude: position.longitude,
      speedKmh: position.speed,
      headingDeg: position.heading,
      locationFreshness: position.locationFreshness,
      source: position.source,
      recordedAt: position.recordedAt.toISOString(),
      receivedAt: position.receivedAt.toISOString(),
    };
    try {
      await client.set(
        `${REDIS_LATEST_KEY_PREFIX}${position.vehicleId}`,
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
  } | null {
    if (typeof this.redis?.getClient !== 'function') {
      return null;
    }
    const client = this.redis.getClient() as unknown as {
      status?: string;
      get?: (key: string) => Promise<string | null>;
      set?: (key: string, val: string, mode: string, ttl: number) => Promise<unknown>;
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
    };
  }
}
