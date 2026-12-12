import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ConflictException, type INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { normalizeEgyptPhone } from '@smart-fleet/shared/schemas/booking';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { validateEnv } from '../src/config/env';
import { PasswordService } from '../src/modules/auth/password.service';
import { GOOGLE_ROUTES_FETCH } from '../src/modules/matching/google-maps.service';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_CATALOG,
  SYSTEM_ROLE_DEFINITIONS,
} from '../src/modules/rbac/rbac.constants';
import { RealtimePublisherService } from '../src/modules/realtime/realtime-publisher.service';
import { RedisService } from '../src/modules/redis/redis.service';
import { TripRequestsService } from '../src/modules/trip-requests/trip-requests.service';

interface MockPoint {
  lng: number;
  lat: number;
}

interface MockUserRow {
  id: string;
  email: string | null;
  phone: string;
  passwordHash: string;
  fullName: string;
  primaryRole: 'CUSTOMER' | 'DRIVER' | 'ADMIN';
  status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
  preferredLocale: string;
  emailVerifiedAt: Date | null;
  phoneVerifiedAt: Date | null;
  lastLoginAt: Date | null;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface MockDriverRow {
  id: string;
  userId: string;
  licenseNumber: string;
  licenseExpiryAt: Date;
  nationalIdLast4: string | null;
  status: 'ACTIVE' | 'OFF_DUTY' | 'SUSPENDED' | 'ARCHIVED';
  isAvailableForFlexible: boolean;
  notes: string | null;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface MockVehicleRow {
  id: string;
  plateNumber: string;
  fleetCode: string;
  make: string;
  model: string;
  modelYear: number | null;
  color: string | null;
  vehicleType: string;
  seatCapacity: number;
  status: 'ACTIVE' | 'MAINTENANCE' | 'ARCHIVED';
  lastLatitude: number | null;
  lastLongitude: number | null;
  lastSpeedKmh: number | null;
  lastHeadingDeg: number | null;
  lastGpsRecordedAt: Date | null;
  lastGpsReceivedAt: Date | null;
  locationFreshness: 'LIVE' | 'STALE' | 'OFFLINE' | 'UNKNOWN';
  positionSource?:
    | 'ITRACK_WEBHOOK'
    | 'ITRACK_POLL'
    | 'MOCK_DEV'
    | 'MANUAL_ADMIN'
    | 'MANUAL_DRIVER'
    | null;
  manualZoneNameAr?: string | null;
  isManualDispatchEnabled: boolean;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface MockVehicleAssignmentRow {
  id: string;
  vehicleId: string;
  driverId: string;
  assignedByUserId: string | null;
  assignedAt: Date;
  unassignedAt: Date | null;
  isCurrent: boolean;
  notes: string | null;
  createdAt: Date;
}

interface MockTripRow {
  id: string;
  tripKind: 'FIXED_ROUTE' | 'FLEXIBLE_TRIP';
  status:
    | 'SCHEDULED'
    | 'ACCEPTING_REQUESTS'
    | 'DRIVER_ASSIGNED'
    | 'READY'
    | 'IN_PROGRESS'
    | 'COMPLETED'
    | 'CANCELLED';
  routeId: string | null;
  vehicleId: string | null;
  driverId: string | null;
  originNameAr: string;
  originLat: number;
  originLng: number;
  originPoint: MockPoint;
  destinationNameAr: string;
  destinationLat: number;
  destinationLng: number;
  destinationPoint: MockPoint;
  scheduledDepartureAt: Date;
  scheduledArrivalAt: Date | null;
  actualDepartureAt: Date | null;
  actualArrivalAt: Date | null;
  totalSeatCapacity: number;
  bookedSeatsCount: number;
  seatPrice: Prisma.Decimal;
  fullVehiclePrice: Prisma.Decimal;
  allowSeatBooking: boolean;
  allowFullVehicleBooking: boolean;
  cancellationReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface MockTripRequestRow {
  id: string;
  customerId: string;
  bookingType: 'SEAT' | 'FULL_VEHICLE';
  seatCount: number;
  status: 'OPEN' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED' | 'CANCELLED';
  pickupAddress: string;
  pickupLat: number;
  pickupLng: number;
  pickupPoint: MockPoint;
  destinationAddress: string;
  destinationLat: number;
  destinationLng: number;
  destinationPoint: MockPoint;
  requestedPickupAt: Date;
  preferredPaymentMethod: 'CASH' | 'ONLINE';
  quotedPrice: Prisma.Decimal;
  notes: string | null;
  expiresAt: Date;
  acceptedByDriverId: string | null;
  reviewedByUserId: string | null;
  acceptedAt: Date | null;
  rejectionReason: string | null;
  tripId: string | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

interface MockBookingRow {
  id: string;
  bookingCode: string;
  customerId: string;
  tripId: string;
  tripRequestId: string | null;
  bookingType: 'SEAT' | 'FULL_VEHICLE';
  status:
    | 'PENDING'
    | 'AWAITING_APPROVAL'
    | 'CONFIRMED'
    | 'IN_PROGRESS'
    | 'COMPLETED'
    | 'CANCELLED'
    | 'EXPIRED'
    | 'REJECTED';
  paymentMethod: 'CASH' | 'ONLINE';
  paymentStatus: 'UNPAID' | 'PENDING' | 'PAID' | 'FAILED' | 'PARTIALLY_REFUNDED' | 'REFUNDED';
  seatCount: number;
  unitPrice: Prisma.Decimal;
  totalAmount: Prisma.Decimal;
  currency: string;
  pickupStopId: string | null;
  dropoffStopId: string | null;
  pickupAddress: string | null;
  dropoffAddress: string | null;
  notes: string | null;
  holdExpiresAt: Date | null;
  confirmedAt: Date | null;
  cancelledAt: Date | null;
  cancelledByUserId: string | null;
  cancellationReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface MockBookingStatusHistoryRow {
  id: string;
  bookingId: string;
  fromStatus: MockBookingRow['status'] | null;
  toStatus: MockBookingRow['status'];
  changedByUserId: string | null;
  actorRole: 'CUSTOMER' | 'DRIVER' | 'ADMIN' | null;
  reason: string | null;
  createdAt: Date;
}

interface MockBookingSeatRow {
  id: string;
  bookingId: string;
  tripId: string;
  seatNumber: number;
  isActive: boolean;
  releasedAt: Date | null;
  createdAt: Date;
}

interface MockBookingVehicleRow {
  id: string;
  bookingId: string;
  tripId: string;
  vehicleId: string | null;
  reservedFrom: Date;
  reservedTo: Date;
  isActive: boolean;
  releasedAt: Date | null;
  createdAt: Date;
}

interface MockPricingRuleRow {
  id: string;
  nameAr: string;
  nameEn: string | null;
  tripKind: 'FIXED_ROUTE' | 'FLEXIBLE_TRIP';
  routeId: string | null;
  vehicleType: string | null;
  baseFare: Prisma.Decimal;
  perKmRate: Prisma.Decimal;
  minimumFare: Prisma.Decimal;
  fullVehicleMultiplier: Prisma.Decimal;
  peakMultiplier: Prisma.Decimal;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

interface MockSystemSettingRow {
  id: string;
  key: string;
  value: unknown;
  category: string;
  description: string | null;
  updatedByUserId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface MockSessionRow {
  id: string;
  userId: string;
  refreshTokenHash: string;
  tokenFamilyId: string;
  userAgent: string | null;
  ipAddress: string | null;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedBySessionId: string | null;
  createdAt: Date;
}

interface MockAuditLogRow {
  id: string;
  actorUserId: string | null;
  actorRole: 'CUSTOMER' | 'DRIVER' | 'ADMIN' | null;
  action: string;
  entityType: string;
  entityId: string | null;
  beforeState: unknown;
  afterState: unknown;
  ipAddress: string | null;
  userAgent: string | null;
  traceId: string | null;
  createdAt: Date;
}

function makeUniqueError(target: string) {
  return Object.assign(new Error(`Unique constraint failed on ${target}`), {
    code: 'P2002',
    meta: { target: [target] },
  });
}

function makeExclusionError() {
  return Object.assign(
    new Error(
      'conflicting key value violates exclusion constraint "booking_vehicles_active_vehicle_range_excl"',
    ),
    {
      code: 'P2010',
      meta: { code: '23P01' },
    },
  );
}

function cloneDecimal(val: Prisma.Decimal): Prisma.Decimal {
  return new Prisma.Decimal(val.toString());
}

function createInMemoryTripRequestsPrisma() {
  const users: MockUserRow[] = [];
  const drivers: MockDriverRow[] = [];
  const vehicles: MockVehicleRow[] = [];
  const vehicleAssignments: MockVehicleAssignmentRow[] = [];
  const trips: MockTripRow[] = [];
  const tripRequests: MockTripRequestRow[] = [];
  const bookings: MockBookingRow[] = [];
  const bookingStatusHistory: MockBookingStatusHistoryRow[] = [];
  const bookingSeats: MockBookingSeatRow[] = [];
  const bookingVehicles: MockBookingVehicleRow[] = [];
  const pricingRules: MockPricingRuleRow[] = [];
  const systemSettings: MockSystemSettingRow[] = [];
  const sessions: MockSessionRow[] = [];
  const roles: Array<{
    id: string;
    key: string;
    baseRole: 'CUSTOMER' | 'DRIVER' | 'ADMIN';
    nameAr: string;
    nameEn: string;
    description: string | null;
    isSystem: boolean;
    createdAt: Date;
    updatedAt: Date;
  }> = [];
  const permissions: Array<{
    id: string;
    code: string;
    resource: string;
    action: string;
    description: string | null;
    createdAt: Date;
  }> = [];
  const rolePermissions: Array<{
    id: string;
    roleId: string;
    permissionId: string;
    grantedAt: Date;
  }> = [];
  const userRoleAssignments: Array<{ id: string; userId: string; roleId: string }> = [];
  const auditLogs: MockAuditLogRow[] = [];
  const rowLocks: Array<{ table: string; id: string }> = [];

  for (const perm of PERMISSION_CATALOG) {
    permissions.push({
      id: randomUUID(),
      code: perm.code,
      resource: perm.resource,
      action: perm.action,
      description: perm.description,
      createdAt: new Date(),
    });
  }

  for (const roleDef of SYSTEM_ROLE_DEFINITIONS) {
    const roleId = randomUUID();
    roles.push({
      id: roleId,
      key: roleDef.key,
      baseRole: roleDef.baseRole,
      nameAr: roleDef.nameAr,
      nameEn: roleDef.nameEn,
      description: roleDef.description,
      isSystem: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    for (const permCode of DEFAULT_ROLE_PERMISSIONS[roleDef.baseRole]) {
      const perm = permissions.find((p) => p.code === permCode);
      if (perm) {
        rolePermissions.push({
          id: randomUUID(),
          roleId,
          permissionId: perm.id,
          grantedAt: new Date(),
        });
      }
    }
  }

  const activeMutexQueues = new Map<string, Promise<void>>();
  let txQueue = Promise.resolve();

  function acquireLockQueue(key: string): Promise<() => void> {
    const prev = activeMutexQueues.get(key) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = () => {
        if (activeMutexQueues.get(key) === next) {
          activeMutexQueues.delete(key);
        }
        resolve();
      };
    });
    activeMutexQueues.set(key, next);
    return prev.then(() => release);
  }

  function applySelect<T extends Record<string, unknown>>(
    row: T,
    select?: Record<string, unknown>,
  ): T {
    if (!select) return { ...row };
    const picked: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(select)) {
      if (v === true) {
        picked[k] = row[k];
      } else if (v && typeof v === 'object') {
        const sub = v as { select?: Record<string, unknown> };
        const nestedVal = row[k];
        if (Array.isArray(nestedVal)) {
          picked[k] = nestedVal.map((item) =>
            applySelect(item as Record<string, unknown>, sub.select),
          );
        } else if (nestedVal && typeof nestedVal === 'object') {
          picked[k] = applySelect(nestedVal as Record<string, unknown>, sub.select);
        } else {
          picked[k] = nestedVal ?? null;
        }
      }
    }
    return picked as T;
  }

  function hydrateDriver(
    driver: MockDriverRow,
    include?: Record<string, unknown>,
    select?: Record<string, unknown>,
  ): Record<string, unknown> {
    const out: Record<string, unknown> = { ...driver };
    const userCfg = include?.user ?? select?.user;
    if (userCfg) {
      const u = users.find((item) => item.id === driver.userId) ?? null;
      const cfg =
        typeof userCfg === 'object' ? (userCfg as { select?: Record<string, unknown> }) : undefined;
      out.user = u ? (cfg?.select ? applySelect({ ...u }, cfg.select) : { ...u }) : null;
    }
    const vaCfg = include?.vehicleAssignments ?? select?.vehicleAssignments;
    if (vaCfg) {
      const cfg =
        typeof vaCfg === 'object'
          ? (vaCfg as {
              where?: { isCurrent?: boolean };
              take?: number;
              select?: Record<string, unknown>;
              include?: Record<string, unknown>;
            })
          : undefined;
      let matched = vehicleAssignments.filter((va) => va.driverId === driver.id);
      if (cfg?.where?.isCurrent !== undefined) {
        matched = matched.filter((va) => va.isCurrent === cfg.where!.isCurrent);
      }
      if (cfg?.take !== undefined) {
        matched = matched.slice(0, cfg.take);
      }
      out.vehicleAssignments = matched.map((va) => {
        const vaOut: Record<string, unknown> = { ...va };
        const vehCfg = cfg?.include?.vehicle ?? cfg?.select?.vehicle;
        if (vehCfg) {
          const v = vehicles.find((item) => item.id === va.vehicleId) ?? null;
          const vCfgObj =
            typeof vehCfg === 'object'
              ? (vehCfg as { select?: Record<string, unknown> })
              : undefined;
          vaOut.vehicle = v
            ? vCfgObj?.select
              ? applySelect({ ...v }, vCfgObj.select)
              : { ...v }
            : null;
        }
        if (cfg?.select) {
          const pickedVa = applySelect(vaOut, cfg.select);
          if (cfg.select.vehicle && vaOut.vehicle !== undefined) {
            pickedVa.vehicle = vaOut.vehicle;
          }
          return pickedVa;
        }
        return vaOut;
      });
    }
    if (!select) return out;
    const picked = applySelect(out, select);
    if (select.user && out.user !== undefined) {
      picked.user = out.user;
    }
    if (select.vehicleAssignments && out.vehicleAssignments !== undefined) {
      picked.vehicleAssignments = out.vehicleAssignments;
    }
    return picked;
  }

  function hydrateUser(
    user: MockUserRow,
    include?: Record<string, unknown>,
    select?: Record<string, unknown>,
  ): Record<string, unknown> {
    const out: Record<string, unknown> = { ...user };
    const driverRelCfg = include?.driverProfile ?? select?.driverProfile;
    if (driverRelCfg) {
      const drv = drivers.find((d) => d.userId === user.id) ?? null;
      const dCfg =
        typeof driverRelCfg === 'object'
          ? (driverRelCfg as { select?: Record<string, unknown> })
          : undefined;
      out.driverProfile = drv
        ? dCfg?.select
          ? applySelect({ ...drv }, dCfg.select)
          : { id: drv.id, status: drv.status }
        : null;
    }
    return select ? applySelect(out, select) : out;
  }

  function hydrateTrip(
    trip: MockTripRow,
    include?: Record<string, unknown>,
    select?: Record<string, unknown>,
  ): Record<string, unknown> {
    const out: Record<string, unknown> = { ...trip };
    const vehCfg = include?.vehicle ?? select?.vehicle;
    if (vehCfg) {
      const v = trip.vehicleId
        ? vehicles.find((item) => item.id === trip.vehicleId) ?? null
        : null;
      const cfg =
        typeof vehCfg === 'object' ? (vehCfg as { select?: Record<string, unknown> }) : undefined;
      out.vehicle = v ? (cfg?.select ? applySelect({ ...v }, cfg.select) : { ...v }) : null;
    }
    const drvCfg = include?.driver ?? select?.driver;
    if (drvCfg) {
      const d = trip.driverId ? drivers.find((item) => item.id === trip.driverId) ?? null : null;
      const cfg =
        typeof drvCfg === 'object'
          ? (drvCfg as { select?: Record<string, unknown>; include?: Record<string, unknown> })
          : undefined;
      out.driver = d ? hydrateDriver(d, cfg?.include, cfg?.select) : null;
    }
    if (select?.route || include?.route) {
      out.route = null;
    }
    if (!select) return out;
    const picked = applySelect(out, select);
    if (select.vehicle && out.vehicle !== undefined) picked.vehicle = out.vehicle;
    if (select.driver && out.driver !== undefined) picked.driver = out.driver;
    if (select.route) picked.route = out.route ?? null;
    return picked;
  }

  function hydrateTripRequest(
    reqRow: MockTripRequestRow,
    include?: Record<string, unknown>,
    select?: Record<string, unknown>,
  ): Record<string, unknown> {
    const out: Record<string, unknown> = { ...reqRow };
    const custCfg = include?.customer ?? select?.customer;
    if (custCfg) {
      const u = users.find((item) => item.id === reqRow.customerId) ?? null;
      const cfg =
        typeof custCfg === 'object' ? (custCfg as { select?: Record<string, unknown> }) : undefined;
      out.customer = u ? (cfg?.select ? applySelect({ ...u }, cfg.select) : { ...u }) : null;
    }
    const drvCfg = include?.acceptedByDriver ?? select?.acceptedByDriver;
    if (drvCfg) {
      const d = reqRow.acceptedByDriverId
        ? drivers.find((item) => item.id === reqRow.acceptedByDriverId) ?? null
        : null;
      const cfg =
        typeof drvCfg === 'object'
          ? (drvCfg as { select?: Record<string, unknown>; include?: Record<string, unknown> })
          : undefined;
      out.acceptedByDriver = d ? hydrateDriver(d, cfg?.include, cfg?.select) : null;
    }
    const revCfg = include?.reviewedByUser ?? select?.reviewedByUser;
    if (revCfg) {
      const u = reqRow.reviewedByUserId
        ? users.find((item) => item.id === reqRow.reviewedByUserId) ?? null
        : null;
      const cfg =
        typeof revCfg === 'object' ? (revCfg as { select?: Record<string, unknown> }) : undefined;
      out.reviewedByUser = u ? (cfg?.select ? applySelect({ ...u }, cfg.select) : { ...u }) : null;
    }
    const tripCfg = include?.trip ?? select?.trip;
    if (tripCfg) {
      const t = reqRow.tripId ? trips.find((item) => item.id === reqRow.tripId) ?? null : null;
      const cfg =
        typeof tripCfg === 'object'
          ? (tripCfg as { select?: Record<string, unknown>; include?: Record<string, unknown> })
          : undefined;
      out.trip = t ? hydrateTrip(t, cfg?.include, cfg?.select) : null;
    }
    const bkCfg = include?.booking ?? select?.booking;
    if (bkCfg) {
      const b = bookings.find((item) => item.tripRequestId === reqRow.id) ?? null;
      const cfg =
        typeof bkCfg === 'object' ? (bkCfg as { select?: Record<string, unknown> }) : undefined;
      out.booking = b ? (cfg?.select ? applySelect({ ...b }, cfg.select) : { ...b }) : null;
    }
    if (!select) return out;
    const picked = applySelect(out, select);
    for (const rel of ['customer', 'acceptedByDriver', 'reviewedByUser', 'trip', 'booking']) {
      if (select[rel] && out[rel] !== undefined) {
        picked[rel] = out[rel];
      }
    }
    return picked;
  }

  function matchesTripRequestWhere(
    r: MockTripRequestRow,
    where?: Record<string, unknown>,
  ): boolean {
    if (!where) return true;
    if (where.id && r.id !== where.id) return false;
    if (where.customerId && r.customerId !== where.customerId) return false;
    if (where.acceptedByDriverId && r.acceptedByDriverId !== where.acceptedByDriverId) return false;
    if (where.status && r.status !== where.status) return false;
    if (where.bookingType && r.bookingType !== where.bookingType) return false;
    if (where.version !== undefined && r.version !== where.version) return false;
    if (where.expiresAt && typeof where.expiresAt === 'object') {
      const range = where.expiresAt as { gt?: Date; gte?: Date; lt?: Date; lte?: Date };
      const ms = r.expiresAt.getTime();
      if (range.gt && !(ms > range.gt.getTime())) return false;
      if (range.gte && !(ms >= range.gte.getTime())) return false;
      if (range.lt && !(ms < range.lt.getTime())) return false;
      if (range.lte && !(ms <= range.lte.getTime())) return false;
    }
    if (where.createdAt && typeof where.createdAt === 'object') {
      const range = where.createdAt as { gte?: Date; lte?: Date };
      if (range.gte && r.createdAt.getTime() < range.gte.getTime()) return false;
      if (range.lte && r.createdAt.getTime() > range.lte.getTime()) return false;
    }
    if (Array.isArray(where.OR)) {
      const matched = where.OR.some((clause: Record<string, unknown>) => {
        if (clause.bookingType && clause.seatCount && typeof clause.seatCount === 'object') {
          const lte = (clause.seatCount as { lte?: number }).lte;
          return r.bookingType === clause.bookingType && (lte === undefined || r.seatCount <= lte);
        }
        if (clause.bookingType) {
          return r.bookingType === clause.bookingType;
        }
        if (clause.pickupAddress && typeof clause.pickupAddress === 'object') {
          const contains = (clause.pickupAddress as { contains?: string }).contains;
          if (contains) {
            return r.pickupAddress.toLowerCase().includes(contains.toLowerCase());
          }
        }
        if (clause.destinationAddress && typeof clause.destinationAddress === 'object') {
          const contains = (clause.destinationAddress as { contains?: string }).contains;
          if (contains) {
            return r.destinationAddress.toLowerCase().includes(contains.toLowerCase());
          }
        }
        return false;
      });
      if (!matched) return false;
    }
    return true;
  }

  function insertBookingVehicleRow(data: {
    bookingId: string;
    tripId: string;
    vehicleId?: string | null;
    reservedFrom: Date;
    reservedTo: Date;
    isActive?: boolean;
    releasedAt?: Date | null;
  }): MockBookingVehicleRow {
    const isActive = data.isActive ?? true;
    const vehicleId = data.vehicleId ?? null;
    if (data.reservedTo.getTime() <= data.reservedFrom.getTime()) {
      throw new Error('CHECK constraint booking_vehicles_reserved_range_chk violated');
    }
    if (isActive) {
      if (bookingVehicles.some((bv) => bv.tripId === data.tripId && bv.isActive)) {
        throw makeUniqueError('trip_id');
      }
      if (vehicleId) {
        const overlap = bookingVehicles.some(
          (bv) =>
            bv.isActive &&
            bv.vehicleId === vehicleId &&
            bv.reservedFrom.getTime() < data.reservedTo.getTime() &&
            bv.reservedTo.getTime() > data.reservedFrom.getTime(),
        );
        if (overlap) {
          throw makeExclusionError();
        }
      }
    }
    const created: MockBookingVehicleRow = {
      id: randomUUID(),
      bookingId: data.bookingId,
      tripId: data.tripId,
      vehicleId,
      reservedFrom: data.reservedFrom,
      reservedTo: data.reservedTo,
      isActive,
      releasedAt: data.releasedAt ?? null,
      createdAt: new Date(),
    };
    bookingVehicles.push(created);
    return created;
  }

  function insertBookingSeatRow(data: {
    bookingId: string;
    tripId: string;
    seatNumber: number;
    isActive?: boolean;
    releasedAt?: Date | null;
  }): MockBookingSeatRow {
    const isActive = data.isActive ?? true;
    if (
      isActive &&
      bookingSeats.some(
        (s) => s.tripId === data.tripId && s.seatNumber === data.seatNumber && s.isActive,
      )
    ) {
      throw makeUniqueError('trip_id, seat_number');
    }
    const created: MockBookingSeatRow = {
      id: randomUUID(),
      bookingId: data.bookingId,
      tripId: data.tripId,
      seatNumber: data.seatNumber,
      isActive,
      releasedAt: data.releasedAt ?? null,
      createdAt: new Date(),
    };
    bookingSeats.push(created);
    return created;
  }

  const txReleasesStack: Array<Array<() => void>> = [];

  const handleRawQuery = async (
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<unknown> => {
    const sql = strings.join(' ? ');

    if (sql.includes('FOR UPDATE')) {
      const match = /FROM\s+"?(\w+)"?\s+WHERE/i.exec(sql);
      const table = match?.[1] ?? 'unknown';
      const id = String(values[0]);
      rowLocks.push({ table, id });
      const release = await acquireLockQueue(`${table}:${id}`);
      const currentScope = txReleasesStack[txReleasesStack.length - 1];
      if (currentScope) {
        currentScope.push(release);
      } else {
        release();
      }
      return [];
    }

    if (sql.includes('INSERT INTO "trip_requests"')) {
      const [
        customerId,
        bookingType,
        seatCount,
        pickupAddress,
        pickupLat,
        pickupLng,
        _ptPickupLng,
        _ptPickupLat,
        destinationAddress,
        destinationLat,
        destinationLng,
        _ptDestLng,
        _ptDestLat,
        requestedPickupAt,
        preferredPaymentMethod,
        quotedPrice,
        notes,
        expiresAt,
      ] = values;
      const seatNum = Number(seatCount);
      if (seatNum <= 0) {
        throw new Error('CHECK constraint trip_requests_seat_count_pos_chk violated');
      }
      const id = randomUUID();
      const now = new Date();
      tripRequests.push({
        id,
        customerId: String(customerId),
        bookingType: String(bookingType) as 'SEAT' | 'FULL_VEHICLE',
        seatCount: seatNum,
        status: 'OPEN',
        pickupAddress: String(pickupAddress),
        pickupLat: Number(pickupLat),
        pickupLng: Number(pickupLng),
        pickupPoint: { lng: Number(pickupLng), lat: Number(pickupLat) },
        destinationAddress: String(destinationAddress),
        destinationLat: Number(destinationLat),
        destinationLng: Number(destinationLng),
        destinationPoint: { lng: Number(destinationLng), lat: Number(destinationLat) },
        requestedPickupAt:
          requestedPickupAt instanceof Date
            ? requestedPickupAt
            : new Date(String(requestedPickupAt)),
        preferredPaymentMethod: String(preferredPaymentMethod) as 'CASH' | 'ONLINE',
        quotedPrice: new Prisma.Decimal(String(quotedPrice)),
        notes: notes === null || notes === undefined ? null : String(notes),
        expiresAt: expiresAt instanceof Date ? expiresAt : new Date(String(expiresAt)),
        acceptedByDriverId: null,
        reviewedByUserId: null,
        acceptedAt: null,
        rejectionReason: null,
        tripId: null,
        version: 1,
        createdAt: now,
        updatedAt: now,
      });
      return [{ id }];
    }

    if (sql.includes('INSERT INTO "trips"')) {
      const [
        tripKind,
        status,
        routeId,
        vehicleId,
        driverId,
        originNameAr,
        originLat,
        originLng,
        _ptOriginLng,
        _ptOriginLat,
        destinationNameAr,
        destinationLat,
        destinationLng,
        _ptDestLng,
        _ptDestLat,
        scheduledDepartureAt,
        scheduledArrivalAt,
        totalSeatCapacity,
        bookedSeatsCount,
        seatPrice,
        fullVehiclePrice,
        allowSeatBooking,
        allowFullVehicleBooking,
      ] = values;

      const totalCap = Number(totalSeatCapacity);
      const bookedCount = Number(bookedSeatsCount);
      if (totalCap <= 0) {
        throw new Error('CHECK constraint trips_total_seat_capacity_pos_chk violated');
      }
      if (bookedCount < 0 || bookedCount > totalCap) {
        throw new Error('CHECK constraint trips_booked_seats_bounds_chk violated');
      }
      if (String(originNameAr).length > 160 || String(destinationNameAr).length > 160) {
        throw new Error('value too long for type character varying(160)');
      }

      const id = randomUUID();
      const now = new Date();
      trips.push({
        id,
        tripKind: String(tripKind) as 'FIXED_ROUTE' | 'FLEXIBLE_TRIP',
        status: String(status) as MockTripRow['status'],
        routeId: routeId ? String(routeId) : null,
        vehicleId: vehicleId ? String(vehicleId) : null,
        driverId: driverId ? String(driverId) : null,
        originNameAr: String(originNameAr),
        originLat: Number(originLat),
        originLng: Number(originLng),
        originPoint: { lng: Number(originLng), lat: Number(originLat) },
        destinationNameAr: String(destinationNameAr),
        destinationLat: Number(destinationLat),
        destinationLng: Number(destinationLng),
        destinationPoint: { lng: Number(destinationLng), lat: Number(destinationLat) },
        scheduledDepartureAt:
          scheduledDepartureAt instanceof Date
            ? scheduledDepartureAt
            : new Date(String(scheduledDepartureAt)),
        scheduledArrivalAt:
          scheduledArrivalAt === null || scheduledArrivalAt === undefined
            ? null
            : scheduledArrivalAt instanceof Date
              ? scheduledArrivalAt
              : new Date(String(scheduledArrivalAt)),
        actualDepartureAt: null,
        actualArrivalAt: null,
        totalSeatCapacity: totalCap,
        bookedSeatsCount: bookedCount,
        seatPrice: new Prisma.Decimal(String(seatPrice)),
        fullVehiclePrice: new Prisma.Decimal(String(fullVehiclePrice)),
        allowSeatBooking: Boolean(allowSeatBooking),
        allowFullVehicleBooking: Boolean(allowFullVehicleBooking),
        cancellationReason: null,
        createdAt: now,
        updatedAt: now,
      });
      return [{ id }];
    }

    return [];
  };

  const prismaCore = {
    users,
    drivers,
    vehicles,
    vehicleAssignments,
    trips,
    tripRequests,
    bookings,
    statusHistoryRows: bookingStatusHistory,
    bookingSeats,
    bookingVehicles,
    pricingRules,
    systemSettings,
    sessions,
    auditLogs,
    rowLocks,
    $queryRaw: vi.fn().mockImplementation(handleRawQuery),
    user: {
      findUnique: vi.fn().mockImplementation(async ({ where, include, select }) => {
        const user = users.find(
          (u) =>
            (where.id && u.id === where.id) ||
            (where.email && u.email === where.email) ||
            (where.phone && u.phone === where.phone),
        );
        return user ? hydrateUser(user, include, select) : null;
      }),
      update: vi.fn().mockImplementation(async ({ where, data, include, select }) => {
        const idx = users.findIndex((u) => u.id === where.id);
        if (idx < 0) throw new Error('User not found');
        const updated: MockUserRow = {
          ...users[idx]!,
          ...data,
          updatedAt: new Date(),
        };
        users[idx] = updated;
        return hydrateUser(updated, include, select);
      }),
    },
    driver: {
      findUnique: vi.fn().mockImplementation(async ({ where, include, select }) => {
        const drv = drivers.find(
          (d) => (where.id && d.id === where.id) || (where.userId && d.userId === where.userId),
        );
        return drv ? hydrateDriver(drv, include, select) : null;
      }),
      findMany: vi.fn().mockImplementation(async ({ where, select, take } = {}) => {
        const filtered = drivers.filter((d) => {
          if (where?.status && d.status !== where.status) return false;
          if (where?.archivedAt === null && d.archivedAt !== null) return false;
          if (
            where?.isAvailableForFlexible !== undefined &&
            d.isAvailableForFlexible !== where.isAvailableForFlexible
          ) {
            return false;
          }
          if (where?.user?.status) {
            const u = users.find((item) => item.id === d.userId);
            if (!u || u.status !== where.user.status) return false;
          }
          if (where?.vehicleAssignments?.some) {
            const vaSome = where.vehicleAssignments.some;
            const matchedVa = vehicleAssignments.some((va) => {
              if (va.driverId !== d.id) return false;
              if (vaSome.isCurrent !== undefined && va.isCurrent !== vaSome.isCurrent) return false;
              if (vaSome.vehicle) {
                const v = vehicles.find((item) => item.id === va.vehicleId);
                if (!v) return false;
                if (vaSome.vehicle.status && v.status !== vaSome.vehicle.status) return false;
                if (vaSome.vehicle.archivedAt === null && v.archivedAt !== null) return false;
                if (
                  vaSome.vehicle.seatCapacity?.gte !== undefined &&
                  v.seatCapacity < vaSome.vehicle.seatCapacity.gte
                ) {
                  return false;
                }
                if (
                  vaSome.vehicle.isManualDispatchEnabled !== undefined &&
                  v.isManualDispatchEnabled !== vaSome.vehicle.isManualDispatchEnabled
                ) {
                  return false;
                }
              }
              return true;
            });
            if (!matchedVa) return false;
          }
          return true;
        });
        const sliced = take !== undefined ? filtered.slice(0, take) : filtered;
        return sliced.map((d) => (select ? applySelect({ ...d }, select) : { ...d }));
      }),
    },
    vehicle: {
      findUnique: vi.fn().mockImplementation(async ({ where, select }) => {
        const v = vehicles.find((item) => item.id === where.id);
        return v ? applySelect({ ...v }, select) : null;
      }),
    },
    vehicleAssignment: {
      findFirst: vi.fn().mockImplementation(async ({ where, include, select } = {}) => {
        const va = vehicleAssignments.find((item) => {
          if (where?.driverId && item.driverId !== where.driverId) return false;
          if (where?.vehicleId && item.vehicleId !== where.vehicleId) return false;
          if (where?.isCurrent !== undefined && item.isCurrent !== where.isCurrent) return false;
          return true;
        });
        if (!va) return null;
        const out: Record<string, unknown> = { ...va };
        if (include?.vehicle || select?.vehicle) {
          const v = vehicles.find((item) => item.id === va.vehicleId) ?? null;
          const vCfg =
            typeof (include?.vehicle ?? select?.vehicle) === 'object'
              ? ((include?.vehicle ?? select?.vehicle) as { select?: Record<string, unknown> })
              : undefined;
          out.vehicle = v ? (vCfg?.select ? applySelect({ ...v }, vCfg.select) : { ...v }) : null;
        }
        return select ? applySelect(out, select) : out;
      }),
    },
    trip: {
      findUnique: vi.fn().mockImplementation(async ({ where, include, select }) => {
        const t = trips.find((item) => item.id === where.id);
        return t ? hydrateTrip(t, include, select) : null;
      }),
      findMany: vi.fn().mockImplementation(async ({ where, select } = {}) => {
        const filtered = trips.filter((t) => {
          if (where?.status && typeof where.status === 'object' && 'in' in where.status) {
            if (!(where.status as { in: string[] }).in.includes(t.status)) return false;
          }
          if (Array.isArray(where?.OR)) {
            const matched = where.OR.some(
              (c: { vehicleId?: string; driverId?: string }) =>
                (c.vehicleId && t.vehicleId === c.vehicleId) ||
                (c.driverId && t.driverId === c.driverId),
            );
            if (!matched) return false;
          }
          if (where?.scheduledDepartureAt?.lt) {
            if (!(t.scheduledDepartureAt.getTime() < where.scheduledDepartureAt.lt.getTime())) {
              return false;
            }
          }
          return true;
        });
        return filtered.map((t) => (select ? applySelect({ ...t }, select) : { ...t }));
      }),
    },
    tripRequest: {
      findUnique: vi.fn().mockImplementation(async ({ where, include, select }) => {
        const r = tripRequests.find(
          (item) => (where.id && item.id === where.id) || (where.tripId && item.tripId === where.tripId),
        );
        return r ? hydrateTripRequest(r, include, select) : null;
      }),
      findMany: vi.fn().mockImplementation(async ({ where, include, select, skip = 0, take } = {}) => {
        const filtered = tripRequests
          .filter((item) => matchesTripRequestWhere(item, where))
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id));
        const sliced = take !== undefined ? filtered.slice(skip, skip + take) : filtered.slice(skip);
        return sliced.map((r) => hydrateTripRequest(r, include, select));
      }),
      count: vi.fn().mockImplementation(async ({ where } = {}) => {
        return tripRequests.filter((item) => matchesTripRequestWhere(item, where)).length;
      }),
      updateMany: vi.fn().mockImplementation(async ({ where, data }) => {
        let count = 0;
        for (let i = 0; i < tripRequests.length; i += 1) {
          const existing = tripRequests[i]!;
          if (!matchesTripRequestWhere(existing, where)) continue;
          if (
            data.tripId !== undefined &&
            data.tripId !== null &&
            tripRequests.some((r, idx) => idx !== i && r.tripId === data.tripId)
          ) {
            throw makeUniqueError('trip_id');
          }
          const nextVersion =
            data.version && typeof data.version === 'object' && 'increment' in data.version
              ? existing.version + (data.version as { increment: number }).increment
              : data.version !== undefined
                ? Number(data.version)
                : existing.version;
          tripRequests[i] = {
            ...existing,
            ...data,
            version: nextVersion,
            updatedAt: new Date(),
          };
          count += 1;
        }
        return { count };
      }),
    },
    booking: {
      findUnique: vi.fn().mockImplementation(async ({ where, select }) => {
        const b = bookings.find((item) => item.id === where.id);
        return b ? (select ? applySelect({ ...b }, select) : { ...b }) : null;
      }),
      create: vi.fn().mockImplementation(async ({ data, select }) => {
        if (bookings.some((b) => b.bookingCode === data.bookingCode)) {
          throw makeUniqueError('booking_code');
        }
        if (
          data.tripRequestId &&
          bookings.some((b) => b.tripRequestId === data.tripRequestId)
        ) {
          throw makeUniqueError('trip_request_id');
        }
        const now = new Date();
        const created: MockBookingRow = {
          id: data.id ?? randomUUID(),
          bookingCode: data.bookingCode,
          customerId: data.customerId,
          tripId: data.tripId,
          tripRequestId: data.tripRequestId ?? null,
          bookingType: data.bookingType,
          status: data.status ?? 'PENDING',
          paymentMethod: data.paymentMethod,
          paymentStatus: data.paymentStatus ?? 'UNPAID',
          seatCount: data.seatCount,
          unitPrice: new Prisma.Decimal(String(data.unitPrice)),
          totalAmount: new Prisma.Decimal(String(data.totalAmount)),
          currency: data.currency ?? 'EGP',
          pickupStopId: data.pickupStopId ?? null,
          dropoffStopId: data.dropoffStopId ?? null,
          pickupAddress: data.pickupAddress ?? null,
          dropoffAddress: data.dropoffAddress ?? null,
          notes: data.notes ?? null,
          holdExpiresAt: data.holdExpiresAt ?? null,
          confirmedAt: data.confirmedAt ?? null,
          cancelledAt: null,
          cancelledByUserId: null,
          cancellationReason: null,
          createdAt: data.createdAt ?? now,
          updatedAt: data.updatedAt ?? now,
        };
        bookings.push(created);
        return select ? applySelect({ ...created }, select) : { ...created };
      }),
    },
    bookingStatusHistory: {
      create: vi.fn().mockImplementation(async ({ data }) => {
        const row: MockBookingStatusHistoryRow = {
          id: data.id ?? randomUUID(),
          bookingId: data.bookingId,
          fromStatus: data.fromStatus ?? null,
          toStatus: data.toStatus,
          changedByUserId: data.changedByUserId ?? null,
          actorRole: data.actorRole ?? null,
          reason: data.reason ?? null,
          createdAt: data.createdAt ?? new Date(),
        };
        bookingStatusHistory.push(row);
        return { ...row };
      }),
      createMany: vi.fn().mockImplementation(async ({ data }) => {
        const items = Array.isArray(data) ? data : [data];
        for (const item of items) {
          bookingStatusHistory.push({
            id: item.id ?? randomUUID(),
            bookingId: item.bookingId,
            fromStatus: item.fromStatus ?? null,
            toStatus: item.toStatus,
            changedByUserId: item.changedByUserId ?? null,
            actorRole: item.actorRole ?? null,
            reason: item.reason ?? null,
            createdAt: item.createdAt ?? new Date(),
          });
        }
        return { count: items.length };
      }),
    },
    bookingSeat: {
      createMany: vi.fn().mockImplementation(async ({ data }) => {
        const items = Array.isArray(data) ? data : [data];
        for (const item of items) {
          insertBookingSeatRow(item);
        }
        return { count: items.length };
      }),
    },
    bookingVehicle: {
      findFirst: vi.fn().mockImplementation(async ({ where, select } = {}) => {
        const bv = bookingVehicles.find((item) => {
          if (where?.tripId && item.tripId !== where.tripId) return false;
          if (where?.vehicleId && item.vehicleId !== where.vehicleId) return false;
          if (where?.isActive !== undefined && item.isActive !== where.isActive) return false;
          if (where?.reservedFrom?.lt && !(item.reservedFrom.getTime() < where.reservedFrom.lt.getTime())) {
            return false;
          }
          if (where?.reservedTo?.gt && !(item.reservedTo.getTime() > where.reservedTo.gt.getTime())) {
            return false;
          }
          return true;
        });
        return bv ? (select ? applySelect({ ...bv }, select) : { ...bv }) : null;
      }),
      create: vi.fn().mockImplementation(async ({ data }) => {
        return { ...insertBookingVehicleRow(data) };
      }),
    },
    pricingRule: {
      findMany: vi.fn().mockImplementation(async ({ where } = {}) => {
        return pricingRules
          .filter((r) => {
            if (where?.tripKind && r.tripKind !== where.tripKind) return false;
            if (where?.isActive !== undefined && r.isActive !== where.isActive) return false;
            if (where?.effectiveFrom?.lte && r.effectiveFrom.getTime() > where.effectiveFrom.lte.getTime()) {
              return false;
            }
            if (Array.isArray(where?.OR)) {
              const ok = where.OR.some((clause: Record<string, unknown>) => {
                if (clause.effectiveTo === null && r.effectiveTo === null) return true;
                if (
                  clause.effectiveTo &&
                  typeof clause.effectiveTo === 'object' &&
                  'gte' in clause.effectiveTo &&
                  r.effectiveTo !== null
                ) {
                  return r.effectiveTo.getTime() >= (clause.effectiveTo as { gte: Date }).gte.getTime();
                }
                return false;
              });
              if (!ok) return false;
            }
            return true;
          })
          .sort(
            (a, b) =>
              b.effectiveFrom.getTime() - a.effectiveFrom.getTime() ||
              b.createdAt.getTime() - a.createdAt.getTime(),
          );
      }),
    },
    systemSetting: {
      findUnique: vi.fn().mockImplementation(async ({ where }) => {
        const row = systemSettings.find((s) => s.key === where.key);
        return row ? { ...row } : null;
      }),
    },
    userSession: {
      create: vi.fn().mockImplementation(async ({ data }) => {
        const created: MockSessionRow = {
          id: data.id ?? randomUUID(),
          userId: data.userId,
          refreshTokenHash: data.refreshTokenHash,
          tokenFamilyId: data.tokenFamilyId,
          userAgent: data.userAgent ?? null,
          ipAddress: data.ipAddress ?? null,
          expiresAt: data.expiresAt,
          revokedAt: data.revokedAt ?? null,
          replacedBySessionId: data.replacedBySessionId ?? null,
          createdAt: new Date(),
        };
        sessions.push(created);
        return { ...created };
      }),
      findUnique: vi.fn().mockResolvedValue(null),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    role: {
      findUnique: vi.fn().mockImplementation(async ({ where, include }) => {
        const role = roles.find(
          (r) => (where.id && r.id === where.id) || (where.key && r.key === where.key),
        );
        if (!role) return null;
        if (include?.rolePermissions) {
          const rps = rolePermissions
            .filter((rp) => rp.roleId === role.id)
            .map((rp) => ({
              ...rp,
              permission: permissions.find((p) => p.id === rp.permissionId)!,
            }));
          return { ...role, rolePermissions: rps };
        }
        return { ...role };
      }),
    },
    userRoleAssignment: {
      findMany: vi.fn().mockImplementation(async ({ where } = {}) => {
        return userRoleAssignments.filter((ura) => !where?.userId || ura.userId === where.userId);
      }),
    },
    auditLog: {
      create: vi.fn().mockImplementation(async ({ data }) => {
        const created: MockAuditLogRow = {
          id: randomUUID(),
          actorUserId: data.actorUserId ?? null,
          actorRole: data.actorRole ?? null,
          action: data.action,
          entityType: data.entityType,
          entityId: data.entityId ?? null,
          beforeState: data.beforeState ?? null,
          afterState: data.afterState ?? null,
          ipAddress: data.ipAddress ?? null,
          userAgent: data.userAgent ?? null,
          traceId: data.traceId ?? null,
          createdAt: new Date(),
        };
        auditLogs.push(created);
        return created;
      }),
    },
  };

  const prismaApi = {
    ...prismaCore,
    $transaction: async <T>(fn: (tx: typeof prismaCore) => Promise<T>): Promise<T> => {
      const runTx = async (): Promise<T> => {
        const tripsSnap = trips.map((x) => ({
          ...x,
          seatPrice: cloneDecimal(x.seatPrice),
          fullVehiclePrice: cloneDecimal(x.fullVehiclePrice),
        }));
        const reqsSnap = tripRequests.map((x) => ({
          ...x,
          quotedPrice: cloneDecimal(x.quotedPrice),
        }));
        const bookingsSnap = bookings.map((x) => ({
          ...x,
          unitPrice: cloneDecimal(x.unitPrice),
          totalAmount: cloneDecimal(x.totalAmount),
        }));
        const histSnap = bookingStatusHistory.map((x) => ({ ...x }));
        const seatsSnap = bookingSeats.map((x) => ({ ...x }));
        const vehiclesSnap = bookingVehicles.map((x) => ({ ...x }));
        const auditSnap = auditLogs.map((x) => ({ ...x }));

        const localReleases: Array<() => void> = [];
        txReleasesStack.push(localReleases);

        try {
          return await fn(prismaApi);
        } catch (err) {
          trips.splice(0, trips.length, ...tripsSnap);
          tripRequests.splice(0, tripRequests.length, ...reqsSnap);
          bookings.splice(0, bookings.length, ...bookingsSnap);
          bookingStatusHistory.splice(0, bookingStatusHistory.length, ...histSnap);
          bookingSeats.splice(0, bookingSeats.length, ...seatsSnap);
          bookingVehicles.splice(0, bookingVehicles.length, ...vehiclesSnap);
          auditLogs.splice(0, auditLogs.length, ...auditSnap);
          throw err;
        } finally {
          txReleasesStack.pop();
          for (const rel of localReleases) {
            rel();
          }
        }
      };

      const chained = txQueue.then(runTx, runTx);
      txQueue = chained.then(
        () => undefined,
        () => undefined,
      );
      return chained;
    },
  };

  return prismaApi;
}

describe('TripRequestsModule — Flexible Trip Requests, Atomic Single-Winner Claim & Admin Dispatch (TDD)', () => {
  let app: INestApplication | undefined;
  let prismaMock: ReturnType<typeof createInMemoryTripRequestsPrisma>;
  let passwordService: PasswordService;
  let tripRequestsService: TripRequestsService;
  let realtimePublisher: RealtimePublisherService;
  let publishTripRequestSpy: ReturnType<typeof vi.spyOn>;
  let publishTripStatusSpy: ReturnType<typeof vi.spyOn>;
  let publishBookingSpy: ReturnType<typeof vi.spyOn>;
  let googleRoutesFetchMock: ReturnType<typeof vi.fn>;

  async function bootApp(
    withGoogleApiKey = false,
    gpsProvider: 'mock' | 'manual' | 'itrack' = 'mock',
  ) {
    prismaMock = createInMemoryTripRequestsPrisma();
    passwordService = new PasswordService();
    googleRoutesFetchMock = vi.fn();

    const builder = Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [
            () =>
              validateEnv({
                NODE_ENV: 'test',
                PORT: '4000',
                DATABASE_URL: 'postgresql://fleet:test_pass@127.0.0.1:5432/smart_fleet',
                REDIS_URL: 'redis://:test_pass@127.0.0.1:6379',
                CORS_ORIGINS: 'http://localhost:3000,http://127.0.0.1:3000',
                GPS_PROVIDER: gpsProvider,
                ...(withGoogleApiKey ? { GOOGLE_MAPS_SERVER_API_KEY: 'test-gmaps-key' } : {}),
                JWT_ACCESS_SECRET: 'test_access_secret_key_at_least_32_characters_long',
                JWT_REFRESH_SECRET: 'test_refresh_secret_key_at_least_32_characters_long',
                COOKIE_SECURE: 'false',
                SKIP_DB_CONNECT_ON_BOOT: 'true',
              }),
          ],
        }),
        AppModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .overrideProvider(RedisService)
      .useValue({
        ping: vi.fn().mockResolvedValue({ ok: true, latencyMs: 1 }),
      });

    if (withGoogleApiKey) {
      builder.overrideProvider(GOOGLE_ROUTES_FETCH).useValue(googleRoutesFetchMock);
    }

    const moduleRef = await builder.compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { corsOrigins: ['http://localhost:3000', 'http://127.0.0.1:3000'] });
    await app.init();

    tripRequestsService = moduleRef.get(TripRequestsService);
    realtimePublisher = moduleRef.get(RealtimePublisherService);
    publishTripRequestSpy = vi.spyOn(realtimePublisher, 'publishTripRequestUpdated');
    publishTripStatusSpy = vi.spyOn(realtimePublisher, 'publishTripStatusUpdated');
    publishBookingSpy = vi.spyOn(realtimePublisher, 'publishBookingUpdated');
  }

  beforeEach(async () => {
    await bootApp(false);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    if (app) {
      await app.close();
      app = undefined;
    }
  });

  async function seedUserAndLogin(opts: {
    phone: string;
    email: string;
    fullName: string;
    primaryRole: 'CUSTOMER' | 'DRIVER' | 'ADMIN';
    driverStatus?: MockDriverRow['status'];
    isAvailableForFlexible?: boolean;
    vehicleCapacity?: number;
    vehicleStatus?: MockVehicleRow['status'];
    assignVehicle?: boolean;
    isManualDispatchEnabled?: boolean;
    unpinnedVehicle?: boolean;
  }) {
    const userId = randomUUID();
    const password = 'Password123!';
    const passwordHash = await passwordService.hashPassword(password);
    prismaMock.users.push({
      id: userId,
      email: opts.email,
      phone: normalizeEgyptPhone(opts.phone),
      passwordHash,
      fullName: opts.fullName,
      primaryRole: opts.primaryRole,
      status: 'ACTIVE',
      preferredLocale: 'ar',
      emailVerifiedAt: null,
      phoneVerifiedAt: null,
      lastLoginAt: null,
      archivedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    let driverId: string | null = null;
    let vehicleId: string | null = null;
    if (opts.primaryRole === 'DRIVER') {
      driverId = randomUUID();
      prismaMock.drivers.push({
        id: driverId,
        userId,
        licenseNumber: `LIC-${driverId.slice(0, 8)}`,
        licenseExpiryAt: new Date(Date.now() + 86_400_000 * 365),
        nationalIdLast4: '4321',
        status: opts.driverStatus ?? 'ACTIVE',
        isAvailableForFlexible: opts.isAvailableForFlexible ?? true,
        notes: null,
        archivedAt: opts.driverStatus === 'ARCHIVED' ? new Date() : null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      if (opts.assignVehicle !== false) {
        vehicleId = randomUUID();
        prismaMock.vehicles.push({
          id: vehicleId,
          plateNumber: `ق هـ ${vehicleId.slice(0, 4)}`,
          fleetCode: `FLT-${vehicleId.slice(0, 6)}`,
          make: 'Toyota',
          model: 'HiAce',
          modelYear: 2025,
          color: 'White',
          vehicleType: 'MINIBUS',
          seatCapacity: opts.vehicleCapacity ?? 6,
          status: opts.vehicleStatus ?? 'ACTIVE',
          lastLatitude: opts.unpinnedVehicle ? null : 29.961,
          lastLongitude: opts.unpinnedVehicle ? null : 31.258,
          lastSpeedKmh: opts.unpinnedVehicle ? null : 0,
          lastHeadingDeg: opts.unpinnedVehicle ? null : 0,
          lastGpsRecordedAt: opts.unpinnedVehicle ? null : new Date(),
          lastGpsReceivedAt: opts.unpinnedVehicle ? null : new Date(),
          locationFreshness: opts.unpinnedVehicle ? 'UNKNOWN' : 'LIVE',
          positionSource: opts.unpinnedVehicle ? null : 'MOCK_DEV',
          manualZoneNameAr: null,
          isManualDispatchEnabled: opts.isManualDispatchEnabled ?? true,
          archivedAt: opts.vehicleStatus === 'ARCHIVED' ? new Date() : null,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
        prismaMock.vehicleAssignments.push({
          id: randomUUID(),
          vehicleId,
          driverId,
          assignedByUserId: null,
          assignedAt: new Date(),
          unassignedAt: null,
          isCurrent: true,
          notes: null,
          createdAt: new Date(),
        });
      }
    }

    const res = await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: opts.phone, password });
    expect(res.status).toBe(200);

    return {
      userId,
      driverId,
      vehicleId,
      token: res.body.accessToken as string,
    };
  }

  it('registers TripRequestsModule cleanly in AppModule DI graph', () => {
    expect(tripRequestsService).toBeDefined();
  });

  it('validates createTripRequestSchema, enforces server-computed piaster pricing & GoogleMaps fallback, rejects past timestamps/client price spoofing, and emits post-commit events without driver PII', async () => {
    const customer = await seedUserAndLogin({
      phone: '01010000101',
      email: 'cust-tr1@fleet.test',
      fullName: 'عميل طلب مرن',
      primaryRole: 'CUSTOMER',
    });
    const driver = await seedUserAndLogin({
      phone: '01010000102',
      email: 'drv-tr1@fleet.test',
      fullName: 'سائق تجريبي',
      primaryRole: 'DRIVER',
    });

    // Custom TTL SystemSetting = 20 minutes
    prismaMock.systemSettings.push({
      id: randomUUID(),
      key: 'trip_request.ttl_minutes',
      value: 20,
      category: 'trip_requests',
      description: 'Flexible trip request TTL',
      updatedByUserId: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // Active PricingRule for FLEXIBLE_TRIP
    prismaMock.pricingRules.push({
      id: randomUUID(),
      nameAr: 'تعريفة مرنة تجريبية',
      nameEn: 'Flexible Test Tier',
      tripKind: 'FLEXIBLE_TRIP',
      routeId: null,
      vehicleType: null,
      baseFare: new Prisma.Decimal('40.00'),
      perKmRate: new Prisma.Decimal('10.00'),
      minimumFare: new Prisma.Decimal('60.00'),
      fullVehicleMultiplier: new Prisma.Decimal('1.5000'),
      peakMultiplier: new Prisma.Decimal('1.00'),
      effectiveFrom: new Date(Date.now() - 86_400_000),
      effectiveTo: null,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // DRIVER role cannot create customer trip requests
    const driverCreateRes = await request(app!.getHttpServer())
      .post('/api/v1/trip-requests')
      .set('Authorization', `Bearer ${driver.token}`)
      .send({
        pickup: { latitude: 29.9602, longitude: 31.2569 },
        pickupAddress: 'المعادي، القاهرة',
        destination: { latitude: 30.0074, longitude: 31.4913 },
        destinationAddress: 'التجمع الخامس، القاهرة الجديدة',
        bookingType: 'SEAT',
        seatCount: 2,
      });
    expect(driverCreateRes.status).toBe(403);

    // Null Island (0, 0) rejected -> 400
    const nullIslandRes = await request(app!.getHttpServer())
      .post('/api/v1/trip-requests')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        pickup: { latitude: 0, longitude: 0 },
        pickupAddress: 'نقطة الصفر',
        destination: { latitude: 30.0074, longitude: 31.4913 },
        destinationAddress: 'التجمع الخامس',
        bookingType: 'SEAT',
        seatCount: 1,
      });
    expect(nullIslandRes.status).toBe(400);

    // Past scheduledAt (< now - 60s) rejected -> 400
    const pastRes = await request(app!.getHttpServer())
      .post('/api/v1/trip-requests')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        pickup: { latitude: 29.9602, longitude: 31.2569 },
        pickupAddress: 'المعادي، القاهرة',
        destination: { latitude: 30.0074, longitude: 31.4913 },
        destinationAddress: 'التجمع الخامس',
        bookingType: 'SEAT',
        seatCount: 1,
        scheduledAt: new Date(Date.now() - 120_000).toISOString(),
      });
    expect(pastRes.status).toBe(400);

    // Client-supplied quotedPrice / status / acceptedByDriverId -> 400
    for (const spoofed of [
      { quotedPrice: '1.00' },
      { status: 'ACCEPTED' },
      { acceptedByDriverId: driver.driverId },
    ]) {
      const spoofRes = await request(app!.getHttpServer())
        .post('/api/v1/trip-requests')
        .set('Authorization', `Bearer ${customer.token}`)
        .send({
          pickup: { latitude: 29.9602, longitude: 31.2569 },
          pickupAddress: 'المعادي، القاهرة',
          destination: { latitude: 30.0074, longitude: 31.4913 },
          destinationAddress: 'التجمع الخامس',
          bookingType: 'SEAT',
          seatCount: 2,
          ...spoofed,
        });
      expect(spoofRes.status).toBe(400);
    }

    // Valid SEAT request using fallback route matrix (no Google API key)
    const futurePickup = new Date(Date.now() + 3_600_000).toISOString();
    const createSeatRes = await request(app!.getHttpServer())
      .post('/api/v1/trip-requests')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        pickup: { latitude: 29.9602, longitude: 31.2569 },
        pickupAddress: 'ميدان الحرية، المعادي، القاهرة',
        destination: { latitude: 30.0074, longitude: 31.4913 },
        destinationAddress: 'شارع التسعين، التجمع الخامس',
        bookingType: 'SEAT',
        seatCount: 2,
        preferredPaymentMethod: 'ONLINE',
        scheduledAt: futurePickup,
        notes: 'عند المدخل الرئيسي',
      });

    expect(createSeatRes.status).toBe(201);
    expect(createSeatRes.body.status).toBe('OPEN');
    expect(createSeatRes.body.version).toBe(1);
    expect(createSeatRes.body.bookingType).toBe('SEAT');
    expect(createSeatRes.body.seatCount).toBe(2);
    expect(createSeatRes.body.preferredPaymentMethod).toBe('ONLINE');
    expect(createSeatRes.body.quotedPrice).toMatch(/^\d+\.\d{2}$/);
    expect(Number(createSeatRes.body.quotedPrice)).toBeGreaterThan(100);
    expect(createSeatRes.body.driverAssigned).toBe(false);
    expect(createSeatRes.body.routeEstimate).toMatchObject({
      etaSource: 'ESTIMATED_FALLBACK',
      pricingSource: 'PRICING_RULE',
    });
    expect('acceptedByDriverId' in createSeatRes.body).toBe(false);
    expect('reviewedByUserId' in createSeatRes.body).toBe(false);

    // TTL honored (~20 minutes from creation)
    const expiresDeltaMin =
      (new Date(createSeatRes.body.expiresAt).getTime() -
        new Date(createSeatRes.body.createdAt).getTime()) /
      60_000;
    expect(expiresDeltaMin).toBeGreaterThan(19.5);
    expect(expiresDeltaMin).toBeLessThan(20.5);

    // FULL_VEHICLE strips client seatCount & computes full-vehicle multiplier price
    const createFullRes = await request(app!.getHttpServer())
      .post('/api/v1/trip-requests')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        pickup: { latitude: 29.9602, longitude: 31.2569 },
        pickupAddress: 'المعادي، القاهرة',
        destination: { latitude: 29.9603, longitude: 31.257 },
        destinationAddress: 'نفس الحي القريب',
        bookingType: 'FULL_VEHICLE',
        seatCount: 9,
      });

    expect(createFullRes.status).toBe(201);
    expect(createFullRes.body.bookingType).toBe('FULL_VEHICLE');
    expect(createFullRes.body.seatCount).toBe(1);
    // Short distance clamped at minimumFare (60.00) * fullVehicleMultiplier (1.5) = 90.00
    expect(createFullRes.body.quotedPrice).toBe('90.00');

    // Audit & post-commit Realtime verification (notifies matching/available drivers & admin)
    expect(
      prismaMock.auditLogs.some(
        (a) => a.action === 'TRIP_REQUEST_CREATED' && a.entityId === createSeatRes.body.id,
      ),
    ).toBe(true);
    expect(publishTripRequestSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        tripRequestId: createSeatRes.body.id,
        customerId: customer.userId,
        status: 'OPEN',
        targetDriverIds: [driver.driverId],
      }),
    );

    // Default 15m TTL when setting is absent + requestedPickupAt alias + long 250-char address handling
    prismaMock.systemSettings.length = 0;
    const longPickupAddress = `${'شارع النيل المعادي القاهرة '.repeat(9)}بوابة 4`.slice(0, 250);
    const defaultTtlRes = await request(app!.getHttpServer())
      .post('/api/v1/trip-requests')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        pickup: { latitude: 29.9602, longitude: 31.2569 },
        pickupAddress: longPickupAddress,
        destination: { latitude: 30.0074, longitude: 31.4913 },
        destinationAddress: 'التجمع الخامس',
        bookingType: 'SEAT',
        seatCount: 1,
        requestedPickupAt: new Date(Date.now() + 7_200_000).toISOString(),
      });
    expect(defaultTtlRes.status).toBe(201);
    const defaultDeltaMin =
      (new Date(defaultTtlRes.body.expiresAt).getTime() -
        new Date(defaultTtlRes.body.createdAt).getTime()) /
      60_000;
    expect(defaultDeltaMin).toBeGreaterThan(14.5);
    expect(defaultDeltaMin).toBeLessThan(15.5);

    const longAcceptRes = await request(app!.getHttpServer())
      .post(`/api/v1/driver/trip-requests/${defaultTtlRes.body.id}/accept`)
      .set('Authorization', `Bearer ${driver.token}`)
      .send({});
    expect(longAcceptRes.status).toBe(200);
    expect(longAcceptRes.body.trip.originNameAr).toHaveLength(160);
    expect(prismaMock.bookings[0]!.pickupAddress).toBe(longPickupAddress);
  });

  it('computes authoritative price from GoogleMapsService route matrix when API key is configured', async () => {
    await app?.close();
    await bootApp(true);

    googleRoutesFetchMock.mockResolvedValue({
      ok: true,
      json: async () => [
        {
          originIndex: 0,
          destinationIndex: 0,
          condition: 'ROUTE_EXISTS',
          distanceMeters: 20_000,
          duration: '1800s',
        },
      ],
    });

    const customer = await seedUserAndLogin({
      phone: '01010000111',
      email: 'cust-gmaps@fleet.test',
      fullName: 'عميل خرائط',
      primaryRole: 'CUSTOMER',
    });

    // Default flexible pricing: base 30.00 + 20km * 8.50 = 200.00 per seat => 400.00 for 2 seats
    const res = await request(app!.getHttpServer())
      .post('/api/v1/trip-requests')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        pickup: { latitude: 29.9602, longitude: 31.2569 },
        pickupAddress: 'المعادي، القاهرة',
        destination: { latitude: 30.0074, longitude: 31.4913 },
        destinationAddress: 'التجمع الخامس',
        bookingType: 'SEAT',
        seatCount: 2,
      });

    expect(res.status).toBe(201);
    expect(res.body.quotedPrice).toBe('400.00');
    expect(res.body.routeEstimate).toMatchObject({
      distanceMeters: 20_000,
      distanceKm: '20.00',
      etaMinutes: 30,
      etaSource: 'GOOGLE_ROUTES',
      pricingSource: 'DEFAULT_FALLBACK',
    });
  });

  it('enforces customer ownership on GET /me, GET /:id, and POST /:id/cancel with 403 audit and 409 state guards', async () => {
    const cust1 = await seedUserAndLogin({
      phone: '01010000201',
      email: 'cust-own1@fleet.test',
      fullName: 'العميل الأول',
      primaryRole: 'CUSTOMER',
    });
    const cust2 = await seedUserAndLogin({
      phone: '01010000202',
      email: 'cust-own2@fleet.test',
      fullName: 'العميل الثاني',
      primaryRole: 'CUSTOMER',
    });

    const createRes = await request(app!.getHttpServer())
      .post('/api/v1/trip-requests')
      .set('Authorization', `Bearer ${cust1.token}`)
      .send({
        pickup: { latitude: 29.9602, longitude: 31.2569 },
        pickupAddress: 'المعادي، القاهرة',
        destination: { latitude: 30.0074, longitude: 31.4913 },
        destinationAddress: 'التجمع الخامس',
        bookingType: 'SEAT',
        seatCount: 2,
      });
    expect(createRes.status).toBe(201);
    const reqId = createRes.body.id as string;

    // Cross-customer GET -> 403 + AUTH_FORBIDDEN audit
    const crossGet = await request(app!.getHttpServer())
      .get(`/api/v1/trip-requests/${reqId}`)
      .set('Authorization', `Bearer ${cust2.token}`);
    expect(crossGet.status).toBe(403);
    expect(
      prismaMock.auditLogs.some(
        (a) => a.action === 'AUTH_FORBIDDEN' && a.actorUserId === cust2.userId,
      ),
    ).toBe(true);

    // Cross-customer cancel -> 403
    const crossCancel = await request(app!.getHttpServer())
      .post(`/api/v1/trip-requests/${reqId}/cancel`)
      .set('Authorization', `Bearer ${cust2.token}`)
      .send({ reason: 'محاولة إلغاء غير مصرح بها' });
    expect(crossCancel.status).toBe(403);

    // Cust2 GET /me does not show cust1's request
    const cust2List = await request(app!.getHttpServer())
      .get('/api/v1/trip-requests/me')
      .set('Authorization', `Bearer ${cust2.token}`);
    expect(cust2List.status).toBe(200);
    expect(cust2List.body.items).toHaveLength(0);

    // Owner GET /me & GET /:id succeed
    const cust1List = await request(app!.getHttpServer())
      .get('/api/v1/trip-requests/me')
      .set('Authorization', `Bearer ${cust1.token}`);
    expect(cust1List.status).toBe(200);
    expect(cust1List.body.items).toHaveLength(1);
    expect('acceptedByDriverId' in cust1List.body.items[0]).toBe(false);

    // Owner cancels OPEN request -> 200 CANCELLED
    publishTripRequestSpy.mockClear();
    const cancelRes = await request(app!.getHttpServer())
      .post(`/api/v1/trip-requests/${reqId}/cancel`)
      .set('Authorization', `Bearer ${cust1.token}`)
      .send({ reason: 'تغيير الموعد' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.status).toBe('CANCELLED');
    expect(cancelRes.body.version).toBe(2);
    expect(
      prismaMock.auditLogs.some(
        (a) => a.action === 'TRIP_REQUEST_CANCELLED' && a.entityId === reqId,
      ),
    ).toBe(true);
    expect(publishTripRequestSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        tripRequestId: reqId,
        previousStatus: 'OPEN',
        status: 'CANCELLED',
      }),
    );

    // Cancelling again (CANCELLED -> CANCELLED) -> 409 Conflict
    const cancelAgainRes = await request(app!.getHttpServer())
      .post(`/api/v1/trip-requests/${reqId}/cancel`)
      .set('Authorization', `Bearer ${cust1.token}`)
      .send({});
    expect(cancelAgainRes.status).toBe(409);

    // Cancelling an already ACCEPTED or REJECTED or EXPIRED request -> 409 Conflict
    const createRes2 = await request(app!.getHttpServer())
      .post('/api/v1/trip-requests')
      .set('Authorization', `Bearer ${cust1.token}`)
      .send({
        pickup: { latitude: 29.9602, longitude: 31.2569 },
        pickupAddress: 'المعادي، القاهرة',
        destination: { latitude: 30.0074, longitude: 31.4913 },
        destinationAddress: 'التجمع الخامس',
        bookingType: 'SEAT',
        seatCount: 1,
      });
    const req2 = prismaMock.tripRequests.find((r) => r.id === createRes2.body.id)!;
    req2.status = 'ACCEPTED';
    const cancelAcceptedRes = await request(app!.getHttpServer())
      .post(`/api/v1/trip-requests/${req2.id}/cancel`)
      .set('Authorization', `Bearer ${cust1.token}`)
      .send({});
    expect(cancelAcceptedRes.status).toBe(409);
  });

  it('filters driver open queue by eligibility, capacity, and expiry; denies SUSPENDED/ARCHIVED drivers with 403 DRIVER_ACCOUNT_NOT_ACTIVE; keeps request OPEN on driver decline', async () => {
    const customer = await seedUserAndLogin({
      phone: '01010000301',
      email: 'cust-q@fleet.test',
      fullName: 'عميل الصف',
      primaryRole: 'CUSTOMER',
    });
    const activeDriver = await seedUserAndLogin({
      phone: '01010000302',
      email: 'drv-active@fleet.test',
      fullName: 'سائق نشط',
      primaryRole: 'DRIVER',
      vehicleCapacity: 4,
    });
    const offDutyDriver = await seedUserAndLogin({
      phone: '01010000303',
      email: 'drv-off@fleet.test',
      fullName: 'سائق خارج الخدمة',
      primaryRole: 'DRIVER',
      driverStatus: 'OFF_DUTY',
    });
    const unavailableFlexDriver = await seedUserAndLogin({
      phone: '01010000304',
      email: 'drv-noflex@fleet.test',
      fullName: 'سائق غير متاح للمرن',
      primaryRole: 'DRIVER',
      isAvailableForFlexible: false,
    });
    const suspendedDriver = await seedUserAndLogin({
      phone: '01010000305',
      email: 'drv-susp@fleet.test',
      fullName: 'سائق موقوف',
      primaryRole: 'DRIVER',
      driverStatus: 'SUSPENDED',
    });
    const archivedDriver = await seedUserAndLogin({
      phone: '01010000306',
      email: 'drv-arch@fleet.test',
      fullName: 'سائق مؤرشف',
      primaryRole: 'DRIVER',
      driverStatus: 'ARCHIVED',
    });

    // Seed requests: 2 seats (fits cap 4), 7 seats (exceeds cap 4), FULL_VEHICLE (fits cap 4), and expired
    const smallReqRes = await request(app!.getHttpServer())
      .post('/api/v1/trip-requests')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        pickup: { latitude: 29.9602, longitude: 31.2569 },
        pickupAddress: 'المعادي، القاهرة',
        destination: { latitude: 30.0074, longitude: 31.4913 },
        destinationAddress: 'التجمع الخامس',
        bookingType: 'SEAT',
        seatCount: 2,
      });
    const largeReqRes = await request(app!.getHttpServer())
      .post('/api/v1/trip-requests')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        pickup: { latitude: 29.9602, longitude: 31.2569 },
        pickupAddress: 'المعادي، القاهرة',
        destination: { latitude: 30.0074, longitude: 31.4913 },
        destinationAddress: 'التجمع الخامس',
        bookingType: 'SEAT',
        seatCount: 7,
      });
    const fullReqRes = await request(app!.getHttpServer())
      .post('/api/v1/trip-requests')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        pickup: { latitude: 29.9602, longitude: 31.2569 },
        pickupAddress: 'المعادي، القاهرة',
        destination: { latitude: 30.0074, longitude: 31.4913 },
        destinationAddress: 'التجمع الخامس',
        bookingType: 'FULL_VEHICLE',
      });
    const expiredReqRes = await request(app!.getHttpServer())
      .post('/api/v1/trip-requests')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        pickup: { latitude: 29.9602, longitude: 31.2569 },
        pickupAddress: 'المعادي، القاهرة',
        destination: { latitude: 30.0074, longitude: 31.4913 },
        destinationAddress: 'التجمع الخامس',
        bookingType: 'SEAT',
        seatCount: 1,
      });
    prismaMock.tripRequests.find((r) => r.id === expiredReqRes.body.id)!.expiresAt = new Date(
      Date.now() - 10_000,
    );

    // SUSPENDED and ARCHIVED drivers get 403 DRIVER_ACCOUNT_NOT_ACTIVE across /driver/trip-requests*
    for (const blockedToken of [suspendedDriver.token, archivedDriver.token]) {
      const openBlocked = await request(app!.getHttpServer())
        .get('/api/v1/driver/trip-requests/open')
        .set('Authorization', `Bearer ${blockedToken}`);
      expect(openBlocked.status).toBe(403);
      expect(openBlocked.body.errorCode).toBe('DRIVER_ACCOUNT_NOT_ACTIVE');

      const acceptBlocked = await request(app!.getHttpServer())
        .post(`/api/v1/driver/trip-requests/${smallReqRes.body.id}/accept`)
        .set('Authorization', `Bearer ${blockedToken}`)
        .send({});
      expect(acceptBlocked.status).toBe(403);
      expect(acceptBlocked.body.errorCode).toBe('DRIVER_ACCOUNT_NOT_ACTIVE');

      const rejectBlocked = await request(app!.getHttpServer())
        .post(`/api/v1/driver/trip-requests/${smallReqRes.body.id}/reject`)
        .set('Authorization', `Bearer ${blockedToken}`)
        .send({});
      expect(rejectBlocked.status).toBe(403);
      expect(rejectBlocked.body.errorCode).toBe('DRIVER_ACCOUNT_NOT_ACTIVE');
    }

    // OFF_DUTY / unavailable drivers receive empty queue with clear ineligibilityReason
    const offRes = await request(app!.getHttpServer())
      .get('/api/v1/driver/trip-requests/open')
      .set('Authorization', `Bearer ${offDutyDriver.token}`);
    expect(offRes.status).toBe(200);
    expect(offRes.body.eligible).toBe(false);
    expect(offRes.body.ineligibilityReason).toBe('DRIVER_OFF_DUTY');
    expect(offRes.body.items).toEqual([]);

    const noFlexRes = await request(app!.getHttpServer())
      .get('/api/v1/driver/trip-requests/open')
      .set('Authorization', `Bearer ${unavailableFlexDriver.token}`);
    expect(noFlexRes.status).toBe(200);
    expect(noFlexRes.body.eligible).toBe(false);
    expect(noFlexRes.body.ineligibilityReason).toBe('DRIVER_NOT_AVAILABLE_FOR_FLEXIBLE');
    expect(noFlexRes.body.items).toEqual([]);

    // Active eligible driver sees ONLY smallReq and fullReq, zero customer phone/email PII
    const openRes = await request(app!.getHttpServer())
      .get('/api/v1/driver/trip-requests/open')
      .set('Authorization', `Bearer ${activeDriver.token}`);
    expect(openRes.status).toBe(200);
    expect(openRes.body.eligible).toBe(true);
    const ids = (openRes.body.items as Array<{ id: string }>).map((x) => x.id);
    expect(ids).toContain(smallReqRes.body.id);
    expect(ids).toContain(fullReqRes.body.id);
    expect(ids).not.toContain(largeReqRes.body.id);
    expect(ids).not.toContain(expiredReqRes.body.id);
    expect(JSON.stringify(openRes.body)).not.toContain('01010000301');
    expect(JSON.stringify(openRes.body)).not.toContain('cust-q@fleet.test');

    // Driver decline records audit without closing OPEN request
    const declineRes = await request(app!.getHttpServer())
      .post(`/api/v1/driver/trip-requests/${smallReqRes.body.id}/reject`)
      .set('Authorization', `Bearer ${activeDriver.token}`)
      .send({ reason: 'بعيد عن موقعي' });
    expect(declineRes.status).toBe(200);
    expect(declineRes.body.status).toBe('OPEN');
    expect(declineRes.body.declined).toBe(true);
    expect(
      prismaMock.auditLogs.some(
        (a) =>
          a.action === 'TRIP_REQUEST_DRIVER_DECLINED' && a.entityId === smallReqRes.body.id,
      ),
    ).toBe(true);
    expect(
      prismaMock.tripRequests.find((r) => r.id === smallReqRes.body.id)?.status,
    ).toBe('OPEN');
  });

  it('executes atomic single-winner concurrent Promise.all driver acceptance with vehicles->drivers->trip_requests lock order, zero orphan Trips, and customer acceptedByDriverId redaction', async () => {
    const customer = await seedUserAndLogin({
      phone: '01010000401',
      email: 'cust-race@fleet.test',
      fullName: 'عميل السباق',
      primaryRole: 'CUSTOMER',
    });
    const driver1 = await seedUserAndLogin({
      phone: '01010000402',
      email: 'drv-race1@fleet.test',
      fullName: 'سائق أول',
      primaryRole: 'DRIVER',
      vehicleCapacity: 6,
    });
    const driver2 = await seedUserAndLogin({
      phone: '01010000403',
      email: 'drv-race2@fleet.test',
      fullName: 'سائق ثانٍ',
      primaryRole: 'DRIVER',
      vehicleCapacity: 6,
    });

    const createRes = await request(app!.getHttpServer())
      .post('/api/v1/trip-requests')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        pickup: { latitude: 29.9602, longitude: 31.2569 },
        pickupAddress: 'المعادي، القاهرة',
        destination: { latitude: 30.0074, longitude: 31.4913 },
        destinationAddress: 'التجمع الخامس',
        bookingType: 'SEAT',
        seatCount: 2,
        preferredPaymentMethod: 'ONLINE',
      });
    expect(createRes.status).toBe(201);
    const reqId = createRes.body.id as string;

    // Spoofed driverId in body is rejected -> 400
    const spoofDriverRes = await request(app!.getHttpServer())
      .post(`/api/v1/driver/trip-requests/${reqId}/accept`)
      .set('Authorization', `Bearer ${driver1.token}`)
      .send({ driverId: driver2.driverId });
    expect(spoofDriverRes.status).toBe(400);

    prismaMock.rowLocks.length = 0;
    publishTripRequestSpy.mockClear();
    publishTripStatusSpy.mockClear();
    publishBookingSpy.mockClear();

    const [res1, res2] = await Promise.all([
      request(app!.getHttpServer())
        .post(`/api/v1/driver/trip-requests/${reqId}/accept`)
        .set('Authorization', `Bearer ${driver1.token}`)
        .send({}),
      request(app!.getHttpServer())
        .post(`/api/v1/driver/trip-requests/${reqId}/accept`)
        .set('Authorization', `Bearer ${driver2.token}`)
        .send({}),
    ]);

    const statuses = [res1.status, res2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const winnerRes = res1.status === 200 ? res1 : res2;
    const loserRes = res1.status === 409 ? res1 : res2;
    expect(loserRes.body.errorCode).toBe('TRIP_REQUEST_ALREADY_CLAIMED');

    // Strictly 1 Trip, 1 Booking, 2 BookingSeats (1..2), zero orphan Trips!
    expect(prismaMock.trips).toHaveLength(1);
    expect(prismaMock.bookings).toHaveLength(1);
    expect(prismaMock.bookingSeats).toHaveLength(2);
    expect(prismaMock.bookingSeats.map((s) => s.seatNumber)).toEqual([1, 2]);
    expect(prismaMock.bookingVehicles).toHaveLength(0);

    const trip = prismaMock.trips[0]!;
    expect(trip.tripKind).toBe('FLEXIBLE_TRIP');
    expect(trip.status).toBe('DRIVER_ASSIGNED');
    expect(trip.bookedSeatsCount).toBe(2);
    expect(trip.totalSeatCapacity).toBe(6);

    const bk = prismaMock.bookings[0]!;
    expect(bk.tripRequestId).toBe(reqId);
    expect(bk.status).toBe('PENDING');
    expect(bk.holdExpiresAt).not.toBeNull();
    expect(bk.totalAmount.toFixed(2)).toBe(createRes.body.quotedPrice);

    // Verify deterministic lock order: vehicles -> drivers -> trip_requests
    expect(prismaMock.rowLocks.slice(0, 3).map((l) => l.table)).toEqual([
      'vehicles',
      'drivers',
      'trip_requests',
    ]);

    // Verify customer GET /trip-requests/:id still omits acceptedByDriverId!
    const customerViewRes = await request(app!.getHttpServer())
      .get(`/api/v1/trip-requests/${reqId}`)
      .set('Authorization', `Bearer ${customer.token}`);
    expect(customerViewRes.status).toBe(200);
    expect(customerViewRes.body.status).toBe('ACCEPTED');
    expect(customerViewRes.body.driverAssigned).toBe(true);
    expect(customerViewRes.body.tripId).toBe(winnerRes.body.trip.id);
    expect(customerViewRes.body.booking.id).toBe(bk.id);
    expect('acceptedByDriverId' in customerViewRes.body).toBe(false);
    expect(JSON.stringify(customerViewRes.body)).not.toContain(driver1.driverId!);
    expect(JSON.stringify(customerViewRes.body)).not.toContain(driver2.driverId!);

    // Verify post-commit realtime events fired cleanly
    expect(publishTripRequestSpy).toHaveBeenCalledTimes(1);
    expect(publishTripStatusSpy).toHaveBeenCalledTimes(1);
    expect(publishBookingSpy).toHaveBeenCalledTimes(1);
  });

  it('rolls back inserted Trip with zero orphans when conditional updateMany claim returns 0 or P2002/23P01 occurs, and rejects expired or schedule-conflicting claims with 409', async () => {
    const customer = await seedUserAndLogin({
      phone: '01010000501',
      email: 'cust-rb@fleet.test',
      fullName: 'عميل التراجع',
      primaryRole: 'CUSTOMER',
    });
    const driver = await seedUserAndLogin({
      phone: '01010000502',
      email: 'drv-rb@fleet.test',
      fullName: 'سائق التراجع',
      primaryRole: 'DRIVER',
      vehicleCapacity: 6,
    });

    // 1. Expired request -> 409 TRIP_REQUEST_EXPIRED, zero trips
    const expiredCreate = await request(app!.getHttpServer())
      .post('/api/v1/trip-requests')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        pickup: { latitude: 29.9602, longitude: 31.2569 },
        pickupAddress: 'المعادي، القاهرة',
        destination: { latitude: 30.0074, longitude: 31.4913 },
        destinationAddress: 'التجمع الخامس',
        bookingType: 'SEAT',
        seatCount: 2,
      });
    const expiredId = expiredCreate.body.id as string;
    prismaMock.tripRequests.find((r) => r.id === expiredId)!.expiresAt = new Date(
      Date.now() - 5_000,
    );

    const expiredAccept = await request(app!.getHttpServer())
      .post(`/api/v1/driver/trip-requests/${expiredId}/accept`)
      .set('Authorization', `Bearer ${driver.token}`)
      .send({});
    expect(expiredAccept.status).toBe(409);
    expect(expiredAccept.body.errorCode).toBe('TRIP_REQUEST_EXPIRED');
    expect(prismaMock.trips).toHaveLength(0);

    // 2. Overlapping BookingVehicle in pickup window -> 409 VEHICLE_SCHEDULE_CONFLICT
    const pickupAt = new Date(Date.now() + 3_600_000);
    const conflictCreate = await request(app!.getHttpServer())
      .post('/api/v1/trip-requests')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        pickup: { latitude: 29.9602, longitude: 31.2569 },
        pickupAddress: 'المعادي، القاهرة',
        destination: { latitude: 30.0074, longitude: 31.4913 },
        destinationAddress: 'التجمع الخامس',
        bookingType: 'FULL_VEHICLE',
        scheduledAt: pickupAt.toISOString(),
        preferredPaymentMethod: 'CASH',
      });
    const conflictReqId = conflictCreate.body.id as string;

    const existingBookingId = randomUUID();
    const existingTripId = randomUUID();
    prismaMock.bookingVehicles.push({
      id: randomUUID(),
      bookingId: existingBookingId,
      tripId: existingTripId,
      vehicleId: driver.vehicleId!,
      reservedFrom: new Date(pickupAt.getTime() - 10 * 60_000),
      reservedTo: new Date(pickupAt.getTime() + 90 * 60_000),
      isActive: true,
      releasedAt: null,
      createdAt: new Date(),
    });

    const scheduleConflictRes = await request(app!.getHttpServer())
      .post(`/api/v1/driver/trip-requests/${conflictReqId}/accept`)
      .set('Authorization', `Bearer ${driver.token}`)
      .send({});
    expect(scheduleConflictRes.status).toBe(409);
    expect(prismaMock.trips).toHaveLength(0);

    // Clear conflict, simulate updateMany returning { count: 0 } AFTER insertTrip runs -> rollback drops Trip!
    prismaMock.bookingVehicles.length = 0;
    const origUpdateMany = prismaMock.tripRequest.updateMany;
    prismaMock.tripRequest.updateMany = vi.fn().mockResolvedValueOnce({ count: 0 });
    publishTripRequestSpy.mockClear();

    const raceRollbackRes = await request(app!.getHttpServer())
      .post(`/api/v1/driver/trip-requests/${conflictReqId}/accept`)
      .set('Authorization', `Bearer ${driver.token}`)
      .send({});
    expect(raceRollbackRes.status).toBe(409);
    expect(raceRollbackRes.body.errorCode).toBe('TRIP_REQUEST_ALREADY_CLAIMED');
    expect(prismaMock.trips).toHaveLength(0);
    expect(prismaMock.bookings).toHaveLength(0);
    expect(publishTripRequestSpy).not.toHaveBeenCalled();

    prismaMock.tripRequest.updateMany = origUpdateMany;

    // Now succeed with FULL_VEHICLE + CASH -> CONFIRMED Booking + BookingVehicle
    const successFullRes = await request(app!.getHttpServer())
      .post(`/api/v1/driver/trip-requests/${conflictReqId}/accept`)
      .set('Authorization', `Bearer ${driver.token}`)
      .send({});
    expect(successFullRes.status).toBe(200);
    expect(successFullRes.body.booking.status).toBe('CONFIRMED');
    expect(successFullRes.body.booking.holdExpiresAt).toBeNull();
    expect(successFullRes.body.booking.seatCount).toBe(6);
    expect(prismaMock.bookingVehicles).toHaveLength(1);
    expect(prismaMock.bookingSeats).toHaveLength(0);

    // Simulate 23P01 exclusion error directly -> maps cleanly to 409 ConflictException
    const createFor23p01 = await request(app!.getHttpServer())
      .post('/api/v1/trip-requests')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        pickup: { latitude: 29.9602, longitude: 31.2569 },
        pickupAddress: 'المعادي، القاهرة',
        destination: { latitude: 30.0074, longitude: 31.4913 },
        destinationAddress: 'التجمع الخامس',
        bookingType: 'FULL_VEHICLE',
        scheduledAt: new Date(Date.now() + 10 * 3_600_000).toISOString(),
      });
    const origBvCreate = prismaMock.bookingVehicle.create;
    prismaMock.bookingVehicle.create = vi.fn().mockRejectedValueOnce(makeExclusionError());
    const exclRes = await request(app!.getHttpServer())
      .post(`/api/v1/driver/trip-requests/${createFor23p01.body.id}/accept`)
      .set('Authorization', `Bearer ${driver.token}`)
      .send({});
    expect(exclRes.status).toBe(409);
    // Trip from failed 23P01 tx was rolled back! Only the 1 successful trip exists
    expect(prismaMock.trips).toHaveLength(1);
    expect(
      prismaMock.tripRequests.find((r) => r.id === createFor23p01.body.id)?.status,
    ).toBe('OPEN');
    prismaMock.bookingVehicle.create = origBvCreate;

    // Also verify ConflictException import is used cleanly
    expect(new ConflictException('test')).toBeInstanceOf(ConflictException);
  });

  it('supports Admin list, manual assign (with lock order, validation & atomic booking), and reject with RBAC isolation', async () => {
    const customer = await seedUserAndLogin({
      phone: '01010000601',
      email: 'cust-adm@fleet.test',
      fullName: 'عميل الإدارة',
      primaryRole: 'CUSTOMER',
    });
    const driver = await seedUserAndLogin({
      phone: '01010000602',
      email: 'drv-adm@fleet.test',
      fullName: 'سائق الإدارة',
      primaryRole: 'DRIVER',
      vehicleCapacity: 8,
    });
    const offDriver = await seedUserAndLogin({
      phone: '01010000603',
      email: 'drv-admoff@fleet.test',
      fullName: 'سائق موقوف للإدارة',
      primaryRole: 'DRIVER',
      driverStatus: 'OFF_DUTY',
    });
    const admin = await seedUserAndLogin({
      phone: '01010000604',
      email: 'admin-tr@fleet.test',
      fullName: 'مدير التشغيل',
      primaryRole: 'ADMIN',
    });

    const r1 = await request(app!.getHttpServer())
      .post('/api/v1/trip-requests')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        pickup: { latitude: 29.9602, longitude: 31.2569 },
        pickupAddress: 'المعادي، القاهرة',
        destination: { latitude: 30.0074, longitude: 31.4913 },
        destinationAddress: 'التجمع الخامس',
        bookingType: 'SEAT',
        seatCount: 3,
        preferredPaymentMethod: 'CASH',
      });
    const r2 = await request(app!.getHttpServer())
      .post('/api/v1/trip-requests')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        pickup: { latitude: 29.9602, longitude: 31.2569 },
        pickupAddress: 'مدينة نصر، القاهرة',
        destination: { latitude: 30.0074, longitude: 31.4913 },
        destinationAddress: 'الشيخ زايد',
        bookingType: 'SEAT',
        seatCount: 2,
      });

    // CUSTOMER & DRIVER denied on /admin/trip-requests -> 403
    expect(
      (
        await request(app!.getHttpServer())
          .get('/api/v1/admin/trip-requests')
          .set('Authorization', `Bearer ${customer.token}`)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app!.getHttpServer())
          .get('/api/v1/admin/trip-requests')
          .set('Authorization', `Bearer ${driver.token}`)
      ).status,
    ).toBe(403);

    // Admin list with search filter
    const adminListRes = await request(app!.getHttpServer())
      .get('/api/v1/admin/trip-requests?search=%D9%85%D8%AF%D9%8A%D9%86%D8%A9')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(adminListRes.status).toBe(200);
    expect(adminListRes.body.items).toHaveLength(1);
    expect(adminListRes.body.items[0].id).toBe(r2.body.id);

    // Admin assign rejects OFF_DUTY driver -> 409
    const badAssignRes = await request(app!.getHttpServer())
      .post(`/api/v1/admin/trip-requests/${r1.body.id}/assign`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ driverId: offDriver.driverId, vehicleId: driver.vehicleId });
    expect(badAssignRes.status).toBe(409);

    // Admin assign succeeds -> creates Trip + CONFIRMED CASH Booking + BookingSeats + audit
    prismaMock.rowLocks.length = 0;
    const assignRes = await request(app!.getHttpServer())
      .post(`/api/v1/admin/trip-requests/${r1.body.id}/assign`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ driverId: driver.driverId, vehicleId: driver.vehicleId });
    expect(assignRes.status).toBe(200);
    expect(assignRes.body.tripRequest.status).toBe('ACCEPTED');
    expect(assignRes.body.tripRequest.acceptedByDriverId).toBe(driver.driverId);
    expect(assignRes.body.tripRequest.reviewedByUserId).toBe(admin.userId);
    expect(assignRes.body.booking.status).toBe('CONFIRMED');
    expect(prismaMock.rowLocks.slice(0, 3).map((l) => l.table)).toEqual([
      'vehicles',
      'drivers',
      'trip_requests',
    ]);
    expect(
      prismaMock.auditLogs.some(
        (a) => a.action === 'TRIP_REQUEST_ADMIN_ASSIGNED' && a.entityId === r1.body.id,
      ),
    ).toBe(true);

    // Admin reject requires non-empty reason -> 400 when blank
    const blankRejectRes = await request(app!.getHttpServer())
      .post(`/api/v1/admin/trip-requests/${r2.body.id}/reject`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ reason: '   ' });
    expect(blankRejectRes.status).toBe(400);

    // Admin reject succeeds -> REJECTED + audit + post-commit event
    publishTripRequestSpy.mockClear();
    const rejectRes = await request(app!.getHttpServer())
      .post(`/api/v1/admin/trip-requests/${r2.body.id}/reject`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ reason: 'المنطقة خارج نطاق التغطية حالياً' });
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.status).toBe('REJECTED');
    expect(rejectRes.body.rejectionReason).toBe('المنطقة خارج نطاق التغطية حالياً');
    expect(rejectRes.body.reviewedByUserId).toBe(admin.userId);
    expect(publishTripRequestSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        tripRequestId: r2.body.id,
        previousStatus: 'OPEN',
        status: 'REJECTED',
      }),
    );

    // Assigning already rejected request -> 409
    const assignRejectedRes = await request(app!.getHttpServer())
      .post(`/api/v1/admin/trip-requests/${r2.body.id}/assign`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ driverId: driver.driverId, vehicleId: driver.vehicleId });
    expect(assignRejectedRes.status).toBe(409);

    // Active Trip overlap in [pickup - 30m, pickup + 2h] blocks driver accept & admin assign (409),
    // while COMPLETED trip in same window does NOT block!
    const overlapPickupAt = new Date(Date.now() + 5 * 3_600_000);
    const r3 = await request(app!.getHttpServer())
      .post('/api/v1/trip-requests')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        pickup: { latitude: 29.9602, longitude: 31.2569 },
        pickupAddress: 'الزمالك، القاهرة',
        destination: { latitude: 30.0074, longitude: 31.4913 },
        destinationAddress: 'المعادي',
        bookingType: 'SEAT',
        seatCount: 2,
        scheduledAt: overlapPickupAt.toISOString(),
      });
    const busyTripId = randomUUID();
    prismaMock.trips.push({
      id: busyTripId,
      tripKind: 'FIXED_ROUTE',
      status: 'DRIVER_ASSIGNED',
      routeId: null,
      vehicleId: driver.vehicleId,
      driverId: driver.driverId,
      originNameAr: 'الزمالك',
      originLat: 30.06,
      originLng: 31.22,
      originPoint: { lng: 31.22, lat: 30.06 },
      destinationNameAr: 'المعادي',
      destinationLat: 29.96,
      destinationLng: 31.25,
      destinationPoint: { lng: 31.25, lat: 29.96 },
      scheduledDepartureAt: new Date(overlapPickupAt.getTime() + 45 * 60_000),
      scheduledArrivalAt: new Date(overlapPickupAt.getTime() + 105 * 60_000),
      actualDepartureAt: null,
      actualArrivalAt: null,
      totalSeatCapacity: 8,
      bookedSeatsCount: 2,
      seatPrice: new Prisma.Decimal('50.00'),
      fullVehiclePrice: new Prisma.Decimal('400.00'),
      allowSeatBooking: true,
      allowFullVehicleBooking: true,
      cancellationReason: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const busyRes = await request(app!.getHttpServer())
      .post(`/api/v1/driver/trip-requests/${r3.body.id}/accept`)
      .set('Authorization', `Bearer ${driver.token}`)
      .send({});
    expect(busyRes.status).toBe(409);
    expect(busyRes.body.errorCode).toBe('VEHICLE_OR_DRIVER_BUSY');

    // Once that trip completes, driver can accept r3 cleanly
    prismaMock.trips.find((t) => t.id === busyTripId)!.status = 'COMPLETED';
    const afterCompleteAccept = await request(app!.getHttpServer())
      .post(`/api/v1/driver/trip-requests/${r3.body.id}/accept`)
      .set('Authorization', `Bearer ${driver.token}`)
      .send({});
    expect(afterCompleteAccept.status).toBe(200);
  });

  it('uses only parameterized Prisma tagged templates and never $executeRawUnsafe or $queryRawUnsafe', () => {
    const srcDirs = [
      path.resolve(__dirname, '../src/modules/trip-requests'),
      path.resolve(__dirname, '../src/common/utils'),
    ];
    for (const dir of srcDirs) {
      if (!fs.existsSync(dir)) continue;
      for (const entry of fs.readdirSync(dir)) {
        if (!entry.endsWith('.ts')) continue;
        const content = fs.readFileSync(path.join(dir, entry), 'utf8');
        expect(content, `Unsafe raw SQL forbidden in ${entry}`).not.toContain('$executeRawUnsafe');
        expect(content, `Unsafe raw SQL forbidden in ${entry}`).not.toContain('$queryRawUnsafe');
      }
    }
  });

  it('filters eligible flexible drivers by isManualDispatchEnabled in GPS_PROVIDER=manual mode while preserving unpinned active vehicles', async () => {
    await app?.close();
    await bootApp(false, 'manual');

    const customer = await seedUserAndLogin({
      phone: '01010000701',
      email: 'cust-man@fleet.test',
      fullName: 'عميل الوضع اليدوي',
      primaryRole: 'CUSTOMER',
    });
    const unpinnedEnabled = await seedUserAndLogin({
      phone: '01010000702',
      email: 'drv-man-ok@fleet.test',
      fullName: 'سائق نشط بدون إحداثيات',
      primaryRole: 'DRIVER',
      vehicleCapacity: 6,
      unpinnedVehicle: true,
      isManualDispatchEnabled: true,
    });
    await seedUserAndLogin({
      phone: '01010000703',
      email: 'drv-man-disabled@fleet.test',
      fullName: 'سائق متوقف عن الإسناد اليدوي',
      primaryRole: 'DRIVER',
      vehicleCapacity: 6,
      unpinnedVehicle: false,
      isManualDispatchEnabled: false,
    });
    await seedUserAndLogin({
      phone: '01010000704',
      email: 'drv-man-small@fleet.test',
      fullName: 'سائق سعة صغيرة',
      primaryRole: 'DRIVER',
      vehicleCapacity: 2,
      unpinnedVehicle: true,
      isManualDispatchEnabled: true,
    });

    const eligibleIds = await tripRequestsService.findEligibleFlexibleDriverIds('SEAT', 4);
    expect(eligibleIds).toEqual([unpinnedEnabled.driverId]);

    publishTripRequestSpy.mockClear();
    const res = await request(app!.getHttpServer())
      .post('/api/v1/trip-requests')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        pickup: { latitude: 29.9602, longitude: 31.2569 },
        pickupAddress: 'المعادي، القاهرة',
        destination: { latitude: 30.0074, longitude: 31.4913 },
        destinationAddress: 'التجمع الخامس',
        bookingType: 'SEAT',
        seatCount: 4,
      });

    expect(res.status).toBe(201);
    expect(publishTripRequestSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        tripRequestId: res.body.id,
        status: 'OPEN',
        targetDriverIds: [unpinnedEnabled.driverId],
      }),
    );
  });
});
