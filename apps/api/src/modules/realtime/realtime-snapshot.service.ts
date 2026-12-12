import { Inject, Injectable } from '@nestjs/common';
import type {
  BookingStatus,
  BookingType,
  DriverStatus,
  GpsSource as PrismaGpsSource,
  PaymentMethod,
  PaymentStatus,
  TripKind,
  TripStatus,
  VehicleStatus,
} from '@prisma/client';
import { classifyLocationFreshness } from '@smart-fleet/shared/contracts/gps';
import {
  LocationFreshness,
  UserRole,
  deriveTelemetryMode,
  type GpsSource,
} from '@smart-fleet/shared/enums';
import { GpsIngestionService } from '../gps/gps-ingestion.service';
import {
  SAFE_GPS_OUTAGE_SELECT,
  SAFE_GPS_VEHICLE_SUMMARY_SELECT,
  toGpsOutageDto,
  type GpsOutageRowForDto,
  type GpsProviderOutageDto,
  type LiveVehiclePositionDto,
} from '../gps/gps.schemas';
import { GpsService } from '../gps/gps.service';
import { PrismaService } from '../prisma/prisma.service';
import { PERMISSIONS } from '../rbac/rbac.constants';
import type { AuthenticatedUser } from '../rbac/rbac.decorators';
import { serializeDecimalMoney } from '../routes/routes.schemas';
import { SAFE_TRIP_SCALAR_SELECT } from '../trips/trips.schemas';
import {
  ACTIVE_TRIP_TRACKING_STATUSES,
  type AdminRealtimeSnapshotDto,
  type CustomerRealtimeSnapshotDto,
  type CustomerSnapshotBookingDto,
  type CustomerSnapshotTrackedTripDto,
  type DriverRealtimeSnapshotDto,
  type DriverSnapshotTripDto,
  type DriverSnapshotVehicleDto,
  type RealtimeSnapshotDto,
  type SocketAuthenticatedUser,
} from './realtime.types';

const DRIVER_SNAPSHOT_TRIP_STATUSES: TripStatus[] = [
  'SCHEDULED',
  'ACCEPTING_REQUESTS',
  'DRIVER_ASSIGNED',
  'READY',
  'IN_PROGRESS',
];

const CUSTOMER_ACTIVE_BOOKING_STATUSES: BookingStatus[] = ['PENDING', 'CONFIRMED'];

interface DriverSnapshotRecord {
  id: string;
  status: DriverStatus;
  archivedAt: Date | null;
  vehicleAssignments?: Array<{
    id: string;
    vehicleId: string;
    assignedAt: Date;
    vehicle: {
      id: string;
      plateNumber: string;
      fleetCode: string;
      make: string;
      model: string;
      vehicleType: string;
      seatCapacity: number;
      status: VehicleStatus;
      lastLatitude: number | null;
      lastLongitude: number | null;
      lastSpeedKmh: number | null;
      lastHeadingDeg: number | null;
      lastGpsRecordedAt: Date | null;
      lastGpsReceivedAt: Date | null;
      locationFreshness: LocationFreshness;
      positionSource?: PrismaGpsSource | null;
      manualZoneNameAr?: string | null;
      isManualDispatchEnabled?: boolean;
    } | null;
  }>;
}

interface CustomerBookingSnapshotRecord {
  id: string;
  bookingCode: string;
  tripId: string;
  bookingType: BookingType;
  status: BookingStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  seatCount: number;
  totalAmount: unknown;
  currency: string;
  holdExpiresAt: Date | null;
  confirmedAt: Date | null;
  createdAt: Date;
  trip: {
    id: string;
    tripKind: TripKind;
    status: TripStatus;
    originNameAr: string;
    originLat: number;
    originLng: number;
    destinationNameAr: string;
    destinationLat: number;
    destinationLng: number;
    scheduledDepartureAt: Date;
    scheduledArrivalAt: Date | null;
    vehicle: {
      status: VehicleStatus;
      archivedAt: Date | null;
      lastLatitude: number | null;
      lastLongitude: number | null;
      lastSpeedKmh: number | null;
      lastHeadingDeg: number | null;
      lastGpsRecordedAt: Date | null;
      locationFreshness: LocationFreshness;
      positionSource?: PrismaGpsSource | null;
    } | null;
  } | null;
}

function toIsoOrNull(val: Date | string | null | undefined): string | null {
  if (!val) return null;
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

@Injectable()
export class RealtimeSnapshotService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(GpsService) private readonly gpsService: GpsService,
    @Inject(GpsIngestionService) private readonly gpsIngestion: GpsIngestionService,
  ) {}

  async getSnapshotForUser(
    user: AuthenticatedUser | SocketAuthenticatedUser,
  ): Promise<RealtimeSnapshotDto> {
    if (user.primaryRole === UserRole.ADMIN) {
      return this.getAdminSnapshot(user);
    }
    if (user.primaryRole === UserRole.DRIVER) {
      return this.getDriverSnapshot(user);
    }
    return this.getCustomerSnapshot(user);
  }

  private async getAdminSnapshot(
    user: AuthenticatedUser | SocketAuthenticatedUser,
  ): Promise<AdminRealtimeSnapshotDto> {
    const nowUtc = new Date();
    const canReadGps = user.permissions.includes(PERMISSIONS.GPS_READ);

    if (!canReadGps) {
      return {
        role: UserRole.ADMIN,
        generatedAtUtc: nowUtc.toISOString(),
        fleet: {
          items: [],
          total: 0,
          summary: { LIVE: 0, STALE: 0, OFFLINE: 0, UNKNOWN: 0 },
        },
        openOutages: [],
      };
    }

    const firstPage = await this.gpsService.listLivePositions({ page: 1, limit: 100 });
    const items: LiveVehiclePositionDto[] = [...firstPage.items];
    const maxPages = Math.min(firstPage.totalPages, 10);
    for (let page = 2; page <= maxPages; page += 1) {
      const next = await this.gpsService.listLivePositions({ page, limit: 100 });
      items.push(...next.items);
    }

    let openOutages: GpsProviderOutageDto[] = [];
    if (typeof this.prisma.gpsProviderOutage?.findMany === 'function') {
      const rows = (await this.prisma.gpsProviderOutage.findMany({
        where: { resolvedAt: null },
        orderBy: { startedAt: 'desc' },
        take: 20,
        select: SAFE_GPS_OUTAGE_SELECT,
      })) as unknown as GpsOutageRowForDto[];
      openOutages = rows.map(toGpsOutageDto);
    }

    return {
      role: UserRole.ADMIN,
      generatedAtUtc: firstPage.generatedAtUtc,
      fleet: {
        items,
        total: firstPage.total,
        summary: firstPage.summary,
      },
      openOutages,
    };
  }

  private async getDriverSnapshot(
    user: AuthenticatedUser | SocketAuthenticatedUser,
  ): Promise<DriverRealtimeSnapshotDto> {
    const nowUtc = new Date();
    if (typeof this.prisma.driver?.findUnique !== 'function') {
      return {
        role: UserRole.DRIVER,
        generatedAtUtc: nowUtc.toISOString(),
        driverId: null,
        driverStatus: null,
        vehicle: null,
        trips: [],
      };
    }

    const driver = (await this.prisma.driver.findUnique({
      where: { userId: user.id },
      select: {
        id: true,
        status: true,
        archivedAt: true,
        vehicleAssignments: {
          where: { isCurrent: true },
          take: 1,
          select: {
            id: true,
            vehicleId: true,
            assignedAt: true,
            vehicle: { select: SAFE_GPS_VEHICLE_SUMMARY_SELECT },
          },
        },
      },
    })) as unknown as DriverSnapshotRecord | null;

    if (
      !driver ||
      driver.status === 'SUSPENDED' ||
      driver.status === 'ARCHIVED' ||
      driver.archivedAt !== null
    ) {
      return {
        role: UserRole.DRIVER,
        generatedAtUtc: nowUtc.toISOString(),
        driverId: null,
        driverStatus: driver?.status ?? null,
        vehicle: null,
        trips: [],
      };
    }

    const thresholds = await this.gpsIngestion.getFreshnessThresholds();
    const assignment = driver.vehicleAssignments?.[0] ?? null;
    const assignedVehicle = assignment?.vehicle ?? null;

    let vehicleSnapshot: DriverSnapshotVehicleDto | null = null;
    if (assignment && assignedVehicle && assignedVehicle.status !== 'ARCHIVED') {
      const positionSource = (assignedVehicle.positionSource ?? null) as GpsSource | null;
      const computedFreshness = classifyLocationFreshness(
        assignedVehicle.lastGpsRecordedAt,
        nowUtc,
        thresholds,
        assignedVehicle.locationFreshness === LocationFreshness.OFFLINE,
        positionSource,
      );
      const hasCoordinates =
        assignedVehicle.lastLatitude !== null && assignedVehicle.lastLongitude !== null;

      vehicleSnapshot = {
        assignmentId: assignment.id,
        assignedAt: toIsoOrNull(assignment.assignedAt) ?? nowUtc.toISOString(),
        vehicleId: assignedVehicle.id,
        plateNumber: assignedVehicle.plateNumber,
        fleetCode: assignedVehicle.fleetCode,
        make: assignedVehicle.make,
        model: assignedVehicle.model,
        vehicleType: assignedVehicle.vehicleType,
        seatCapacity: assignedVehicle.seatCapacity,
        status: assignedVehicle.status,
        latitude: assignedVehicle.lastLatitude ?? null,
        longitude: assignedVehicle.lastLongitude ?? null,
        speedKmh: assignedVehicle.lastSpeedKmh ?? null,
        headingDeg: assignedVehicle.lastHeadingDeg ?? null,
        locationFreshness: computedFreshness,
        positionSource,
        manualZoneNameAr: assignedVehicle.manualZoneNameAr ?? null,
        isManualDispatchEnabled: assignedVehicle.isManualDispatchEnabled ?? true,
        telemetryMode: deriveTelemetryMode(computedFreshness, positionSource, hasCoordinates),
        lastGpsRecordedAt: toIsoOrNull(assignedVehicle.lastGpsRecordedAt),
        lastGpsReceivedAt: toIsoOrNull(assignedVehicle.lastGpsReceivedAt),
      };
    }

    let trips: DriverSnapshotTripDto[] = [];
    if (typeof this.prisma.trip?.findMany === 'function') {
      const tripRows = (await this.prisma.trip.findMany({
        where: {
          driverId: driver.id,
          status: { in: DRIVER_SNAPSHOT_TRIP_STATUSES },
        },
        select: SAFE_TRIP_SCALAR_SELECT,
        orderBy: [{ scheduledDepartureAt: 'asc' }, { id: 'asc' }],
        take: 20,
      })) as unknown as Array<{
        id: string;
        tripKind: TripKind;
        status: TripStatus;
        routeId: string | null;
        originNameAr: string;
        originLat: number;
        originLng: number;
        destinationNameAr: string;
        destinationLat: number;
        destinationLng: number;
        scheduledDepartureAt: Date;
        scheduledArrivalAt: Date | null;
        actualDepartureAt: Date | null;
        actualArrivalAt: Date | null;
        totalSeatCapacity: number;
        bookedSeatsCount: number;
        seatPrice: unknown;
        fullVehiclePrice: unknown;
      }>;

      trips = tripRows.map((row) => ({
        id: row.id,
        tripKind: row.tripKind,
        status: row.status,
        routeId: row.routeId ?? null,
        originNameAr: row.originNameAr,
        originLat: row.originLat,
        originLng: row.originLng,
        destinationNameAr: row.destinationNameAr,
        destinationLat: row.destinationLat,
        destinationLng: row.destinationLng,
        scheduledDepartureAt: toIsoOrNull(row.scheduledDepartureAt) ?? nowUtc.toISOString(),
        scheduledArrivalAt: toIsoOrNull(row.scheduledArrivalAt),
        actualDepartureAt: toIsoOrNull(row.actualDepartureAt),
        actualArrivalAt: toIsoOrNull(row.actualArrivalAt),
        totalSeatCapacity: row.totalSeatCapacity,
        bookedSeatsCount: row.bookedSeatsCount,
        availableSeats: Math.max(0, row.totalSeatCapacity - row.bookedSeatsCount),
        seatPrice: serializeDecimalMoney(row.seatPrice as string | number),
        fullVehiclePrice: serializeDecimalMoney(row.fullVehiclePrice as string | number),
      }));
    }

    return {
      role: UserRole.DRIVER,
      generatedAtUtc: nowUtc.toISOString(),
      driverId: driver.id,
      driverStatus: driver.status,
      vehicle: vehicleSnapshot,
      trips,
    };
  }

  private async getCustomerSnapshot(
    user: AuthenticatedUser | SocketAuthenticatedUser,
  ): Promise<CustomerRealtimeSnapshotDto> {
    const nowUtc = new Date();
    if (typeof this.prisma.booking?.findMany !== 'function') {
      return {
        role: UserRole.CUSTOMER,
        generatedAtUtc: nowUtc.toISOString(),
        bookings: [],
        trackedTrips: [],
      };
    }

    const thresholds = await this.gpsIngestion.getFreshnessThresholds();
    const bookingRows = (await this.prisma.booking.findMany({
      where: {
        customerId: user.id,
        status: { in: CUSTOMER_ACTIVE_BOOKING_STATUSES },
      },
      select: {
        id: true,
        bookingCode: true,
        tripId: true,
        bookingType: true,
        status: true,
        paymentMethod: true,
        paymentStatus: true,
        seatCount: true,
        totalAmount: true,
        currency: true,
        holdExpiresAt: true,
        confirmedAt: true,
        createdAt: true,
        trip: {
          select: {
            id: true,
            tripKind: true,
            status: true,
            originNameAr: true,
            originLat: true,
            originLng: true,
            destinationNameAr: true,
            destinationLat: true,
            destinationLng: true,
            scheduledDepartureAt: true,
            scheduledArrivalAt: true,
            vehicle: {
              select: {
                status: true,
                archivedAt: true,
                lastLatitude: true,
                lastLongitude: true,
                lastSpeedKmh: true,
                lastHeadingDeg: true,
                lastGpsRecordedAt: true,
                locationFreshness: true,
                positionSource: true,
              },
            },
          },
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: 50,
    })) as unknown as CustomerBookingSnapshotRecord[];

    const bookings: CustomerSnapshotBookingDto[] = [];
    const trackedTripsMap = new Map<string, CustomerSnapshotTrackedTripDto>();

    for (const row of bookingRows) {
      bookings.push({
        bookingId: row.id,
        bookingCode: row.bookingCode,
        tripId: row.tripId,
        bookingType: row.bookingType,
        status: row.status,
        paymentMethod: row.paymentMethod,
        paymentStatus: row.paymentStatus,
        seatCount: row.seatCount,
        totalAmount: serializeDecimalMoney(row.totalAmount as string | number),
        currency: row.currency,
        holdExpiresAt: toIsoOrNull(row.holdExpiresAt),
        confirmedAt: toIsoOrNull(row.confirmedAt),
        createdAt: toIsoOrNull(row.createdAt) ?? nowUtc.toISOString(),
      });

      const trip = row.trip;
      if (!trip || trackedTripsMap.has(trip.id)) {
        continue;
      }

      const vehicle = trip.vehicle;
      let marker: CustomerSnapshotTrackedTripDto['marker'] = null;
      if (
        vehicle &&
        vehicle.status !== 'ARCHIVED' &&
        vehicle.archivedAt === null &&
        ACTIVE_TRIP_TRACKING_STATUSES.includes(trip.status)
      ) {
        const computedFreshness = classifyLocationFreshness(
          vehicle.lastGpsRecordedAt,
          nowUtc,
          thresholds,
          vehicle.locationFreshness === LocationFreshness.OFFLINE,
          (vehicle.positionSource ?? null) as GpsSource | null,
        );
        marker = {
          latitude: vehicle.lastLatitude ?? null,
          longitude: vehicle.lastLongitude ?? null,
          speedKmh: vehicle.lastSpeedKmh ?? null,
          headingDeg: vehicle.lastHeadingDeg ?? null,
          locationFreshness: computedFreshness,
          lastGpsRecordedAt: toIsoOrNull(vehicle.lastGpsRecordedAt),
        };
      }

      trackedTripsMap.set(trip.id, {
        tripId: trip.id,
        tripKind: trip.tripKind,
        status: trip.status,
        originNameAr: trip.originNameAr,
        originLat: trip.originLat,
        originLng: trip.originLng,
        destinationNameAr: trip.destinationNameAr,
        destinationLat: trip.destinationLat,
        destinationLng: trip.destinationLng,
        scheduledDepartureAt: toIsoOrNull(trip.scheduledDepartureAt) ?? nowUtc.toISOString(),
        scheduledArrivalAt: toIsoOrNull(trip.scheduledArrivalAt),
        marker,
      });
    }

    return {
      role: UserRole.CUSTOMER,
      generatedAtUtc: nowUtc.toISOString(),
      bookings,
      trackedTrips: Array.from(trackedTripsMap.values()),
    };
  }
}
