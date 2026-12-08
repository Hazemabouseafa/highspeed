import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { UserRole } from '@smart-fleet/shared/enums';
import { isUniqueConstraintError } from '../../common/utils/prisma-errors';
import { lockRowForUpdate } from '../../common/utils/prisma-locks';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  ROUTE_STOPS_ORDERED_SELECT,
  SAFE_ROUTE_SELECT,
  toAdminRouteDto,
  toPublicRouteDto,
  type AdminRouteDto,
  type CreateRouteInput,
  type ListAdminRoutesQuery,
  type ListPublicRoutesQuery,
  type PaginatedAdminRoutesResponse,
  type PaginatedPublicRoutesResponse,
  type PublicRouteDto,
  type ReplaceRouteStopsInput,
  type RouteRowForDto,
  type UpdateRouteInput,
} from './routes.schemas';
import { RoutesSqlRepository } from './routes.sql';

export interface RoutesActorContext {
  userId?: string | null;
  actorRole?: UserRole | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  traceId?: string | null;
}

@Injectable()
export class RoutesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(RoutesSqlRepository) private readonly routesSql: RoutesSqlRepository,
  ) {}

  async listAdminRoutes(query: ListAdminRoutesQuery): Promise<PaginatedAdminRoutesResponse> {
    const where: Prisma.RouteWhereInput = {
      ...(query.isActive !== undefined ? { isActive: query.isActive } : {}),
      ...(query.search
        ? {
            OR: [
              { code: { contains: query.search, mode: 'insensitive' } },
              { nameAr: { contains: query.search, mode: 'insensitive' } },
              { nameEn: { contains: query.search, mode: 'insensitive' } },
              { originNameAr: { contains: query.search, mode: 'insensitive' } },
              { destinationNameAr: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await Promise.all([
      this.prisma.route.findMany({
        where,
        select: {
          ...SAFE_ROUTE_SELECT,
          ...ROUTE_STOPS_ORDERED_SELECT,
        },
        orderBy: [{ code: 'asc' }, { id: 'asc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.route.count({ where }),
    ]);

    return {
      items: (rows as unknown as RouteRowForDto[]).map(toAdminRouteDto),
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }

  async getAdminRouteById(routeId: string): Promise<AdminRouteDto> {
    const route = await this.prisma.route.findUnique({
      where: { id: routeId },
      select: {
        ...SAFE_ROUTE_SELECT,
        ...ROUTE_STOPS_ORDERED_SELECT,
      },
    });

    if (!route) {
      throw new NotFoundException({
        errorCode: 'ROUTE_NOT_FOUND',
        message: 'المسار غير موجود',
      });
    }

    return toAdminRouteDto(route as unknown as RouteRowForDto);
  }

  async createRoute(
    input: CreateRouteInput,
    actor: RoutesActorContext,
  ): Promise<AdminRouteDto> {
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const duplicate = await tx.route.findUnique({
          where: { code: input.code },
          select: { id: true },
        });
        if (duplicate) {
          throw new ConflictException({
            errorCode: 'ROUTE_CODE_EXISTS',
            message: 'كود المسار مسجل بالفعل',
          });
        }

        await this.assertRouteDefaultsEligibleInTx(
          tx,
          input.defaultVehicleId,
          input.defaultDriverId,
        );

        const routeId = await this.routesSql.insertRoute(tx, {
          code: input.code,
          nameAr: input.nameAr,
          nameEn: input.nameEn ?? null,
          originNameAr: input.originNameAr,
          originLat: input.originLat,
          originLng: input.originLng,
          destinationNameAr: input.destinationNameAr,
          destinationLat: input.destinationLat,
          destinationLng: input.destinationLng,
          encodedPolyline: input.encodedPolyline ?? null,
          estimatedDistanceMeters: input.estimatedDistanceMeters ?? null,
          estimatedDurationMinutes: input.estimatedDurationMinutes ?? null,
          seatPrice: input.seatPrice,
          fullVehiclePrice: input.fullVehiclePrice,
          defaultSeatCapacity: input.defaultSeatCapacity,
          scheduleDays: input.scheduleDays,
          departureTimes: input.departureTimes,
          defaultVehicleId: input.defaultVehicleId ?? null,
          defaultDriverId: input.defaultDriverId ?? null,
          isActive: input.isActive,
        });

        if (input.stops && input.stops.length > 0) {
          for (const stop of input.stops) {
            await this.routesSql.insertRouteStop(tx, {
              routeId,
              stopOrder: stop.stopOrder,
              nameAr: stop.nameAr,
              nameEn: stop.nameEn ?? null,
              latitude: stop.latitude,
              longitude: stop.longitude,
              estimatedOffsetMinutes: stop.estimatedOffsetMinutes,
              pickupAllowed: stop.pickupAllowed,
              dropoffAllowed: stop.dropoffAllowed,
            });
          }
          await this.routesSql.recomputeRouteGeometry(tx, routeId);
        }

        const loaded = await tx.route.findUnique({
          where: { id: routeId },
          select: {
            ...SAFE_ROUTE_SELECT,
            ...ROUTE_STOPS_ORDERED_SELECT,
          },
        });
        if (!loaded) {
          throw new Error('Created route could not be loaded');
        }

        await this.auditService.record(
          {
            actorUserId: actor.userId ?? null,
            actorRole: actor.actorRole ?? null,
            action: 'ROUTE_CREATED',
            entityType: 'Route',
            entityId: routeId,
            afterState: {
              routeId,
              code: loaded.code,
              seatPrice: input.seatPrice,
              fullVehiclePrice: input.fullVehiclePrice,
              defaultSeatCapacity: loaded.defaultSeatCapacity,
              stopCount: input.stops?.length ?? 0,
              isActive: loaded.isActive,
            },
            ipAddress: actor.ipAddress ?? null,
            userAgent: actor.userAgent ?? null,
            traceId: actor.traceId ?? null,
          },
          tx,
        );

        return loaded;
      });

      return toAdminRouteDto(created as unknown as RouteRowForDto);
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException({
          errorCode: 'ROUTE_CODE_EXISTS',
          message: 'كود المسار مسجل بالفعل',
        });
      }
      throw error;
    }
  }

  async updateRoute(
    routeId: string,
    input: UpdateRouteInput,
    actor: RoutesActorContext,
  ): Promise<AdminRouteDto> {
    const nowUtc = new Date();

    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        await lockRowForUpdate(tx, 'routes', routeId);

        const existing = await tx.route.findUnique({
          where: { id: routeId },
          select: SAFE_ROUTE_SELECT,
        });

        if (!existing) {
          throw new NotFoundException({
            errorCode: 'ROUTE_NOT_FOUND',
            message: 'المسار غير موجود',
          });
        }

        if (input.code && input.code !== existing.code) {
          const dup = await tx.route.findUnique({
            where: { code: input.code },
            select: { id: true },
          });
          if (dup && dup.id !== routeId) {
            throw new ConflictException({
              errorCode: 'ROUTE_CODE_EXISTS',
              message: 'كود المسار مسجل لمسار آخر بالفعل',
            });
          }
        }

        await this.assertRouteDefaultsEligibleInTx(
          tx,
          input.defaultVehicleId,
          input.defaultDriverId,
        );

        let nextArchivedAt = existing.archivedAt;
        let nextIsActive = input.isActive ?? existing.isActive;

        if (input.archive === true) {
          nextArchivedAt = existing.archivedAt ?? nowUtc;
          nextIsActive = false;
        } else if (input.archive === false) {
          nextArchivedAt = null;
        } else if (input.isActive === true && existing.archivedAt !== null) {
          throw new ConflictException({
            errorCode: 'ROUTE_ARCHIVED',
            message: 'لا يمكن تفعيل مسار مؤرشف قبل إلغاء الأرشفة',
          });
        }

        await tx.route.update({
          where: { id: routeId },
          data: {
            ...(input.code !== undefined ? { code: input.code } : {}),
            ...(input.nameAr !== undefined ? { nameAr: input.nameAr } : {}),
            ...(input.nameEn !== undefined ? { nameEn: input.nameEn } : {}),
            ...(input.originNameAr !== undefined ? { originNameAr: input.originNameAr } : {}),
            ...(input.destinationNameAr !== undefined
              ? { destinationNameAr: input.destinationNameAr }
              : {}),
            ...(input.encodedPolyline !== undefined
              ? { encodedPolyline: input.encodedPolyline }
              : {}),
            ...(input.estimatedDistanceMeters !== undefined
              ? { estimatedDistanceMeters: input.estimatedDistanceMeters }
              : {}),
            ...(input.estimatedDurationMinutes !== undefined
              ? { estimatedDurationMinutes: input.estimatedDurationMinutes }
              : {}),
            ...(input.seatPrice !== undefined
              ? { seatPrice: new Prisma.Decimal(input.seatPrice) }
              : {}),
            ...(input.fullVehiclePrice !== undefined
              ? { fullVehiclePrice: new Prisma.Decimal(input.fullVehiclePrice) }
              : {}),
            ...(input.defaultSeatCapacity !== undefined
              ? { defaultSeatCapacity: input.defaultSeatCapacity }
              : {}),
            ...(input.scheduleDays !== undefined ? { scheduleDays: input.scheduleDays } : {}),
            ...(input.departureTimes !== undefined
              ? { departureTimes: input.departureTimes }
              : {}),
            ...(input.defaultVehicleId !== undefined
              ? { defaultVehicleId: input.defaultVehicleId }
              : {}),
            ...(input.defaultDriverId !== undefined
              ? { defaultDriverId: input.defaultDriverId }
              : {}),
            isActive: nextIsActive,
            archivedAt: nextArchivedAt,
          },
          select: { id: true },
        });

        if (input.originLat !== undefined || input.originLng !== undefined) {
          await this.routesSql.updateRouteOriginPoint(
            tx,
            routeId,
            input.originLat ?? existing.originLat,
            input.originLng ?? existing.originLng,
          );
        }

        if (input.destinationLat !== undefined || input.destinationLng !== undefined) {
          await this.routesSql.updateRouteDestinationPoint(
            tx,
            routeId,
            input.destinationLat ?? existing.destinationLat,
            input.destinationLng ?? existing.destinationLng,
          );
        }

        const loaded = await tx.route.findUnique({
          where: { id: routeId },
          select: {
            ...SAFE_ROUTE_SELECT,
            ...ROUTE_STOPS_ORDERED_SELECT,
          },
        });
        if (!loaded) {
          throw new Error('Updated route could not be loaded');
        }

        await this.auditService.record(
          {
            actorUserId: actor.userId ?? null,
            actorRole: actor.actorRole ?? null,
            action:
              nextArchivedAt !== null && existing.archivedAt === null
                ? 'ROUTE_ARCHIVED'
                : 'ROUTE_UPDATED',
            entityType: 'Route',
            entityId: routeId,
            beforeState: {
              code: existing.code,
              seatPrice: existing.seatPrice.toString(),
              fullVehiclePrice: existing.fullVehiclePrice.toString(),
              defaultSeatCapacity: existing.defaultSeatCapacity,
              isActive: existing.isActive,
              archivedAt: existing.archivedAt,
            },
            afterState: {
              code: loaded.code,
              seatPrice: loaded.seatPrice.toString(),
              fullVehiclePrice: loaded.fullVehiclePrice.toString(),
              defaultSeatCapacity: loaded.defaultSeatCapacity,
              isActive: loaded.isActive,
              archivedAt: loaded.archivedAt,
              ...(input.reason ? { reason: input.reason } : {}),
            },
            ipAddress: actor.ipAddress ?? null,
            userAgent: actor.userAgent ?? null,
            traceId: actor.traceId ?? null,
          },
          tx,
        );

        return loaded;
      });

      return toAdminRouteDto(updated as unknown as RouteRowForDto);
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException({
          errorCode: 'ROUTE_CODE_EXISTS',
          message: 'كود المسار مسجل بالفعل',
        });
      }
      throw error;
    }
  }

  async replaceRouteStops(
    routeId: string,
    input: ReplaceRouteStopsInput,
    actor: RoutesActorContext,
  ): Promise<AdminRouteDto> {
    const updated = await this.prisma.$transaction(async (tx) => {
      await lockRowForUpdate(tx, 'routes', routeId);

      const route = await tx.route.findUnique({
        where: { id: routeId },
        select: { id: true, code: true, archivedAt: true },
      });
      if (!route) {
        throw new NotFoundException({
          errorCode: 'ROUTE_NOT_FOUND',
          message: 'المسار غير موجود',
        });
      }
      if (route.archivedAt !== null) {
        throw new ConflictException({
          errorCode: 'ROUTE_ARCHIVED',
          message: 'لا يمكن تعديل محطات مسار مؤرشف',
        });
      }

      const existingStops = await tx.routeStop.findMany({
        where: { routeId },
        select: { id: true },
      });
      if (existingStops.length > 0) {
        const stopIds = existingStops.map((s) => s.id);
        const referencingBookings = await tx.booking.count({
          where: {
            OR: [{ pickupStopId: { in: stopIds } }, { dropoffStopId: { in: stopIds } }],
          },
        });
        if (referencingBookings > 0) {
          throw new ConflictException({
            errorCode: 'ROUTE_STOPS_REFERENCED_BY_BOOKING',
            message: 'لا يمكن استبدال المحطات لوجود حجوزات مرتبطة بمحطات هذا المسار',
          });
        }
      }

      await tx.routeStop.deleteMany({ where: { routeId } });

      for (const stop of input.stops) {
        await this.routesSql.insertRouteStop(tx, {
          routeId,
          stopOrder: stop.stopOrder,
          nameAr: stop.nameAr,
          nameEn: stop.nameEn ?? null,
          latitude: stop.latitude,
          longitude: stop.longitude,
          estimatedOffsetMinutes: stop.estimatedOffsetMinutes,
          pickupAllowed: stop.pickupAllowed,
          dropoffAllowed: stop.dropoffAllowed,
        });
      }

      await this.routesSql.recomputeRouteGeometry(tx, routeId);

      const loaded = await tx.route.findUnique({
        where: { id: routeId },
        select: {
          ...SAFE_ROUTE_SELECT,
          ...ROUTE_STOPS_ORDERED_SELECT,
        },
      });
      if (!loaded) {
        throw new Error('Route could not be loaded after replacing stops');
      }

      await this.auditService.record(
        {
          actorUserId: actor.userId ?? null,
          actorRole: actor.actorRole ?? null,
          action: 'ROUTE_STOPS_REPLACED',
          entityType: 'Route',
          entityId: routeId,
          beforeState: {
            previousStopCount: existingStops.length,
          },
          afterState: {
            routeId,
            code: route.code,
            stopCount: input.stops.length,
          },
          ipAddress: actor.ipAddress ?? null,
          userAgent: actor.userAgent ?? null,
          traceId: actor.traceId ?? null,
        },
        tx,
      );

      return loaded;
    });

    return toAdminRouteDto(updated as unknown as RouteRowForDto);
  }

  async listPublicRoutes(query: ListPublicRoutesQuery): Promise<PaginatedPublicRoutesResponse> {
    const where: Prisma.RouteWhereInput = {
      isActive: true,
      archivedAt: null,
      ...(query.search
        ? {
            OR: [
              { code: { contains: query.search, mode: 'insensitive' } },
              { nameAr: { contains: query.search, mode: 'insensitive' } },
              { nameEn: { contains: query.search, mode: 'insensitive' } },
              { originNameAr: { contains: query.search, mode: 'insensitive' } },
              { destinationNameAr: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await Promise.all([
      this.prisma.route.findMany({
        where,
        select: {
          ...SAFE_ROUTE_SELECT,
          ...ROUTE_STOPS_ORDERED_SELECT,
        },
        orderBy: [{ code: 'asc' }, { id: 'asc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.route.count({ where }),
    ]);

    return {
      items: (rows as unknown as RouteRowForDto[]).map(toPublicRouteDto),
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }

  async getPublicRouteById(routeId: string): Promise<PublicRouteDto> {
    const route = await this.prisma.route.findUnique({
      where: { id: routeId },
      select: {
        ...SAFE_ROUTE_SELECT,
        ...ROUTE_STOPS_ORDERED_SELECT,
      },
    });

    if (!route || !route.isActive || route.archivedAt !== null) {
      throw new NotFoundException({
        errorCode: 'ROUTE_NOT_FOUND',
        message: 'المسار غير موجود أو غير متاح حالياً',
      });
    }

    return toPublicRouteDto(route as unknown as RouteRowForDto);
  }

  private async assertRouteDefaultsEligibleInTx(
    tx: Prisma.TransactionClient,
    defaultVehicleId?: string | null,
    defaultDriverId?: string | null,
  ): Promise<void> {
    if (defaultVehicleId) {
      const vehicle = await tx.vehicle.findUnique({
        where: { id: defaultVehicleId },
        select: { id: true, status: true },
      });
      if (!vehicle || vehicle.status === 'ARCHIVED') {
        throw new BadRequestException({
          errorCode: 'INVALID_DEFAULT_VEHICLE',
          message: 'المركبة الافتراضية غير موجودة أو مؤرشفة',
        });
      }
    }

    if (defaultDriverId) {
      const driver = await tx.driver.findUnique({
        where: { id: defaultDriverId },
        select: {
          id: true,
          status: true,
          user: { select: { status: true } },
        },
      });
      if (
        !driver ||
        driver.status === 'ARCHIVED' ||
        driver.status === 'SUSPENDED' ||
        driver.user?.status !== 'ACTIVE'
      ) {
        throw new BadRequestException({
          errorCode: 'INVALID_DEFAULT_DRIVER',
          message: 'السائق الافتراضي غير موجود أو موقوف أو مؤرشف',
        });
      }
    }
  }
}
