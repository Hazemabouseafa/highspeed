import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { classifyLocationFreshness } from '@smart-fleet/shared/contracts/gps';
import {
  GpsErrorCode,
  LocationFreshness,
  deriveTelemetryMode,
  type GpsSource,
  type UserRole,
} from '@smart-fleet/shared/enums';
import { isUniqueConstraintError } from '../../common/utils/prisma-errors';
import { lockRowForUpdate } from '../../common/utils/prisma-locks';
import { redactSensitiveText } from '../../common/utils/redact';
import type { AppEnv } from '../../config/env';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { GpsEventsService } from './gps.events';
import {
  GpsIngestionService,
  type IngestBatchResult,
  type StalenessSweepResult,
} from './gps-ingestion.service';
import {
  GpsProviderError,
  type GpsProviderCapabilities,
} from './gps-provider.interface';
import { GpsProviderRegistry } from './gps-provider.registry';
import {
  SAFE_GPS_DEVICE_SELECT,
  SAFE_GPS_OUTAGE_SELECT,
  SAFE_GPS_POSITION_SELECT,
  SAFE_GPS_VEHICLE_SUMMARY_SELECT,
  sanitizeGpsMetadata,
  toGpsDeviceDto,
  toGpsOutageDto,
  type CreateGpsDeviceInput,
  type GpsDeviceDto,
  type GpsDeviceRowForDto,
  type GpsOutageRowForDto,
  type GpsPositionDto,
  type GpsProviderOutageDto,
  type ListGpsDevicesQuery,
  type ListLivePositionsQuery,
  type LivePositionsResponse,
  type LiveVehiclePositionDto,
  type PaginatedGpsDevicesResponse,
  type PaginatedGpsHistoryResponse,
  type PollNowBodyInput,
  type UpdateGpsDeviceInput,
  type VehicleGpsHistoryQuery,
} from './gps.schemas';

const CIRCUIT_BREAKER_THRESHOLD = 5;

export interface GpsActorContext {
  userId?: string | null;
  actorRole?: UserRole | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  traceId?: string | null;
}

export interface GpsReadinessTelemetry {
  provider: string;
  configured: boolean;
  healthy: boolean;
  circuitState: 'CLOSED' | 'OPEN' | 'HALF_OPEN';
  lastSuccessfulSyncAt: string | null;
  reasonCode?: string;
  errorCode?: string;
}

export interface AdminGpsHealthResponse extends GpsReadinessTelemetry {
  consecutiveFailures: number;
  lastErrorAt: string | null;
  capabilities: GpsProviderCapabilities | null;
  activeOutage: GpsProviderOutageDto | null;
  recentOutages: GpsProviderOutageDto[];
  devicesSummary: {
    totalDevices: number;
    activeDevices: number;
    linkedDevices: number;
    countsByFreshness: Record<LocationFreshness, number>;
  };
}

export type PollNowResponse =
  | {
      ok: true;
      providerKey: string;
      polledAt: Date;
      fetchedCount: number;
      resolvedOutagesCount: number;
      ingestion: IngestBatchResult;
      sweep: StalenessSweepResult;
      outage: null;
    }
  | {
      ok: false;
      providerKey: string;
      polledAt: Date;
      errorCode: string;
      message: string;
      circuitState: 'CLOSED' | 'OPEN' | 'HALF_OPEN';
      consecutiveFailures: number;
      outage: GpsProviderOutageDto;
      ingestion: null;
    };

function normalizeCircuitState(raw: string | undefined): 'CLOSED' | 'OPEN' | 'HALF_OPEN' {
  if (raw === 'OPEN' || raw === 'HALF_OPEN') {
    return raw;
  }
  return 'CLOSED';
}

@Injectable()
export class GpsService {
  private readonly lastSuccessfulSyncAtByProvider = new Map<string, Date>();

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(GpsProviderRegistry) private readonly providerRegistry: GpsProviderRegistry,
    @Inject(GpsIngestionService) private readonly ingestionService: GpsIngestionService,
    @Inject(GpsEventsService) private readonly gpsEvents: GpsEventsService,
    @Optional()
    @Inject(ConfigService)
    private readonly configService?: ConfigService<AppEnv>,
  ) {}

  async getReadinessTelemetry(): Promise<GpsReadinessTelemetry> {
    let configStatus;
    try {
      configStatus = this.providerRegistry.getConfigStatus();
    } catch (error) {
      const errorCode =
        error instanceof GpsProviderError
          ? (error.contractStatus ?? error.errorCode)
          : 'GPS_PROVIDER_UNCONFIGURED';
      return {
        provider: 'unknown',
        configured: false,
        healthy: false,
        circuitState: 'CLOSED',
        lastSuccessfulSyncAt: null,
        errorCode,
      };
    }

    if (configStatus.reasonCode === 'GPS_MOCK_FORBIDDEN_IN_PRODUCTION') {
      return {
        provider: configStatus.provider,
        configured: false,
        healthy: false,
        circuitState: 'CLOSED',
        lastSuccessfulSyncAt: null,
        errorCode: 'GPS_MOCK_FORBIDDEN_IN_PRODUCTION',
      };
    }

    const provider = this.providerRegistry.getProvider(configStatus.provider);
    const [providerHealth, openOutage] = await Promise.all([
      provider.healthCheck(),
      this.findOpenOutageSafe(configStatus.provider),
    ]);

    const trackedSyncAt = this.lastSuccessfulSyncAtByProvider.get(configStatus.provider) ?? null;
    const effectiveSyncAt =
      providerHealth.lastSuccessfulSyncAt && trackedSyncAt
        ? providerHealth.lastSuccessfulSyncAt.getTime() >= trackedSyncAt.getTime()
          ? providerHealth.lastSuccessfulSyncAt
          : trackedSyncAt
        : (providerHealth.lastSuccessfulSyncAt ?? trackedSyncAt);

    if (openOutage) {
      return {
        provider: configStatus.provider,
        configured: configStatus.configured,
        healthy: false,
        circuitState: normalizeCircuitState(openOutage.circuitState),
        lastSuccessfulSyncAt: effectiveSyncAt ? effectiveSyncAt.toISOString() : null,
        errorCode: openOutage.errorCode,
      };
    }

    return {
      provider: configStatus.provider,
      configured: configStatus.configured,
      healthy: providerHealth.healthy,
      circuitState: providerHealth.circuitState,
      lastSuccessfulSyncAt: effectiveSyncAt ? effectiveSyncAt.toISOString() : null,
      ...(configStatus.reasonCode === 'MANUAL_OPERATIONS_MODE'
        ? { reasonCode: 'MANUAL_OPERATIONS_MODE' }
        : {}),
      ...(providerHealth.lastErrorCode ? { errorCode: providerHealth.lastErrorCode } : {}),
    };
  }

  async getAdminGpsHealth(): Promise<AdminGpsHealthResponse> {
    const telemetry = await this.getReadinessTelemetry();
    let capabilities: GpsProviderCapabilities | null = null;
    let providerHealthLastErrorAt: Date | null = null;
    let providerConsecutiveFailures = 0;

    if (
      telemetry.errorCode !== 'GPS_MOCK_FORBIDDEN_IN_PRODUCTION' &&
      telemetry.errorCode !== 'GPS_PROVIDER_UNCONFIGURED'
    ) {
      try {
        const provider = this.providerRegistry.getProvider(telemetry.provider);
        capabilities = provider.getCapabilities();
        const h = await provider.healthCheck();
        providerHealthLastErrorAt = h.lastErrorAt;
        providerConsecutiveFailures = h.consecutiveFailures;
      } catch {
        capabilities = null;
      }
    }

    const [openOutage, recentOutageRows, deviceRows] = await Promise.all([
      this.findOpenOutageSafe(telemetry.provider),
      this.listRecentOutagesSafe(telemetry.provider, 10),
      this.prisma.gPSDevice.findMany({
        select: {
          isActive: true,
          vehicleId: true,
          lastFreshness: true,
        },
      }),
    ]);

    const countsByFreshness: Record<LocationFreshness, number> = {
      LIVE: 0,
      STALE: 0,
      OFFLINE: 0,
      UNKNOWN: 0,
    };
    let activeDevices = 0;
    let linkedDevices = 0;
    for (const d of deviceRows) {
      if (d.isActive) activeDevices += 1;
      if (d.vehicleId) linkedDevices += 1;
      const key = d.lastFreshness as LocationFreshness;
      countsByFreshness[key] = (countsByFreshness[key] ?? 0) + 1;
    }

    return {
      ...telemetry,
      consecutiveFailures: openOutage?.consecutiveFailures ?? providerConsecutiveFailures,
      lastErrorAt: openOutage
        ? openOutage.startedAt.toISOString()
        : providerHealthLastErrorAt
          ? providerHealthLastErrorAt.toISOString()
          : null,
      capabilities,
      activeOutage: openOutage ? toGpsOutageDto(openOutage) : null,
      recentOutages: recentOutageRows.map(toGpsOutageDto),
      devicesSummary: {
        totalDevices: deviceRows.length,
        activeDevices,
        linkedDevices,
        countsByFreshness,
      },
    };
  }

  async listDevices(query: ListGpsDevicesQuery): Promise<PaginatedGpsDevicesResponse> {
    const vehicleFilter: Prisma.GPSDeviceWhereInput =
      query.linked === true
        ? { vehicleId: { not: null } }
        : query.linked === false
          ? { vehicleId: null }
          : {};

    const where: Prisma.GPSDeviceWhereInput = {
      ...vehicleFilter,
      ...(query.providerKey ? { providerKey: query.providerKey } : {}),
      ...(query.isActive !== undefined ? { isActive: query.isActive } : {}),
      ...(query.freshness ? { lastFreshness: query.freshness } : {}),
      ...(query.search
        ? {
            OR: [
              { externalDeviceId: { contains: query.search, mode: 'insensitive' } },
              { imei: { contains: query.search, mode: 'insensitive' } },
              { label: { contains: query.search, mode: 'insensitive' } },
              { vehicle: { plateNumber: { contains: query.search, mode: 'insensitive' } } },
              { vehicle: { fleetCode: { contains: query.search, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await Promise.all([
      this.prisma.gPSDevice.findMany({
        where,
        select: {
          ...SAFE_GPS_DEVICE_SELECT,
          vehicle: { select: SAFE_GPS_VEHICLE_SUMMARY_SELECT },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.gPSDevice.count({ where }),
    ]);

    return {
      items: (rows as unknown as GpsDeviceRowForDto[]).map(toGpsDeviceDto),
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }

  async createDevice(
    input: CreateGpsDeviceInput,
    actor: GpsActorContext,
  ): Promise<GpsDeviceDto> {
    let providerKey = input.providerKey;
    if (!providerKey) {
      let configuredKey;
      try {
        configuredKey = this.providerRegistry.getConfiguredProviderKey();
      } catch (error) {
        this.rethrowMappedProviderConfigError(error);
        throw error;
      }
      if (configuredKey === 'manual') {
        throw new ConflictException({
          errorCode: GpsErrorCode.GPS_PROVIDER_MANUAL_MODE,
          message:
            'النظام يعمل في الوضع اليدوي (GPS_PROVIDER=manual)؛ يرجى تحديد providerKey صراحةً عند ربط جهاز تتبع',
        });
      }
      providerKey = configuredKey;
    }
    const resolvedProviderKey = providerKey;
    const sanitizedMetadata = sanitizeGpsMetadata(input.metadata);

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        if (input.vehicleId) {
          await lockRowForUpdate(tx, 'vehicles', input.vehicleId);
          await this.assertVehicleLinkEligibleInTx(tx, input.vehicleId, null);
        }

        const existingKey = await tx.gPSDevice.findUnique({
          where: {
            providerKey_externalDeviceId: {
              providerKey: resolvedProviderKey,
              externalDeviceId: input.externalDeviceId,
            },
          },
          select: { id: true },
        });
        if (existingKey) {
          throw new ConflictException({
            errorCode: 'GPS_DEVICE_CONFLICT',
            message: 'جهاز التتبع مسجل بالفعل لهذا المزود',
          });
        }

        if (input.imei) {
          const existingImei = await tx.gPSDevice.findUnique({
            where: { imei: input.imei },
            select: { id: true },
          });
          if (existingImei) {
            throw new ConflictException({
              errorCode: 'GPS_DEVICE_IMEI_CONFLICT',
              message: 'رقم IMEI مسجل لجهاز آخر بالفعل',
            });
          }
        }

        const device = await tx.gPSDevice.create({
          data: {
            providerKey: resolvedProviderKey,
            externalDeviceId: input.externalDeviceId,
            imei: input.imei ?? null,
            label: input.label ?? null,
            vehicleId: input.vehicleId ?? null,
            isActive: input.isActive,
            ...(sanitizedMetadata !== null
              ? { metadata: sanitizedMetadata as Prisma.InputJsonValue }
              : {}),
          },
          select: {
            ...SAFE_GPS_DEVICE_SELECT,
            vehicle: { select: SAFE_GPS_VEHICLE_SUMMARY_SELECT },
          },
        });

        await this.auditService.record(
          {
            actorUserId: actor.userId ?? null,
            actorRole: actor.actorRole ?? null,
            action: 'GPS_DEVICE_CREATED',
            entityType: 'GPSDevice',
            entityId: device.id,
            afterState: {
              deviceId: device.id,
              providerKey: device.providerKey,
              externalDeviceId: device.externalDeviceId,
              imei: device.imei,
              label: device.label,
              vehicleId: device.vehicleId,
              isActive: device.isActive,
              metadata: sanitizedMetadata,
            },
            ipAddress: actor.ipAddress ?? null,
            userAgent: actor.userAgent ?? null,
            traceId: actor.traceId ?? null,
          },
          tx,
        );

        return device;
      });

      return toGpsDeviceDto(created as unknown as GpsDeviceRowForDto);
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException({
          errorCode: 'GPS_DEVICE_CONFLICT',
          message: 'تعارض في بيانات جهاز التتبع أو المركبة المرتبطة',
        });
      }
      throw error;
    }
  }

  async updateDevice(
    deviceId: string,
    input: UpdateGpsDeviceInput,
    actor: GpsActorContext,
  ): Promise<GpsDeviceDto> {
    const sanitizedMetadata =
      input.metadata !== undefined ? sanitizeGpsMetadata(input.metadata) : undefined;

    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        if (input.vehicleId) {
          await lockRowForUpdate(tx, 'vehicles', input.vehicleId);
        }
        await lockRowForUpdate(tx, 'gps_devices', deviceId);

        const existing = await tx.gPSDevice.findUnique({
          where: { id: deviceId },
          select: SAFE_GPS_DEVICE_SELECT,
        });
        if (!existing) {
          throw new NotFoundException({
            errorCode: 'GPS_DEVICE_NOT_FOUND',
            message: 'جهاز التتبع غير موجود',
          });
        }

        if (input.vehicleId !== undefined && input.vehicleId !== null) {
          await this.assertVehicleLinkEligibleInTx(tx, input.vehicleId, deviceId);
        }

        if (input.imei !== undefined && input.imei !== null && input.imei !== existing.imei) {
          const dupImei = await tx.gPSDevice.findUnique({
            where: { imei: input.imei },
            select: { id: true },
          });
          if (dupImei && dupImei.id !== deviceId) {
            throw new ConflictException({
              errorCode: 'GPS_DEVICE_IMEI_CONFLICT',
              message: 'رقم IMEI مسجل لجهاز آخر بالفعل',
            });
          }
        }

        const nextDevice = await tx.gPSDevice.update({
          where: { id: deviceId },
          data: {
            ...(input.imei !== undefined ? { imei: input.imei } : {}),
            ...(input.label !== undefined ? { label: input.label } : {}),
            ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
            ...(input.vehicleId !== undefined ? { vehicleId: input.vehicleId } : {}),
            ...(sanitizedMetadata !== undefined
              ? {
                  metadata:
                    sanitizedMetadata === null
                      ? Prisma.DbNull
                      : (sanitizedMetadata as Prisma.InputJsonValue),
                }
              : {}),
          },
          select: {
            ...SAFE_GPS_DEVICE_SELECT,
            vehicle: { select: SAFE_GPS_VEHICLE_SUMMARY_SELECT },
          },
        });

        await this.auditService.record(
          {
            actorUserId: actor.userId ?? null,
            actorRole: actor.actorRole ?? null,
            action: 'GPS_DEVICE_UPDATED',
            entityType: 'GPSDevice',
            entityId: deviceId,
            beforeState: {
              imei: existing.imei,
              label: existing.label,
              vehicleId: existing.vehicleId,
              isActive: existing.isActive,
            },
            afterState: {
              imei: nextDevice.imei,
              label: nextDevice.label,
              vehicleId: nextDevice.vehicleId,
              isActive: nextDevice.isActive,
              ...(input.reason ? { reason: input.reason } : {}),
            },
            ipAddress: actor.ipAddress ?? null,
            userAgent: actor.userAgent ?? null,
            traceId: actor.traceId ?? null,
          },
          tx,
        );

        return nextDevice;
      });

      return toGpsDeviceDto(updated as unknown as GpsDeviceRowForDto);
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException({
          errorCode: 'GPS_DEVICE_CONFLICT',
          message: 'تعارض في بيانات جهاز التتبع أو المركبة المرتبطة',
        });
      }
      throw error;
    }
  }

  async listLivePositions(query: ListLivePositionsQuery): Promise<LivePositionsResponse> {
    const nowUtc = new Date();
    const thresholds = await this.ingestionService.getFreshnessThresholds();

    const where: Prisma.VehicleWhereInput = {
      status: 'ACTIVE',
      archivedAt: null,
      ...(query.search
        ? {
            OR: [
              { plateNumber: { contains: query.search, mode: 'insensitive' } },
              { fleetCode: { contains: query.search, mode: 'insensitive' } },
              { make: { contains: query.search, mode: 'insensitive' } },
              { model: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const rows = await this.prisma.vehicle.findMany({
      where,
      select: {
        ...SAFE_GPS_VEHICLE_SUMMARY_SELECT,
        gpsDevice: {
          select: {
            id: true,
            providerKey: true,
            externalDeviceId: true,
            isActive: true,
            lastSeenAt: true,
          },
        },
        assignments: {
          where: { isCurrent: true },
          take: 1,
          select: {
            driver: {
              select: {
                id: true,
                user: {
                  select: {
                    fullName: true,
                    phone: true,
                  },
                },
              },
            },
          },
        },
      },
      orderBy: [{ fleetCode: 'asc' }, { id: 'asc' }],
    });

    const summary: Record<LocationFreshness, number> = {
      LIVE: 0,
      STALE: 0,
      OFFLINE: 0,
      UNKNOWN: 0,
    };

    const allEvaluated: LiveVehiclePositionDto[] = [];
    for (const row of rows) {
      const positionSource = (row.positionSource ?? null) as GpsSource | null;
      const computedFreshness = classifyLocationFreshness(
        row.lastGpsRecordedAt,
        nowUtc,
        thresholds,
        row.locationFreshness === LocationFreshness.OFFLINE,
        positionSource,
      );

      summary[computedFreshness] = (summary[computedFreshness] ?? 0) + 1;

      if (query.freshness && computedFreshness !== query.freshness) {
        continue;
      }

      const ageSeconds = row.lastGpsRecordedAt
        ? Math.max(0, Math.floor((nowUtc.getTime() - row.lastGpsRecordedAt.getTime()) / 1000))
        : null;
      const activeDriver = row.assignments?.[0]?.driver ?? null;
      const hasCoordinates = row.lastLatitude !== null && row.lastLongitude !== null;

      allEvaluated.push({
        vehicleId: row.id,
        plateNumber: row.plateNumber,
        fleetCode: row.fleetCode,
        make: row.make,
        model: row.model,
        vehicleType: row.vehicleType,
        seatCapacity: row.seatCapacity,
        status: row.status,
        latitude: row.lastLatitude ?? null,
        longitude: row.lastLongitude ?? null,
        speedKmh: row.lastSpeedKmh ?? null,
        headingDeg: row.lastHeadingDeg ?? null,
        locationFreshness: computedFreshness,
        positionSource,
        manualZoneNameAr: row.manualZoneNameAr ?? null,
        isManualDispatchEnabled: row.isManualDispatchEnabled ?? true,
        telemetryMode: deriveTelemetryMode(computedFreshness, positionSource, hasCoordinates),
        lastGpsRecordedAt: row.lastGpsRecordedAt ?? null,
        lastGpsReceivedAt: row.lastGpsReceivedAt ?? null,
        ageSeconds,
        device: row.gpsDevice
          ? {
              id: row.gpsDevice.id,
              providerKey: row.gpsDevice.providerKey,
              externalDeviceId: row.gpsDevice.externalDeviceId,
              isActive: row.gpsDevice.isActive,
              lastSeenAt: row.gpsDevice.lastSeenAt ?? null,
            }
          : null,
        currentDriver:
          activeDriver && activeDriver.user
            ? {
                driverId: activeDriver.id,
                fullName: activeDriver.user.fullName,
                phone: activeDriver.user.phone,
              }
            : null,
      });
    }

    const total = allEvaluated.length;
    const skip = (query.page - 1) * query.limit;
    const items = allEvaluated.slice(skip, skip + query.limit);

    return {
      items,
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
      summary,
      generatedAtUtc: nowUtc.toISOString(),
    };
  }

  async getVehicleHistory(
    vehicleId: string,
    query: VehicleGpsHistoryQuery,
  ): Promise<PaginatedGpsHistoryResponse> {
    const vehicle = await this.prisma.vehicle.findUnique({
      where: { id: vehicleId },
      select: { id: true },
    });
    if (!vehicle) {
      throw new NotFoundException({
        errorCode: 'VEHICLE_NOT_FOUND',
        message: 'المركبة غير موجودة',
      });
    }

    const recordedAtFilter: Prisma.DateTimeFilter = {
      ...(query.from ? { gte: new Date(query.from) } : {}),
      ...(query.to ? { lte: new Date(query.to) } : {}),
    };

    const where: Prisma.GPSPositionWhereInput = {
      vehicleId,
      ...(query.from || query.to ? { recordedAt: recordedAtFilter } : {}),
      ...(query.includeSpikes === false ? { isSpikeFlagged: false } : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [items, total] = await Promise.all([
      this.prisma.gPSPosition.findMany({
        where,
        select: SAFE_GPS_POSITION_SELECT,
        orderBy: { recordedAt: 'desc' },
        skip,
        take: query.limit,
      }),
      this.prisma.gPSPosition.count({ where }),
    ]);

    return {
      vehicleId,
      items: items as GpsPositionDto[],
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }

  async pollNow(actor: GpsActorContext, input?: PollNowBodyInput): Promise<PollNowResponse> {
    let provider;
    try {
      provider = this.providerRegistry.getActiveProvider();
    } catch (error) {
      this.rethrowMappedProviderConfigError(error);
      throw error;
    }

    if (provider.providerKey === 'manual') {
      throw new ConflictException({
        errorCode: GpsErrorCode.GPS_PROVIDER_MANUAL_MODE,
        message:
          'نظام التتبع يعمل في الوضع اليدوي (GPS_PROVIDER=manual) ولا يدعم المزامنة الآلية مع مزود خارجي',
      });
    }

    const nowUtc = new Date();
    const capabilities = provider.getCapabilities();

    try {
      let targetDeviceIds = input?.externalDeviceIds ?? [];
      if (targetDeviceIds.length === 0) {
        const linkedDevices = await this.prisma.gPSDevice.findMany({
          where: {
            providerKey: provider.providerKey,
            isActive: true,
            vehicleId: { not: null },
          },
          select: { externalDeviceId: true },
        });
        targetDeviceIds = linkedDevices.map((d) => d.externalDeviceId);
      }

      await provider.authenticate();
      const rawPositions = await provider.fetchLatestPositions(
        targetDeviceIds.length > 0 ? targetDeviceIds : undefined,
      );

      const ingestion = await this.ingestionService.ingestRawPositions(
        provider.providerKey,
        rawPositions,
        {
          nowUtc,
          pollIntervalSeconds: capabilities.recommendedPollIntervalSeconds,
        },
      );
      const sweep = await this.ingestionService.sweepStaleness(
        nowUtc,
        capabilities.recommendedPollIntervalSeconds,
      );

      this.lastSuccessfulSyncAtByProvider.set(provider.providerKey, nowUtc);
      const resolvedOutagesCount = await this.resolveProviderOutages(provider.providerKey, nowUtc);

      await this.auditService.record({
        actorUserId: actor.userId ?? null,
        actorRole: actor.actorRole ?? null,
        action: 'GPS_POLL_EXECUTED',
        entityType: 'GpsProvider',
        entityId: provider.providerKey,
        afterState: {
          providerKey: provider.providerKey,
          fetchedCount: rawPositions.length,
          ingested: ingestion.ingested,
          rejected: ingestion.rejected,
          spikesFlagged: ingestion.spikesFlagged,
          resolvedOutagesCount,
        },
        ipAddress: actor.ipAddress ?? null,
        userAgent: actor.userAgent ?? null,
        traceId: actor.traceId ?? null,
      });

      return {
        ok: true,
        providerKey: provider.providerKey,
        polledAt: nowUtc,
        fetchedCount: rawPositions.length,
        resolvedOutagesCount,
        ingestion,
        sweep,
        outage: null,
      };
    } catch (error) {
      this.rethrowMappedProviderConfigError(error);

      const outage = await this.recordProviderOutage(provider.providerKey, error, nowUtc);

      await this.auditService.record({
        actorUserId: actor.userId ?? null,
        actorRole: actor.actorRole ?? null,
        action: 'GPS_POLL_FAILED',
        entityType: 'GpsProviderOutage',
        entityId: outage.id,
        afterState: {
          providerKey: provider.providerKey,
          errorCode: outage.errorCode,
          circuitState: outage.circuitState,
          consecutiveFailures: outage.consecutiveFailures,
          message: outage.message,
        },
        ipAddress: actor.ipAddress ?? null,
        userAgent: actor.userAgent ?? null,
        traceId: actor.traceId ?? null,
      });

      return {
        ok: false,
        providerKey: provider.providerKey,
        polledAt: nowUtc,
        errorCode: outage.errorCode,
        message: outage.message,
        circuitState: normalizeCircuitState(outage.circuitState),
        consecutiveFailures: outage.consecutiveFailures,
        outage,
        ingestion: null,
      };
    }
  }

  async ingestProviderWebhook(input: {
    headers?: Record<string, string | string[] | undefined>;
    rawBody?: Buffer;
    payload?: unknown;
    nowUtc?: Date;
  }): Promise<IngestBatchResult> {
    let provider;
    try {
      provider = this.providerRegistry.getActiveProvider();
    } catch (error) {
      this.rethrowMappedProviderConfigError(error);
      throw error;
    }

    if (provider.providerKey === 'manual') {
      throw new ConflictException({
        errorCode: GpsErrorCode.GPS_PROVIDER_MANUAL_MODE,
        message:
          'نظام التتبع يعمل في الوضع اليدوي (GPS_PROVIDER=manual) ولا يقبل إشعارات Webhook الخارجية',
      });
    }

    const nowUtc = input.nowUtc ?? new Date();
    const rawBody =
      input.rawBody ??
      Buffer.from(
        typeof input.payload === 'string' ? input.payload : JSON.stringify(input.payload ?? {}),
      );

    let rawPositions;
    try {
      if (!provider.parseWebhook) {
        throw new GpsProviderError(
          `Provider "${provider.providerKey}" does not support webhooks.`,
          GpsErrorCode.GPS_UNSUPPORTED_OPERATION,
        );
      }
      rawPositions = await provider.parseWebhook(input.headers ?? {}, rawBody);
    } catch (error) {
      this.rethrowMappedProviderConfigError(error);
      throw error;
    }

    return this.ingestionService.ingestRawPositions(provider.providerKey, rawPositions, {
      nowUtc,
      pollIntervalSeconds: provider.getCapabilities().recommendedPollIntervalSeconds,
    });
  }

  async recordProviderOutage(
    providerKey: string,
    error: unknown,
    nowUtc: Date = new Date(),
  ): Promise<GpsProviderOutageDto> {
    const rawMessage = error instanceof Error ? error.message : 'GPS provider sync failed';
    const sanitizedMessage = redactSensitiveText(
      rawMessage,
      this.getConfiguredItrackSecrets(),
    ).slice(0, 500);
    const errorCode =
      error instanceof GpsProviderError
        ? error.errorCode
        : GpsErrorCode.GPS_PROVIDER_UNAVAILABLE;

    const existingOpen = await this.prisma.gpsProviderOutage.findFirst({
      where: { providerKey, resolvedAt: null },
      orderBy: { startedAt: 'desc' },
      select: SAFE_GPS_OUTAGE_SELECT,
    });

    if (existingOpen) {
      const nextFailures = existingOpen.consecutiveFailures + 1;
      const nextCircuitState = nextFailures >= CIRCUIT_BREAKER_THRESHOLD ? 'OPEN' : 'CLOSED';

      const updated = await this.prisma.gpsProviderOutage.update({
        where: { id: existingOpen.id },
        data: {
          errorCode,
          circuitState: nextCircuitState,
          consecutiveFailures: nextFailures,
          message: sanitizedMessage,
        },
        select: SAFE_GPS_OUTAGE_SELECT,
      });

      const dto = toGpsOutageDto(updated as GpsOutageRowForDto);
      this.gpsEvents.emitOutageEvent({
        type: 'gps.outage.updated',
        providerKey,
        outageId: dto.id,
        errorCode: dto.errorCode,
        circuitState: dto.circuitState,
        consecutiveFailures: dto.consecutiveFailures,
        message: dto.message,
        timestampUtc: nowUtc,
      });
      return dto;
    }

    const created = await this.prisma.gpsProviderOutage.create({
      data: {
        providerKey,
        errorCode,
        circuitState: 'CLOSED',
        consecutiveFailures: 1,
        message: sanitizedMessage,
        startedAt: nowUtc,
      },
      select: SAFE_GPS_OUTAGE_SELECT,
    });

    const dto = toGpsOutageDto(created as GpsOutageRowForDto);
    this.gpsEvents.emitOutageEvent({
      type: 'gps.outage.opened',
      providerKey,
      outageId: dto.id,
      errorCode: dto.errorCode,
      circuitState: dto.circuitState,
      consecutiveFailures: dto.consecutiveFailures,
      message: dto.message,
      timestampUtc: nowUtc,
    });
    return dto;
  }

  async resolveProviderOutages(
    providerKey: string,
    nowUtc: Date = new Date(),
  ): Promise<number> {
    const openOutage = await this.prisma.gpsProviderOutage.findFirst({
      where: { providerKey, resolvedAt: null },
      orderBy: { startedAt: 'desc' },
      select: SAFE_GPS_OUTAGE_SELECT,
    });
    if (!openOutage) {
      return 0;
    }

    const res = await this.prisma.gpsProviderOutage.updateMany({
      where: { providerKey, resolvedAt: null },
      data: {
        resolvedAt: nowUtc,
        circuitState: 'CLOSED',
      },
    });

    if (res.count > 0) {
      this.gpsEvents.emitOutageEvent({
        type: 'gps.outage.resolved',
        providerKey,
        outageId: openOutage.id,
        errorCode: openOutage.errorCode,
        circuitState: 'CLOSED',
        consecutiveFailures: 0,
        message: 'GPS provider outage resolved',
        timestampUtc: nowUtc,
      });
    }
    return res.count;
  }

  private async assertVehicleLinkEligibleInTx(
    tx: Prisma.TransactionClient,
    vehicleId: string,
    ignoreDeviceId: string | null,
  ): Promise<void> {
    const vehicle = await tx.vehicle.findUnique({
      where: { id: vehicleId },
      select: { id: true, status: true },
    });
    if (!vehicle) {
      throw new NotFoundException({
        errorCode: 'VEHICLE_NOT_FOUND',
        message: 'المركبة غير موجودة',
      });
    }
    if (vehicle.status === 'ARCHIVED') {
      throw new ConflictException({
        errorCode: 'VEHICLE_ARCHIVED',
        message: 'لا يمكن ربط جهاز تتبع بمركبة مؤرشفة',
      });
    }

    const linkedDevice = await tx.gPSDevice.findUnique({
      where: { vehicleId },
      select: { id: true },
    });
    if (linkedDevice && linkedDevice.id !== ignoreDeviceId) {
      throw new ConflictException({
        errorCode: 'VEHICLE_ALREADY_LINKED_TO_GPS_DEVICE',
        message: 'المركبة مرتبطة بجهاز تتبع آخر بالفعل',
      });
    }
  }

  private async findOpenOutageSafe(providerKey: string): Promise<GpsOutageRowForDto | null> {
    try {
      if (typeof this.prisma.gpsProviderOutage?.findFirst !== 'function') {
        return null;
      }
      const row = await this.prisma.gpsProviderOutage.findFirst({
        where: { providerKey, resolvedAt: null },
        orderBy: { startedAt: 'desc' },
        select: SAFE_GPS_OUTAGE_SELECT,
      });
      return (row as GpsOutageRowForDto | null) ?? null;
    } catch {
      return null;
    }
  }

  private async listRecentOutagesSafe(
    providerKey: string,
    limit: number,
  ): Promise<GpsOutageRowForDto[]> {
    try {
      if (typeof this.prisma.gpsProviderOutage?.findMany !== 'function') {
        return [];
      }
      const rows = await this.prisma.gpsProviderOutage.findMany({
        where: { providerKey },
        orderBy: { startedAt: 'desc' },
        take: limit,
        select: SAFE_GPS_OUTAGE_SELECT,
      });
      return rows as GpsOutageRowForDto[];
    } catch {
      return [];
    }
  }

  private rethrowMappedProviderConfigError(error: unknown): void {
    if (!(error instanceof GpsProviderError)) {
      return;
    }
    if (error.contractStatus === 'GPS_MOCK_FORBIDDEN_IN_PRODUCTION') {
      throw new ForbiddenException({
        errorCode: 'GPS_MOCK_FORBIDDEN_IN_PRODUCTION',
        message: error.message,
      });
    }
    if (
      error.contractStatus === 'GPS_PROVIDER_MANUAL_MODE' ||
      error.errorCode === GpsErrorCode.GPS_PROVIDER_MANUAL_MODE
    ) {
      throw new ConflictException({
        errorCode: GpsErrorCode.GPS_PROVIDER_MANUAL_MODE,
        message: error.message,
      });
    }
    if (
      error.contractStatus === 'GPS_PROVIDER_UNCONFIGURED' ||
      String(error.errorCode) === 'GPS_PROVIDER_UNCONFIGURED'
    ) {
      throw new ServiceUnavailableException({
        errorCode: 'GPS_PROVIDER_UNCONFIGURED',
        message: error.message,
      });
    }
  }

  private getConfiguredItrackSecrets(): Array<string | undefined> {
    const read = (cfgKey: keyof AppEnv, envKey: string): string | undefined => {
      const v = this.configService?.get(cfgKey, { infer: true });
      if (typeof v === 'string' && v.trim().length > 0) return v.trim();
      const p = process.env[envKey];
      return typeof p === 'string' && p.trim().length > 0 ? p.trim() : undefined;
    };

    return [
      read('itrackApiKey', 'ITRACK_API_KEY'),
      read('itrackUsername', 'ITRACK_USERNAME'),
      read('itrackPassword', 'ITRACK_PASSWORD'),
      read('itrackWebhookSecret', 'ITRACK_WEBHOOK_SECRET'),
    ];
  }
}
