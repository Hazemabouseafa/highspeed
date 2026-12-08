import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { UserRole } from '@smart-fleet/shared/enums';
import { isUniqueConstraintError } from '../../common/utils/prisma-errors';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { SAFE_ROUTE_SELECT, serializeDecimalMoney } from '../routes/routes.schemas';
import {
  addCairoDays,
  cairoLocalToUtc,
  getCairoWeekday,
} from './trips.schemas';
import { TripsSqlRepository } from './trips.sql';

export interface TripGeneratorActorContext {
  userId?: string | null;
  actorRole?: UserRole | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  traceId?: string | null;
}

export interface GenerateTripsOptions {
  routeId: string;
  fromDate: string;
  days: number;
  now?: Date;
  actor?: TripGeneratorActorContext;
}

export interface GenerateTripsResult {
  created: number;
  skipped: number;
  tripIds: string[];
}

interface RouteForGeneration {
  id: string;
  code: string;
  originNameAr: string;
  originLat: number;
  originLng: number;
  destinationNameAr: string;
  destinationLat: number;
  destinationLng: number;
  estimatedDurationMinutes: number | null;
  seatPrice: unknown;
  fullVehiclePrice: unknown;
  defaultSeatCapacity: number;
  scheduleDays: number[];
  departureTimes: string[];
  defaultVehicleId: string | null;
  defaultDriverId: string | null;
  isActive: boolean;
  archivedAt: Date | null;
  defaultVehicle: {
    id: string;
    status: string;
    seatCapacity: number;
  } | null;
  defaultDriver: {
    id: string;
    status: string;
    user: { status: string } | null;
  } | null;
}

@Injectable()
export class TripGeneratorService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(TripsSqlRepository) private readonly tripsSql: TripsSqlRepository,
  ) {}

  /**
   * Idempotently materializes `FIXED_ROUTE` `Trip` instances for a `Route` across `days`
   * Cairo-local calendar days starting at `fromDate`. Reusable from Phase 3 background workers.
   */
  async generateTripsForRoute(options: GenerateTripsOptions): Promise<GenerateTripsResult> {
    const now = options.now ?? new Date();
    const route = (await this.prisma.route.findUnique({
      where: { id: options.routeId },
      select: {
        ...SAFE_ROUTE_SELECT,
        defaultVehicle: {
          select: { id: true, status: true, seatCapacity: true },
        },
        defaultDriver: {
          select: {
            id: true,
            status: true,
            user: { select: { status: true } },
          },
        },
      },
    })) as RouteForGeneration | null;

    if (!route) {
      throw new NotFoundException({
        errorCode: 'ROUTE_NOT_FOUND',
        message: 'المسار غير موجود',
      });
    }
    if (!route.isActive || route.archivedAt !== null) {
      throw new ConflictException({
        errorCode: 'ROUTE_INACTIVE',
        message: 'لا يمكن توليد رحلات لمسار غير نشط أو مؤرشف',
      });
    }

    const effectiveVehicleId =
      route.defaultVehicle && route.defaultVehicle.status === 'ACTIVE'
        ? route.defaultVehicle.id
        : null;
    const effectiveDriverId =
      route.defaultDriver &&
      route.defaultDriver.status !== 'ARCHIVED' &&
      route.defaultDriver.status !== 'SUSPENDED' &&
      route.defaultDriver.user?.status === 'ACTIVE'
        ? route.defaultDriver.id
        : null;

    const totalSeatCapacity =
      effectiveVehicleId && route.defaultVehicle
        ? Math.min(route.defaultSeatCapacity, route.defaultVehicle.seatCapacity)
        : route.defaultSeatCapacity;

    const seatPrice = serializeDecimalMoney(route.seatPrice as Parameters<typeof serializeDecimalMoney>[0]);
    const fullVehiclePrice = serializeDecimalMoney(
      route.fullVehiclePrice as Parameters<typeof serializeDecimalMoney>[0],
    );

    const scheduleDaysSet = new Set(route.scheduleDays);
    const sortedDepartureTimes = [...route.departureTimes].sort((a, b) => a.localeCompare(b));

    let skipped = 0;
    const futureCandidates: Array<{
      scheduledDepartureAt: Date;
      scheduledArrivalAt: Date | null;
    }> = [];

    for (let dayOffset = 0; dayOffset < options.days; dayOffset += 1) {
      const cairoDate = addCairoDays(options.fromDate, dayOffset);
      const weekday = getCairoWeekday(cairoDate);
      if (!scheduleDaysSet.has(weekday)) {
        continue;
      }

      for (const departureTime of sortedDepartureTimes) {
        const scheduledDepartureAt = cairoLocalToUtc(cairoDate, departureTime);
        if (scheduledDepartureAt.getTime() <= now.getTime()) {
          skipped += 1;
          continue;
        }
        const scheduledArrivalAt =
          route.estimatedDurationMinutes !== null && route.estimatedDurationMinutes !== undefined
            ? new Date(scheduledDepartureAt.getTime() + route.estimatedDurationMinutes * 60_000)
            : null;
        futureCandidates.push({ scheduledDepartureAt, scheduledArrivalAt });
      }
    }

    const tripIds: string[] = [];

    if (futureCandidates.length > 0) {
      const existingRows = await this.prisma.trip.findMany({
        where: {
          routeId: route.id,
          scheduledDepartureAt: {
            in: futureCandidates.map((c) => c.scheduledDepartureAt),
          },
        },
        select: { scheduledDepartureAt: true },
      });

      const existingDepartureMs = new Set(
        existingRows.map((row) => row.scheduledDepartureAt.getTime()),
      );

      for (const candidate of futureCandidates) {
        if (existingDepartureMs.has(candidate.scheduledDepartureAt.getTime())) {
          skipped += 1;
          continue;
        }

        try {
          const insertedId = await this.prisma.$transaction(async (tx) => {
            return this.tripsSql.insertTrip(tx, {
              tripKind: 'FIXED_ROUTE',
              status: 'SCHEDULED',
              routeId: route.id,
              vehicleId: effectiveVehicleId,
              driverId: effectiveDriverId,
              originNameAr: route.originNameAr,
              originLat: route.originLat,
              originLng: route.originLng,
              destinationNameAr: route.destinationNameAr,
              destinationLat: route.destinationLat,
              destinationLng: route.destinationLng,
              scheduledDepartureAt: candidate.scheduledDepartureAt,
              scheduledArrivalAt: candidate.scheduledArrivalAt,
              totalSeatCapacity,
              bookedSeatsCount: 0,
              seatPrice,
              fullVehiclePrice,
              allowSeatBooking: true,
              allowFullVehicleBooking: true,
            });
          });
          tripIds.push(insertedId);
          existingDepartureMs.add(candidate.scheduledDepartureAt.getTime());
        } catch (error) {
          if (isUniqueConstraintError(error)) {
            skipped += 1;
            continue;
          }
          throw error;
        }
      }
    }

    const result: GenerateTripsResult = {
      created: tripIds.length,
      skipped,
      tripIds,
    };

    if (options.actor) {
      await this.auditService.record({
        actorUserId: options.actor.userId ?? null,
        actorRole: options.actor.actorRole ?? null,
        action: 'TRIPS_GENERATED',
        entityType: 'Route',
        entityId: route.id,
        afterState: {
          routeId: route.id,
          routeCode: route.code,
          fromDate: options.fromDate,
          days: options.days,
          created: result.created,
          skipped: result.skipped,
          tripIds: result.tripIds,
        },
        ipAddress: options.actor.ipAddress ?? null,
        userAgent: options.actor.userAgent ?? null,
        traceId: options.actor.traceId ?? null,
      });
    }

    return result;
  }
}
