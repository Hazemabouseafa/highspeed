import { randomUUID } from 'node:crypto';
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
import { BookingsService } from '../src/modules/bookings/bookings.service';
import {
  IdempotencyService,
  computeCanonicalPayloadHash,
} from '../src/modules/bookings/idempotency.service';
import { PricingService } from '../src/modules/bookings/pricing.service';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_CATALOG,
  SYSTEM_ROLE_DEFINITIONS,
} from '../src/modules/rbac/rbac.constants';
import { RealtimePublisherService } from '../src/modules/realtime/realtime-publisher.service';
import { RedisService } from '../src/modules/redis/redis.service';
import { TripsService } from '../src/modules/trips/trips.service';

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
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface MockRouteRow {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string | null;
  originNameAr: string;
  originLat: number;
  originLng: number;
  destinationNameAr: string;
  destinationLat: number;
  destinationLng: number;
  seatPrice: Prisma.Decimal;
  fullVehiclePrice: Prisma.Decimal;
  defaultSeatCapacity: number;
  scheduleDays: number[];
  departureTimes: string[];
  estimatedDurationMinutes: number | null;
  isActive: boolean;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface MockRouteStopRow {
  id: string;
  routeId: string;
  stopOrder: number;
  nameAr: string;
  nameEn: string | null;
  latitude: number;
  longitude: number;
  estimatedOffsetMinutes: number;
  pickupAllowed: boolean;
  dropoffAllowed: boolean;
  createdAt: Date;
  updatedAt: Date;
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
  destinationNameAr: string;
  destinationLat: number;
  destinationLng: number;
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

interface MockIdempotencyRow {
  id: string;
  userId: string;
  endpoint: string;
  idempotencyKey: string;
  requestHash: string;
  responseStatus: number | null;
  responseBody: unknown;
  expiresAt: Date;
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

function createInMemoryBookingsPrisma() {
  const users: MockUserRow[] = [];
  const drivers: MockDriverRow[] = [];
  const vehicles: MockVehicleRow[] = [];
  const routes: MockRouteRow[] = [];
  const routeStops: MockRouteStopRow[] = [];
  const trips: MockTripRow[] = [];
  const bookings: MockBookingRow[] = [];
  const bookingStatusHistory: MockBookingStatusHistoryRow[] = [];
  const bookingSeats: MockBookingSeatRow[] = [];
  const bookingVehicles: MockBookingVehicleRow[] = [];
  const pricingRules: MockPricingRuleRow[] = [];
  const idempotencyRecords: MockIdempotencyRow[] = [];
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

  // Serialized async row mutexes to test genuine concurrent races in Promise.all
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
        const sub = v as { select?: Record<string, unknown>; include?: Record<string, unknown> };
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
    if (!select) return out;
    const picked = applySelect(out, select);
    if (select.user && out.user !== undefined) {
      picked.user = out.user;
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
    const routeCfg = include?.route ?? select?.route;
    if (routeCfg) {
      const r = trip.routeId ? routes.find((item) => item.id === trip.routeId) ?? null : null;
      const cfg =
        typeof routeCfg === 'object' ? (routeCfg as { select?: Record<string, unknown> }) : undefined;
      out.route = r ? (cfg?.select ? applySelect({ ...r }, cfg.select) : { ...r }) : null;
    }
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
    if (!select) return out;
    const picked = applySelect(out, select);
    if (select.route && out.route !== undefined) picked.route = out.route;
    if (select.vehicle && out.vehicle !== undefined) picked.vehicle = out.vehicle;
    if (select.driver && out.driver !== undefined) picked.driver = out.driver;
    return picked;
  }

  function hydrateBooking(
    booking: MockBookingRow,
    include?: Record<string, unknown>,
    select?: Record<string, unknown>,
  ): Record<string, unknown> {
    const out: Record<string, unknown> = { ...booking };

    const custCfg = include?.customer ?? select?.customer;
    if (custCfg) {
      const c = users.find((u) => u.id === booking.customerId) ?? null;
      const cfg =
        typeof custCfg === 'object' ? (custCfg as { select?: Record<string, unknown> }) : undefined;
      out.customer = c ? (cfg?.select ? applySelect({ ...c }, cfg.select) : { ...c }) : null;
    }

    const tripCfg = include?.trip ?? select?.trip;
    if (tripCfg) {
      const t = trips.find((item) => item.id === booking.tripId) ?? null;
      const cfg =
        typeof tripCfg === 'object'
          ? (tripCfg as { select?: Record<string, unknown>; include?: Record<string, unknown> })
          : undefined;
      out.trip = t ? hydrateTrip(t, cfg?.include, cfg?.select) : null;
    }

    const pickupCfg = include?.pickupStop ?? select?.pickupStop;
    if (pickupCfg) {
      const s = booking.pickupStopId
        ? routeStops.find((item) => item.id === booking.pickupStopId) ?? null
        : null;
      const cfg =
        typeof pickupCfg === 'object'
          ? (pickupCfg as { select?: Record<string, unknown> })
          : undefined;
      out.pickupStop = s ? (cfg?.select ? applySelect({ ...s }, cfg.select) : { ...s }) : null;
    }

    const dropoffCfg = include?.dropoffStop ?? select?.dropoffStop;
    if (dropoffCfg) {
      const s = booking.dropoffStopId
        ? routeStops.find((item) => item.id === booking.dropoffStopId) ?? null
        : null;
      const cfg =
        typeof dropoffCfg === 'object'
          ? (dropoffCfg as { select?: Record<string, unknown> })
          : undefined;
      out.dropoffStop = s ? (cfg?.select ? applySelect({ ...s }, cfg.select) : { ...s }) : null;
    }

    const seatsCfg = include?.seatAllocations ?? select?.seatAllocations;
    if (seatsCfg) {
      const cfg =
        typeof seatsCfg === 'object'
          ? (seatsCfg as { where?: { isActive?: boolean }; select?: Record<string, unknown> })
          : undefined;
      const matchingSeats = bookingSeats
        .filter((s) => s.bookingId === booking.id)
        .filter((s) =>
          cfg?.where?.isActive === undefined ? true : s.isActive === cfg.where.isActive,
        )
        .sort((a, b) => a.seatNumber - b.seatNumber)
        .map((s) => (cfg?.select ? applySelect({ ...s }, cfg.select) : { ...s }));
      out.seatAllocations = matchingSeats;
    }

    const vehAllocCfg = include?.vehicleAllocation ?? select?.vehicleAllocation;
    if (vehAllocCfg) {
      const bv = bookingVehicles.find((item) => item.bookingId === booking.id) ?? null;
      const cfg =
        typeof vehAllocCfg === 'object'
          ? (vehAllocCfg as { select?: Record<string, unknown> })
          : undefined;
      out.vehicleAllocation = bv
        ? cfg?.select
          ? applySelect({ ...bv }, cfg.select)
          : { ...bv }
        : null;
    }

    const histCfg = include?.statusHistory ?? select?.statusHistory;
    if (histCfg) {
      const cfg =
        typeof histCfg === 'object' ? (histCfg as { select?: Record<string, unknown> }) : undefined;
      const items = bookingStatusHistory
        .filter((h) => h.bookingId === booking.id)
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
        .map((h) => (cfg?.select ? applySelect({ ...h }, cfg.select) : { ...h }));
      out.statusHistory = items;
    }

    if (!select) return out;
    const picked = applySelect(out, select);
    for (const relKey of [
      'customer',
      'trip',
      'pickupStop',
      'dropoffStop',
      'seatAllocations',
      'vehicleAllocation',
      'statusHistory',
    ]) {
      if (select[relKey] && out[relKey] !== undefined) {
        picked[relKey] = out[relKey];
      }
    }
    return picked;
  }

  function matchesBookingWhere(b: MockBookingRow, where?: Record<string, unknown>): boolean {
    if (!where) return true;
    if (where.id) {
      if (typeof where.id === 'string' && b.id !== where.id) return false;
      if (typeof where.id === 'object' && where.id !== null && 'in' in where.id) {
        const ids = (where.id as { in: string[] }).in;
        if (!ids.includes(b.id)) return false;
      }
    }
    if (where.customerId && b.customerId !== where.customerId) return false;
    if (where.tripId && b.tripId !== where.tripId) return false;
    if (where.bookingType && b.bookingType !== where.bookingType) return false;
    if (where.paymentStatus && b.paymentStatus !== where.paymentStatus) return false;
    if (where.status) {
      if (typeof where.status === 'string' && b.status !== where.status) return false;
      if (typeof where.status === 'object' && where.status !== null && 'in' in where.status) {
        const statuses = (where.status as { in: string[] }).in;
        if (!statuses.includes(b.status)) return false;
      }
    }
    if (where.createdAt && typeof where.createdAt === 'object') {
      const range = where.createdAt as { gte?: Date; lte?: Date };
      if (range.gte && b.createdAt.getTime() < range.gte.getTime()) return false;
      if (range.lte && b.createdAt.getTime() > range.lte.getTime()) return false;
    }
    if (Array.isArray(where.OR)) {
      const matched = where.OR.some((clause: Record<string, unknown>) => {
        if (clause.bookingCode && typeof clause.bookingCode === 'object') {
          const cond = clause.bookingCode as { contains?: string };
          if (cond.contains) {
            return b.bookingCode.toLowerCase().includes(cond.contains.toLowerCase());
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
    return [];
  };

  const prismaCore = {
    users,
    drivers,
    vehicles,
    routes,
    routeStops,
    trips,
    bookings,
    statusHistoryRows: bookingStatusHistory,
    bookingSeats,
    bookingVehicles,
    pricingRules,
    idempotencyRecords,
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
      create: vi.fn().mockImplementation(async ({ data, include, select }) => {
        const now = new Date();
        const created: MockUserRow = {
          id: data.id ?? randomUUID(),
          email: data.email ?? null,
          phone: data.phone,
          passwordHash: data.passwordHash,
          fullName: data.fullName,
          primaryRole: data.primaryRole ?? 'CUSTOMER',
          status: data.status ?? 'ACTIVE',
          preferredLocale: data.preferredLocale ?? 'ar',
          emailVerifiedAt: null,
          phoneVerifiedAt: null,
          lastLoginAt: null,
          archivedAt: null,
          createdAt: now,
          updatedAt: now,
        };
        users.push(created);
        return hydrateUser(created, include, select);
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
    },
    vehicle: {
      findUnique: vi.fn().mockImplementation(async ({ where, select }) => {
        const v = vehicles.find((item) => item.id === where.id);
        return v ? applySelect({ ...v }, select) : null;
      }),
    },
    route: {
      findUnique: vi.fn().mockImplementation(async ({ where, select }) => {
        const r = routes.find((item) => item.id === where.id || item.code === where.code);
        return r ? applySelect({ ...r }, select) : null;
      }),
    },
    routeStop: {
      findUnique: vi.fn().mockImplementation(async ({ where, select }) => {
        const s = routeStops.find((item) => item.id === where.id);
        return s ? applySelect({ ...s }, select) : null;
      }),
      findMany: vi.fn().mockImplementation(async ({ where, select } = {}) => {
        const filtered = routeStops
          .filter((s) => (!where?.routeId ? true : s.routeId === where.routeId))
          .sort((a, b) => a.stopOrder - b.stopOrder);
        return filtered.map((s) => (select ? applySelect({ ...s }, select) : { ...s }));
      }),
    },
    trip: {
      findUnique: vi.fn().mockImplementation(async ({ where, include, select }) => {
        const t = trips.find((item) => item.id === where.id);
        return t ? hydrateTrip(t, include, select) : null;
      }),
      update: vi.fn().mockImplementation(async ({ where, data, include, select }) => {
        const idx = trips.findIndex((t) => t.id === where.id);
        if (idx < 0) throw new Error('Trip not found');
        const existing = trips[idx]!;
        const updated: MockTripRow = {
          ...existing,
          ...data,
          seatPrice:
            data.seatPrice !== undefined
              ? new Prisma.Decimal(String(data.seatPrice))
              : cloneDecimal(existing.seatPrice),
          fullVehiclePrice:
            data.fullVehiclePrice !== undefined
              ? new Prisma.Decimal(String(data.fullVehiclePrice))
              : cloneDecimal(existing.fullVehiclePrice),
          updatedAt: new Date(),
        };
        trips[idx] = updated;
        return hydrateTrip(updated, include, select);
      }),
    },
    booking: {
      findUnique: vi.fn().mockImplementation(async ({ where, include, select }) => {
        const b = bookings.find(
          (item) =>
            (where.id && item.id === where.id) ||
            (where.bookingCode && item.bookingCode === where.bookingCode),
        );
        return b ? hydrateBooking(b, include, select) : null;
      }),
      findFirst: vi.fn().mockImplementation(async ({ where, include, select } = {}) => {
        const b = bookings.find((item) => matchesBookingWhere(item, where));
        return b ? hydrateBooking(b, include, select) : null;
      }),
      findMany: vi.fn().mockImplementation(async ({ where, include, select, skip = 0, take } = {}) => {
        const filtered = bookings
          .filter((item) => matchesBookingWhere(item, where))
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id));
        const sliced = take !== undefined ? filtered.slice(skip, skip + take) : filtered.slice(skip);
        return sliced.map((b) => hydrateBooking(b, include, select));
      }),
      count: vi.fn().mockImplementation(async ({ where } = {}) => {
        return bookings.filter((item) => matchesBookingWhere(item, where)).length;
      }),
      create: vi.fn().mockImplementation(async ({ data, include, select }) => {
        if (bookings.some((b) => b.bookingCode === data.bookingCode)) {
          throw makeUniqueError('booking_code');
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
          cancelledAt: data.cancelledAt ?? null,
          cancelledByUserId: data.cancelledByUserId ?? null,
          cancellationReason: data.cancellationReason ?? null,
          createdAt: data.createdAt ?? now,
          updatedAt: data.updatedAt ?? now,
        };
        bookings.push(created);
        return hydrateBooking(created, include, select);
      }),
      update: vi.fn().mockImplementation(async ({ where, data, include, select }) => {
        const idx = bookings.findIndex((b) => b.id === where.id);
        if (idx < 0) throw new Error('Booking not found');
        const existing = bookings[idx]!;
        const updated: MockBookingRow = {
          ...existing,
          ...data,
          unitPrice:
            data.unitPrice !== undefined
              ? new Prisma.Decimal(String(data.unitPrice))
              : cloneDecimal(existing.unitPrice),
          totalAmount:
            data.totalAmount !== undefined
              ? new Prisma.Decimal(String(data.totalAmount))
              : cloneDecimal(existing.totalAmount),
          updatedAt: new Date(),
        };
        bookings[idx] = updated;
        return hydrateBooking(updated, include, select);
      }),
      updateMany: vi.fn().mockImplementation(async ({ where, data }) => {
        let count = 0;
        for (let i = 0; i < bookings.length; i += 1) {
          if (matchesBookingWhere(bookings[i]!, where)) {
            bookings[i] = {
              ...bookings[i]!,
              ...data,
              updatedAt: new Date(),
            };
            count += 1;
          }
        }
        return { count };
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
      count: vi.fn().mockImplementation(async ({ where } = {}) => {
        return bookingSeats.filter((s) => {
          if (where?.tripId && s.tripId !== where.tripId) return false;
          if (where?.bookingId && s.bookingId !== where.bookingId) return false;
          if (where?.isActive !== undefined && s.isActive !== where.isActive) return false;
          return true;
        }).length;
      }),
      findMany: vi.fn().mockImplementation(async ({ where, select } = {}) => {
        const rows = bookingSeats
          .filter((s) => {
            if (where?.tripId && s.tripId !== where.tripId) return false;
            if (where?.bookingId && s.bookingId !== where.bookingId) return false;
            if (where?.isActive !== undefined && s.isActive !== where.isActive) return false;
            return true;
          })
          .sort((a, b) => a.seatNumber - b.seatNumber);
        return rows.map((r) => (select ? applySelect({ ...r }, select) : { ...r }));
      }),
      create: vi.fn().mockImplementation(async ({ data }) => {
        return { ...insertBookingSeatRow(data) };
      }),
      createMany: vi.fn().mockImplementation(async ({ data }) => {
        const items = Array.isArray(data) ? data : [data];
        for (const item of items) {
          insertBookingSeatRow(item);
        }
        return { count: items.length };
      }),
      updateMany: vi.fn().mockImplementation(async ({ where, data }) => {
        let count = 0;
        for (let i = 0; i < bookingSeats.length; i += 1) {
          const s = bookingSeats[i]!;
          if (where?.tripId && s.tripId !== where.tripId) continue;
          if (where?.bookingId) {
            if (typeof where.bookingId === 'string' && s.bookingId !== where.bookingId) continue;
            if (
              typeof where.bookingId === 'object' &&
              where.bookingId !== null &&
              'in' in where.bookingId &&
              !(where.bookingId as { in: string[] }).in.includes(s.bookingId)
            ) {
              continue;
            }
          }
          if (where?.isActive !== undefined && s.isActive !== where.isActive) continue;
          bookingSeats[i] = { ...s, ...data };
          count += 1;
        }
        return { count };
      }),
    },
    bookingVehicle: {
      findFirst: vi.fn().mockImplementation(async ({ where, select } = {}) => {
        const bv = bookingVehicles.find((item) => {
          if (where?.tripId && item.tripId !== where.tripId) return false;
          if (where?.bookingId && item.bookingId !== where.bookingId) return false;
          if (where?.isActive !== undefined && item.isActive !== where.isActive) return false;
          return true;
        });
        return bv ? (select ? applySelect({ ...bv }, select) : { ...bv }) : null;
      }),
      create: vi.fn().mockImplementation(async ({ data }) => {
        return { ...insertBookingVehicleRow(data) };
      }),
      updateMany: vi.fn().mockImplementation(async ({ where, data }) => {
        let count = 0;
        for (let i = 0; i < bookingVehicles.length; i += 1) {
          const bv = bookingVehicles[i]!;
          if (where?.tripId && bv.tripId !== where.tripId) continue;
          if (where?.bookingId) {
            if (typeof where.bookingId === 'string' && bv.bookingId !== where.bookingId) continue;
            if (
              typeof where.bookingId === 'object' &&
              where.bookingId !== null &&
              'in' in where.bookingId &&
              !(where.bookingId as { in: string[] }).in.includes(bv.bookingId)
            ) {
              continue;
            }
          }
          if (where?.isActive !== undefined && bv.isActive !== where.isActive) continue;
          bookingVehicles[i] = { ...bv, ...data };
          count += 1;
        }
        return { count };
      }),
    },
    pricingRule: {
      findUnique: vi.fn().mockImplementation(async ({ where, select }) => {
        const r = pricingRules.find((item) => item.id === where.id);
        return r ? (select ? applySelect({ ...r }, select) : { ...r }) : null;
      }),
      findMany: vi.fn().mockImplementation(async ({ where, skip = 0, take } = {}) => {
        const rows = pricingRules
          .filter((r) => {
            if (where?.tripKind && r.tripKind !== where.tripKind) return false;
            if (where?.isActive !== undefined && r.isActive !== where.isActive) return false;
            if (where?.routeId !== undefined && r.routeId !== where.routeId) return false;
            if (where?.vehicleType !== undefined && r.vehicleType !== where.vehicleType) return false;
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
        const sliced = take !== undefined ? rows.slice(skip, skip + take) : rows.slice(skip);
        return sliced.map((r) => ({ ...r }));
      }),
      count: vi.fn().mockImplementation(async ({ where } = {}) => {
        return pricingRules.filter((r) => {
          if (where?.tripKind && r.tripKind !== where.tripKind) return false;
          if (where?.isActive !== undefined && r.isActive !== where.isActive) return false;
          if (where?.routeId !== undefined && r.routeId !== where.routeId) return false;
          if (where?.vehicleType !== undefined && r.vehicleType !== where.vehicleType) return false;
          return true;
        }).length;
      }),
      create: vi.fn().mockImplementation(async ({ data }) => {
        const now = new Date();
        const created: MockPricingRuleRow = {
          id: data.id ?? randomUUID(),
          nameAr: data.nameAr,
          nameEn: data.nameEn ?? null,
          tripKind: data.tripKind,
          routeId: data.routeId ?? null,
          vehicleType: data.vehicleType ?? null,
          baseFare: new Prisma.Decimal(String(data.baseFare)),
          perKmRate: new Prisma.Decimal(String(data.perKmRate)),
          minimumFare: new Prisma.Decimal(String(data.minimumFare)),
          fullVehicleMultiplier: new Prisma.Decimal(String(data.fullVehicleMultiplier ?? '1.0000')),
          peakMultiplier: new Prisma.Decimal(String(data.peakMultiplier ?? '1.00')),
          effectiveFrom: data.effectiveFrom ?? now,
          effectiveTo: data.effectiveTo ?? null,
          isActive: data.isActive ?? true,
          createdAt: now,
          updatedAt: now,
        };
        pricingRules.push(created);
        return { ...created };
      }),
      update: vi.fn().mockImplementation(async ({ where, data }) => {
        const idx = pricingRules.findIndex((r) => r.id === where.id);
        if (idx < 0) throw new Error('PricingRule not found');
        const existing = pricingRules[idx]!;
        const updated: MockPricingRuleRow = {
          ...existing,
          ...data,
          baseFare:
            data.baseFare !== undefined
              ? new Prisma.Decimal(String(data.baseFare))
              : cloneDecimal(existing.baseFare),
          perKmRate:
            data.perKmRate !== undefined
              ? new Prisma.Decimal(String(data.perKmRate))
              : cloneDecimal(existing.perKmRate),
          minimumFare:
            data.minimumFare !== undefined
              ? new Prisma.Decimal(String(data.minimumFare))
              : cloneDecimal(existing.minimumFare),
          fullVehicleMultiplier:
            data.fullVehicleMultiplier !== undefined
              ? new Prisma.Decimal(String(data.fullVehicleMultiplier))
              : cloneDecimal(existing.fullVehicleMultiplier),
          peakMultiplier:
            data.peakMultiplier !== undefined
              ? new Prisma.Decimal(String(data.peakMultiplier))
              : cloneDecimal(existing.peakMultiplier),
          updatedAt: new Date(),
        };
        pricingRules[idx] = updated;
        return { ...updated };
      }),
    },
    idempotencyRecord: {
      findUnique: vi.fn().mockImplementation(async ({ where }) => {
        const comp = where.userId_endpoint_idempotencyKey;
        const found = idempotencyRecords.find((rec) => {
          if (where.id) return rec.id === where.id;
          if (comp) {
            return (
              rec.userId === comp.userId &&
              rec.endpoint === comp.endpoint &&
              rec.idempotencyKey === comp.idempotencyKey
            );
          }
          return false;
        });
        return found ? { ...found } : null;
      }),
      create: vi.fn().mockImplementation(async ({ data }) => {
        if (
          idempotencyRecords.some(
            (r) =>
              r.userId === data.userId &&
              r.endpoint === data.endpoint &&
              r.idempotencyKey === data.idempotencyKey,
          )
        ) {
          throw makeUniqueError('user_id, endpoint, idempotency_key');
        }
        const now = new Date();
        const created: MockIdempotencyRow = {
          id: data.id ?? randomUUID(),
          userId: data.userId,
          endpoint: data.endpoint,
          idempotencyKey: data.idempotencyKey,
          requestHash: data.requestHash,
          responseStatus: data.responseStatus ?? null,
          responseBody:
            data.responseBody === Prisma.DbNull || data.responseBody === Prisma.JsonNull
              ? null
              : (data.responseBody ?? null),
          expiresAt: data.expiresAt,
          createdAt: now,
          updatedAt: now,
        };
        idempotencyRecords.push(created);
        return { ...created };
      }),
      update: vi.fn().mockImplementation(async ({ where, data }) => {
        const idx = idempotencyRecords.findIndex((r) => r.id === where.id);
        if (idx < 0) throw new Error('IdempotencyRecord not found');
        const existing = idempotencyRecords[idx]!;
        const updated: MockIdempotencyRow = {
          ...existing,
          ...data,
          responseBody:
            data.responseBody === Prisma.DbNull || data.responseBody === Prisma.JsonNull
              ? null
              : data.responseBody !== undefined
                ? data.responseBody
                : existing.responseBody,
          updatedAt: new Date(),
        };
        idempotencyRecords[idx] = updated;
        return { ...updated };
      }),
      updateMany: vi.fn().mockImplementation(async ({ where, data }) => {
        let count = 0;
        for (let i = 0; i < idempotencyRecords.length; i += 1) {
          const rec = idempotencyRecords[i]!;
          if (where?.id && rec.id !== where.id) continue;
          if (where?.expiresAt?.lte && rec.expiresAt.getTime() > where.expiresAt.lte.getTime()) {
            continue;
          }
          idempotencyRecords[i] = {
            ...rec,
            ...data,
            responseBody:
              data.responseBody === Prisma.DbNull || data.responseBody === Prisma.JsonNull
                ? null
                : data.responseBody !== undefined
                  ? data.responseBody
                  : rec.responseBody,
            updatedAt: new Date(),
          };
          count += 1;
        }
        return { count };
      }),
    },
    systemSetting: {
      findUnique: vi.fn().mockImplementation(async ({ where }) => {
        const row = systemSettings.find((s) => s.key === where.key);
        return row ? { ...row } : null;
      }),
      upsert: vi.fn().mockImplementation(async ({ where, create, update }) => {
        const idx = systemSettings.findIndex((s) => s.key === where.key);
        if (idx >= 0) {
          const updated = {
            ...systemSettings[idx]!,
            ...update,
            updatedAt: new Date(),
          };
          systemSettings[idx] = updated;
          return { ...updated };
        }
        const created: MockSystemSettingRow = {
          id: randomUUID(),
          key: create.key,
          value: create.value,
          category: create.category,
          description: create.description ?? null,
          updatedByUserId: create.updatedByUserId ?? null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        systemSettings.push(created);
        return { ...created };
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
        const bookingsSnap = bookings.map((x) => ({
          ...x,
          unitPrice: cloneDecimal(x.unitPrice),
          totalAmount: cloneDecimal(x.totalAmount),
        }));
        const histSnap = bookingStatusHistory.map((x) => ({ ...x }));
        const seatsSnap = bookingSeats.map((x) => ({ ...x }));
        const vehiclesSnap = bookingVehicles.map((x) => ({ ...x }));
        const pricingSnap = pricingRules.map((x) => ({
          ...x,
          baseFare: cloneDecimal(x.baseFare),
          perKmRate: cloneDecimal(x.perKmRate),
          minimumFare: cloneDecimal(x.minimumFare),
          fullVehicleMultiplier: cloneDecimal(x.fullVehicleMultiplier),
          peakMultiplier: cloneDecimal(x.peakMultiplier),
        }));
        const idemSnap = idempotencyRecords.map((x) => ({ ...x }));
        const auditSnap = auditLogs.map((x) => ({ ...x }));

        const localReleases: Array<() => void> = [];
        txReleasesStack.push(localReleases);

        try {
          return await fn(prismaApi);
        } catch (err) {
          trips.splice(0, trips.length, ...tripsSnap);
          bookings.splice(0, bookings.length, ...bookingsSnap);
          bookingStatusHistory.splice(0, bookingStatusHistory.length, ...histSnap);
          bookingSeats.splice(0, bookingSeats.length, ...seatsSnap);
          bookingVehicles.splice(0, bookingVehicles.length, ...vehiclesSnap);
          pricingRules.splice(0, pricingRules.length, ...pricingSnap);
          idempotencyRecords.splice(0, idempotencyRecords.length, ...idemSnap);
          auditLogs.splice(0, auditLogs.length, ...auditSnap);
          throw err;
        } finally {
          txReleasesStack.pop();
          for (const rel of localReleases) {
            rel();
          }
        }
      };

      // Serialize snapshot boundaries cleanly while still executing concurrent promises asynchronously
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

describe('BookingsModule, PricingService, IdempotencyService & Trip Cancellation Cascade (TDD)', () => {
  let app: INestApplication | undefined;
  let prismaMock: ReturnType<typeof createInMemoryBookingsPrisma>;
  let passwordService: PasswordService;
  let bookingsService: BookingsService;
  let pricingService: PricingService;
  let idempotencyService: IdempotencyService;
  let tripsService: TripsService;
  let realtimePublisher: RealtimePublisherService;
  let publishBookingSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    prismaMock = createInMemoryBookingsPrisma();
    passwordService = new PasswordService();

    const moduleRef = await Test.createTestingModule({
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
                GPS_PROVIDER: 'mock',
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
      })
      .compile();

    app = moduleRef.createNestApplication();
    configureApp(app, { corsOrigins: ['http://localhost:3000', 'http://127.0.0.1:3000'] });
    await app.init();

    bookingsService = moduleRef.get(BookingsService);
    pricingService = moduleRef.get(PricingService);
    idempotencyService = moduleRef.get(IdempotencyService);
    tripsService = moduleRef.get(TripsService);
    realtimePublisher = moduleRef.get(RealtimePublisherService);
    publishBookingSpy = vi.spyOn(realtimePublisher, 'publishBookingUpdated');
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
    if (opts.primaryRole === 'DRIVER') {
      driverId = randomUUID();
      prismaMock.drivers.push({
        id: driverId,
        userId,
        licenseNumber: `LIC-${driverId.slice(0, 8)}`,
        licenseExpiryAt: new Date(Date.now() + 86_400_000 * 365),
        nationalIdLast4: '4321',
        status: 'ACTIVE',
        isAvailableForFlexible: true,
        notes: null,
        archivedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    }

    const res = await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: opts.phone, password });
    expect(res.status).toBe(200);

    return {
      userId,
      driverId,
      token: res.body.accessToken as string,
    };
  }

  function seedFixedRouteAndTrip(opts?: {
    capacity?: number;
    seatPrice?: string;
    fullVehiclePrice?: string;
    departureOffsetMs?: number;
    driverId?: string | null;
    vehicleId?: string | null;
    status?: MockTripRow['status'];
    tripKind?: 'FIXED_ROUTE' | 'FLEXIBLE_TRIP';
    allowSeatBooking?: boolean;
    allowFullVehicleBooking?: boolean;
    routeActive?: boolean;
    routeArchivedAt?: Date | null;
  }) {
    const now = Date.now();
    const routeId = randomUUID();
    const stop1Id = randomUUID();
    const stop2Id = randomUUID();
    const stop3Id = randomUUID();
    const vehicleId = opts?.vehicleId !== undefined ? opts.vehicleId : randomUUID();

    if (vehicleId) {
      prismaMock.vehicles.push({
        id: vehicleId,
        plateNumber: `ق هـ ${vehicleId.slice(0, 4)}`,
        fleetCode: `FLT-${vehicleId.slice(0, 6)}`,
        make: 'Toyota',
        model: 'HiAce',
        modelYear: 2024,
        color: 'White',
        vehicleType: 'MINIBUS',
        seatCapacity: opts?.capacity ?? 4,
        status: 'ACTIVE',
        archivedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    }

    prismaMock.routes.push({
      id: routeId,
      code: `RT-${routeId.slice(0, 6)}`,
      nameAr: 'المعادي - التجمع الخامس',
      nameEn: 'Maadi - Fifth Settlement',
      originNameAr: 'المعادي',
      originLat: 29.9602,
      originLng: 31.2569,
      destinationNameAr: 'التجمع الخامس',
      destinationLat: 30.0074,
      destinationLng: 31.4913,
      seatPrice: new Prisma.Decimal(opts?.seatPrice ?? '125.50'),
      fullVehiclePrice: new Prisma.Decimal(opts?.fullVehiclePrice ?? '450.00'),
      defaultSeatCapacity: opts?.capacity ?? 4,
      scheduleDays: [0, 1, 2, 3, 4, 5, 6],
      departureTimes: ['09:00'],
      estimatedDurationMinutes: 60,
      isActive: opts?.routeActive ?? true,
      archivedAt: opts?.routeArchivedAt ?? null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    prismaMock.routeStops.push(
      {
        id: stop1Id,
        routeId,
        stopOrder: 1,
        nameAr: 'ميدان الحرية - المعادي',
        nameEn: 'Maadi Square',
        latitude: 29.9602,
        longitude: 31.2569,
        estimatedOffsetMinutes: 0,
        pickupAllowed: true,
        dropoffAllowed: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: stop2Id,
        routeId,
        stopOrder: 2,
        nameAr: 'الطريق الدائري - كارفور',
        nameEn: 'Ring Road',
        latitude: 29.98,
        longitude: 31.35,
        estimatedOffsetMinutes: 25,
        pickupAllowed: true,
        dropoffAllowed: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: stop3Id,
        routeId,
        stopOrder: 3,
        nameAr: 'شارع التسعين - التجمع',
        nameEn: '90th St',
        latitude: 30.0074,
        longitude: 31.4913,
        estimatedOffsetMinutes: 60,
        pickupAllowed: false,
        dropoffAllowed: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    );

    const tripId = randomUUID();
    const depTime = new Date(now + (opts?.departureOffsetMs ?? 48 * 3_600_000));
    prismaMock.trips.push({
      id: tripId,
      tripKind: opts?.tripKind ?? 'FIXED_ROUTE',
      status: opts?.status ?? 'DRIVER_ASSIGNED',
      routeId: opts?.tripKind === 'FLEXIBLE_TRIP' ? null : routeId,
      vehicleId,
      driverId: opts?.driverId ?? null,
      originNameAr: 'المعادي',
      originLat: 29.9602,
      originLng: 31.2569,
      destinationNameAr: 'التجمع الخامس',
      destinationLat: 30.0074,
      destinationLng: 31.4913,
      scheduledDepartureAt: depTime,
      scheduledArrivalAt: new Date(depTime.getTime() + 3_600_000),
      actualDepartureAt: null,
      actualArrivalAt: null,
      totalSeatCapacity: opts?.capacity ?? 4,
      bookedSeatsCount: 0,
      seatPrice: new Prisma.Decimal(opts?.seatPrice ?? '125.50'),
      fullVehiclePrice: new Prisma.Decimal(opts?.fullVehiclePrice ?? '450.00'),
      allowSeatBooking: opts?.allowSeatBooking ?? true,
      allowFullVehicleBooking: opts?.allowFullVehicleBooking ?? true,
      cancellationReason: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    return { routeId, stop1Id, stop2Id, stop3Id, vehicleId, tripId };
  }

  it('registers BookingsModule, PricingService, and IdempotencyService cleanly', () => {
    expect(bookingsService).toBeDefined();
    expect(pricingService).toBeDefined();
    expect(idempotencyService).toBeDefined();
    expect(tripsService).toBeDefined();
  });

  it('auto-confirms Fixed Route CASH SEAT bookings, calculates backend piaster pricing, rejects client-spoofed prices, and masks driver PII', async () => {
    const driver = await seedUserAndLogin({
      phone: '01010000001',
      email: 'driver1@fleet.test',
      fullName: 'سائق تجريبي',
      primaryRole: 'DRIVER',
    });
    const customer = await seedUserAndLogin({
      phone: '01010000002',
      email: 'cust1@fleet.test',
      fullName: 'عميل أول',
      primaryRole: 'CUSTOMER',
    });

    const { tripId, stop1Id, stop3Id } = seedFixedRouteAndTrip({
      capacity: 4,
      seatPrice: '125.50',
      fullVehiclePrice: '450.00',
      driverId: driver.driverId,
    });

    // Public quote preview computes authoritative server price
    const quoteRes = await request(app!.getHttpServer())
      .post('/api/v1/bookings/quote')
      .send({
        tripId,
        bookingType: 'SEAT',
        seatCount: 3,
        pickupStopId: stop1Id,
        dropoffStopId: stop3Id,
      });
    expect(quoteRes.status).toBe(200);
    expect(quoteRes.body.unitPrice).toBe('125.50');
    expect(quoteRes.body.totalAmount).toBe('376.50');
    expect(quoteRes.body.currency).toBe('EGP');

    // Missing Idempotency-Key -> 400
    const missingKeyRes = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        tripId,
        bookingType: 'SEAT',
        seatCount: 2,
        paymentMethod: 'CASH',
      });
    expect(missingKeyRes.status).toBe(400);

    // Client-supplied unitPrice / totalAmount / status / paymentStatus -> 400 (.strict())
    for (const badPayload of [
      { tripId, bookingType: 'SEAT', seatCount: 1, paymentMethod: 'CASH', unitPrice: '1.00' },
      { tripId, bookingType: 'SEAT', seatCount: 1, paymentMethod: 'CASH', totalAmount: '1.00' },
      { tripId, bookingType: 'SEAT', seatCount: 1, paymentMethod: 'ONLINE', status: 'CONFIRMED' },
      { tripId, bookingType: 'SEAT', seatCount: 1, paymentMethod: 'ONLINE', paymentStatus: 'PAID' },
    ]) {
      const spoofRes = await request(app!.getHttpServer())
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${customer.token}`)
        .set('Idempotency-Key', `spoof-${randomUUID()}`)
        .send(badPayload);
      expect(spoofRes.status).toBe(400);
    }

    // Invalid stop order (stop3 -> stop1) or disallowed pickup/dropoff -> 400
    const badStopOrderRes = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', `stop-${randomUUID()}`)
      .send({
        tripId,
        bookingType: 'SEAT',
        seatCount: 1,
        paymentMethod: 'CASH',
        pickupStopId: stop3Id, // stop3 has pickupAllowed=false AND stopOrder 3 > 1
        dropoffStopId: stop1Id,
      });
    expect(badStopOrderRes.status).toBe(400);

    // Valid Fixed Route CASH SEAT booking -> auto-CONFIRMED
    const createRes = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'bk-cash-001')
      .send({
        tripId,
        bookingType: 'SEAT',
        seatCount: 2,
        paymentMethod: 'CASH',
        pickupStopId: stop1Id,
        dropoffStopId: stop3Id,
        notes: 'عند البوابة الرئيسية',
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.status).toBe('CONFIRMED');
    expect(createRes.body.paymentMethod).toBe('CASH');
    expect(createRes.body.paymentStatus).toBe('UNPAID');
    expect(createRes.body.confirmedAt).toBeTruthy();
    expect(createRes.body.holdExpiresAt).toBeNull();
    expect(createRes.body.seatCount).toBe(2);
    expect(createRes.body.unitPrice).toBe('125.50');
    expect(createRes.body.totalAmount).toBe('251.00');
    expect(createRes.body.seatNumbers).toEqual([1, 2]);
    expect(createRes.body.statusHistory.map((h: { toStatus: string }) => h.toStatus)).toEqual([
      'PENDING',
      'CONFIRMED',
    ]);

    // Never expose driver PII in customer booking payload
    const serialized = JSON.stringify(createRes.body);
    expect(serialized).not.toContain('01010000001');
    expect(serialized).not.toContain('LIC-');
    expect(serialized).not.toContain(driver.driverId!);

    // Trip lock acquired FIRST & seats persisted
    expect(prismaMock.rowLocks[0]).toEqual({ table: 'trips', id: tripId });
    expect(prismaMock.trips.find((t) => t.id === tripId)?.bookedSeatsCount).toBe(2);
    expect(prismaMock.bookingSeats.filter((s) => s.tripId === tripId && s.isActive)).toHaveLength(2);
    expect(prismaMock.auditLogs.some((a) => a.action === 'BOOKING_CREATED')).toBe(true);
    expect(publishBookingSpy).toHaveBeenCalledTimes(1);
    expect(publishBookingSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        bookingId: createRes.body.id,
        status: 'CONFIRMED',
        tripId,
        customerId: customer.userId,
        driverId: driver.driverId,
      }),
    );
  });

  it('creates PENDING hold on Fixed Route ONLINE booking using SystemSetting hold TTL and blocks direct FLEXIBLE_TRIP booking', async () => {
    const customer = await seedUserAndLogin({
      phone: '01010000010',
      email: 'cust-online@fleet.test',
      fullName: 'عميل أونلاين',
      primaryRole: 'CUSTOMER',
    });

    await prismaMock.systemSetting.upsert({
      where: { key: 'booking.hold_ttl_minutes' },
      create: {
        key: 'booking.hold_ttl_minutes',
        category: 'booking',
        value: 15,
      },
      update: { value: 15 },
    });

    const fixed = seedFixedRouteAndTrip({ capacity: 5, seatPrice: '80.00' });
    const beforeMs = Date.now();
    const res = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'bk-online-001')
      .send({
        tripId: fixed.tripId,
        bookingType: 'SEAT',
        seatCount: 2,
        preferredPaymentMethod: 'ONLINE',
      });

    expect(res.status).toBe(201);
    expect(res.body.status).toBe('PENDING');
    expect(res.body.paymentMethod).toBe('ONLINE');
    expect(res.body.paymentStatus).toBe('UNPAID');
    expect(res.body.confirmedAt).toBeNull();
    expect(res.body.holdExpiresAt).toBeTruthy();

    const holdDeltaMs = new Date(res.body.holdExpiresAt).getTime() - beforeMs;
    expect(holdDeltaMs).toBeGreaterThanOrEqual(14 * 60_000);
    expect(holdDeltaMs).toBeLessThanOrEqual(16 * 60_000);

    // Direct booking on FLEXIBLE_TRIP must be rejected with 409
    const flex = seedFixedRouteAndTrip({ tripKind: 'FLEXIBLE_TRIP', capacity: 4 });
    const flexRes = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'bk-flex-blocked')
      .send({
        tripId: flex.tripId,
        bookingType: 'SEAT',
        seatCount: 1,
        paymentMethod: 'CASH',
      });
    expect(flexRes.status).toBe(409);
    expect(flexRes.body.errorCode).toBe('DIRECT_BOOKING_FIXED_ONLY');
  });

  it('enforces strict SEAT vs FULL_VEHICLE mutual exclusion, concurrent last-seat races, and maps P2002 / 23P01 to 409 Conflict', async () => {
    const cust1 = await seedUserAndLogin({
      phone: '01010000021',
      email: 'race1@fleet.test',
      fullName: 'متسابق 1',
      primaryRole: 'CUSTOMER',
    });
    const cust2 = await seedUserAndLogin({
      phone: '01010000022',
      email: 'race2@fleet.test',
      fullName: 'متسابق 2',
      primaryRole: 'CUSTOMER',
    });

    // Scenario A: FULL_VEHICLE booking blocks subsequent SEAT and FULL_VEHICLE bookings
    const tripA = seedFixedRouteAndTrip({ capacity: 4, fullVehiclePrice: '500.00' });
    const fullRes = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${cust1.token}`)
      .set('Idempotency-Key', 'full-a-1')
      .send({
        tripId: tripA.tripId,
        bookingType: 'FULL_VEHICLE',
        seatCount: 99, // ignored/stripped safely on FULL_VEHICLE -> backend sets totalSeatCapacity
        paymentMethod: 'CASH',
      });
    expect(fullRes.status).toBe(201);
    expect(fullRes.body.bookingType).toBe('FULL_VEHICLE');
    expect(fullRes.body.seatCount).toBe(4);
    expect(fullRes.body.unitPrice).toBe('500.00');
    expect(fullRes.body.totalAmount).toBe('500.00');
    expect(prismaMock.trips.find((t) => t.id === tripA.tripId)?.bookedSeatsCount).toBe(4);
    expect(prismaMock.bookingVehicles.filter((bv) => bv.tripId === tripA.tripId && bv.isActive)).toHaveLength(1);

    const blockedSeatRes = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${cust2.token}`)
      .set('Idempotency-Key', 'seat-after-full')
      .send({
        tripId: tripA.tripId,
        bookingType: 'SEAT',
        seatCount: 1,
        paymentMethod: 'CASH',
      });
    expect(blockedSeatRes.status).toBe(409);
    expect(blockedSeatRes.body.errorCode).toBe('VEHICLE_FULL_BOOKED');

    // Scenario B: Existing SEAT booking blocks FULL_VEHICLE booking
    const tripB = seedFixedRouteAndTrip({ capacity: 4 });
    const seatRes = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${cust1.token}`)
      .set('Idempotency-Key', 'seat-b-1')
      .send({
        tripId: tripB.tripId,
        bookingType: 'SEAT',
        seatCount: 1,
        paymentMethod: 'CASH',
      });
    expect(seatRes.status).toBe(201);

    const blockedFullRes = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${cust2.token}`)
      .set('Idempotency-Key', 'full-after-seat')
      .send({
        tripId: tripB.tripId,
        bookingType: 'FULL_VEHICLE',
        paymentMethod: 'CASH',
      });
    expect(blockedFullRes.status).toBe(409);
    expect(blockedFullRes.body.errorCode).toBe('TRIP_HAS_EXISTING_BOOKINGS');

    // Scenario C: Concurrent Promise.all race for the final seat (capacity 2, 1 already booked or 2 racing for 2-seat capacity with 2 each)
    const tripC = seedFixedRouteAndTrip({ capacity: 2 });
    const [race1, race2] = await Promise.all([
      request(app!.getHttpServer())
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${cust1.token}`)
        .set('Idempotency-Key', 'race-seat-1')
        .send({ tripId: tripC.tripId, bookingType: 'SEAT', seatCount: 2, paymentMethod: 'CASH' }),
      request(app!.getHttpServer())
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${cust2.token}`)
        .set('Idempotency-Key', 'race-seat-2')
        .send({ tripId: tripC.tripId, bookingType: 'SEAT', seatCount: 2, paymentMethod: 'CASH' }),
    ]);
    const statuses = [race1.status, race2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);
    expect(prismaMock.trips.find((t) => t.id === tripC.tripId)?.bookedSeatsCount).toBe(2);

    // Scenario D: Concurrent Promise.all SEAT vs FULL_VEHICLE race
    const tripD = seedFixedRouteAndTrip({ capacity: 3 });
    const [mix1, mix2] = await Promise.all([
      request(app!.getHttpServer())
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${cust1.token}`)
        .set('Idempotency-Key', 'race-mix-1')
        .send({ tripId: tripD.tripId, bookingType: 'SEAT', seatCount: 1, paymentMethod: 'CASH' }),
      request(app!.getHttpServer())
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${cust2.token}`)
        .set('Idempotency-Key', 'race-mix-2')
        .send({ tripId: tripD.tripId, bookingType: 'FULL_VEHICLE', paymentMethod: 'CASH' }),
    ]);
    expect([mix1.status, mix2.status].sort((a, b) => a - b)).toEqual([201, 409]);

    // Scenario E: DB-level PostgreSQL 23P01 exclusion constraint violation on overlapping vehicle reservation -> 409
    const tripE = seedFixedRouteAndTrip({
      capacity: 4,
      vehicleId: tripA.vehicleId, // same physical vehicle overlapping time window!
    });
    const exclRes = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${cust2.token}`)
      .set('Idempotency-Key', 'excl-23p01')
      .send({
        tripId: tripE.tripId,
        bookingType: 'FULL_VEHICLE',
        paymentMethod: 'CASH',
      });
    expect(exclRes.status).toBe(409);
  });

  it('replays Idempotency-Key cleanly (even with reordered JSON keys or concurrent identical retries) and rejects payload mismatches with 409', async () => {
    const cust = await seedUserAndLogin({
      phone: '01010000031',
      email: 'idem1@fleet.test',
      fullName: 'عميل تكرار',
      primaryRole: 'CUSTOMER',
    });
    const trip = seedFixedRouteAndTrip({ capacity: 6 });

    const firstRes = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${cust.token}`)
      .set('Idempotency-Key', 'idem-fixed-key-1')
      .send({
        tripId: trip.tripId,
        bookingType: 'SEAT',
        seatCount: 2,
        paymentMethod: 'CASH',
      });
    expect(firstRes.status).toBe(201);

    const lockCountAfterFirst = prismaMock.rowLocks.length;

    // Replay with same payload (reordered keys) -> exact same booking without locking trip or creating duplicate
    const replayRes = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${cust.token}`)
      .set('Idempotency-Key', 'idem-fixed-key-1')
      .send({
        paymentMethod: 'CASH',
        seatCount: 2,
        bookingType: 'SEAT',
        tripId: trip.tripId,
      });
    expect(replayRes.status).toBe(201);
    expect(replayRes.body.id).toBe(firstRes.body.id);
    expect(replayRes.body.bookingCode).toBe(firstRes.body.bookingCode);
    expect(prismaMock.bookings.filter((b) => b.tripId === trip.tripId)).toHaveLength(1);
    expect(prismaMock.rowLocks.length).toBe(lockCountAfterFirst);

    // Same key + different payload -> 409 IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD
    const mismatchRes = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${cust.token}`)
      .set('Idempotency-Key', 'idem-fixed-key-1')
      .send({
        tripId: trip.tripId,
        bookingType: 'SEAT',
        seatCount: 3,
        paymentMethod: 'CASH',
      });
    expect(mismatchRes.status).toBe(409);
    expect(mismatchRes.body.errorCode).toBe('IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD');

    // Concurrent identical Promise.all calls with same Idempotency-Key -> strictly 1 booking created
    const [p1, p2] = await Promise.all([
      request(app!.getHttpServer())
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${cust.token}`)
        .set('Idempotency-Key', 'idem-concurrent-1')
        .send({
          tripId: trip.tripId,
          bookingType: 'SEAT',
          seatCount: 1,
          paymentMethod: 'ONLINE',
        }),
      request(app!.getHttpServer())
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${cust.token}`)
        .set('Idempotency-Key', 'idem-concurrent-1')
        .send({
          tripId: trip.tripId,
          bookingType: 'SEAT',
          seatCount: 1,
          paymentMethod: 'ONLINE',
        }),
    ]);
    expect(p1.status).toBe(201);
    expect(p2.status).toBe(201);
    expect(p1.body.id).toBe(p2.body.id);
    expect(prismaMock.bookings.filter((b) => b.tripId === trip.tripId)).toHaveLength(2);
    expect(prismaMock.trips.find((t) => t.id === trip.tripId)?.bookedSeatsCount).toBe(3);
  });

  it('enforces cancellation policy tiers (>=24h 0%, 2h..24h 25%, <2h 50%), releases seats/vehicles cleanly, and supports Admin fee waiver', async () => {
    const admin = await seedUserAndLogin({
      phone: '01010000040',
      email: 'admin-cancel@fleet.test',
      fullName: 'مدير النظام',
      primaryRole: 'ADMIN',
    });
    const cust = await seedUserAndLogin({
      phone: '01010000041',
      email: 'cust-cancel@fleet.test',
      fullName: 'عميل إلغاء',
      primaryRole: 'CUSTOMER',
    });

    // 1. >= 24h before departure (48h) -> 0% fee
    const trip48h = seedFixedRouteAndTrip({
      capacity: 4,
      seatPrice: '200.00',
      departureOffsetMs: 48 * 3_600_000,
    });
    const bk1 = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${cust.token}`)
      .set('Idempotency-Key', 'cancel-tier-48h')
      .send({ tripId: trip48h.tripId, bookingType: 'SEAT', seatCount: 1, paymentMethod: 'CASH' });
    expect(bk1.status).toBe(201);
    // Mark as PAID to verify full refund calculation
    prismaMock.bookings.find((b) => b.id === bk1.body.id)!.paymentStatus = 'PAID';

    const cancel48h = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${bk1.body.id}/cancel`)
      .set('Authorization', `Bearer ${cust.token}`)
      .send({ reason: 'تغيير الموعد' });
    expect(cancel48h.status).toBe(200);
    expect(cancel48h.body.booking.status).toBe('CANCELLED');
    expect(cancel48h.body.cancellation).toMatchObject({
      penaltyPercent: 0,
      penaltyEgp: '0.00',
      refundEligibleEgp: '200.00',
    });
    expect(prismaMock.trips.find((t) => t.id === trip48h.tripId)?.bookedSeatsCount).toBe(0);
    expect(prismaMock.bookingSeats.filter((s) => s.bookingId === bk1.body.id && s.isActive)).toHaveLength(0);

    // 2. 2h..24h before departure (10h) -> 25% fee
    const trip10h = seedFixedRouteAndTrip({
      capacity: 4,
      seatPrice: '100.00',
      departureOffsetMs: 10 * 3_600_000,
    });
    const bk2 = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${cust.token}`)
      .set('Idempotency-Key', 'cancel-tier-10h')
      .send({ tripId: trip10h.tripId, bookingType: 'SEAT', seatCount: 2, paymentMethod: 'ONLINE' });
    expect(bk2.status).toBe(201);
    prismaMock.bookings.find((b) => b.id === bk2.body.id)!.paymentStatus = 'PAID';

    const cancel10h = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${bk2.body.id}/cancel`)
      .set('Authorization', `Bearer ${cust.token}`)
      .send({});
    expect(cancel10h.status).toBe(200);
    expect(cancel10h.body.cancellation).toMatchObject({
      penaltyPercent: 25,
      penaltyEgp: '50.00',
      refundEligibleEgp: '150.00',
    });
    expect(prismaMock.trips.find((t) => t.id === trip10h.tripId)?.bookedSeatsCount).toBe(0);

    // Lowest seat numbers [1, 2] become available again for next booking
    const rebookRes = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${cust.token}`)
      .set('Idempotency-Key', 'rebook-after-cancel')
      .send({ tripId: trip10h.tripId, bookingType: 'SEAT', seatCount: 1, paymentMethod: 'CASH' });
    expect(rebookRes.status).toBe(201);
    expect(rebookRes.body.seatNumbers).toEqual([1]);

    // 3. < 2h before departure (1h) on FULL_VEHICLE -> 50% fee + UNPAID yields 0.00 refundEligibleEgp + releases BookingVehicle
    const trip1h = seedFixedRouteAndTrip({
      capacity: 4,
      fullVehiclePrice: '400.00',
      departureOffsetMs: 1 * 3_600_000,
    });
    const bk3 = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${cust.token}`)
      .set('Idempotency-Key', 'cancel-tier-1h')
      .send({ tripId: trip1h.tripId, bookingType: 'FULL_VEHICLE', paymentMethod: 'CASH' });
    expect(bk3.status).toBe(201);

    const cancel1h = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${bk3.body.id}/cancel`)
      .set('Authorization', `Bearer ${cust.token}`)
      .send({});
    expect(cancel1h.status).toBe(200);
    expect(cancel1h.body.cancellation).toMatchObject({
      penaltyPercent: 50,
      penaltyEgp: '200.00',
      refundEligibleEgp: '0.00',
    });
    expect(prismaMock.bookingVehicles.filter((bv) => bv.tripId === trip1h.tripId && bv.isActive)).toHaveLength(0);
    expect(prismaMock.trips.find((t) => t.id === trip1h.tripId)?.bookedSeatsCount).toBe(0);

    // Now trip1h can accept SEAT bookings again!
    const afterFullCancelSeat = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${cust.token}`)
      .set('Idempotency-Key', 'seat-after-full-cancel')
      .send({ tripId: trip1h.tripId, bookingType: 'SEAT', seatCount: 1, paymentMethod: 'CASH' });
    expect(afterFullCancelSeat.status).toBe(201);

    // Double-cancel -> 409 INVALID_STATE_TRANSITION
    const doubleCancel = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${bk3.body.id}/cancel`)
      .set('Authorization', `Bearer ${cust.token}`)
      .send({});
    expect(doubleCancel.status).toBe(409);
    expect(doubleCancel.body.errorCode).toBe('INVALID_STATE_TRANSITION');

    // Admin cancel with waivePenalty=true on < 2h PAID booking -> 0% fee
    prismaMock.bookings.find((b) => b.id === afterFullCancelSeat.body.id)!.paymentStatus = 'PAID';
    const adminCancel = await request(app!.getHttpServer())
      .post(`/api/v1/admin/bookings/${afterFullCancelSeat.body.id}/cancel`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ reason: 'تعويض تشغيلي', waivePenalty: true });
    expect(adminCancel.status).toBe(200);
    expect(adminCancel.body.cancellation).toMatchObject({
      penaltyPercent: 0,
      penaltyEgp: '0.00',
      refundEligibleEgp: '125.50',
    });

    // Custom SystemSetting 'booking.cancellation_policy' overrides default percentage tiers dynamically
    await prismaMock.systemSetting.upsert({
      where: { key: 'booking.cancellation_policy' },
      create: {
        key: 'booking.cancellation_policy',
        category: 'booking',
        value: {
          freeCancellationHours: 12,
          midTierMinHours: 1,
          midTierPenaltyPercent: 10,
          latePenaltyPercent: 80,
        },
      },
      update: {
        value: {
          freeCancellationHours: 12,
          midTierMinHours: 1,
          midTierPenaltyPercent: 10,
          latePenaltyPercent: 80,
        },
      },
    });
    const customPolicyRes = await pricingService.evaluateCancellationPolicy({
      totalAmount: '100.00',
      scheduledDepartureAt: new Date(Date.now() + 6 * 3_600_000),
      nowUtc: new Date(),
      paymentStatus: 'PAID',
    });
    expect(customPolicyRes).toMatchObject({
      penaltyPercent: 10,
      penaltyEgp: '10.00',
      refundEligibleEgp: '90.00',
    });
  });

  it('cascades Trip cancellation via TripsService to all active bookings, releases seats/vehicles, and emits post-commit BookingUpdated events', async () => {
    const admin = await seedUserAndLogin({
      phone: '01010000050',
      email: 'admin-cascade@fleet.test',
      fullName: 'مدير التشغيل',
      primaryRole: 'ADMIN',
    });
    const driver = await seedUserAndLogin({
      phone: '01010000051',
      email: 'driver-cascade@fleet.test',
      fullName: 'سائق الرحلة',
      primaryRole: 'DRIVER',
    });
    const cust1 = await seedUserAndLogin({
      phone: '01010000052',
      email: 'cust-c1@fleet.test',
      fullName: 'عميل 1',
      primaryRole: 'CUSTOMER',
    });
    const cust2 = await seedUserAndLogin({
      phone: '01010000053',
      email: 'cust-c2@fleet.test',
      fullName: 'عميل 2',
      primaryRole: 'CUSTOMER',
    });

    const { tripId } = seedFixedRouteAndTrip({
      capacity: 6,
      driverId: driver.driverId,
    });

    const b1Res = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${cust1.token}`)
      .set('Idempotency-Key', 'cascade-1')
      .send({ tripId, bookingType: 'SEAT', seatCount: 2, paymentMethod: 'CASH' });
    expect(b1Res.status).toBe(201);

    const b2Res = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${cust2.token}`)
      .set('Idempotency-Key', 'cascade-2')
      .send({ tripId, bookingType: 'SEAT', seatCount: 1, paymentMethod: 'ONLINE' });
    expect(b2Res.status).toBe(201);

    // Seed an already-EXPIRED booking on the same trip that must remain untouched
    const expiredId = randomUUID();
    prismaMock.bookings.push({
      id: expiredId,
      bookingCode: 'BK-EXPIRED-01',
      customerId: cust2.userId,
      tripId,
      tripRequestId: null,
      bookingType: 'SEAT',
      status: 'EXPIRED',
      paymentMethod: 'ONLINE',
      paymentStatus: 'UNPAID',
      seatCount: 1,
      unitPrice: new Prisma.Decimal('125.50'),
      totalAmount: new Prisma.Decimal('125.50'),
      currency: 'EGP',
      pickupStopId: null,
      dropoffStopId: null,
      pickupAddress: null,
      dropoffAddress: null,
      notes: null,
      holdExpiresAt: new Date(Date.now() - 60_000),
      confirmedAt: null,
      cancelledAt: null,
      cancelledByUserId: null,
      cancellationReason: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    publishBookingSpy.mockClear();

    const cancelTripRes = await request(app!.getHttpServer())
      .post(`/api/v1/admin/trips/${tripId}/status`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ status: 'CANCELLED', reason: 'عطل ميكانيكي بالمركبة' });

    expect(cancelTripRes.status).toBe(200);
    expect(cancelTripRes.body.status).toBe('CANCELLED');
    expect(cancelTripRes.body.bookedSeatsCount).toBe(0);

    const b1After = prismaMock.bookings.find((b) => b.id === b1Res.body.id)!;
    const b2After = prismaMock.bookings.find((b) => b.id === b2Res.body.id)!;
    const expAfter = prismaMock.bookings.find((b) => b.id === expiredId)!;
    expect(b1After.status).toBe('CANCELLED');
    expect(b1After.cancellationReason).toBe('عطل ميكانيكي بالمركبة');
    expect(b2After.status).toBe('CANCELLED');
    expect(expAfter.status).toBe('EXPIRED');

    expect(prismaMock.bookingSeats.filter((s) => s.tripId === tripId && s.isActive)).toHaveLength(0);
    expect(
      prismaMock.statusHistoryRows.some(
        (h) => h.bookingId === b1After.id && h.fromStatus === 'CONFIRMED' && h.toStatus === 'CANCELLED',
      ),
    ).toBe(true);
    expect(
      prismaMock.statusHistoryRows.some(
        (h) => h.bookingId === b2After.id && h.fromStatus === 'PENDING' && h.toStatus === 'CANCELLED',
      ),
    ).toBe(true);
    expect(publishBookingSpy).toHaveBeenCalledTimes(2);
    expect(publishBookingSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        bookingId: b1After.id,
        status: 'CANCELLED',
        driverId: driver.driverId,
        releasedSeats: 2,
      }),
    );
  });

  it('enforces PricingRule CRUD, flexible decimal piaster quoting, driver passenger manifest ownership, and RBAC 401/403 isolation', async () => {
    const admin = await seedUserAndLogin({
      phone: '01010000060',
      email: 'admin-rbac@fleet.test',
      fullName: 'مسؤول التسعير',
      primaryRole: 'ADMIN',
    });
    const driver1 = await seedUserAndLogin({
      phone: '01010000061',
      email: 'driver-r1@fleet.test',
      fullName: 'سائق 1',
      primaryRole: 'DRIVER',
    });
    const driver2 = await seedUserAndLogin({
      phone: '01010000062',
      email: 'driver-r2@fleet.test',
      fullName: 'سائق 2',
      primaryRole: 'DRIVER',
    });
    const cust1 = await seedUserAndLogin({
      phone: '01010000063',
      email: 'cust-r1@fleet.test',
      fullName: 'عميل 1',
      primaryRole: 'CUSTOMER',
    });
    const cust2 = await seedUserAndLogin({
      phone: '01010000064',
      email: 'cust-r2@fleet.test',
      fullName: 'عميل 2',
      primaryRole: 'CUSTOMER',
    });

    // Unauthenticated booking calls -> 401
    expect((await request(app!.getHttpServer()).get('/api/v1/bookings/me')).status).toBe(401);
    expect((await request(app!.getHttpServer()).get('/api/v1/admin/pricing-rules')).status).toBe(401);

    // Customer & Driver blocked from Admin pricing rules -> 403
    expect(
      (
        await request(app!.getHttpServer())
          .post('/api/v1/admin/pricing-rules')
          .set('Authorization', `Bearer ${cust1.token}`)
          .send({
            nameAr: 'قاعدة غير مصرحة',
            tripKind: 'FLEXIBLE_TRIP',
            baseFare: '25.00',
            perKmRate: '10.00',
            minimumFare: '60.00',
          })
      ).status,
    ).toBe(403);

    // Admin creates & updates PricingRule
    const createRuleRes = await request(app!.getHttpServer())
      .post('/api/v1/admin/pricing-rules')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        nameAr: 'تسعيرة مرنة ميني باص',
        nameEn: 'Flexible Minibus Rule',
        tripKind: 'FLEXIBLE_TRIP',
        vehicleType: 'MINIBUS',
        baseFare: '25.00',
        perKmRate: '10.00',
        minimumFare: '60.00',
        fullVehicleMultiplier: '3.5000',
        peakMultiplier: '1.20',
      });
    expect(createRuleRes.status).toBe(201);
    const ruleId = createRuleRes.body.id as string;

    // Flexible quote via PricingService & POST /api/v1/bookings/quote
    // 10km * 10.00 + 25.00 = 125.00 -> * peak 1.20 = 150.00/seat -> * fullVehicle 3.5 = 525.00
    const flexQuoteSeat = await pricingService.quoteFlexibleTrip({
      distanceMeters: 10_000,
      bookingType: 'SEAT',
      seatCount: 2,
      vehicleType: 'MINIBUS',
    });
    expect(flexQuoteSeat.unitPrice).toBe('150.00');
    expect(flexQuoteSeat.totalAmount).toBe('300.00');

    const flexQuoteFullHttp = await request(app!.getHttpServer())
      .post('/api/v1/bookings/quote')
      .send({
        tripKind: 'FLEXIBLE_TRIP',
        bookingType: 'FULL_VEHICLE',
        distanceMeters: 10_000,
        vehicleType: 'MINIBUS',
      });
    expect(flexQuoteFullHttp.status).toBe(200);
    expect(flexQuoteFullHttp.body.totalAmount).toBe('525.00');

    const patchRuleRes = await request(app!.getHttpServer())
      .patch(`/api/v1/admin/pricing-rules/${ruleId}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ isActive: false });
    expect(patchRuleRes.status).toBe(200);
    expect(patchRuleRes.body.isActive).toBe(false);
    expect(prismaMock.auditLogs.some((a) => a.action === 'PRICING_RULE_CREATED')).toBe(true);
    expect(prismaMock.auditLogs.some((a) => a.action === 'PRICING_RULE_UPDATED')).toBe(true);

    const listRulesRes = await request(app!.getHttpServer())
      .get('/api/v1/admin/pricing-rules?tripKind=FLEXIBLE_TRIP&isActive=false')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(listRulesRes.status).toBe(200);
    expect(listRulesRes.body.items).toHaveLength(1);
    expect(listRulesRes.body.items[0].id).toBe(ruleId);

    const getRuleRes = await request(app!.getHttpServer())
      .get(`/api/v1/admin/pricing-rules/${ruleId}`)
      .set('Authorization', `Bearer ${admin.token}`);
    expect(getRuleRes.status).toBe(200);
    expect(getRuleRes.body.id).toBe(ruleId);

    // Driver cannot create customer bookings -> 403
    const trip = seedFixedRouteAndTrip({ capacity: 4, driverId: driver1.driverId });
    const driverBookRes = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${driver1.token}`)
      .set('Idempotency-Key', 'drv-book-forbidden')
      .send({ tripId: trip.tripId, bookingType: 'SEAT', seatCount: 1, paymentMethod: 'CASH' });
    expect(driverBookRes.status).toBe(403);

    // Customer 1 creates booking
    const c1BookRes = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${cust1.token}`)
      .set('Idempotency-Key', 'own-check-1')
      .send({ tripId: trip.tripId, bookingType: 'SEAT', seatCount: 2, paymentMethod: 'CASH' });
    expect(c1BookRes.status).toBe(201);

    // Customer 1 reads own paginated bookings + single booking detail (no driver PII)
    const myBookingsRes = await request(app!.getHttpServer())
      .get('/api/v1/bookings/me?status=CONFIRMED&page=1&limit=10')
      .set('Authorization', `Bearer ${cust1.token}`);
    expect(myBookingsRes.status).toBe(200);
    expect(myBookingsRes.body.items).toHaveLength(1);
    expect(myBookingsRes.body.items[0].id).toBe(c1BookRes.body.id);

    const myBookingDetailRes = await request(app!.getHttpServer())
      .get(`/api/v1/bookings/${c1BookRes.body.id}`)
      .set('Authorization', `Bearer ${cust1.token}`);
    expect(myBookingDetailRes.status).toBe(200);
    expect(myBookingDetailRes.body.id).toBe(c1BookRes.body.id);
    expect(JSON.stringify(myBookingDetailRes.body)).not.toContain(driver1.driverId!);

    // Admin reads paginated bookings and single booking detail
    const adminListBookingsRes = await request(app!.getHttpServer())
      .get(`/api/v1/admin/bookings?tripId=${trip.tripId}&status=CONFIRMED`)
      .set('Authorization', `Bearer ${admin.token}`);
    expect(adminListBookingsRes.status).toBe(200);
    expect(adminListBookingsRes.body.items).toHaveLength(1);

    const adminDetailRes = await request(app!.getHttpServer())
      .get(`/api/v1/admin/bookings/${c1BookRes.body.id}`)
      .set('Authorization', `Bearer ${admin.token}`);
    expect(adminDetailRes.status).toBe(200);
    expect(adminDetailRes.body.customer.id).toBe(cust1.userId);

    // Customer 2 cannot read or cancel Customer 1's booking -> 403 AUTH_FORBIDDEN
    const crossRead = await request(app!.getHttpServer())
      .get(`/api/v1/bookings/${c1BookRes.body.id}`)
      .set('Authorization', `Bearer ${cust2.token}`);
    expect(crossRead.status).toBe(403);

    const crossCancel = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${c1BookRes.body.id}/cancel`)
      .set('Authorization', `Bearer ${cust2.token}`)
      .send({});
    expect(crossCancel.status).toBe(403);

    // Driver cannot cancel arbitrary customer booking -> 403
    const driverCancel = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${c1BookRes.body.id}/cancel`)
      .set('Authorization', `Bearer ${driver1.token}`)
      .send({});
    expect(driverCancel.status).toBe(403);

    // Assigned Driver 1 reads passenger manifest (without passwordHash/email)
    const manifestOk = await request(app!.getHttpServer())
      .get(`/api/v1/driver/trips/${trip.tripId}/bookings`)
      .set('Authorization', `Bearer ${driver1.token}`);
    expect(manifestOk.status).toBe(200);
    expect(manifestOk.body.items).toHaveLength(1);
    expect(manifestOk.body.items[0].passenger).toEqual({
      fullName: 'عميل 1',
      phone: '+201010000063',
    });
    expect(manifestOk.body.items[0].passenger.email).toBeUndefined();
    expect(JSON.stringify(manifestOk.body)).not.toContain('passwordHash');

    // Unassigned Driver 2 is denied -> 403 AUTH_FORBIDDEN
    const manifestForbidden = await request(app!.getHttpServer())
      .get(`/api/v1/driver/trips/${trip.tripId}/bookings`)
      .set('Authorization', `Bearer ${driver2.token}`);
    expect(manifestForbidden.status).toBe(403);
    expect(prismaMock.auditLogs.some((a) => a.action === 'AUTH_FORBIDDEN')).toBe(true);
  });

  it('blocks SUSPENDED and ARCHIVED operational drivers from listDriverTripBookings with 403 DRIVER_ACCOUNT_NOT_ACTIVE and AUTH_FORBIDDEN audit before reading passenger PII', async () => {
    const driver = await seedUserAndLogin({
      phone: '01010000071',
      email: 'driver-guard@fleet.test',
      fullName: 'سائق موقوف',
      primaryRole: 'DRIVER',
    });
    const customer = await seedUserAndLogin({
      phone: '01010000072',
      email: 'cust-guard@fleet.test',
      fullName: 'راكب محمي',
      primaryRole: 'CUSTOMER',
    });

    const { tripId } = seedFixedRouteAndTrip({
      capacity: 4,
      driverId: driver.driverId,
    });

    const createRes = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'drv-guard-bk-1')
      .send({ tripId, bookingType: 'SEAT', seatCount: 1, paymentMethod: 'CASH' });
    expect(createRes.status).toBe(201);

    const okRes = await request(app!.getHttpServer())
      .get(`/api/v1/driver/trips/${tripId}/bookings`)
      .set('Authorization', `Bearer ${driver.token}`);
    expect(okRes.status).toBe(200);
    expect(okRes.body.items).toHaveLength(1);

    const driverRow = prismaMock.drivers.find((d) => d.id === driver.driverId)!;

    // 1. Operational driver SUSPENDED while User.status remains ACTIVE -> 403 before passenger query
    driverRow.status = 'SUSPENDED';
    prismaMock.booking.findMany.mockClear();
    const auditCountBeforeSusp = prismaMock.auditLogs.length;

    const suspRes = await request(app!.getHttpServer())
      .get(`/api/v1/driver/trips/${tripId}/bookings`)
      .set('Authorization', `Bearer ${driver.token}`);
    expect(suspRes.status).toBe(403);
    expect(suspRes.body.errorCode).toBe('DRIVER_ACCOUNT_NOT_ACTIVE');
    expect(JSON.stringify(suspRes.body)).not.toContain('راكب محمي');
    expect(JSON.stringify(suspRes.body)).not.toContain('10000072');
    expect(prismaMock.booking.findMany).not.toHaveBeenCalled();

    const suspAudits = prismaMock.auditLogs.slice(auditCountBeforeSusp);
    expect(
      suspAudits.some(
        (a) =>
          a.action === 'AUTH_FORBIDDEN' &&
          (a.afterState as { reason?: string } | null)?.reason === 'DRIVER_ACCOUNT_NOT_ACTIVE',
      ),
    ).toBe(true);

    // 2. Operational driver ARCHIVED while User.status remains ACTIVE -> 403 before passenger query
    driverRow.status = 'ARCHIVED';
    prismaMock.booking.findMany.mockClear();
    const auditCountBeforeArch = prismaMock.auditLogs.length;

    const archRes = await request(app!.getHttpServer())
      .get(`/api/v1/driver/trips/${tripId}/passengers`)
      .set('Authorization', `Bearer ${driver.token}`);
    expect(archRes.status).toBe(403);
    expect(archRes.body.errorCode).toBe('DRIVER_ACCOUNT_NOT_ACTIVE');
    expect(JSON.stringify(archRes.body)).not.toContain('راكب محمي');
    expect(JSON.stringify(archRes.body)).not.toContain('10000072');
    expect(prismaMock.booking.findMany).not.toHaveBeenCalled();

    const archAudits = prismaMock.auditLogs.slice(auditCountBeforeArch);
    expect(
      archAudits.some(
        (a) =>
          a.action === 'AUTH_FORBIDDEN' &&
          (a.afterState as { reason?: string } | null)?.reason === 'DRIVER_ACCOUNT_NOT_ACTIVE',
      ),
    ).toBe(true);

    // 3. Driver status ACTIVE but archivedAt set -> 403 DRIVER_ACCOUNT_NOT_ACTIVE
    driverRow.status = 'ACTIVE';
    driverRow.archivedAt = new Date();
    prismaMock.booking.findMany.mockClear();

    const archivedAtRes = await request(app!.getHttpServer())
      .get(`/api/v1/driver/trips/${tripId}/bookings`)
      .set('Authorization', `Bearer ${driver.token}`);
    expect(archivedAtRes.status).toBe(403);
    expect(archivedAtRes.body.errorCode).toBe('DRIVER_ACCOUNT_NOT_ACTIVE');
    expect(prismaMock.booking.findMany).not.toHaveBeenCalled();

    // 4. Missing driver row -> 403 DRIVER_ACCOUNT_NOT_ACTIVE
    driverRow.archivedAt = null;
    prismaMock.driver.findUnique.mockResolvedValueOnce(null);
    prismaMock.booking.findMany.mockClear();

    const missingDrvRes = await request(app!.getHttpServer())
      .get(`/api/v1/driver/trips/${tripId}/bookings`)
      .set('Authorization', `Bearer ${driver.token}`);
    expect(missingDrvRes.status).toBe(403);
    expect(missingDrvRes.body.errorCode).toBe('DRIVER_ACCOUNT_NOT_ACTIVE');
    expect(prismaMock.booking.findMany).not.toHaveBeenCalled();
  });

  it('enforces trips -> bookings lock order during cancellation and retries cleanly if booking.tripId changes before lock acquisition', async () => {
    const admin = await seedUserAndLogin({
      phone: '01010000080',
      email: 'admin-lock@fleet.test',
      fullName: 'مدير القفل',
      primaryRole: 'ADMIN',
    });
    const customer = await seedUserAndLogin({
      phone: '01010000081',
      email: 'cust-lock@fleet.test',
      fullName: 'عميل القفل',
      primaryRole: 'CUSTOMER',
    });

    const { tripId } = seedFixedRouteAndTrip({ capacity: 4 });
    const bk1Res = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'lock-order-bk-1')
      .send({ tripId, bookingType: 'SEAT', seatCount: 1, paymentMethod: 'CASH' });
    expect(bk1Res.status).toBe(201);

    const locksBeforeCustCancel = prismaMock.rowLocks.length;
    const cancelRes = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${bk1Res.body.id}/cancel`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ reason: 'اختبار ترتيب الأقفال' });
    expect(cancelRes.status).toBe(200);
    expect(prismaMock.rowLocks.slice(locksBeforeCustCancel)).toEqual([
      { table: 'trips', id: tripId },
      { table: 'bookings', id: bk1Res.body.id },
    ]);

    // Create second booking and simulate pre-read tripId drift before tx lock acquisition
    const bk2Res = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'lock-order-bk-2')
      .send({ tripId, bookingType: 'SEAT', seatCount: 2, paymentMethod: 'CASH' });
    expect(bk2Res.status).toBe(201);

    // Also verify bookedSeatsCount floor stays >= 0
    prismaMock.trips.find((t) => t.id === tripId)!.bookedSeatsCount = 1;

    const staleTripId = randomUUID();
    prismaMock.booking.findUnique.mockResolvedValueOnce({
      id: bk2Res.body.id,
      tripId: staleTripId,
    });

    const locksBeforeRetry = prismaMock.rowLocks.length;
    const adminCancelRes = await request(app!.getHttpServer())
      .post(`/api/v1/admin/bookings/${bk2Res.body.id}/cancel`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ reason: 'إعادة المحاولة بعد تغير الرحلة', waivePenalty: false });
    expect(adminCancelRes.status).toBe(200);
    expect(adminCancelRes.body.booking.status).toBe('CANCELLED');
    expect(prismaMock.trips.find((t) => t.id === tripId)?.bookedSeatsCount).toBe(0);
    expect(prismaMock.rowLocks.slice(locksBeforeRetry)).toEqual([
      { table: 'trips', id: staleTripId },
      { table: 'bookings', id: bk2Res.body.id },
      { table: 'trips', id: tripId },
      { table: 'bookings', id: bk2Res.body.id },
    ]);
  });

  it('recovers cleanly from IdempotencyConcurrentInsertError on P2002 and expired-key overwrite races (count === 0)', async () => {
    const payload = { tripId: randomUUID(), bookingType: 'SEAT', seatCount: 1 };
    const matchingHash = computeCanonicalPayloadHash(payload);
    const otherHash = computeCanonicalPayloadHash({ ...payload, seatCount: 2 });
    const nowUtc = new Date('2026-12-08T12:00:00.000Z');
    const expiredAt = new Date('2026-12-08T11:00:00.000Z');
    const futureAt = new Date('2026-12-09T12:00:00.000Z');

    // 1. P2002 winner recovery -> returns winner response without running runInTx
    {
      const txFindUnique = vi.fn().mockResolvedValue(null);
      const txCreate = vi.fn().mockRejectedValue(makeUniqueError('user_id, endpoint, idempotency_key'));
      const outerFindUnique = vi.fn().mockResolvedValue({
        id: randomUUID(),
        requestHash: matchingHash,
        responseStatus: 201,
        responseBody: { id: 'winner-booking-1' },
        expiresAt: futureAt,
      });
      const svc = new IdempotencyService({
        $transaction: async <T>(fn: (tx: unknown) => Promise<T>) =>
          fn({ idempotencyRecord: { findUnique: txFindUnique, create: txCreate } }),
        idempotencyRecord: { findUnique: outerFindUnique },
      } as never);

      const runInTx = vi.fn();
      const res = await svc.execute<{ id: string }>({
        userId: randomUUID(),
        endpoint: 'POST /api/v1/bookings',
        idempotencyKey: 'race-p2002-recover',
        payload,
        nowUtc,
        runInTx,
      });
      expect(res).toEqual({
        statusCode: 201,
        body: { id: 'winner-booking-1' },
        replayed: true,
      });
      expect(runInTx).not.toHaveBeenCalled();
    }

    // 2. P2002 hash mismatch -> 409 IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD
    {
      const svc = new IdempotencyService({
        $transaction: async <T>(fn: (tx: unknown) => Promise<T>) =>
          fn({
            idempotencyRecord: {
              findUnique: vi.fn().mockResolvedValue(null),
              create: vi.fn().mockRejectedValue(makeUniqueError('user_id, endpoint, idempotency_key')),
            },
          }),
        idempotencyRecord: {
          findUnique: vi.fn().mockResolvedValue({
            id: randomUUID(),
            requestHash: otherHash,
            responseStatus: 201,
            responseBody: { id: 'winner-other-payload' },
            expiresAt: futureAt,
          }),
        },
      } as never);

      await expect(
        svc.execute({
          userId: randomUUID(),
          endpoint: 'POST /api/v1/bookings',
          idempotencyKey: 'race-p2002-mismatch',
          payload,
          nowUtc,
          runInTx: vi.fn(),
        }),
      ).rejects.toMatchObject({
        constructor: ConflictException,
        response: { errorCode: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD' },
      });
    }

    // 3. P2002 still in-progress (responseStatus: null or missing committed row) -> 409 IDEMPOTENCY_REQUEST_IN_PROGRESS
    for (const committedRow of [
      {
        id: randomUUID(),
        requestHash: matchingHash,
        responseStatus: null,
        responseBody: null,
        expiresAt: futureAt,
      },
      null,
    ]) {
      const svc = new IdempotencyService({
        $transaction: async <T>(fn: (tx: unknown) => Promise<T>) =>
          fn({
            idempotencyRecord: {
              findUnique: vi.fn().mockResolvedValue(null),
              create: vi.fn().mockRejectedValue(makeUniqueError('user_id, endpoint, idempotency_key')),
            },
          }),
        idempotencyRecord: {
          findUnique: vi.fn().mockResolvedValue(committedRow),
        },
      } as never);

      await expect(
        svc.execute({
          userId: randomUUID(),
          endpoint: 'POST /api/v1/bookings',
          idempotencyKey: 'race-p2002-in-progress',
          payload,
          nowUtc,
          runInTx: vi.fn(),
        }),
      ).rejects.toMatchObject({
        constructor: ConflictException,
        response: { errorCode: 'IDEMPOTENCY_REQUEST_IN_PROGRESS' },
      });
    }

    // 4. Expired-key overwrite race (updateMany count === 0) -> triggers IdempotencyConcurrentInsertError & recovers winner
    {
      const existingId = randomUUID();
      const txUpdateMany = vi.fn().mockResolvedValue({ count: 0 });
      const outerFindUnique = vi.fn().mockResolvedValue({
        id: existingId,
        requestHash: matchingHash,
        responseStatus: 201,
        responseBody: { id: 'expired-race-winner' },
        expiresAt: futureAt,
      });
      const svc = new IdempotencyService({
        $transaction: async <T>(fn: (tx: unknown) => Promise<T>) =>
          fn({
            idempotencyRecord: {
              findUnique: vi.fn().mockResolvedValue({
                id: existingId,
                requestHash: otherHash,
                responseStatus: 201,
                responseBody: { id: 'old-expired-booking' },
                expiresAt: expiredAt,
              }),
              updateMany: txUpdateMany,
            },
          }),
        idempotencyRecord: { findUnique: outerFindUnique },
      } as never);

      const runInTx = vi.fn();
      const res = await svc.execute<{ id: string }>({
        userId: randomUUID(),
        endpoint: 'POST /api/v1/bookings',
        idempotencyKey: 'race-expired-overwrite',
        payload,
        nowUtc,
        runInTx,
      });

      expect(txUpdateMany).toHaveBeenCalledWith({
        where: { id: existingId, expiresAt: { lte: nowUtc } },
        data: {
          requestHash: matchingHash,
          responseStatus: null,
          responseBody: Prisma.JsonNull,
          expiresAt: new Date(nowUtc.getTime() + 86_400 * 1000),
        },
      });
      expect(res).toEqual({
        statusCode: 201,
        body: { id: 'expired-race-winner' },
        replayed: true,
      });
      expect(runInTx).not.toHaveBeenCalled();
    }

    // 5. End-to-end non-racing expired IdempotencyRecord overwrite creates a fresh booking via updateMany
    const cust = await seedUserAndLogin({
      phone: '01010000085',
      email: 'cust-expired-idem@fleet.test',
      fullName: 'عميل منتهي الصلاحية',
      primaryRole: 'CUSTOMER',
    });
    const trip = seedFixedRouteAndTrip({ capacity: 4 });
    prismaMock.idempotencyRecords.push({
      id: randomUUID(),
      userId: cust.userId,
      endpoint: 'POST /api/v1/bookings',
      idempotencyKey: 'expired-reuse-key',
      requestHash: otherHash,
      responseStatus: 201,
      responseBody: { id: 'old-expired-id' },
      expiresAt: new Date(Date.now() - 60_000),
      createdAt: new Date(Date.now() - 120_000),
      updatedAt: new Date(Date.now() - 120_000),
    });

    const overwriteRes = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${cust.token}`)
      .set('Idempotency-Key', 'expired-reuse-key')
      .send({ tripId: trip.tripId, bookingType: 'SEAT', seatCount: 1, paymentMethod: 'CASH' });
    expect(overwriteRes.status).toBe(201);
    expect(overwriteRes.body.id).not.toBe('old-expired-id');
  });

  it('rejects non-bookable fixed trips in previewBookingQuote with 409 (FLEXIBLE_TRIP, CANCELLED/COMPLETED/IN_PROGRESS, departed, inactive/archived route)', async () => {
    const flexTrip = seedFixedRouteAndTrip({ tripKind: 'FLEXIBLE_TRIP' });
    const cancelledTrip = seedFixedRouteAndTrip({ status: 'CANCELLED' });
    const completedTrip = seedFixedRouteAndTrip({ status: 'COMPLETED' });
    const inProgressTrip = seedFixedRouteAndTrip({ status: 'IN_PROGRESS' });
    const departedTrip = seedFixedRouteAndTrip({ departureOffsetMs: -3_600_000 });
    const inactiveRouteTrip = seedFixedRouteAndTrip({ routeActive: false });
    const archivedRouteTrip = seedFixedRouteAndTrip({ routeArchivedAt: new Date() });

    const cases = [
      { tripId: flexTrip.tripId, errorCode: 'DIRECT_BOOKING_FIXED_ONLY' },
      { tripId: cancelledTrip.tripId, errorCode: 'TRIP_NOT_BOOKABLE' },
      { tripId: completedTrip.tripId, errorCode: 'TRIP_NOT_BOOKABLE' },
      { tripId: inProgressTrip.tripId, errorCode: 'TRIP_NOT_BOOKABLE' },
      { tripId: departedTrip.tripId, errorCode: 'TRIP_ALREADY_DEPARTED' },
      { tripId: inactiveRouteTrip.tripId, errorCode: 'ROUTE_INACTIVE' },
      { tripId: archivedRouteTrip.tripId, errorCode: 'ROUTE_INACTIVE' },
    ];

    for (const c of cases) {
      const res = await request(app!.getHttpServer())
        .post('/api/v1/bookings/quote')
        .send({
          tripId: c.tripId,
          bookingType: 'SEAT',
          seatCount: 1,
        });
      expect(res.status).toBe(409);
      expect(res.body.errorCode).toBe(c.errorCode);
    }
  });

  it('preserves historical allocated seatNumbers sorted ascending on CANCELLED and EXPIRED bookings in driver manifest queries', async () => {
    const driver = await seedUserAndLogin({
      phone: '01010000091',
      email: 'driver-manifest-hist@fleet.test',
      fullName: 'سائق كشف الملغاة',
      primaryRole: 'DRIVER',
    });
    const cust1 = await seedUserAndLogin({
      phone: '01010000092',
      email: 'cust-hist-1@fleet.test',
      fullName: 'عميل ملغى',
      primaryRole: 'CUSTOMER',
    });
    const cust2 = await seedUserAndLogin({
      phone: '01010000093',
      email: 'cust-hist-2@fleet.test',
      fullName: 'عميل نشط',
      primaryRole: 'CUSTOMER',
    });

    const { tripId } = seedFixedRouteAndTrip({
      capacity: 6,
      driverId: driver.driverId,
    });

    const cancelledBkRes = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${cust1.token}`)
      .set('Idempotency-Key', 'manifest-hist-bk-1')
      .send({ tripId, bookingType: 'SEAT', seatCount: 2, paymentMethod: 'CASH' });
    expect(cancelledBkRes.status).toBe(201);
    expect(cancelledBkRes.body.seatNumbers).toEqual([1, 2]);

    const activeBkRes = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${cust2.token}`)
      .set('Idempotency-Key', 'manifest-hist-bk-2')
      .send({ tripId, bookingType: 'SEAT', seatCount: 1, paymentMethod: 'CASH' });
    expect(activeBkRes.status).toBe(201);
    expect(activeBkRes.body.seatNumbers).toEqual([3]);

    // Cancel first booking -> BookingSeat rows become isActive=false
    const cancelRes = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${cancelledBkRes.body.id}/cancel`)
      .set('Authorization', `Bearer ${cust1.token}`)
      .send({ reason: 'إلغاء العميل' });
    expect(cancelRes.status).toBe(200);

    // Seed an EXPIRED booking with historical released seats in reverse order [6, 4]
    const expiredBookingId = randomUUID();
    prismaMock.bookings.push({
      id: expiredBookingId,
      bookingCode: 'SF-EXPHIST1',
      customerId: cust1.userId,
      tripId,
      tripRequestId: null,
      bookingType: 'SEAT',
      status: 'EXPIRED',
      paymentMethod: 'ONLINE',
      paymentStatus: 'UNPAID',
      seatCount: 2,
      unitPrice: new Prisma.Decimal('125.50'),
      totalAmount: new Prisma.Decimal('251.00'),
      currency: 'EGP',
      pickupStopId: null,
      dropoffStopId: null,
      pickupAddress: null,
      dropoffAddress: null,
      notes: null,
      holdExpiresAt: new Date(Date.now() - 60_000),
      confirmedAt: null,
      cancelledAt: null,
      cancelledByUserId: null,
      cancellationReason: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    prismaMock.bookingSeats.push(
      {
        id: randomUUID(),
        bookingId: expiredBookingId,
        tripId,
        seatNumber: 6,
        isActive: false,
        releasedAt: new Date(),
        createdAt: new Date(),
      },
      {
        id: randomUUID(),
        bookingId: expiredBookingId,
        tripId,
        seatNumber: 4,
        isActive: false,
        releasedAt: new Date(),
        createdAt: new Date(),
      },
    );

    // Default manifest only lists active bookings
    const defaultManifest = await request(app!.getHttpServer())
      .get(`/api/v1/driver/trips/${tripId}/bookings`)
      .set('Authorization', `Bearer ${driver.token}`);
    expect(defaultManifest.status).toBe(200);
    expect(defaultManifest.body.items).toHaveLength(1);
    expect(defaultManifest.body.items[0].bookingId).toBe(activeBkRes.body.id);
    expect(defaultManifest.body.items[0].seatNumbers).toEqual([3]);

    // Explicit ?status=CANCELLED preserves historical allocated seatNumbers sorted ascending
    const cancelledManifest = await request(app!.getHttpServer())
      .get(`/api/v1/driver/trips/${tripId}/bookings?status=CANCELLED`)
      .set('Authorization', `Bearer ${driver.token}`);
    expect(cancelledManifest.status).toBe(200);
    expect(cancelledManifest.body.items).toHaveLength(1);
    expect(cancelledManifest.body.items[0].bookingId).toBe(cancelledBkRes.body.id);
    expect(cancelledManifest.body.items[0].seatNumbers).toEqual([1, 2]);

    // Explicit ?status=EXPIRED preserves historical allocated seatNumbers sorted ascending
    const expiredManifest = await request(app!.getHttpServer())
      .get(`/api/v1/driver/trips/${tripId}/bookings?status=EXPIRED`)
      .set('Authorization', `Bearer ${driver.token}`);
    expect(expiredManifest.status).toBe(200);
    expect(expiredManifest.body.items).toHaveLength(1);
    expect(expiredManifest.body.items[0].bookingId).toBe(expiredBookingId);
    expect(expiredManifest.body.items[0].seatNumbers).toEqual([4, 6]);
  });
});
