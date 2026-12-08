import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { validateEnv } from '../src/config/env';
import { PasswordService } from '../src/modules/auth/password.service';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_CATALOG,
  SYSTEM_ROLE_DEFINITIONS,
} from '../src/modules/rbac/rbac.constants';
import { RedisService } from '../src/modules/redis/redis.service';
import { RoutesService } from '../src/modules/routes/routes.service';
import { TripGeneratorService } from '../src/modules/trips/trip-generator.service';
import { TripsService } from '../src/modules/trips/trips.service';

interface MockPoint {
  lng: number;
  lat: number;
}

interface MockLineString {
  type: 'LineString';
  coordinates: Array<[number, number]>;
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
  originPoint: MockPoint;
  destinationNameAr: string;
  destinationLat: number;
  destinationLng: number;
  destinationPoint: MockPoint;
  routeGeometry: MockLineString | null;
  encodedPolyline: string | null;
  estimatedDistanceMeters: number | null;
  estimatedDurationMinutes: number | null;
  seatPrice: Prisma.Decimal;
  fullVehiclePrice: Prisma.Decimal;
  defaultSeatCapacity: number;
  scheduleDays: number[];
  departureTimes: string[];
  defaultVehicleId: string | null;
  defaultDriverId: string | null;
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
  point: MockPoint;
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

interface MockBookingRow {
  id: string;
  bookingCode: string;
  customerId: string;
  tripId: string;
  pickupStopId: string | null;
  dropoffStopId: string | null;
  status: string;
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

function createInMemoryRoutesTripsPrisma() {
  const users: MockUserRow[] = [];
  const drivers: MockDriverRow[] = [];
  const vehicles: MockVehicleRow[] = [];
  const routes: MockRouteRow[] = [];
  const routeStops: MockRouteStopRow[] = [];
  const trips: MockTripRow[] = [];
  const bookings: MockBookingRow[] = [];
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

  function hydrateRoute(
    route: MockRouteRow,
    include?: Record<string, unknown>,
    select?: Record<string, unknown>,
  ): Record<string, unknown> {
    const out: Record<string, unknown> = { ...route };
    delete out.originPoint;
    delete out.destinationPoint;
    delete out.routeGeometry;

    const stopsCfg = include?.stops ?? select?.stops;
    if (stopsCfg) {
      const sCfg =
        typeof stopsCfg === 'object' ? (stopsCfg as { select?: Record<string, unknown> }) : undefined;
      const orderedStops = routeStops
        .filter((s) => s.routeId === route.id)
        .sort((a, b) => a.stopOrder - b.stopOrder)
        .map((s) => {
          const cleanStop = { ...s } as Record<string, unknown>;
          delete cleanStop.point;
          return sCfg?.select ? applySelect(cleanStop, sCfg.select) : cleanStop;
        });
      out.stops = orderedStops;
    }

    const vehCfg = include?.defaultVehicle ?? select?.defaultVehicle;
    if (vehCfg) {
      const v = route.defaultVehicleId
        ? vehicles.find((item) => item.id === route.defaultVehicleId) ?? null
        : null;
      const cfg =
        typeof vehCfg === 'object' ? (vehCfg as { select?: Record<string, unknown> }) : undefined;
      out.defaultVehicle = v ? (cfg?.select ? applySelect({ ...v }, cfg.select) : { ...v }) : null;
    }

    const drvCfg = include?.defaultDriver ?? select?.defaultDriver;
    if (drvCfg) {
      const d = route.defaultDriverId
        ? drivers.find((item) => item.id === route.defaultDriverId) ?? null
        : null;
      const cfg =
        typeof drvCfg === 'object'
          ? (drvCfg as { select?: Record<string, unknown>; include?: Record<string, unknown> })
          : undefined;
      out.defaultDriver = d ? hydrateDriver(d, cfg?.include, cfg?.select) : null;
    }

    if (!select) return out;
    const picked = applySelect(out, select);
    if (select.stops && out.stops !== undefined) picked.stops = out.stops;
    if (select.defaultVehicle && out.defaultVehicle !== undefined) {
      picked.defaultVehicle = out.defaultVehicle;
    }
    if (select.defaultDriver && out.defaultDriver !== undefined) {
      picked.defaultDriver = out.defaultDriver;
    }
    return picked;
  }

  function hydrateTrip(
    trip: MockTripRow,
    include?: Record<string, unknown>,
    select?: Record<string, unknown>,
  ): Record<string, unknown> {
    const out: Record<string, unknown> = { ...trip };
    delete out.originPoint;
    delete out.destinationPoint;

    const routeCfg = include?.route ?? select?.route;
    if (routeCfg) {
      const r = trip.routeId ? routes.find((item) => item.id === trip.routeId) ?? null : null;
      const cfg =
        typeof routeCfg === 'object' ? (routeCfg as { select?: Record<string, unknown> }) : undefined;
      out.route = r ? hydrateRoute(r, undefined, cfg?.select) : null;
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

  function matchesRouteWhere(r: MockRouteRow, where?: Record<string, unknown>): boolean {
    if (!where) return true;
    if (where.id && r.id !== where.id) return false;
    if (where.code && r.code !== where.code) return false;
    if (typeof where.isActive === 'boolean' && r.isActive !== where.isActive) return false;
    if (where.archivedAt === null && r.archivedAt !== null) return false;
    if (Array.isArray(where.OR)) {
      const matched = where.OR.some((clause: Record<string, unknown>) => {
        for (const [field, cond] of Object.entries(clause)) {
          if (cond && typeof cond === 'object' && 'contains' in cond) {
            const needle = String((cond as { contains: string }).contains).toLowerCase();
            const val = String((r as unknown as Record<string, unknown>)[field] ?? '').toLowerCase();
            if (val.includes(needle)) return true;
          }
        }
        return false;
      });
      if (!matched) return false;
    }
    return true;
  }

  function matchesTripWhere(t: MockTripRow, where?: Record<string, unknown>): boolean {
    if (!where) return true;
    if (where.id) {
      if (typeof where.id === 'string' && t.id !== where.id) return false;
      if (typeof where.id === 'object' && where.id !== null && 'in' in where.id) {
        const ids = (where.id as { in: string[] }).in;
        if (!ids.includes(t.id)) return false;
      }
    }
    if (where.status) {
      if (typeof where.status === 'string' && t.status !== where.status) return false;
      if (typeof where.status === 'object' && where.status !== null && 'in' in where.status) {
        const statuses = (where.status as { in: string[] }).in;
        if (!statuses.includes(t.status)) return false;
      }
    }
    if (where.tripKind && t.tripKind !== where.tripKind) return false;
    if (where.routeId && t.routeId !== where.routeId) return false;
    if (where.driverId && t.driverId !== where.driverId) return false;
    if (where.vehicleId && t.vehicleId !== where.vehicleId) return false;
    if (where.scheduledDepartureAt && typeof where.scheduledDepartureAt === 'object') {
      const range = where.scheduledDepartureAt as {
        gt?: Date;
        gte?: Date;
        lt?: Date;
        lte?: Date;
        in?: Date[];
      };
      const depMs = t.scheduledDepartureAt.getTime();
      if (range.gt && !(depMs > range.gt.getTime())) return false;
      if (range.gte && !(depMs >= range.gte.getTime())) return false;
      if (range.lt && !(depMs < range.lt.getTime())) return false;
      if (range.lte && !(depMs <= range.lte.getTime())) return false;
      if (range.in && !range.in.some((d) => d.getTime() === depMs)) return false;
    }
    return true;
  }

  function parseCsvInts(csv: string): number[] {
    if (!csv) return [];
    return csv.split(',').map((item) => Number(item));
  }

  function parseCsvStrings(csv: string): string[] {
    if (!csv) return [];
    return csv.split(',');
  }

  const handleRawQuery = async (
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<unknown> => {
    const sql = strings.join(' ? ');

    if (sql.includes('FOR UPDATE')) {
      const match = /FROM\s+"?(\w+)"?\s+WHERE/i.exec(sql);
      const table = match?.[1] ?? 'unknown';
      rowLocks.push({ table, id: String(values[0]) });
      return [];
    }

    if (sql.includes('INSERT INTO "routes"')) {
      const [
        code,
        nameAr,
        nameEn,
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
        encodedPolyline,
        estimatedDistanceMeters,
        estimatedDurationMinutes,
        seatPrice,
        fullVehiclePrice,
        defaultSeatCapacity,
        daysCsv,
        timesCsv,
        defaultVehicleId,
        defaultDriverId,
        isActive,
      ] = values;

      const codeStr = String(code);
      if (routes.some((r) => r.code === codeStr)) {
        throw makeUniqueError('code');
      }
      const now = new Date();
      const id = randomUUID();
      const created: MockRouteRow = {
        id,
        code: codeStr,
        nameAr: String(nameAr),
        nameEn: nameEn === null || nameEn === undefined ? null : String(nameEn),
        originNameAr: String(originNameAr),
        originLat: Number(originLat),
        originLng: Number(originLng),
        originPoint: { lng: Number(originLng), lat: Number(originLat) },
        destinationNameAr: String(destinationNameAr),
        destinationLat: Number(destinationLat),
        destinationLng: Number(destinationLng),
        destinationPoint: { lng: Number(destinationLng), lat: Number(destinationLat) },
        routeGeometry: null,
        encodedPolyline:
          encodedPolyline === null || encodedPolyline === undefined
            ? null
            : String(encodedPolyline),
        estimatedDistanceMeters:
          estimatedDistanceMeters === null || estimatedDistanceMeters === undefined
            ? null
            : Number(estimatedDistanceMeters),
        estimatedDurationMinutes:
          estimatedDurationMinutes === null || estimatedDurationMinutes === undefined
            ? null
            : Number(estimatedDurationMinutes),
        seatPrice: new Prisma.Decimal(String(seatPrice)),
        fullVehiclePrice: new Prisma.Decimal(String(fullVehiclePrice)),
        defaultSeatCapacity: Number(defaultSeatCapacity),
        scheduleDays: parseCsvInts(String(daysCsv ?? '')),
        departureTimes: parseCsvStrings(String(timesCsv ?? '')),
        defaultVehicleId: defaultVehicleId ? String(defaultVehicleId) : null,
        defaultDriverId: defaultDriverId ? String(defaultDriverId) : null,
        isActive: Boolean(isActive),
        archivedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      routes.push(created);
      return [{ id }];
    }

    if (sql.includes('INSERT INTO "route_stops"')) {
      const [
        routeId,
        stopOrder,
        nameAr,
        nameEn,
        latitude,
        longitude,
        _ptLng,
        _ptLat,
        estimatedOffsetMinutes,
        pickupAllowed,
        dropoffAllowed,
      ] = values;
      const rId = String(routeId);
      const order = Number(stopOrder);
      if (order <= 0) {
        throw new Error('CHECK constraint route_stops_order_pos_chk violated');
      }
      if (routeStops.some((s) => s.routeId === rId && s.stopOrder === order)) {
        throw makeUniqueError('route_stops_route_order_uniq');
      }
      const now = new Date();
      const id = randomUUID();
      routeStops.push({
        id,
        routeId: rId,
        stopOrder: order,
        nameAr: String(nameAr),
        nameEn: nameEn === null || nameEn === undefined ? null : String(nameEn),
        latitude: Number(latitude),
        longitude: Number(longitude),
        point: { lng: Number(longitude), lat: Number(latitude) },
        estimatedOffsetMinutes: Number(estimatedOffsetMinutes),
        pickupAllowed: Boolean(pickupAllowed),
        dropoffAllowed: Boolean(dropoffAllowed),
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
      const rId = routeId ? String(routeId) : null;
      const depDate =
        scheduledDepartureAt instanceof Date
          ? scheduledDepartureAt
          : new Date(String(scheduledDepartureAt));
      if (
        rId &&
        trips.some(
          (t) => t.routeId === rId && t.scheduledDepartureAt.getTime() === depDate.getTime(),
        )
      ) {
        throw makeUniqueError('trips_route_scheduled_departure_uniq');
      }
      const now = new Date();
      const id = randomUUID();
      trips.push({
        id,
        tripKind: String(tripKind) as MockTripRow['tripKind'],
        status: String(status) as MockTripRow['status'],
        routeId: rId,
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
        scheduledDepartureAt: depDate,
        scheduledArrivalAt: scheduledArrivalAt
          ? scheduledArrivalAt instanceof Date
            ? scheduledArrivalAt
            : new Date(String(scheduledArrivalAt))
          : null,
        actualDepartureAt: null,
        actualArrivalAt: null,
        totalSeatCapacity: Number(totalSeatCapacity),
        bookedSeatsCount: Number(bookedSeatsCount),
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

    if (sql.includes('FROM "trips" t') && sql.includes('INNER JOIN "routes" r')) {
      const [nowParam, seatsParam, routeIdParam, _routeCheck, dayStartParam, _d1, dayEndParam] =
        values;
      const nowDate = nowParam instanceof Date ? nowParam : new Date(String(nowParam));
      const minSeats = Number(seatsParam);
      const rIdFilter = routeIdParam ? String(routeIdParam) : null;
      const dayStart = dayStartParam
        ? dayStartParam instanceof Date
          ? dayStartParam
          : new Date(String(dayStartParam))
        : null;
      const dayEnd = dayEndParam
        ? dayEndParam instanceof Date
          ? dayEndParam
          : new Date(String(dayEndParam))
        : null;

      const bookableStatuses = new Set([
        'SCHEDULED',
        'ACCEPTING_REQUESTS',
        'DRIVER_ASSIGNED',
        'READY',
      ]);

      const matched = trips
        .filter((t) => {
          if (t.tripKind !== 'FIXED_ROUTE') return false;
          if (!bookableStatuses.has(t.status)) return false;
          if (!(t.scheduledDepartureAt.getTime() > nowDate.getTime())) return false;
          if (t.totalSeatCapacity - t.bookedSeatsCount < minSeats) return false;
          const r = t.routeId ? routes.find((rt) => rt.id === t.routeId) : null;
          if (!r || !r.isActive || r.archivedAt !== null) return false;
          if (rIdFilter && t.routeId !== rIdFilter) return false;
          if (dayStart && t.scheduledDepartureAt.getTime() < dayStart.getTime()) return false;
          if (dayEnd && t.scheduledDepartureAt.getTime() >= dayEnd.getTime()) return false;
          return true;
        })
        .sort((a, b) => {
          const diff = a.scheduledDepartureAt.getTime() - b.scheduledDepartureAt.getTime();
          if (diff !== 0) return diff;
          return a.id.localeCompare(b.id);
        });

      if (sql.includes('COUNT(*)')) {
        return [{ total: matched.length }];
      }
      const limitVal = Number(values[values.length - 2]);
      const offsetVal = Number(values[values.length - 1]);
      return matched.slice(offsetVal, offsetVal + limitVal).map((t) => ({ id: t.id }));
    }

    return [];
  };

  const handleExecuteRaw = async (
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<number> => {
    const sql = strings.join(' ? ');

    if (sql.includes('UPDATE "routes"') && sql.includes('"origin_point"')) {
      const [lat, lng, _ptLng, _ptLat, routeId] = values;
      const r = routes.find((item) => item.id === String(routeId));
      if (!r) return 0;
      r.originLat = Number(lat);
      r.originLng = Number(lng);
      r.originPoint = { lng: Number(lng), lat: Number(lat) };
      r.updatedAt = new Date();
      return 1;
    }

    if (sql.includes('UPDATE "routes"') && sql.includes('"destination_point"')) {
      const [lat, lng, _ptLng, _ptLat, routeId] = values;
      const r = routes.find((item) => item.id === String(routeId));
      if (!r) return 0;
      r.destinationLat = Number(lat);
      r.destinationLng = Number(lng);
      r.destinationPoint = { lng: Number(lng), lat: Number(lat) };
      r.updatedAt = new Date();
      return 1;
    }

    if (sql.includes('UPDATE "routes"') && sql.includes('"route_geometry"')) {
      const routeId = String(values[values.length - 1]);
      const r = routes.find((item) => item.id === routeId);
      if (!r) return 0;
      const orderedStops = routeStops
        .filter((s) => s.routeId === routeId)
        .sort((a, b) => a.stopOrder - b.stopOrder);
      r.routeGeometry =
        orderedStops.length >= 2
          ? {
              type: 'LineString',
              coordinates: orderedStops.map((s) => [s.point.lng, s.point.lat]),
            }
          : null;
      r.updatedAt = new Date();
      return 1;
    }

    return 0;
  };

  const prismaCore = {
    users,
    drivers,
    vehicles,
    routes,
    routeStops,
    trips,
    bookings,
    sessions,
    roles,
    permissions,
    rolePermissions,
    auditLogs,
    rowLocks,
    $queryRaw: vi.fn().mockImplementation(handleRawQuery),
    $executeRaw: vi.fn().mockImplementation(handleExecuteRaw),
    ping: vi.fn().mockResolvedValue({
      dbOk: true,
      postgisOk: true,
      postgisVersion: '3.4 USE_GEOS=1',
      latencyMs: 1,
    }),
    user: {
      findUnique: vi.fn().mockImplementation(async ({ where, include, select }) => {
        const found = users.find((u) => {
          if (where.id) return u.id === where.id;
          if (where.phone) return u.phone === where.phone;
          if (where.email) return u.email?.toLowerCase() === String(where.email).toLowerCase();
          return false;
        });
        if (!found) return null;
        return hydrateUser(found, include, select);
      }),
      update: vi.fn().mockImplementation(async ({ where, data, include, select }) => {
        const idx = users.findIndex((u) => u.id === where.id);
        if (idx === -1) throw new Error('User not found');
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
        const found = drivers.find((d) => {
          if (where.id) return d.id === where.id;
          if (where.userId) return d.userId === where.userId;
          return false;
        });
        if (!found) return null;
        return hydrateDriver(found, include, select);
      }),
    },
    vehicle: {
      findUnique: vi.fn().mockImplementation(async ({ where, select }) => {
        const found = vehicles.find((v) => (where.id ? v.id === where.id : false));
        if (!found) return null;
        return select ? applySelect({ ...found }, select) : { ...found };
      }),
    },
    route: {
      findUnique: vi.fn().mockImplementation(async ({ where, include, select }) => {
        const found = routes.find((r) => {
          if (where.id) return r.id === where.id;
          if (where.code) return r.code === where.code;
          return false;
        });
        if (!found) return null;
        return hydrateRoute(found, include, select);
      }),
      findMany: vi.fn().mockImplementation(async ({ where, include, select, skip = 0, take = 50 } = {}) => {
        return [...routes]
          .filter((r) => matchesRouteWhere(r, where))
          .sort((a, b) => {
            const cmp = a.code.localeCompare(b.code);
            return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
          })
          .slice(skip, skip + take)
          .map((r) => hydrateRoute(r, include, select));
      }),
      count: vi.fn().mockImplementation(async ({ where } = {}) => {
        return routes.filter((r) => matchesRouteWhere(r, where)).length;
      }),
      update: vi.fn().mockImplementation(async ({ where, data, include, select }) => {
        const idx = routes.findIndex((r) => r.id === where.id);
        if (idx === -1) throw new Error('Route not found');
        if (data.code && routes.some((r) => r.id !== where.id && r.code === data.code)) {
          throw makeUniqueError('code');
        }
        const existing = routes[idx]!;
        const updated: MockRouteRow = {
          ...existing,
          ...data,
          seatPrice:
            data.seatPrice !== undefined
              ? new Prisma.Decimal(String(data.seatPrice))
              : existing.seatPrice,
          fullVehiclePrice:
            data.fullVehiclePrice !== undefined
              ? new Prisma.Decimal(String(data.fullVehiclePrice))
              : existing.fullVehiclePrice,
          updatedAt: new Date(),
        };
        routes[idx] = updated;
        return hydrateRoute(updated, include, select);
      }),
    },
    routeStop: {
      findMany: vi.fn().mockImplementation(async ({ where, select } = {}) => {
        const list = routeStops
          .filter((s) => (!where?.routeId ? true : s.routeId === where.routeId))
          .sort((a, b) => a.stopOrder - b.stopOrder);
        return list.map((s) => {
          const clean = { ...s } as Record<string, unknown>;
          delete clean.point;
          return select ? applySelect(clean, select) : clean;
        });
      }),
      deleteMany: vi.fn().mockImplementation(async ({ where } = {}) => {
        let count = 0;
        for (let i = routeStops.length - 1; i >= 0; i -= 1) {
          if (!where?.routeId || routeStops[i]!.routeId === where.routeId) {
            routeStops.splice(i, 1);
            count += 1;
          }
        }
        return { count };
      }),
    },
    trip: {
      findUnique: vi.fn().mockImplementation(async ({ where, include, select }) => {
        const found = trips.find((t) => (where.id ? t.id === where.id : false));
        if (!found) return null;
        return hydrateTrip(found, include, select);
      }),
      findMany: vi.fn().mockImplementation(async ({ where, include, select, skip = 0, take } = {}) => {
        const filtered = trips
          .filter((t) => matchesTripWhere(t, where))
          .sort((a, b) => {
            const diff = a.scheduledDepartureAt.getTime() - b.scheduledDepartureAt.getTime();
            return diff !== 0 ? diff : a.id.localeCompare(b.id);
          });
        const sliced = typeof take === 'number' ? filtered.slice(skip, skip + take) : filtered;
        return sliced.map((t) => hydrateTrip(t, include, select));
      }),
      count: vi.fn().mockImplementation(async ({ where } = {}) => {
        return trips.filter((t) => matchesTripWhere(t, where)).length;
      }),
      update: vi.fn().mockImplementation(async ({ where, data, include, select }) => {
        const idx = trips.findIndex((t) => t.id === where.id);
        if (idx === -1) throw new Error('Trip not found');
        const existing = trips[idx]!;
        const updated: MockTripRow = {
          ...existing,
          ...data,
          seatPrice:
            data.seatPrice !== undefined
              ? new Prisma.Decimal(String(data.seatPrice))
              : existing.seatPrice,
          fullVehiclePrice:
            data.fullVehiclePrice !== undefined
              ? new Prisma.Decimal(String(data.fullVehiclePrice))
              : existing.fullVehiclePrice,
          updatedAt: new Date(),
        };
        trips[idx] = updated;
        return hydrateTrip(updated, include, select);
      }),
    },
    booking: {
      count: vi.fn().mockImplementation(async ({ where } = {}) => {
        return bookings.filter((b) => {
          if (!where) return true;
          if (Array.isArray(where.OR)) {
            return where.OR.some((clause: Record<string, unknown>) => {
              if (clause.pickupStopId && typeof clause.pickupStopId === 'object' && 'in' in clause.pickupStopId) {
                const ids = (clause.pickupStopId as { in: string[] }).in;
                if (b.pickupStopId && ids.includes(b.pickupStopId)) return true;
              }
              if (clause.dropoffStopId && typeof clause.dropoffStopId === 'object' && 'in' in clause.dropoffStopId) {
                const ids = (clause.dropoffStopId as { in: string[] }).in;
                if (b.dropoffStopId && ids.includes(b.dropoffStopId)) return true;
              }
              return false;
            });
          }
          return true;
        }).length;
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
    systemSetting: {
      findUnique: vi.fn().mockResolvedValue(null),
      upsert: vi.fn(),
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
      const routesSnap = routes.map((x) => ({
        ...x,
        scheduleDays: [...x.scheduleDays],
        departureTimes: [...x.departureTimes],
      }));
      const stopsSnap = routeStops.map((x) => ({ ...x }));
      const tripsSnap = trips.map((x) => ({ ...x }));
      const auditSnap = auditLogs.map((x) => ({ ...x }));
      try {
        return await fn(prismaApi);
      } catch (err) {
        routes.splice(0, routes.length, ...routesSnap);
        routeStops.splice(0, routeStops.length, ...stopsSnap);
        trips.splice(0, trips.length, ...tripsSnap);
        auditLogs.splice(0, auditLogs.length, ...auditSnap);
        throw err;
      }
    },
  };

  return prismaApi;
}

describe('RoutesModule & TripsModule (TDD)', () => {
  let app: INestApplication | undefined;
  let prismaMock: ReturnType<typeof createInMemoryRoutesTripsPrisma>;
  let passwordService: PasswordService;
  let tripGeneratorService: TripGeneratorService;
  let routesService: RoutesService;
  let tripsService: TripsService;

  beforeEach(async () => {
    prismaMock = createInMemoryRoutesTripsPrisma();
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

    routesService = moduleRef.get(RoutesService);
    tripsService = moduleRef.get(TripsService);
    tripGeneratorService = moduleRef.get(TripGeneratorService);
  });

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
  });

  async function seedUser(opts: {
    phone: string;
    email: string;
    password: string;
    fullName: string;
    primaryRole: 'CUSTOMER' | 'DRIVER' | 'ADMIN';
    status?: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
  }) {
    const id = randomUUID();
    const passwordHash = await passwordService.hashPassword(opts.password);
    prismaMock.users.push({
      id,
      email: opts.email,
      phone: opts.phone,
      passwordHash,
      fullName: opts.fullName,
      primaryRole: opts.primaryRole,
      status: opts.status ?? 'ACTIVE',
      preferredLocale: 'ar',
      emailVerifiedAt: null,
      phoneVerifiedAt: null,
      lastLoginAt: null,
      archivedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    return { id };
  }

  function seedDriver(opts: {
    userId: string;
    licenseNumber: string;
    status?: MockDriverRow['status'];
  }) {
    const id = randomUUID();
    prismaMock.drivers.push({
      id,
      userId: opts.userId,
      licenseNumber: opts.licenseNumber,
      licenseExpiryAt: new Date('2029-12-31T00:00:00.000Z'),
      nationalIdLast4: '1234',
      status: opts.status ?? 'ACTIVE',
      isAvailableForFlexible: true,
      notes: null,
      archivedAt: opts.status === 'ARCHIVED' ? new Date() : null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    return { id };
  }

  function seedVehicle(opts: {
    plateNumber: string;
    fleetCode: string;
    seatCapacity?: number;
    status?: MockVehicleRow['status'];
  }) {
    const id = randomUUID();
    prismaMock.vehicles.push({
      id,
      plateNumber: opts.plateNumber,
      fleetCode: opts.fleetCode,
      make: 'Toyota',
      model: 'HiAce',
      modelYear: 2025,
      color: 'White',
      vehicleType: 'VAN',
      seatCapacity: opts.seatCapacity ?? 14,
      status: opts.status ?? 'ACTIVE',
      lastLatitude: null,
      lastLongitude: null,
      lastSpeedKmh: null,
      lastHeadingDeg: null,
      lastGpsRecordedAt: null,
      lastGpsReceivedAt: null,
      locationFreshness: 'UNKNOWN',
      archivedAt: opts.status === 'ARCHIVED' ? new Date() : null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    return { id };
  }

  async function loginAs(identifier: string, password: string): Promise<string> {
    const res = await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier, password })
      .expect(200);
    return res.body.accessToken as string;
  }

  function validRoutePayload(overrides: Record<string, unknown> = {}) {
    return {
      code: 'CAI-ALX-01',
      nameAr: 'القاهرة - الإسكندرية',
      nameEn: 'Cairo - Alexandria',
      originNameAr: 'محطة رمسيس',
      originLat: 30.0626,
      originLng: 31.2469,
      destinationNameAr: 'محطة سيدي جابر',
      destinationLat: 31.2194,
      destinationLng: 29.9416,
      estimatedDistanceMeters: 220_000,
      estimatedDurationMinutes: 150,
      seatPrice: '150.00',
      fullVehiclePrice: '1800',
      defaultSeatCapacity: 14,
      scheduleDays: [0, 2, 4],
      departureTimes: ['08:00', '16:30'],
      stops: [
        {
          stopOrder: 1,
          nameAr: 'رمسيس',
          latitude: 30.0626,
          longitude: 31.2469,
          estimatedOffsetMinutes: 0,
        },
        {
          stopOrder: 2,
          nameAr: 'وادي النطرون',
          latitude: 30.3788,
          longitude: 30.3547,
          estimatedOffsetMinutes: 75,
        },
        {
          stopOrder: 3,
          nameAr: 'سيدي جابر',
          latitude: 31.2194,
          longitude: 29.9416,
          estimatedOffsetMinutes: 150,
        },
      ],
      ...overrides,
    };
  }

  it('rejects unauthenticated requests to admin/driver route & trip endpoints (401) and customer access (403)', async () => {
    const sampleId = randomUUID();
    expect(routesService).toBeDefined();
    expect(tripsService).toBeDefined();

    await request(app!.getHttpServer()).get('/api/v1/admin/routes').expect(401);
    await request(app!.getHttpServer()).post('/api/v1/admin/routes').send({}).expect(401);
    await request(app!.getHttpServer()).get(`/api/v1/admin/routes/${sampleId}`).expect(401);
    await request(app!.getHttpServer()).patch(`/api/v1/admin/routes/${sampleId}`).send({}).expect(401);
    await request(app!.getHttpServer()).put(`/api/v1/admin/routes/${sampleId}/stops`).send({}).expect(401);
    await request(app!.getHttpServer()).post(`/api/v1/admin/routes/${sampleId}/generate-trips`).send({}).expect(401);

    await request(app!.getHttpServer()).get('/api/v1/admin/trips').expect(401);
    await request(app!.getHttpServer()).get(`/api/v1/admin/trips/${sampleId}`).expect(401);
    await request(app!.getHttpServer()).patch(`/api/v1/admin/trips/${sampleId}`).send({}).expect(401);
    await request(app!.getHttpServer()).post(`/api/v1/admin/trips/${sampleId}/status`).send({}).expect(401);

    await request(app!.getHttpServer()).get('/api/v1/driver/trips').expect(401);
    await request(app!.getHttpServer()).get(`/api/v1/driver/trips/${sampleId}`).expect(401);
    await request(app!.getHttpServer()).post(`/api/v1/driver/trips/${sampleId}/status`).send({}).expect(401);

    await seedUser({
      phone: '+201000000101',
      email: 'cust.rt@smartfleet.eg',
      password: 'CustPass#2026',
      fullName: 'عميل',
      primaryRole: 'CUSTOMER',
    });
    const custToken = await loginAs('cust.rt@smartfleet.eg', 'CustPass#2026');

    await request(app!.getHttpServer())
      .get('/api/v1/admin/routes')
      .set('Authorization', `Bearer ${custToken}`)
      .expect(403);
    await request(app!.getHttpServer())
      .get('/api/v1/admin/trips')
      .set('Authorization', `Bearer ${custToken}`)
      .expect(403);
    await request(app!.getHttpServer())
      .get('/api/v1/driver/trips')
      .set('Authorization', `Bearer ${custToken}`)
      .expect(403);
  });

  it('validates route creation/update inputs, rejects duplicate code (409), invalid stops, and blocks stop replacement when referenced by Booking (409)', async () => {
    await seedUser({
      phone: '+201000000102',
      email: 'admin.rt@smartfleet.eg',
      password: 'AdminPass#2026',
      fullName: 'مدير العمليات',
      primaryRole: 'ADMIN',
    });
    const adminToken = await loginAs('admin.rt@smartfleet.eg', 'AdminPass#2026');

    const badPayloads = [
      validRoutePayload({ seatPrice: 'abc' }),
      validRoutePayload({ seatPrice: '12.345' }),
      validRoutePayload({ seatPrice: '-5.00' }),
      validRoutePayload({ seatPrice: 150 }), // raw float/number rejected
      validRoutePayload({ departureTimes: ['24:00'] }),
      validRoutePayload({ departureTimes: ['08:00', '08:00'] }),
      validRoutePayload({ scheduleDays: [0, 0] }),
      validRoutePayload({ scheduleDays: [7] }),
      validRoutePayload({ originLat: 95 }),
      validRoutePayload({ destinationLng: -185 }),
    ];

    for (const payload of badPayloads) {
      await request(app!.getHttpServer())
        .post('/api/v1/admin/routes')
        .set('Authorization', `Bearer ${adminToken}`)
        .send(payload)
        .expect(400);
    }

    // Invalid defaultVehicleId / archived vehicle / suspended driver -> 400
    const archivedVehicle = seedVehicle({
      plateNumber: 'س ب ج 901',
      fleetCode: 'V-ARCH-1',
      status: 'ARCHIVED',
    });
    const drvUser = await seedUser({
      phone: '+201000000103',
      email: 'drv.susp@smartfleet.eg',
      password: 'DriverPass#2026',
      fullName: 'سائق موقوف',
      primaryRole: 'DRIVER',
    });
    const suspendedDriver = seedDriver({
      userId: drvUser.id,
      licenseNumber: 'LIC-SUSP-1',
      status: 'SUSPENDED',
    });

    await request(app!.getHttpServer())
      .post('/api/v1/admin/routes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(validRoutePayload({ defaultVehicleId: archivedVehicle.id }))
      .expect(400);

    await request(app!.getHttpServer())
      .post('/api/v1/admin/routes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(validRoutePayload({ defaultDriverId: suspendedDriver.id }))
      .expect(400);

    // Valid route creation with 3 ordered stops -> computes LineString geometry & serializes decimal strings
    const createRes = await request(app!.getHttpServer())
      .post('/api/v1/admin/routes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(validRoutePayload())
      .expect(201);

    const routeId = createRes.body.id as string;
    expect(createRes.body.seatPrice).toBe('150.00');
    expect(createRes.body.fullVehiclePrice).toBe('1800.00');
    expect(createRes.body.stops).toHaveLength(3);
    expect(prismaMock.routes[0]?.routeGeometry).toEqual({
      type: 'LineString',
      coordinates: [
        [31.2469, 30.0626],
        [30.3547, 30.3788],
        [29.9416, 31.2194],
      ],
    });

    // Duplicate route code -> 409
    await request(app!.getHttpServer())
      .post('/api/v1/admin/routes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(validRoutePayload())
      .expect(409);

    // Empty / reason-only PATCH -> 400
    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/routes/${routeId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({})
      .expect(400);
    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/routes/${routeId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'audit only' })
      .expect(400);

    // Coordinate PATCH updates plain cols AND PostGIS point column
    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/routes/${routeId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ originLat: 30.07, originLng: 31.25 })
      .expect(200);
    expect(prismaMock.routes[0]?.originPoint).toEqual({ lat: 30.07, lng: 31.25 });

    // Invalid stop replacements (non-contiguous / duplicate / decreasing offset) -> 400
    await request(app!.getHttpServer())
      .put(`/api/v1/admin/routes/${routeId}/stops`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        stops: [
          { stopOrder: 1, nameAr: 'أ', latitude: 30.1, longitude: 31.2, estimatedOffsetMinutes: 0 },
          { stopOrder: 3, nameAr: 'ب', latitude: 30.2, longitude: 31.1, estimatedOffsetMinutes: 30 },
        ],
      })
      .expect(400);

    await request(app!.getHttpServer())
      .put(`/api/v1/admin/routes/${routeId}/stops`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        stops: [
          { stopOrder: 1, nameAr: 'أ', latitude: 30.1, longitude: 31.2, estimatedOffsetMinutes: 25 },
          { stopOrder: 2, nameAr: 'ب', latitude: 30.2, longitude: 31.1, estimatedOffsetMinutes: 10 },
        ],
      })
      .expect(400);

    // Replacing with < 2 stops sets routeGeometry to NULL
    const oneStopRes = await request(app!.getHttpServer())
      .put(`/api/v1/admin/routes/${routeId}/stops`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        stops: [
          {
            stopOrder: 1,
            nameAr: 'نقطة واحدة',
            latitude: 30.0626,
            longitude: 31.2469,
            estimatedOffsetMinutes: 0,
          },
        ],
      })
      .expect(200);
    expect(oneStopRes.body.stops).toHaveLength(1);
    expect(prismaMock.routes[0]?.routeGeometry).toBeNull();

    // Booking referencing an existing stop blocks stop replacement with 409
    const stopId = oneStopRes.body.stops[0].id as string;
    prismaMock.bookings.push({
      id: randomUUID(),
      bookingCode: 'BK-STOP-1',
      customerId: randomUUID(),
      tripId: randomUUID(),
      pickupStopId: stopId,
      dropoffStopId: null,
      status: 'CONFIRMED',
    });

    await request(app!.getHttpServer())
      .put(`/api/v1/admin/routes/${routeId}/stops`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        stops: [
          { stopOrder: 1, nameAr: 'بديل', latitude: 30.1, longitude: 31.1, estimatedOffsetMinutes: 0 },
        ],
      })
      .expect(409);

    expect(prismaMock.auditLogs.some((a) => a.action === 'ROUTE_CREATED')).toBe(true);
    expect(prismaMock.auditLogs.some((a) => a.action === 'ROUTE_STOPS_REPLACED')).toBe(true);
  });

  it('generates fixed trips with Cairo->UTC DST accuracy, capacity snapshot min(route, vehicle), idempotency, past-skip, and route price edit isolation', async () => {
    await seedUser({
      phone: '+201000000104',
      email: 'admin.gen@smartfleet.eg',
      password: 'AdminPass#2026',
      fullName: 'مدير الجدولة',
      primaryRole: 'ADMIN',
    });
    const drvUser = await seedUser({
      phone: '+201000000105',
      email: 'drv.gen@smartfleet.eg',
      password: 'DriverPass#2026',
      fullName: 'سائق افتراضي',
      primaryRole: 'DRIVER',
    });
    const driver = seedDriver({ userId: drvUser.id, licenseNumber: 'LIC-GEN-1' });
    const vehicle = seedVehicle({ plateNumber: 'ق هـ 111', fleetCode: 'V-GEN-1', seatCapacity: 11 });
    const adminToken = await loginAs('admin.gen@smartfleet.eg', 'AdminPass#2026');

    // Route runs daily across Egypt spring DST boundary (2026-04-23 EET +02:00 -> 2026-04-24 EEST +03:00)
    const createRes = await request(app!.getHttpServer())
      .post('/api/v1/admin/routes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(
        validRoutePayload({
          code: 'DST-TEST-01',
          defaultSeatCapacity: 15,
          defaultVehicleId: vehicle.id, // vehicle has 11 seats -> min(15, 11) = 11
          defaultDriverId: driver.id,
          scheduleDays: [4, 5], // Thu (4), Fri (5)
          departureTimes: ['09:00'],
          estimatedDurationMinutes: 120,
          seatPrice: '200.00',
        }),
      )
      .expect(201);
    const routeId = createRes.body.id as string;

    // Call service directly with deterministic clock before 2026-04-23 to test DST boundary
    const dstRun = await tripGeneratorService.generateTripsForRoute({
      routeId,
      fromDate: '2026-04-23',
      days: 2, // 2026-04-23 (Thu, EET UTC+2) and 2026-04-24 (Fri, EEST UTC+3)
      now: new Date('2026-04-22T00:00:00.000Z'),
    });

    expect(dstRun.created).toBe(2);
    expect(dstRun.skipped).toBe(0);
    expect(dstRun.tripIds).toHaveLength(2);

    const thuTrip = prismaMock.trips.find((t) => t.id === dstRun.tripIds[0]);
    const friTrip = prismaMock.trips.find((t) => t.id === dstRun.tripIds[1]);
    // 2026-04-23 09:00 Cairo (UTC+2) => 07:00Z; 2026-04-24 09:00 Cairo (UTC+3) => 06:00Z!
    expect(thuTrip?.scheduledDepartureAt.toISOString()).toBe('2026-04-23T07:00:00.000Z');
    expect(thuTrip?.scheduledArrivalAt?.toISOString()).toBe('2026-04-23T09:00:00.000Z');
    expect(friTrip?.scheduledDepartureAt.toISOString()).toBe('2026-04-24T06:00:00.000Z');
    expect(friTrip?.totalSeatCapacity).toBe(11);
    expect(friTrip?.seatPrice.toFixed(2)).toBe('200.00');
    expect(friTrip?.tripKind).toBe('FIXED_ROUTE');
    expect(friTrip?.status).toBe('SCHEDULED');

    // Idempotent re-run creates 0 duplicates
    const rerun = await tripGeneratorService.generateTripsForRoute({
      routeId,
      fromDate: '2026-04-23',
      days: 2,
      now: new Date('2026-04-22T00:00:00.000Z'),
    });
    expect(rerun).toEqual({ created: 0, skipped: 2, tripIds: [] });

    // Skips departures in the past (2026-04-23 08:00Z is past Thu 07:00Z, before Fri 06:00Z)
    const partialPastRun = await tripGeneratorService.generateTripsForRoute({
      routeId,
      fromDate: '2026-04-23',
      days: 2,
      now: new Date('2026-04-23T08:00:00.000Z'),
    });
    expect(partialPastRun.created).toBe(0);
    expect(partialPastRun.skipped).toBe(2);

    // Editing route price/capacity MUST NOT modify previously generated trips
    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/routes/${routeId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ seatPrice: '350.00', defaultSeatCapacity: 25 })
      .expect(200);
    expect(prismaMock.trips.find((t) => t.id === dstRun.tripIds[0])?.seatPrice.toFixed(2)).toBe('200.00');
    expect(prismaMock.trips.find((t) => t.id === dstRun.tripIds[0])?.totalSeatCapacity).toBe(11);

    // HTTP generate-trips endpoint rejects inactive/archived route with 409
    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/routes/${routeId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: false })
      .expect(200);

    await request(app!.getHttpServer())
      .post(`/api/v1/admin/routes/${routeId}/generate-trips`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ fromDate: '2027-01-01', days: 3 })
      .expect(409);

    // Re-activate and test future HTTP generation
    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/routes/${routeId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: true })
      .expect(200);

    const httpGenRes = await request(app!.getHttpServer())
      .post(`/api/v1/admin/routes/${routeId}/generate-trips`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ fromDate: '2028-01-06', days: 2 }) // 2028-01-06 Thu, 2028-01-07 Fri
      .expect(200);
    expect(httpGenRes.body.created).toBe(2);
    expect(httpGenRes.body.skipped).toBe(0);
    expect(httpGenRes.body.tripIds).toHaveLength(2);
  });

  it('enforces admin trip locks, capacity bounds, transition invariants, and assignment checks', async () => {
    await seedUser({
      phone: '+201000000106',
      email: 'admin.trips@smartfleet.eg',
      password: 'AdminPass#2026',
      fullName: 'مدير الرحلات',
      primaryRole: 'ADMIN',
    });
    const drvUser = await seedUser({
      phone: '+201000000107',
      email: 'drv.trips@smartfleet.eg',
      password: 'DriverPass#2026',
      fullName: 'سائق رحلات',
      primaryRole: 'DRIVER',
    });
    const driver = seedDriver({ userId: drvUser.id, licenseNumber: 'LIC-TRP-1' });
    const vehicle = seedVehicle({ plateNumber: 'أ ب 555', fleetCode: 'V-TRP-1', seatCapacity: 14 });
    const adminToken = await loginAs('admin.trips@smartfleet.eg', 'AdminPass#2026');

    const routeRes = await request(app!.getHttpServer())
      .post('/api/v1/admin/routes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(
        validRoutePayload({
          code: 'TRP-FLOW-1',
          scheduleDays: [0, 1, 2, 3, 4, 5, 6],
          departureTimes: ['10:00'],
        }),
      )
      .expect(201);

    const genRes = await request(app!.getHttpServer())
      .post(`/api/v1/admin/routes/${routeRes.body.id}/generate-trips`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ fromDate: '2028-02-01', days: 1 })
      .expect(200);
    const tripId = genRes.body.tripIds[0] as string;

    // Simulate 5 booked seats
    prismaMock.trips[0]!.bookedSeatsCount = 5;

    // Capacity below bookedSeatsCount -> 409
    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/trips/${tripId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ totalSeatCapacity: 4 })
      .expect(409);

    // READY without driver/vehicle -> 409
    await request(app!.getHttpServer())
      .post(`/api/v1/admin/trips/${tripId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'READY' })
      .expect(409);

    // Cancel without reason -> 400
    await request(app!.getHttpServer())
      .post(`/api/v1/admin/trips/${tripId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'CANCELLED' })
      .expect(400);

    // Invalid transition SCHEDULED -> COMPLETED -> 409
    await request(app!.getHttpServer())
      .post(`/api/v1/admin/trips/${tripId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'COMPLETED' })
      .expect(409);

    // Assign driver + vehicle and adjust price while SCHEDULED
    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/trips/${tripId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ vehicleId: vehicle.id, driverId: driver.id, seatPrice: '175.50' })
      .expect(200);
    expect(prismaMock.rowLocks.some((l) => l.table === 'trips' && l.id === tripId)).toBe(true);

    // Valid transition path: SCHEDULED -> DRIVER_ASSIGNED -> READY -> IN_PROGRESS -> COMPLETED
    await request(app!.getHttpServer())
      .post(`/api/v1/admin/trips/${tripId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'DRIVER_ASSIGNED' })
      .expect(200);

    // Price/capacity edit in DRIVER_ASSIGNED -> 409
    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/trips/${tripId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ seatPrice: '190.00' })
      .expect(409);

    await request(app!.getHttpServer())
      .post(`/api/v1/admin/trips/${tripId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'READY' })
      .expect(200);

    const startRes = await request(app!.getHttpServer())
      .post(`/api/v1/admin/trips/${tripId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'IN_PROGRESS' })
      .expect(200);
    expect(startRes.body.actualDepartureAt).toBeTruthy();

    const completeRes = await request(app!.getHttpServer())
      .post(`/api/v1/admin/trips/${tripId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'COMPLETED' })
      .expect(200);
    expect(completeRes.body.actualArrivalAt).toBeTruthy();
    expect(prismaMock.auditLogs.some((a) => a.action === 'TRIP_STATUS_UPDATED')).toBe(true);
  });

  it('scopes driver trips strictly to own driverId, enforces DRIVER_ASSIGNED->READY->IN_PROGRESS->COMPLETED only, and blocks admin routes (403)', async () => {
    await seedUser({
      phone: '+201000000108',
      email: 'admin.drv@smartfleet.eg',
      password: 'AdminPass#2026',
      fullName: 'مدير',
      primaryRole: 'ADMIN',
    });
    const drvUserA = await seedUser({
      phone: '+201000000109',
      email: 'driver.a@smartfleet.eg',
      password: 'DriverPass#2026',
      fullName: 'سائق أ',
      primaryRole: 'DRIVER',
    });
    const drvUserB = await seedUser({
      phone: '+201000000110',
      email: 'driver.b@smartfleet.eg',
      password: 'DriverPass#2026',
      fullName: 'سائق ب',
      primaryRole: 'DRIVER',
    });
    const driverA = seedDriver({ userId: drvUserA.id, licenseNumber: 'LIC-DRV-A' });
    const driverB = seedDriver({ userId: drvUserB.id, licenseNumber: 'LIC-DRV-B' });
    const vehicle = seedVehicle({ plateNumber: 'ج د 777', fleetCode: 'V-DRV-1', seatCapacity: 14 });

    const adminToken = await loginAs('admin.drv@smartfleet.eg', 'AdminPass#2026');
    const driverAToken = await loginAs('driver.a@smartfleet.eg', 'DriverPass#2026');
    const driverBToken = await loginAs('driver.b@smartfleet.eg', 'DriverPass#2026');

    // Driver gets 403 on admin routes & admin trips
    await request(app!.getHttpServer())
      .get('/api/v1/admin/routes')
      .set('Authorization', `Bearer ${driverAToken}`)
      .expect(403);
    await request(app!.getHttpServer())
      .get('/api/v1/admin/trips')
      .set('Authorization', `Bearer ${driverAToken}`)
      .expect(403);

    const routeRes = await request(app!.getHttpServer())
      .post('/api/v1/admin/routes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(
        validRoutePayload({
          code: 'DRV-OWN-1',
          scheduleDays: [0, 1, 2, 3, 4, 5, 6],
          departureTimes: ['09:00', '14:00'],
        }),
      )
      .expect(201);

    const genRes = await request(app!.getHttpServer())
      .post(`/api/v1/admin/routes/${routeRes.body.id}/generate-trips`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ fromDate: '2028-03-01', days: 1 })
      .expect(200);
    const [tripAId, tripBId] = genRes.body.tripIds as [string, string];

    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/trips/${tripAId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ driverId: driverA.id, vehicleId: vehicle.id })
      .expect(200);
    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/trips/${tripBId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ driverId: driverB.id, vehicleId: vehicle.id })
      .expect(200);

    // Driver A cannot transition tripA while still SCHEDULED (409)
    await request(app!.getHttpServer())
      .post(`/api/v1/driver/trips/${tripAId}/status`)
      .set('Authorization', `Bearer ${driverAToken}`)
      .send({ status: 'READY' })
      .expect(409);

    // Admin advances tripA & tripB to DRIVER_ASSIGNED
    await request(app!.getHttpServer())
      .post(`/api/v1/admin/trips/${tripAId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'DRIVER_ASSIGNED' })
      .expect(200);
    await request(app!.getHttpServer())
      .post(`/api/v1/admin/trips/${tripBId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'DRIVER_ASSIGNED' })
      .expect(200);

    // Driver A sees only tripA
    const listARes = await request(app!.getHttpServer())
      .get('/api/v1/driver/trips')
      .set('Authorization', `Bearer ${driverAToken}`)
      .expect(200);
    expect(listARes.body.items).toHaveLength(1);
    expect(listARes.body.items[0].id).toBe(tripAId);

    // Driver A cannot read or transition Driver B's trip -> 403
    await request(app!.getHttpServer())
      .get(`/api/v1/driver/trips/${tripBId}`)
      .set('Authorization', `Bearer ${driverAToken}`)
      .expect(403);
    await request(app!.getHttpServer())
      .post(`/api/v1/driver/trips/${tripBId}/status`)
      .set('Authorization', `Bearer ${driverAToken}`)
      .send({ status: 'READY' })
      .expect(403);

    // Driver cannot cancel or pass extra fields (.strict() -> 400)
    await request(app!.getHttpServer())
      .post(`/api/v1/driver/trips/${tripAId}/status`)
      .set('Authorization', `Bearer ${driverAToken}`)
      .send({ status: 'CANCELLED', reason: 'no' })
      .expect(400);
    await request(app!.getHttpServer())
      .post(`/api/v1/driver/trips/${tripAId}/status`)
      .set('Authorization', `Bearer ${driverAToken}`)
      .send({ status: 'READY', seatPrice: '10.00' })
      .expect(400);

    // Driver A executes DRIVER_ASSIGNED -> READY -> IN_PROGRESS -> COMPLETED
    await request(app!.getHttpServer())
      .post(`/api/v1/driver/trips/${tripAId}/status`)
      .set('Authorization', `Bearer ${driverAToken}`)
      .send({ status: 'READY' })
      .expect(200);
    await request(app!.getHttpServer())
      .post(`/api/v1/driver/trips/${tripAId}/status`)
      .set('Authorization', `Bearer ${driverAToken}`)
      .send({ status: 'IN_PROGRESS' })
      .expect(200);
    await request(app!.getHttpServer())
      .post(`/api/v1/driver/trips/${tripAId}/status`)
      .set('Authorization', `Bearer ${driverAToken}`)
      .send({ status: 'COMPLETED' })
      .expect(200);

    // Driver B can read own trip
    await request(app!.getHttpServer())
      .get(`/api/v1/driver/trips/${tripBId}`)
      .set('Authorization', `Bearer ${driverBToken}`)
      .expect(200);
  });

  it('exposes public routes and bookable fixed trips excluding full, cancelled, past, and inactive-route trips without driver/vehicle PII', async () => {
    await seedUser({
      phone: '+201000000111',
      email: 'admin.pub@smartfleet.eg',
      password: 'AdminPass#2026',
      fullName: 'مدير',
      primaryRole: 'ADMIN',
    });
    const drvUser = await seedUser({
      phone: '+201000000112',
      email: 'drv.pub@smartfleet.eg',
      password: 'DriverPass#2026',
      fullName: 'سائق خاص',
      primaryRole: 'DRIVER',
    });
    const driver = seedDriver({ userId: drvUser.id, licenseNumber: 'LIC-PUB-1' });
    const vehicle = seedVehicle({ plateNumber: 'هـ و 999', fleetCode: 'V-PUB-1', seatCapacity: 10 });
    const adminToken = await loginAs('admin.pub@smartfleet.eg', 'AdminPass#2026');

    const activeRouteRes = await request(app!.getHttpServer())
      .post('/api/v1/admin/routes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(
        validRoutePayload({
          code: 'PUB-ACT-1',
          defaultSeatCapacity: 10,
          defaultDriverId: driver.id,
          defaultVehicleId: vehicle.id,
          scheduleDays: [0, 1, 2, 3, 4, 5, 6],
          departureTimes: ['08:00', '12:00', '16:00'],
        }),
      )
      .expect(201);

    const inactiveRouteRes = await request(app!.getHttpServer())
      .post('/api/v1/admin/routes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(
        validRoutePayload({
          code: 'PUB-INACT-1',
          isActive: true,
          scheduleDays: [0, 1, 2, 3, 4, 5, 6],
          departureTimes: ['10:00'],
        }),
      )
      .expect(201);

    await tripGeneratorService.generateTripsForRoute({
      routeId: activeRouteRes.body.id,
      fromDate: '2028-05-01',
      days: 1,
      now: new Date('2028-04-30T00:00:00.000Z'),
    });
    await tripGeneratorService.generateTripsForRoute({
      routeId: inactiveRouteRes.body.id,
      fromDate: '2028-05-01',
      days: 1,
      now: new Date('2028-04-30T00:00:00.000Z'),
    });

    // Deactivate second route -> excluded from public routes AND trips
    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/routes/${inactiveRouteRes.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: false })
      .expect(200);

    // Manipulate active route trips:
    // [0] 08:00 -> full (10/10 booked)
    // [1] 12:00 -> cancelled
    // [2] 16:00 -> 3 booked (7 available) -> ONLY eligible trip!
    const activeTrips = prismaMock.trips.filter((t) => t.routeId === activeRouteRes.body.id);
    activeTrips[0]!.bookedSeatsCount = 10;
    activeTrips[1]!.status = 'CANCELLED';
    activeTrips[2]!.bookedSeatsCount = 3;

    // Seed a past trip on active route
    prismaMock.trips.push({
      ...activeTrips[2]!,
      id: randomUUID(),
      scheduledDepartureAt: new Date('2020-01-01T10:00:00.000Z'),
    });

    const pubRoutesRes = await request(app!.getHttpServer()).get('/api/v1/routes').expect(200);
    expect(pubRoutesRes.body.items).toHaveLength(1);
    expect(pubRoutesRes.body.items[0].code).toBe('PUB-ACT-1');
    expect(pubRoutesRes.body.items[0].defaultDriverId).toBeUndefined();
    expect(pubRoutesRes.body.items[0].defaultVehicleId).toBeUndefined();

    await request(app!.getHttpServer())
      .get(`/api/v1/routes/${inactiveRouteRes.body.id}`)
      .expect(404);

    // Public trip search with seats=4 -> matches only activeTrips[2] (7 available)
    const pubTripsRes = await request(app!.getHttpServer())
      .get('/api/v1/trips')
      .query({ date: '2028-05-01', seats: 4 })
      .expect(200);

    expect(pubTripsRes.body.items).toHaveLength(1);
    const pubTrip = pubTripsRes.body.items[0];
    expect(pubTrip.id).toBe(activeTrips[2]!.id);
    expect(pubTrip.availableSeats).toBe(7);
    expect(pubTrip.seatPrice).toBe('150.00');
    expect(pubTrip.fullVehiclePrice).toBe('1800.00');
    expect(pubTrip.driverId).toBeUndefined();
    expect(pubTrip.vehicleId).toBeUndefined();
    expect(pubTrip.driver).toBeUndefined();
    expect(pubTrip.vehicle).toBeUndefined();

    // Searching seats=8 excludes the 7-available trip
    const tooManySeatsRes = await request(app!.getHttpServer())
      .get('/api/v1/trips')
      .query({ date: '2028-05-01', seats: 8 })
      .expect(200);
    expect(tooManySeatsRes.body.items).toHaveLength(0);

    // Public route detail returns active route without internal default IDs
    const pubDetailRes = await request(app!.getHttpServer())
      .get(`/api/v1/routes/${activeRouteRes.body.id}`)
      .expect(200);
    expect(pubDetailRes.body.code).toBe('PUB-ACT-1');
    expect(pubDetailRes.body.defaultDriverId).toBeUndefined();
    expect(pubDetailRes.body.defaultVehicleId).toBeUndefined();
  });

  it('supports admin route list/detail/archive, admin trip filters & cancel reason, fall DST transition, and P2002 generator race safety', async () => {
    await seedUser({
      phone: '+201000000113',
      email: 'admin.extra@smartfleet.eg',
      password: 'AdminPass#2026',
      fullName: 'مدير إضافي',
      primaryRole: 'ADMIN',
    });
    const drvUser = await seedUser({
      phone: '+201000000114',
      email: 'drv.extra@smartfleet.eg',
      password: 'DriverPass#2026',
      fullName: 'سائق موقوف',
      primaryRole: 'DRIVER',
    });
    const suspDriver = seedDriver({
      userId: drvUser.id,
      licenseNumber: 'LIC-EXT-1',
      status: 'SUSPENDED',
    });
    const maintVehicle = seedVehicle({
      plateNumber: 'ص ع 100',
      fleetCode: 'V-MAINT-1',
      status: 'MAINTENANCE',
    });
    const adminToken = await loginAs('admin.extra@smartfleet.eg', 'AdminPass#2026');

    // Fall DST boundary in Cairo: 2026-10-29 (Thu, UTC+3) -> 2026-10-30 (Fri, UTC+2)
    const routeRes = await request(app!.getHttpServer())
      .post('/api/v1/admin/routes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(
        validRoutePayload({
          code: 'FALL-DST-1',
          scheduleDays: [4, 5],
          departureTimes: ['10:00'],
        }),
      )
      .expect(201);
    const routeId = routeRes.body.id as string;

    const listAdminRoutesRes = await request(app!.getHttpServer())
      .get('/api/v1/admin/routes')
      .query({ search: 'FALL-DST', isActive: 'true' })
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(listAdminRoutesRes.body.items).toHaveLength(1);

    const routeDetailRes = await request(app!.getHttpServer())
      .get(`/api/v1/admin/routes/${routeId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(routeDetailRes.body.code).toBe('FALL-DST-1');

    const fallRun = await tripGeneratorService.generateTripsForRoute({
      routeId,
      fromDate: '2026-10-29',
      days: 2,
      now: new Date('2026-10-28T00:00:00.000Z'),
    });
    expect(fallRun.created).toBe(2);
    const thuTrip = prismaMock.trips.find((t) => t.id === fallRun.tripIds[0]);
    const friTrip = prismaMock.trips.find((t) => t.id === fallRun.tripIds[1]);
    // 2026-10-29 10:00 Cairo (EEST UTC+3) => 07:00Z; 2026-10-30 10:00 Cairo (EET UTC+2) => 08:00Z
    expect(thuTrip?.scheduledDepartureAt.toISOString()).toBe('2026-10-29T07:00:00.000Z');
    expect(friTrip?.scheduledDepartureAt.toISOString()).toBe('2026-10-30T08:00:00.000Z');

    // Simulate concurrent P2002 race on insertTrip
    const origQueryRaw = prismaMock.$queryRaw;
    const raceSpy = vi.fn().mockImplementation(async (strings: TemplateStringsArray, ...vals: unknown[]) => {
      if (strings.join(' ? ').includes('INSERT INTO "trips"')) {
        throw makeUniqueError('trips_route_scheduled_departure_uniq');
      }
      return origQueryRaw(strings, ...vals);
    });
    prismaMock.$queryRaw = raceSpy;
    const raceResult = await tripGeneratorService.generateTripsForRoute({
      routeId,
      fromDate: '2026-11-05',
      days: 1,
      now: new Date('2026-10-28T00:00:00.000Z'),
    });
    prismaMock.$queryRaw = origQueryRaw;
    expect(raceResult).toEqual({ created: 0, skipped: 1, tripIds: [] });

    // Admin trip filters + detail
    const adminTripsRes = await request(app!.getHttpServer())
      .get('/api/v1/admin/trips')
      .query({ routeId, status: 'SCHEDULED', from: '2026-10-29', to: '2026-10-29' })
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(adminTripsRes.body.items).toHaveLength(1);
    expect(adminTripsRes.body.items[0].id).toBe(thuTrip!.id);

    await request(app!.getHttpServer())
      .get(`/api/v1/admin/trips/${thuTrip!.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    // Reject assigning MAINTENANCE vehicle or SUSPENDED driver to trip -> 409
    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/trips/${thuTrip!.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ vehicleId: maintVehicle.id })
      .expect(409);
    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/trips/${thuTrip!.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ driverId: suspDriver.id })
      .expect(409);

    // Cancel trip with reason -> sets cancellationReason & logs TRIP_CANCELLED
    const cancelRes = await request(app!.getHttpServer())
      .post(`/api/v1/admin/trips/${thuTrip!.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'CANCELLED', reason: 'صيانة طارئة' })
      .expect(200);
    expect(cancelRes.body.status).toBe('CANCELLED');
    expect(cancelRes.body.cancellationReason).toBe('صيانة طارئة');
    expect(prismaMock.auditLogs.some((a) => a.action === 'TRIP_CANCELLED')).toBe(true);

    // Soft-archive route -> sets archivedAt & isActive=false without deleting trips
    const archiveRes = await request(app!.getHttpServer())
      .post(`/api/v1/admin/routes/${routeId}/archive`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'إغلاق الخط' })
      .expect(200);
    expect(archiveRes.body.isActive).toBe(false);
    expect(archiveRes.body.archivedAt).toBeTruthy();
    expect(prismaMock.trips.some((t) => t.routeId === routeId)).toBe(true);
    expect(prismaMock.auditLogs.some((a) => a.action === 'ROUTE_ARCHIVED')).toBe(true);
  });

  it('blocks suspended/archived/missing operational drivers on POST /driver/trips/:id/status even with active user session (403)', async () => {
    await seedUser({
      phone: '+201000000120',
      email: 'admin.drvguard@smartfleet.eg',
      password: 'AdminPass#2026',
      fullName: 'مدير',
      primaryRole: 'ADMIN',
    });
    const drvUser = await seedUser({
      phone: '+201000000121',
      email: 'drv.guard@smartfleet.eg',
      password: 'DriverPass#2026',
      fullName: 'سائق محجوب',
      primaryRole: 'DRIVER',
    });
    const driver = seedDriver({ userId: drvUser.id, licenseNumber: 'LIC-GUARD-1', status: 'ACTIVE' });
    const vehicle = seedVehicle({ plateNumber: 'ح م أ 121', fleetCode: 'V-GRD-1', seatCapacity: 14 });

    const adminToken = await loginAs('admin.drvguard@smartfleet.eg', 'AdminPass#2026');
    const driverToken = await loginAs('drv.guard@smartfleet.eg', 'DriverPass#2026');

    const routeRes = await request(app!.getHttpServer())
      .post('/api/v1/admin/routes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(
        validRoutePayload({
          code: 'DRV-GRD-1',
          scheduleDays: [0, 1, 2, 3, 4, 5, 6],
          departureTimes: ['11:00'],
        }),
      )
      .expect(201);

    const genRes = await request(app!.getHttpServer())
      .post(`/api/v1/admin/routes/${routeRes.body.id}/generate-trips`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ fromDate: '2028-06-01', days: 1 })
      .expect(200);
    const tripId = genRes.body.tripIds[0] as string;

    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/trips/${tripId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ driverId: driver.id, vehicleId: vehicle.id })
      .expect(200);
    await request(app!.getHttpServer())
      .post(`/api/v1/admin/trips/${tripId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'DRIVER_ASSIGNED' })
      .expect(200);

    // Operationally suspend Driver while User.status stays ACTIVE with valid JWT
    const driverRow = prismaMock.drivers.find((d) => d.id === driver.id)!;
    driverRow.status = 'SUSPENDED';

    const suspRes = await request(app!.getHttpServer())
      .post(`/api/v1/driver/trips/${tripId}/status`)
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ status: 'READY' })
      .expect(403);
    expect(suspRes.body.errorCode).toBe('DRIVER_ACCOUNT_NOT_ACTIVE');

    // Operationally archive Driver while User.status stays ACTIVE
    driverRow.status = 'ARCHIVED';
    const archRes = await request(app!.getHttpServer())
      .post(`/api/v1/driver/trips/${tripId}/status`)
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ status: 'READY' })
      .expect(403);
    expect(archRes.body.errorCode).toBe('DRIVER_ACCOUNT_NOT_ACTIVE');

    // Missing Driver row inside $transaction (TOCTOU race) fails closed with 403
    prismaMock.driver.findUnique.mockResolvedValueOnce(null);
    const missingInTxRes = await request(app!.getHttpServer())
      .post(`/api/v1/driver/trips/${tripId}/status`)
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ status: 'READY' })
      .expect(403);
    expect(missingInTxRes.body.errorCode).toBe('DRIVER_ACCOUNT_NOT_ACTIVE');

    // Missing Driver row at auth time yields 404 DRIVER_PROFILE_NOT_FOUND
    const drvIdx = prismaMock.drivers.findIndex((d) => d.id === driver.id);
    prismaMock.drivers.splice(drvIdx, 1);
    const missingProfileRes = await request(app!.getHttpServer())
      .post(`/api/v1/driver/trips/${tripId}/status`)
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ status: 'READY' })
      .expect(404);
    expect(missingProfileRes.body.errorCode).toBe('DRIVER_PROFILE_NOT_FOUND');
  });

  it('enforces vehicle seatCapacity >= totalSeatCapacity on PATCH /admin/trips/:id and allows synchronized decrease', async () => {
    await seedUser({
      phone: '+201000000122',
      email: 'admin.cap@smartfleet.eg',
      password: 'AdminPass#2026',
      fullName: 'مدير السعة',
      primaryRole: 'ADMIN',
    });
    const bigVehicle = seedVehicle({ plateNumber: 'س ع هـ 14', fleetCode: 'V-CAP-14', seatCapacity: 14 });
    const smallVehicle = seedVehicle({ plateNumber: 'س ع هـ 10', fleetCode: 'V-CAP-10', seatCapacity: 10 });
    const adminToken = await loginAs('admin.cap@smartfleet.eg', 'AdminPass#2026');

    const routeRes = await request(app!.getHttpServer())
      .post('/api/v1/admin/routes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(
        validRoutePayload({
          code: 'CAP-GUARD-1',
          defaultSeatCapacity: 14,
          scheduleDays: [0, 1, 2, 3, 4, 5, 6],
          departureTimes: ['12:00'],
        }),
      )
      .expect(201);

    const genRes = await request(app!.getHttpServer())
      .post(`/api/v1/admin/routes/${routeRes.body.id}/generate-trips`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ fromDate: '2028-06-02', days: 1 })
      .expect(200);
    const tripId = genRes.body.tripIds[0] as string;

    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/trips/${tripId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ vehicleId: bigVehicle.id })
      .expect(200);

    prismaMock.trips.find((t) => t.id === tripId)!.bookedSeatsCount = 5;

    // Swapping onto smaller vehicle (< totalSeatCapacity 14) without lowering totalSeatCapacity -> 409
    const swapSmallRes = await request(app!.getHttpServer())
      .patch(`/api/v1/admin/trips/${tripId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ vehicleId: smallVehicle.id })
      .expect(409);
    expect(swapSmallRes.body.errorCode).toBe('VEHICLE_CAPACITY_BELOW_TRIP_CAPACITY');

    // Increasing totalSeatCapacity above assigned bigVehicle.seatCapacity (14) -> 409
    const raiseCapRes = await request(app!.getHttpServer())
      .patch(`/api/v1/admin/trips/${tripId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ totalSeatCapacity: 16 })
      .expect(409);
    expect(raiseCapRes.body.errorCode).toBe('VEHICLE_CAPACITY_BELOW_TRIP_CAPACITY');

    // Synchronized { vehicleId, totalSeatCapacity } decrease while SCHEDULED & >= bookedSeatsCount -> 200
    const syncedRes = await request(app!.getHttpServer())
      .patch(`/api/v1/admin/trips/${tripId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ vehicleId: smallVehicle.id, totalSeatCapacity: 10 })
      .expect(200);
    expect(syncedRes.body.vehicleId).toBe(smallVehicle.id);
    expect(syncedRes.body.totalSeatCapacity).toBe(10);
  });

  it('omits MAINTENANCE/ARCHIVED defaultVehicle with full route capacity in generator and enforces active vehicle/driver in transitionAdminTripStatus', async () => {
    await seedUser({
      phone: '+201000000123',
      email: 'admin.elig@smartfleet.eg',
      password: 'AdminPass#2026',
      fullName: 'مدير الأهلية',
      primaryRole: 'ADMIN',
    });
    const drvUser = await seedUser({
      phone: '+201000000124',
      email: 'drv.elig@smartfleet.eg',
      password: 'DriverPass#2026',
      fullName: 'سائق مؤهل',
      primaryRole: 'DRIVER',
    });
    const driver = seedDriver({ userId: drvUser.id, licenseNumber: 'LIC-ELIG-1', status: 'ACTIVE' });
    const smallVehicle = seedVehicle({ plateNumber: 'أ هـ ل 8', fleetCode: 'V-ELIG-8', seatCapacity: 8 });
    const fullVehicle = seedVehicle({ plateNumber: 'أ هـ ل 14', fleetCode: 'V-ELIG-14', seatCapacity: 14 });
    const adminToken = await loginAs('admin.elig@smartfleet.eg', 'AdminPass#2026');

    const routeRes = await request(app!.getHttpServer())
      .post('/api/v1/admin/routes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(
        validRoutePayload({
          code: 'ELIG-GEN-1',
          defaultSeatCapacity: 14,
          defaultVehicleId: smallVehicle.id,
          defaultDriverId: driver.id,
          scheduleDays: [0, 1, 2, 3, 4, 5, 6],
          departureTimes: ['13:00'],
        }),
      )
      .expect(201);
    const routeId = routeRes.body.id as string;

    // Put defaultVehicle into MAINTENANCE before generating -> vehicleId: null & full defaultSeatCapacity (14)
    const smallVehRow = prismaMock.vehicles.find((v) => v.id === smallVehicle.id)!;
    smallVehRow.status = 'MAINTENANCE';

    const maintGen = await tripGeneratorService.generateTripsForRoute({
      routeId,
      fromDate: '2028-07-01',
      days: 1,
      now: new Date('2028-06-30T00:00:00.000Z'),
    });
    const maintTrip = prismaMock.trips.find((t) => t.id === maintGen.tripIds[0])!;
    expect(maintTrip.vehicleId).toBeNull();
    expect(maintTrip.totalSeatCapacity).toBe(14);

    // Put defaultVehicle into ARCHIVED before generating -> vehicleId: null & full defaultSeatCapacity (14)
    smallVehRow.status = 'ARCHIVED';
    const archGen = await tripGeneratorService.generateTripsForRoute({
      routeId,
      fromDate: '2028-07-02',
      days: 1,
      now: new Date('2028-06-30T00:00:00.000Z'),
    });
    const archTrip = prismaMock.trips.find((t) => t.id === archGen.tripIds[0])!;
    expect(archTrip.vehicleId).toBeNull();
    expect(archTrip.totalSeatCapacity).toBe(14);

    // Assign active fullVehicle to maintTrip, then put fullVehicle into MAINTENANCE -> transitionAdminTripStatus rejects with 409
    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/trips/${maintTrip.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ vehicleId: fullVehicle.id, driverId: driver.id })
      .expect(200);

    const fullVehRow = prismaMock.vehicles.find((v) => v.id === fullVehicle.id)!;
    fullVehRow.status = 'MAINTENANCE';
    await request(app!.getHttpServer())
      .post(`/api/v1/admin/trips/${maintTrip.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'DRIVER_ASSIGNED' })
      .expect(409);

    // Restore vehicle, transition to DRIVER_ASSIGNED, then suspend driver -> READY transition rejects with 409
    fullVehRow.status = 'ACTIVE';
    await request(app!.getHttpServer())
      .post(`/api/v1/admin/trips/${maintTrip.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'DRIVER_ASSIGNED' })
      .expect(200);

    const drvRow = prismaMock.drivers.find((d) => d.id === driver.id)!;
    drvRow.status = 'SUSPENDED';
    await request(app!.getHttpServer())
      .post(`/api/v1/admin/trips/${maintTrip.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'READY' })
      .expect(409);

    // Restore driver, shrink vehicle capacity below trip totalSeatCapacity -> READY transition rejects with 409
    drvRow.status = 'ACTIVE';
    fullVehRow.seatCapacity = 10;
    await request(app!.getHttpServer())
      .post(`/api/v1/admin/trips/${maintTrip.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'READY' })
      .expect(409);

    // Restore capacity to advance to READY, then shrink capacity -> IN_PROGRESS transition rejects with 409
    fullVehRow.seatCapacity = 14;
    await request(app!.getHttpServer())
      .post(`/api/v1/admin/trips/${maintTrip.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'READY' })
      .expect(200);

    fullVehRow.seatCapacity = 10;
    await request(app!.getHttpServer())
      .post(`/api/v1/admin/trips/${maintTrip.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'IN_PROGRESS' })
      .expect(409);
  });

  it('uses only parameterized Prisma tagged templates and never $executeRawUnsafe or $queryRawUnsafe', () => {
    const srcDirs = [
      path.resolve(__dirname, '../src/modules/routes'),
      path.resolve(__dirname, '../src/modules/trips'),
      path.resolve(__dirname, '../src/common/utils'),
    ];
    for (const dir of srcDirs) {
      for (const entry of fs.readdirSync(dir)) {
        if (!entry.endsWith('.ts')) continue;
        const content = fs.readFileSync(path.join(dir, entry), 'utf8');
        expect(content, `Unsafe raw SQL forbidden in ${entry}`).not.toContain('$executeRawUnsafe');
        expect(content, `Unsafe raw SQL forbidden in ${entry}`).not.toContain('$queryRawUnsafe');
      }
    }
  });
});
