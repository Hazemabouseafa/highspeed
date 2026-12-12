import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { GpsSource as PrismaGpsSource, Prisma, VehicleStatus } from '@prisma/client';
import { GpsSource, LocationFreshness, type UserRole } from '@smart-fleet/shared/enums';
import { closeActiveAssignmentInTx } from '../../common/utils/fleet-assignment-tx';
import { isUniqueConstraintError } from '../../common/utils/prisma-errors';
import { lockRowForUpdate } from '../../common/utils/prisma-locks';
import { AuditService } from '../audit/audit.service';
import { GpsEventsService } from '../gps/gps.events';
import { GpsIngestionService } from '../gps/gps-ingestion.service';
import { GpsSqlRepository } from '../gps/gps.sql';
import { PrismaService } from '../prisma/prisma.service';
import {
  SAFE_ASSIGNED_BY_USER_SELECT,
  SAFE_DRIVER_SUMMARY_USER_SELECT,
  SAFE_VEHICLE_SELECT,
  toVehicleAssignmentDto,
  toVehicleWithAssignmentDto,
  type CreateVehicleInput,
  type ListVehicleAssignmentsQuery,
  type ListVehiclesQuery,
  type PaginatedVehicleAssignmentsResponse,
  type PaginatedVehiclesResponse,
  type UpdateVehicleInput,
  type VehicleAssignmentDto,
  type VehicleAssignmentRowForDto,
  type VehicleManualLocationInput,
  type VehicleRowForDto,
  type VehicleWithCurrentAssignmentDto,
} from './vehicles.schemas';

export interface VehiclesActorContext {
  userId?: string | null;
  actorRole?: UserRole | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  traceId?: string | null;
}

const ASSIGNMENT_INCLUDE = {
  vehicle: {
    select: SAFE_VEHICLE_SELECT,
  },
  driver: {
    select: {
      id: true,
      userId: true,
      licenseNumber: true,
      licenseExpiryAt: true,
      status: true,
      user: {
        select: SAFE_DRIVER_SUMMARY_USER_SELECT,
      },
    },
  },
  assignedByUser: {
    select: SAFE_ASSIGNED_BY_USER_SELECT,
  },
} as const;

const VEHICLE_WITH_CURRENT_ASSIGNMENT_INCLUDE = {
  assignments: {
    where: { isCurrent: true },
    take: 1,
    include: {
      driver: ASSIGNMENT_INCLUDE.driver,
      assignedByUser: ASSIGNMENT_INCLUDE.assignedByUser,
    },
  },
} as const;

function assertValidSeatCapacity(seatCapacity: number): void {
  if (!Number.isInteger(seatCapacity) || seatCapacity < 1 || seatCapacity > 100) {
    throw new BadRequestException({
      errorCode: 'VALIDATION_ERROR',
      message: 'سعة المقاعد يجب أن تكون عدداً صحيحاً بين 1 و 100',
    });
  }
}

@Injectable()
export class VehiclesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(GpsSqlRepository) private readonly gpsSql: GpsSqlRepository,
    @Inject(GpsIngestionService) private readonly gpsIngestion: GpsIngestionService,
    @Inject(GpsEventsService) private readonly gpsEvents: GpsEventsService,
  ) {}

  /**
   * Lists fleet vehicles with optional search, status, and vehicleType filters.
   */
  async listVehicles(query: ListVehiclesQuery): Promise<PaginatedVehiclesResponse> {
    const where: Prisma.VehicleWhereInput = {
      ...(query.status ? { status: query.status as VehicleStatus } : {}),
      ...(query.vehicleType ? { vehicleType: query.vehicleType } : {}),
      ...(query.search
        ? {
            OR: [
              { plateNumber: { contains: query.search, mode: 'insensitive' } },
              { fleetCode: { contains: query.search, mode: 'insensitive' } },
              { make: { contains: query.search, mode: 'insensitive' } },
              { model: { contains: query.search, mode: 'insensitive' } },
              { vehicleType: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await Promise.all([
      this.prisma.vehicle.findMany({
        where,
        select: {
          ...SAFE_VEHICLE_SELECT,
          ...VEHICLE_WITH_CURRENT_ASSIGNMENT_INCLUDE,
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.limit,
      }),
      this.prisma.vehicle.count({ where }),
    ]);

    return {
      items: (rows as unknown as VehicleRowForDto[]).map((row) =>
        toVehicleWithAssignmentDto(row),
      ),
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }

  /**
   * Fetches a single fleet vehicle and its active driver assignment without GPS vendor secrets.
   */
  async getVehicleById(vehicleId: string): Promise<VehicleWithCurrentAssignmentDto> {
    const vehicle = await this.prisma.vehicle.findUnique({
      where: { id: vehicleId },
      select: {
        ...SAFE_VEHICLE_SELECT,
        ...VEHICLE_WITH_CURRENT_ASSIGNMENT_INCLUDE,
      },
    });

    if (!vehicle) {
      throw new NotFoundException({
        errorCode: 'VEHICLE_NOT_FOUND',
        message: 'المركبة غير موجودة',
      });
    }

    return toVehicleWithAssignmentDto(vehicle as unknown as VehicleRowForDto);
  }

  /**
   * Creates a physical `Vehicle` entity (never creates any `User` account).
   */
  async createVehicle(
    input: CreateVehicleInput,
    actor: VehiclesActorContext,
  ): Promise<VehicleWithCurrentAssignmentDto> {
    assertValidSeatCapacity(input.seatCapacity);

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const duplicate = await tx.vehicle.findFirst({
          where: {
            OR: [{ plateNumber: input.plateNumber }, { fleetCode: input.fleetCode }],
          },
          select: { id: true, plateNumber: true, fleetCode: true },
        });

        if (duplicate) {
          throw new ConflictException({
            errorCode: 'VEHICLE_CONFLICT',
            message:
              duplicate.plateNumber === input.plateNumber
                ? 'رقم اللوحة مسجل لمركبة أخرى بالفعل'
                : 'كود الأسطول مسجل لمركبة أخرى بالفعل',
          });
        }

        const vehicle = await tx.vehicle.create({
          data: {
            plateNumber: input.plateNumber,
            fleetCode: input.fleetCode,
            make: input.make,
            model: input.model,
            modelYear: input.modelYear ?? null,
            color: input.color ?? null,
            vehicleType: input.vehicleType,
            seatCapacity: input.seatCapacity,
            status: (input.status ?? 'ACTIVE') as VehicleStatus,
          },
          select: {
            ...SAFE_VEHICLE_SELECT,
            ...VEHICLE_WITH_CURRENT_ASSIGNMENT_INCLUDE,
          },
        });

        await this.auditService.record(
          {
            actorUserId: actor.userId ?? null,
            actorRole: actor.actorRole ?? null,
            action: 'VEHICLE_CREATED',
            entityType: 'Vehicle',
            entityId: vehicle.id,
            afterState: {
              vehicleId: vehicle.id,
              plateNumber: vehicle.plateNumber,
              fleetCode: vehicle.fleetCode,
              seatCapacity: vehicle.seatCapacity,
              status: vehicle.status,
            },
            ipAddress: actor.ipAddress ?? null,
            userAgent: actor.userAgent ?? null,
            traceId: actor.traceId ?? null,
          },
          tx,
        );

        return vehicle;
      });

      return toVehicleWithAssignmentDto(created as unknown as VehicleRowForDto);
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException({
          errorCode: 'VEHICLE_CONFLICT',
          message: 'رقم اللوحة أو كود الأسطول مسجل بالفعل',
        });
      }
      throw error;
    }
  }

  /**
   * Updates vehicle details or soft-archives the vehicle while closing any active driver assignment.
   */
  async updateVehicle(
    vehicleId: string,
    input: UpdateVehicleInput,
    actor: VehiclesActorContext,
  ): Promise<VehicleWithCurrentAssignmentDto> {
    if (input.seatCapacity !== undefined) {
      assertValidSeatCapacity(input.seatCapacity);
    }

    const nowUtc = new Date();

    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        await lockRowForUpdate(tx, 'vehicles', vehicleId);

        const existing = await tx.vehicle.findUnique({
          where: { id: vehicleId },
          select: SAFE_VEHICLE_SELECT,
        });

        if (!existing) {
          throw new NotFoundException({
            errorCode: 'VEHICLE_NOT_FOUND',
            message: 'المركبة غير موجودة',
          });
        }

        const conflicts: Prisma.VehicleWhereInput[] = [];
        if (input.plateNumber && input.plateNumber !== existing.plateNumber) {
          conflicts.push({ plateNumber: input.plateNumber });
        }
        if (input.fleetCode && input.fleetCode !== existing.fleetCode) {
          conflicts.push({ fleetCode: input.fleetCode });
        }
        if (conflicts.length > 0) {
          const dup = await tx.vehicle.findFirst({
            where: { OR: conflicts },
            select: { id: true },
          });
          if (dup && dup.id !== vehicleId) {
            throw new ConflictException({
              errorCode: 'VEHICLE_CONFLICT',
              message: 'رقم اللوحة أو كود الأسطول مسجل لمركبة أخرى بالفعل',
            });
          }
        }

        const nextStatus = (input.status ?? existing.status) as VehicleStatus;
        const nextArchivedAt =
          input.status === 'ARCHIVED'
            ? (existing.archivedAt ?? nowUtc)
            : input.status !== undefined
              ? null
              : existing.archivedAt;

        if (nextStatus === 'ARCHIVED') {
          await closeActiveAssignmentInTx(
            tx,
            this.auditService,
            { vehicleId },
            nowUtc,
            actor,
            input.reason ?? 'VEHICLE_ARCHIVED',
          );
        }

        const nextVehicle = await tx.vehicle.update({
          where: { id: vehicleId },
          data: {
            ...(input.plateNumber !== undefined ? { plateNumber: input.plateNumber } : {}),
            ...(input.fleetCode !== undefined ? { fleetCode: input.fleetCode } : {}),
            ...(input.make !== undefined ? { make: input.make } : {}),
            ...(input.model !== undefined ? { model: input.model } : {}),
            ...(input.modelYear !== undefined ? { modelYear: input.modelYear } : {}),
            ...(input.color !== undefined ? { color: input.color } : {}),
            ...(input.vehicleType !== undefined ? { vehicleType: input.vehicleType } : {}),
            ...(input.seatCapacity !== undefined ? { seatCapacity: input.seatCapacity } : {}),
            ...(input.status !== undefined ? { status: nextStatus } : {}),
            archivedAt: nextArchivedAt,
          },
          select: {
            ...SAFE_VEHICLE_SELECT,
            ...VEHICLE_WITH_CURRENT_ASSIGNMENT_INCLUDE,
          },
        });

        await this.auditService.record(
          {
            actorUserId: actor.userId ?? null,
            actorRole: actor.actorRole ?? null,
            action:
              nextStatus === 'ARCHIVED' && existing.status !== 'ARCHIVED'
                ? 'VEHICLE_ARCHIVED'
                : 'VEHICLE_UPDATED',
            entityType: 'Vehicle',
            entityId: vehicleId,
            beforeState: {
              status: existing.status,
              plateNumber: existing.plateNumber,
              fleetCode: existing.fleetCode,
              seatCapacity: existing.seatCapacity,
            },
            afterState: {
              status: nextVehicle.status,
              plateNumber: nextVehicle.plateNumber,
              fleetCode: nextVehicle.fleetCode,
              seatCapacity: nextVehicle.seatCapacity,
              ...(input.reason ? { reason: input.reason } : {}),
            },
            ipAddress: actor.ipAddress ?? null,
            userAgent: actor.userAgent ?? null,
            traceId: actor.traceId ?? null,
          },
          tx,
        );

        return nextVehicle;
      });

      return toVehicleWithAssignmentDto(updated as unknown as VehicleRowForDto);
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException({
          errorCode: 'VEHICLE_CONFLICT',
          message: 'رقم اللوحة أو كود الأسطول مسجل بالفعل',
        });
      }
      throw error;
    }
  }

  /**
   * Atomically assigns an eligible driver to an active/non-archived vehicle, closing any prior active
   * assignments on either the vehicle or driver while preserving full historical audit records.
   */
  async assignDriverToVehicle(
    vehicleId: string,
    driverId: string,
    actor: VehiclesActorContext,
    notes?: string | null,
  ): Promise<VehicleAssignmentDto> {
    const normalizedNotes = notes === undefined ? undefined : notes ? notes.trim() || null : null;

    try {
      return await this.prisma.$transaction(async (tx) => {
        // Deterministic lock ordering (vehicles -> drivers) prevents concurrent swap deadlocks.
        await lockRowForUpdate(tx, 'vehicles', vehicleId);
        await lockRowForUpdate(tx, 'drivers', driverId);
        await this.assertAssignmentEligibleInTx(tx, vehicleId, driverId);

        const [activeOnVehicle, activeOnDriver] = await Promise.all([
          tx.vehicleAssignment.findFirst({
            where: { vehicleId, isCurrent: true },
            include: ASSIGNMENT_INCLUDE,
          }),
          tx.vehicleAssignment.findFirst({
            where: { driverId, isCurrent: true },
            include: ASSIGNMENT_INCLUDE,
          }),
        ]);

        // Idempotent return when the exact (vehicleId, driverId) pair is already active.
        if (activeOnVehicle && activeOnVehicle.driverId === driverId) {
          if (normalizedNotes !== undefined && normalizedNotes !== activeOnVehicle.notes) {
            const updatedSame = await tx.vehicleAssignment.update({
              where: { id: activeOnVehicle.id },
              data: { notes: normalizedNotes },
              include: ASSIGNMENT_INCLUDE,
            });
            await this.auditService.record(
              {
                actorUserId: actor.userId ?? null,
                actorRole: actor.actorRole ?? null,
                action: 'VEHICLE_DRIVER_ASSIGNMENT_UPDATED',
                entityType: 'VehicleAssignment',
                entityId: updatedSame.id,
                beforeState: {
                  vehicleId,
                  driverId,
                  notes: activeOnVehicle.notes ?? null,
                },
                afterState: {
                  vehicleId,
                  driverId,
                  notes: normalizedNotes,
                },
                ipAddress: actor.ipAddress ?? null,
                userAgent: actor.userAgent ?? null,
                traceId: actor.traceId ?? null,
              },
              tx,
            );
            return toVehicleAssignmentDto(updatedSame as unknown as VehicleAssignmentRowForDto);
          }
          return toVehicleAssignmentDto(activeOnVehicle as unknown as VehicleAssignmentRowForDto);
        }

        const nowUtc = new Date();
        const closedAssignments: Array<{ id: string; vehicleId: string; driverId: string }> = [];
        let latestAssignedAtMs = nowUtc.getTime();

        if (activeOnVehicle) {
          closedAssignments.push({
            id: activeOnVehicle.id,
            vehicleId: activeOnVehicle.vehicleId,
            driverId: activeOnVehicle.driverId,
          });
          latestAssignedAtMs = Math.max(latestAssignedAtMs, activeOnVehicle.assignedAt.getTime());
        }
        if (activeOnDriver && activeOnDriver.id !== activeOnVehicle?.id) {
          closedAssignments.push({
            id: activeOnDriver.id,
            vehicleId: activeOnDriver.vehicleId,
            driverId: activeOnDriver.driverId,
          });
          latestAssignedAtMs = Math.max(latestAssignedAtMs, activeOnDriver.assignedAt.getTime());
        }

        const effectiveTimestamp = new Date(latestAssignedAtMs);
        if (closedAssignments.length > 0) {
          await tx.vehicleAssignment.updateMany({
            where: {
              isCurrent: true,
              OR: [{ vehicleId }, { driverId }],
            },
            data: {
              isCurrent: false,
              unassignedAt: effectiveTimestamp,
            },
          });
        }

        const created = await tx.vehicleAssignment.create({
          data: {
            vehicleId,
            driverId,
            assignedByUserId: actor.userId ?? null,
            assignedAt: effectiveTimestamp,
            unassignedAt: null,
            isCurrent: true,
            notes: normalizedNotes ?? null,
          },
          include: ASSIGNMENT_INCLUDE,
        });

        await this.auditService.record(
          {
            actorUserId: actor.userId ?? null,
            actorRole: actor.actorRole ?? null,
            action: 'VEHICLE_DRIVER_ASSIGNED',
            entityType: 'VehicleAssignment',
            entityId: created.id,
            beforeState:
              closedAssignments.length > 0
                ? { closedAssignments }
                : { previousAssignment: null },
            afterState: {
              assignmentId: created.id,
              vehicleId,
              driverId,
              assignedAt: effectiveTimestamp.toISOString(),
              ...(normalizedNotes ? { notes: normalizedNotes } : {}),
            },
            ipAddress: actor.ipAddress ?? null,
            userAgent: actor.userAgent ?? null,
            traceId: actor.traceId ?? null,
          },
          tx,
        );

        return toVehicleAssignmentDto(created as unknown as VehicleAssignmentRowForDto);
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException({
          errorCode: 'VEHICLE_ASSIGNMENT_CONFLICT',
          message: 'تعارض في تعيين السائق للمركبة، يرجى المحاولة مرة أخرى',
        });
      }
      throw error;
    }
  }

  /**
   * Closes the active `VehicleAssignment` for a vehicle and records `VEHICLE_DRIVER_UNASSIGNED`.
   */
  async unassignVehicle(
    vehicleId: string,
    actor: VehiclesActorContext,
    reason?: string | null,
  ): Promise<VehicleAssignmentDto> {
    const normalizedReason = reason ? reason.trim() || null : null;

    try {
      return await this.prisma.$transaction(async (tx) => {
        await lockRowForUpdate(tx, 'vehicles', vehicleId);

        const vehicle = await tx.vehicle.findUnique({
          where: { id: vehicleId },
          select: { id: true },
        });
        if (!vehicle) {
          throw new NotFoundException({
            errorCode: 'VEHICLE_NOT_FOUND',
            message: 'المركبة غير موجودة',
          });
        }

        const active = await tx.vehicleAssignment.findFirst({
          where: { vehicleId, isCurrent: true },
          include: ASSIGNMENT_INCLUDE,
        });
        if (!active) {
          throw new ConflictException({
            errorCode: 'VEHICLE_NOT_ASSIGNED',
            message: 'لا يوجد سائق معين حالياً لهذه المركبة',
          });
        }

        const unassignedAt = new Date(Math.max(Date.now(), active.assignedAt.getTime()));
        const closed = await tx.vehicleAssignment.update({
          where: { id: active.id },
          data: {
            isCurrent: false,
            unassignedAt,
          },
          include: ASSIGNMENT_INCLUDE,
        });

        await this.auditService.record(
          {
            actorUserId: actor.userId ?? null,
            actorRole: actor.actorRole ?? null,
            action: 'VEHICLE_DRIVER_UNASSIGNED',
            entityType: 'VehicleAssignment',
            entityId: closed.id,
            beforeState: {
              vehicleId: active.vehicleId,
              driverId: active.driverId,
              assignedAt: active.assignedAt,
              isCurrent: true,
            },
            afterState: {
              isCurrent: false,
              unassignedAt: unassignedAt.toISOString(),
              ...(normalizedReason ? { reason: normalizedReason } : {}),
            },
            ipAddress: actor.ipAddress ?? null,
            userAgent: actor.userAgent ?? null,
            traceId: actor.traceId ?? null,
          },
          tx,
        );

        return toVehicleAssignmentDto(closed as unknown as VehicleAssignmentRowForDto);
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException({
          errorCode: 'VEHICLE_ASSIGNMENT_CONFLICT',
          message: 'تعارض أثناء إلغاء تعيين السائق',
        });
      }
      throw error;
    }
  }

  /**
   * Returns paginated historical and current `VehicleAssignment` rows for a vehicle.
   */
  async listVehicleAssignments(
    vehicleId: string,
    query: ListVehicleAssignmentsQuery,
  ): Promise<PaginatedVehicleAssignmentsResponse> {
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

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await Promise.all([
      this.prisma.vehicleAssignment.findMany({
        where: { vehicleId },
        include: ASSIGNMENT_INCLUDE,
        orderBy: [{ isCurrent: 'desc' }, { assignedAt: 'desc' }, { createdAt: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.vehicleAssignment.count({
        where: { vehicleId },
      }),
    ]);

    return {
      items: (rows as unknown as VehicleAssignmentRowForDto[]).map((row) =>
        toVehicleAssignmentDto(row),
      ),
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }

  /**
   * Manually pins or clears a vehicle's operational location (`MANUAL_ADMIN` or `MANUAL_DRIVER`),
   * updating PostGIS geometry, appending `GPSPosition` history when pinning, auditing changes,
   * syncing Redis snapshot cache, and emitting realtime events after transaction commit.
   */
  async updateManualLocation(
    vehicleId: string,
    input: VehicleManualLocationInput,
    actor: VehiclesActorContext,
    sourceOverride: GpsSource = GpsSource.MANUAL_ADMIN,
  ): Promise<VehicleWithCurrentAssignmentDto> {
    const nowUtc = new Date();
    const normalizedNotes = input.notes?.trim() || null;
    const isManualDispatchEnabled =
      input.isManualDispatchEnabled !== undefined ? input.isManualDispatchEnabled : null;

    if ('clearLocation' in input && input.clearLocation === true) {
      const clearOutcome = await this.prisma.$transaction(async (tx) => {
        const existing = await this.lockAndRequireActiveVehicleInTx(
          tx,
          vehicleId,
          'لا يمكن تعديل موقع مركبة مؤرشفة',
        );

        await this.gpsSql.clearVehicleManualPosition(tx, {
          vehicleId,
          isManualDispatchEnabled,
        });

        const updated = await this.loadVehicleWithAssignmentInTx(tx, vehicleId);

        await this.auditService.record(
          {
            actorUserId: actor.userId ?? null,
            actorRole: actor.actorRole ?? null,
            action: 'VEHICLE_MANUAL_LOCATION_CLEARED',
            entityType: 'Vehicle',
            entityId: vehicleId,
            beforeState: {
              lastLatitude: existing.lastLatitude,
              lastLongitude: existing.lastLongitude,
              locationFreshness: existing.locationFreshness,
              positionSource: existing.positionSource ?? null,
              manualZoneNameAr: existing.manualZoneNameAr ?? null,
              isManualDispatchEnabled: existing.isManualDispatchEnabled ?? true,
            },
            afterState: {
              lastLatitude: null,
              lastLongitude: null,
              locationFreshness: LocationFreshness.UNKNOWN,
              positionSource: null,
              manualZoneNameAr: null,
              isManualDispatchEnabled: updated.isManualDispatchEnabled,
              ...(normalizedNotes ? { notes: normalizedNotes } : {}),
            },
            ipAddress: actor.ipAddress ?? null,
            userAgent: actor.userAgent ?? null,
            traceId: actor.traceId ?? null,
          },
          tx,
        );

        return {
          dto: toVehicleWithAssignmentDto(updated as unknown as VehicleRowForDto),
          previousFreshness: existing.locationFreshness as LocationFreshness,
        };
      });

      await this.gpsIngestion.deleteVehicleSnapshotCache(vehicleId);
      if (clearOutcome.previousFreshness !== LocationFreshness.UNKNOWN) {
        this.gpsEvents.emitFreshnessChanged({
          vehicleId,
          deviceId: null,
          previousFreshness: clearOutcome.previousFreshness,
          nextFreshness: LocationFreshness.UNKNOWN,
          lastGpsRecordedAt: null,
          evaluatedAt: nowUtc,
        });
      }

      return clearOutcome.dto;
    }

    const { latitude, longitude } = input;
    if (latitude === 0 && longitude === 0) {
      throw new BadRequestException({
        errorCode: 'GPS_INVALID_COORDINATES',
        message: 'لا يمكن تثبيت المركبة عند إحداثيات (0, 0)',
      });
    }

    const manualZoneNameAr = input.zoneNameAr?.trim() || null;
    const nextStatus: VehicleStatus | null = input.markActive ? 'ACTIVE' : null;
    const prismaSource = sourceOverride as unknown as PrismaGpsSource;

    const updatedDto = await this.prisma.$transaction(async (tx) => {
      const existing = await this.lockAndRequireActiveVehicleInTx(
        tx,
        vehicleId,
        'لا يمكن تحديث موقع مركبة مؤرشفة',
      );

      await this.gpsSql.insertGpsPosition(tx, {
        vehicleId,
        deviceId: null,
        latitude,
        longitude,
        speedKmh: null,
        headingDeg: null,
        source: prismaSource,
        freshnessAtIngest: LocationFreshness.LIVE,
        isSpikeFlagged: false,
        rawPayloadHash: null,
        recordedAt: nowUtc,
        receivedAt: nowUtc,
      });

      await this.gpsSql.updateVehicleManualPosition(tx, {
        vehicleId,
        latitude,
        longitude,
        recordedAt: nowUtc,
        receivedAt: nowUtc,
        source: prismaSource,
        manualZoneNameAr,
        isManualDispatchEnabled,
        nextStatus,
      });

      const updated = await this.loadVehicleWithAssignmentInTx(tx, vehicleId);

      await this.auditService.record(
        {
          actorUserId: actor.userId ?? null,
          actorRole: actor.actorRole ?? null,
          action: 'VEHICLE_MANUAL_LOCATION_UPDATED',
          entityType: 'Vehicle',
          entityId: vehicleId,
          beforeState: {
            status: existing.status,
            lastLatitude: existing.lastLatitude,
            lastLongitude: existing.lastLongitude,
            locationFreshness: existing.locationFreshness,
            positionSource: existing.positionSource ?? null,
            manualZoneNameAr: existing.manualZoneNameAr ?? null,
            isManualDispatchEnabled: existing.isManualDispatchEnabled ?? true,
          },
          afterState: {
            status: updated.status,
            lastLatitude: latitude,
            lastLongitude: longitude,
            locationFreshness: LocationFreshness.LIVE,
            positionSource: sourceOverride,
            manualZoneNameAr,
            isManualDispatchEnabled: updated.isManualDispatchEnabled,
            ...(normalizedNotes ? { notes: normalizedNotes } : {}),
          },
          ipAddress: actor.ipAddress ?? null,
          userAgent: actor.userAgent ?? null,
          traceId: actor.traceId ?? null,
        },
        tx,
      );

      return toVehicleWithAssignmentDto(updated as unknown as VehicleRowForDto);
    });

    await this.gpsIngestion.cacheManualVehicleSnapshot({
      vehicleId,
      deviceId: null,
      externalDeviceId: null,
      latitude,
      longitude,
      speedKmh: null,
      headingDeg: null,
      locationFreshness: LocationFreshness.LIVE,
      source: sourceOverride,
      recordedAt: nowUtc.toISOString(),
      receivedAt: nowUtc.toISOString(),
    });

    this.gpsEvents.emitPositionUpdated({
      vehicleId,
      deviceId: null,
      externalDeviceId: null,
      latitude,
      longitude,
      speedKmh: null,
      headingDeg: null,
      locationFreshness: LocationFreshness.LIVE,
      source: sourceOverride,
      isSpikeFlagged: false,
      recordedAt: nowUtc,
      receivedAt: nowUtc,
    });

    return updatedDto;
  }

  private async lockAndRequireActiveVehicleInTx(
    tx: Prisma.TransactionClient,
    vehicleId: string,
    archivedMessage: string,
  ) {
    await lockRowForUpdate(tx, 'vehicles', vehicleId);
    const existing = await tx.vehicle.findUnique({
      where: { id: vehicleId },
      select: SAFE_VEHICLE_SELECT,
    });
    if (!existing) {
      throw new NotFoundException({
        errorCode: 'VEHICLE_NOT_FOUND',
        message: 'المركبة غير موجودة',
      });
    }
    if (existing.status === 'ARCHIVED' || existing.archivedAt !== null) {
      throw new ConflictException({
        errorCode: 'VEHICLE_ARCHIVED',
        message: archivedMessage,
      });
    }
    return existing;
  }

  private async loadVehicleWithAssignmentInTx(tx: Prisma.TransactionClient, vehicleId: string) {
    const updated = await tx.vehicle.findUnique({
      where: { id: vehicleId },
      select: {
        ...SAFE_VEHICLE_SELECT,
        ...VEHICLE_WITH_CURRENT_ASSIGNMENT_INCLUDE,
      },
    });
    if (!updated) {
      throw new NotFoundException({
        errorCode: 'VEHICLE_NOT_FOUND',
        message: 'المركبة غير موجودة',
      });
    }
    return updated;
  }

  private async assertAssignmentEligibleInTx(
    tx: Prisma.TransactionClient,
    vehicleId: string,
    driverId: string,
  ): Promise<void> {
    const vehicle = await tx.vehicle.findUnique({
      where: { id: vehicleId },
      select: SAFE_VEHICLE_SELECT,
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
        message: 'لا يمكن تعيين سائق لمركبة مؤرشفة',
      });
    }

    const driver = await tx.driver.findUnique({
      where: { id: driverId },
      include: {
        user: {
          select: SAFE_DRIVER_SUMMARY_USER_SELECT,
        },
      },
    });
    if (!driver) {
      throw new NotFoundException({
        errorCode: 'DRIVER_NOT_FOUND',
        message: 'السائق غير موجود',
      });
    }
    if (driver.status === 'ARCHIVED' || driver.status === 'SUSPENDED') {
      throw new ConflictException({
        errorCode: 'DRIVER_INELIGIBLE',
        message: 'لا يمكن تعيين سائق موقوف أو مؤرشف',
      });
    }
    if (!driver.user || driver.user.status !== 'ACTIVE') {
      throw new ConflictException({
        errorCode: 'DRIVER_USER_INACTIVE',
        message: 'حساب المستخدم الخاص بالسائق غير نشط',
      });
    }
  }
}
