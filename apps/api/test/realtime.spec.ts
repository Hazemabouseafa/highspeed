import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { type INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import {
  BookingStatus,
  BookingType,
  GpsSource,
  LocationFreshness,
  NotificationType,
  PaymentMethod,
  PaymentStatus,
  TripKind,
  TripRequestStatus,
  TripStatus,
} from '@smart-fleet/shared/enums';
import { io as createSocketClient, type Socket as ClientSocket } from 'socket.io-client';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module';
import { configureApp, configureWebSockets } from '../src/bootstrap';
import { validateEnv } from '../src/config/env';
import { JwtTokenService } from '../src/modules/auth/jwt.service';
import { PasswordService } from '../src/modules/auth/password.service';
import { GpsEventsService } from '../src/modules/gps/gps.events';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_CATALOG,
  PERMISSIONS,
  SYSTEM_ROLE_DEFINITIONS,
} from '../src/modules/rbac/rbac.constants';
import {
  ADMIN_FLEET_ROOM,
  REALTIME_CLIENT_EVENTS,
  REALTIME_SERVER_EVENTS,
  bookingRoom,
  customerRoom,
  driverRoom,
  tripRoom,
} from '../src/modules/realtime/realtime.types';
import { RealtimeBridgeService } from '../src/modules/realtime/realtime-bridge.service';
import { RealtimePublisherService } from '../src/modules/realtime/realtime-publisher.service';
import { workerGpsPositionUpdatedSchema } from '../src/modules/realtime/realtime.schemas';
import { RedisIoAdapter } from '../src/modules/realtime/redis-io.adapter';
import { RedisService } from '../src/modules/redis/redis.service';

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
  isManualDispatchEnabled?: boolean;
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
  destinationNameAr: string;
  destinationLat: number;
  destinationLng: number;
  scheduledDepartureAt: Date;
  scheduledArrivalAt: Date | null;
  actualDepartureAt: Date | null;
  actualArrivalAt: Date | null;
  totalSeatCapacity: number;
  bookedSeatsCount: number;
  seatPrice: string;
  fullVehiclePrice: string;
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
  unitPrice: string;
  totalAmount: string;
  currency: string;
  holdExpiresAt: Date | null;
  confirmedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface MockGpsDeviceRow {
  id: string;
  providerKey: string;
  externalDeviceId: string;
  imei: string | null;
  label: string | null;
  vehicleId: string | null;
  isActive: boolean;
  lastSeenAt: Date | null;
  lastFreshness: 'LIVE' | 'STALE' | 'OFFLINE' | 'UNKNOWN';
  metadata: unknown;
  createdAt: Date;
  updatedAt: Date;
}

interface MockGpsProviderOutageRow {
  id: string;
  providerKey: string;
  errorCode: string;
  circuitState: string;
  consecutiveFailures: number;
  message: string;
  startedAt: Date;
  resolvedAt: Date | null;
  createdAt: Date;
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

function createInMemoryRealtimePrisma() {
  const users: MockUserRow[] = [];
  const drivers: MockDriverRow[] = [];
  const vehicles: MockVehicleRow[] = [];
  const vehicleAssignments: MockVehicleAssignmentRow[] = [];
  const trips: MockTripRow[] = [];
  const bookings: MockBookingRow[] = [];
  const gpsDevices: MockGpsDeviceRow[] = [];
  const gpsProviderOutages: MockGpsProviderOutageRow[] = [];
  const systemSettings: Array<{
    id: string;
    key: string;
    value: unknown;
    category: string;
    description: string | null;
    updatedByUserId: string | null;
    createdAt: Date;
    updatedAt: Date;
  }> = [];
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
          : { id: drv.id, status: drv.status, archivedAt: drv.archivedAt }
        : null;
    }
    return select ? applySelect(out, select) : out;
  }

  function hydrateDriver(
    drv: MockDriverRow,
    include?: Record<string, unknown>,
    select?: Record<string, unknown>,
  ): Record<string, unknown> {
    const out: Record<string, unknown> = { ...drv };
    const userCfg = include?.user ?? select?.user;
    if (userCfg) {
      const u = users.find((item) => item.id === drv.userId) ?? null;
      const cfg =
        typeof userCfg === 'object' ? (userCfg as { select?: Record<string, unknown> }) : undefined;
      out.user = u ? (cfg?.select ? applySelect({ ...u }, cfg.select) : { ...u }) : null;
    }
    const assignCfg = include?.vehicleAssignments ?? select?.vehicleAssignments;
    if (assignCfg) {
      const cfg =
        typeof assignCfg === 'object'
          ? (assignCfg as {
              where?: { isCurrent?: boolean };
              take?: number;
              select?: Record<string, unknown>;
              include?: Record<string, unknown>;
            })
          : undefined;
      let matched = vehicleAssignments.filter((a) => a.driverId === drv.id);
      if (cfg?.where?.isCurrent !== undefined) {
        matched = matched.filter((a) => a.isCurrent === cfg.where?.isCurrent);
      }
      if (cfg?.take !== undefined) {
        matched = matched.slice(0, cfg.take);
      }
      out.vehicleAssignments = matched.map((a) => {
        const aOut: Record<string, unknown> = { ...a };
        const vehCfg = cfg?.select?.vehicle ?? cfg?.include?.vehicle;
        if (vehCfg) {
          const v = vehicles.find((item) => item.id === a.vehicleId) ?? null;
          const vSel =
            typeof vehCfg === 'object' ? (vehCfg as { select?: Record<string, unknown> }).select : undefined;
          aOut.vehicle = v ? (vSel ? applySelect({ ...v }, vSel) : { ...v }) : null;
        }
        return cfg?.select ? applySelect(aOut, cfg.select) : aOut;
      });
    }
    return select ? applySelect(out, select) : out;
  }

  function hydrateVehicle(
    vehicle: MockVehicleRow,
    include?: Record<string, unknown>,
    select?: Record<string, unknown>,
  ): Record<string, unknown> {
    const out: Record<string, unknown> = { ...vehicle };
    const devCfg = include?.gpsDevice ?? select?.gpsDevice;
    if (devCfg) {
      const dev = gpsDevices.find((d) => d.vehicleId === vehicle.id) ?? null;
      const cfg =
        typeof devCfg === 'object' ? (devCfg as { select?: Record<string, unknown> }) : undefined;
      out.gpsDevice = dev ? (cfg?.select ? applySelect({ ...dev }, cfg.select) : { ...dev }) : null;
    }

    const assignCfg = include?.assignments ?? select?.assignments;
    if (assignCfg) {
      const cfg =
        typeof assignCfg === 'object'
          ? (assignCfg as {
              where?: { isCurrent?: boolean };
              take?: number;
              include?: Record<string, unknown>;
              select?: Record<string, unknown>;
            })
          : undefined;
      let matched = vehicleAssignments.filter((a) => a.vehicleId === vehicle.id);
      if (cfg?.where?.isCurrent !== undefined) {
        matched = matched.filter((a) => a.isCurrent === cfg.where?.isCurrent);
      }
      if (cfg?.take !== undefined) {
        matched = matched.slice(0, cfg.take);
      }
      out.assignments = matched.map((a) => {
        const aOut: Record<string, unknown> = { ...a };
        const drvCfg = cfg?.include?.driver ?? cfg?.select?.driver;
        if (drvCfg) {
          const d = drivers.find((item) => item.id === a.driverId) ?? null;
          if (d) {
            const dObj: Record<string, unknown> = { ...d };
            const u = users.find((user) => user.id === d.userId) ?? null;
            dObj.user = u ? { ...u } : null;
            aOut.driver = dObj;
          } else {
            aOut.driver = null;
          }
        }
        return aOut;
      });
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
      const v = trip.vehicleId ? vehicles.find((item) => item.id === trip.vehicleId) ?? null : null;
      const vSel =
        typeof vehCfg === 'object' ? (vehCfg as { select?: Record<string, unknown> }).select : undefined;
      out.vehicle = v ? (vSel ? applySelect({ ...v }, vSel) : { ...v }) : null;
    }
    const drvCfg = include?.driver ?? select?.driver;
    if (drvCfg) {
      const d = trip.driverId ? drivers.find((item) => item.id === trip.driverId) ?? null : null;
      const dSel =
        typeof drvCfg === 'object' ? (drvCfg as { select?: Record<string, unknown> }).select : undefined;
      out.driver = d ? (dSel ? applySelect({ ...d }, dSel) : { ...d }) : null;
    }
    if (include?.route || select?.route) {
      out.route = null;
    }
    return select ? applySelect(out, select) : out;
  }

  function hydrateBooking(
    booking: MockBookingRow,
    include?: Record<string, unknown>,
    select?: Record<string, unknown>,
  ): Record<string, unknown> {
    const out: Record<string, unknown> = { ...booking };
    const tripCfg = include?.trip ?? select?.trip;
    if (tripCfg) {
      const t = trips.find((item) => item.id === booking.tripId) ?? null;
      const tOpts =
        typeof tripCfg === 'object'
          ? (tripCfg as { include?: Record<string, unknown>; select?: Record<string, unknown> })
          : undefined;
      out.trip = t ? hydrateTrip(t, tOpts?.include, tOpts?.select) : null;
    }
    return select ? applySelect(out, select) : out;
  }

  function matchesWhere<T extends Record<string, unknown>>(
    row: T,
    where?: Record<string, unknown>,
  ): boolean {
    if (!where) return true;
    for (const [k, cond] of Object.entries(where)) {
      if (cond === undefined) continue;
      if (k === 'OR' && Array.isArray(cond)) {
        if (!cond.some((sub) => matchesWhere(row, sub as Record<string, unknown>))) {
          return false;
        }
        continue;
      }
      const val = row[k];
      if (cond === null) {
        if (val !== null && val !== undefined) return false;
      } else if (typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof Date)) {
        const obj = cond as { in?: unknown[]; not?: unknown };
        if (obj.in && !obj.in.includes(val)) return false;
        if (obj.not !== undefined && val === obj.not) return false;
      } else if (val !== cond) {
        return false;
      }
    }
    return true;
  }

  const prismaMock = {
    _state: {
      users,
      drivers,
      vehicles,
      vehicleAssignments,
      trips,
      bookings,
      gpsDevices,
      gpsProviderOutages,
      systemSettings,
      sessions,
      roles,
      permissions,
      rolePermissions,
      auditLogs,
    },
    ping: vi.fn().mockResolvedValue({
      dbOk: true,
      postgisOk: true,
      postgisVersion: '3.4 USE_GEOS=1',
      latencyMs: 1,
    }),
    $queryRaw: vi.fn(async () => []),
    $executeRaw: vi.fn(async () => 1),
    $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prismaMock)),
    user: {
      findUnique: vi.fn(
        async ({
          where,
          include,
          select,
        }: {
          where: { id?: string; email?: string; phone?: string };
          include?: Record<string, unknown>;
          select?: Record<string, unknown>;
        }) => {
          const found =
            users.find(
              (u) =>
                (where.id && u.id === where.id) ||
                (where.email && u.email === where.email) ||
                (where.phone && u.phone === where.phone),
            ) ?? null;
          return found ? hydrateUser(found, include, select) : null;
        },
      ),
      create: vi.fn(async ({ data }: { data: Partial<MockUserRow> }) => {
        const now = new Date();
        const row: MockUserRow = {
          id: data.id ?? randomUUID(),
          email: data.email ?? null,
          phone: data.phone!,
          passwordHash: data.passwordHash!,
          fullName: data.fullName!,
          primaryRole: data.primaryRole ?? 'CUSTOMER',
          status: data.status ?? 'ACTIVE',
          preferredLocale: data.preferredLocale ?? 'ar',
          emailVerifiedAt: null,
          phoneVerifiedAt: null,
          lastLoginAt: null,
          archivedAt: data.archivedAt ?? null,
          createdAt: now,
          updatedAt: now,
        };
        users.push(row);
        return { ...row };
      }),
      update: vi.fn(
        async ({
          where,
          data,
          include,
          select,
        }: {
          where: { id: string };
          data: Partial<MockUserRow>;
          include?: Record<string, unknown>;
          select?: Record<string, unknown>;
        }) => {
          const u = users.find((item) => item.id === where.id);
          if (!u) throw new Error('User not found');
          Object.assign(u, data, { updatedAt: new Date() });
          return hydrateUser(u, include, select);
        },
      ),
    },
    userSession: {
      create: vi.fn(async ({ data }: { data: Partial<MockSessionRow> }) => {
        const row: MockSessionRow = {
          id: randomUUID(),
          userId: data.userId!,
          refreshTokenHash: data.refreshTokenHash!,
          tokenFamilyId: data.tokenFamilyId!,
          userAgent: data.userAgent ?? null,
          ipAddress: data.ipAddress ?? null,
          expiresAt: data.expiresAt!,
          revokedAt: null,
          replacedBySessionId: null,
          createdAt: new Date(),
        };
        sessions.push(row);
        return { ...row };
      }),
    },
    role: {
      findUnique: vi.fn(async ({ where }: { where: { key?: string; id?: string } }) => {
        const r = roles.find(
          (item) => (where.key && item.key === where.key) || (where.id && item.id === where.id),
        );
        if (!r) return null;
        return {
          ...r,
          rolePermissions: rolePermissions
            .filter((rp) => rp.roleId === r.id)
            .map((rp) => ({
              ...rp,
              permission: permissions.find((p) => p.id === rp.permissionId),
            })),
        };
      }),
      findMany: vi.fn(async () =>
        roles.map((r) => ({
          ...r,
          rolePermissions: rolePermissions
            .filter((rp) => rp.roleId === r.id)
            .map((rp) => ({
              ...rp,
              permission: permissions.find((p) => p.id === rp.permissionId),
            })),
        })),
      ),
    },
    userRoleAssignment: {
      findMany: vi.fn(async ({ where }: { where: { userId: string } }) =>
        userRoleAssignments
          .filter((ura) => ura.userId === where.userId)
          .map((ura) => {
            const r = roles.find((item) => item.id === ura.roleId)!;
            return {
              ...ura,
              role: {
                ...r,
                rolePermissions: rolePermissions
                  .filter((rp) => rp.roleId === r.id)
                  .map((rp) => ({
                    ...rp,
                    permission: permissions.find((p) => p.id === rp.permissionId),
                  })),
              },
            };
          }),
      ),
    },
    driver: {
      findUnique: vi.fn(
        async ({
          where,
          include,
          select,
        }: {
          where: { id?: string; userId?: string };
          include?: Record<string, unknown>;
          select?: Record<string, unknown>;
        }) => {
          const found =
            drivers.find(
              (d) => (where.id && d.id === where.id) || (where.userId && d.userId === where.userId),
            ) ?? null;
          return found ? hydrateDriver(found, include, select) : null;
        },
      ),
    },
    vehicle: {
      findMany: vi.fn(
        async ({
          where,
          include,
          select,
        }: {
          where?: Record<string, unknown>;
          include?: Record<string, unknown>;
          select?: Record<string, unknown>;
        } = {}) => {
          return vehicles
            .filter((v) => matchesWhere(v as unknown as Record<string, unknown>, where))
            .map((v) => hydrateVehicle(v, include, select));
        },
      ),
      findUnique: vi.fn(
        async ({
          where,
          include,
          select,
        }: {
          where: { id?: string };
          include?: Record<string, unknown>;
          select?: Record<string, unknown>;
        }) => {
          const found = vehicles.find((v) => v.id === where.id) ?? null;
          return found ? hydrateVehicle(found, include, select) : null;
        },
      ),
    },
    vehicleAssignment: {
      findMany: vi.fn(
        async ({
          where,
          select,
        }: {
          where?: Record<string, unknown>;
          select?: Record<string, unknown>;
        } = {}) => {
          return vehicleAssignments
            .filter((a) => matchesWhere(a as unknown as Record<string, unknown>, where))
            .map((a) => {
              const out: Record<string, unknown> = { ...a };
              if (select?.driver) {
                const drv = drivers.find((d) => d.id === a.driverId) ?? null;
                const dSel =
                  typeof select.driver === 'object'
                    ? (select.driver as { select?: Record<string, unknown> }).select
                    : undefined;
                out.driver = drv ? (dSel ? applySelect({ ...drv }, dSel) : { ...drv }) : null;
              }
              return select ? applySelect(out, select) : out;
            });
        },
      ),
    },
    trip: {
      findUnique: vi.fn(
        async ({
          where,
          include,
          select,
        }: {
          where: { id?: string };
          include?: Record<string, unknown>;
          select?: Record<string, unknown>;
        }) => {
          const found = trips.find((t) => t.id === where.id) ?? null;
          return found ? hydrateTrip(found, include, select) : null;
        },
      ),
      findMany: vi.fn(
        async ({
          where,
          include,
          select,
          take,
        }: {
          where?: Record<string, unknown>;
          include?: Record<string, unknown>;
          select?: Record<string, unknown>;
          take?: number;
        } = {}) => {
          const filtered = trips
            .filter((t) => matchesWhere(t as unknown as Record<string, unknown>, where))
            .sort((a, b) => a.scheduledDepartureAt.getTime() - b.scheduledDepartureAt.getTime());
          const sliced = take !== undefined ? filtered.slice(0, take) : filtered;
          return sliced.map((t) => hydrateTrip(t, include, select));
        },
      ),
    },
    booking: {
      findUnique: vi.fn(
        async ({
          where,
          include,
          select,
        }: {
          where: { id?: string };
          include?: Record<string, unknown>;
          select?: Record<string, unknown>;
        }) => {
          const found = bookings.find((b) => b.id === where.id) ?? null;
          return found ? hydrateBooking(found, include, select) : null;
        },
      ),
      findFirst: vi.fn(
        async ({
          where,
          include,
          select,
        }: {
          where?: Record<string, unknown>;
          include?: Record<string, unknown>;
          select?: Record<string, unknown>;
        } = {}) => {
          const found =
            bookings.find((b) => matchesWhere(b as unknown as Record<string, unknown>, where)) ??
            null;
          return found ? hydrateBooking(found, include, select) : null;
        },
      ),
      findMany: vi.fn(
        async ({
          where,
          include,
          select,
          take,
        }: {
          where?: Record<string, unknown>;
          include?: Record<string, unknown>;
          select?: Record<string, unknown>;
          take?: number;
        } = {}) => {
          const filtered = bookings
            .filter((b) => matchesWhere(b as unknown as Record<string, unknown>, where))
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
          const sliced = take !== undefined ? filtered.slice(0, take) : filtered;
          return sliced.map((b) => hydrateBooking(b, include, select));
        },
      ),
    },
    gPSDevice: {
      findMany: vi.fn(async () => []),
    },
    gpsProviderOutage: {
      findFirst: vi.fn(
        async ({ where }: { where?: { providerKey?: string; resolvedAt?: null } } = {}) => {
          return (
            gpsProviderOutages.find(
              (o) =>
                (!where?.providerKey || o.providerKey === where.providerKey) &&
                (where?.resolvedAt !== null || o.resolvedAt === null),
            ) ?? null
          );
        },
      ),
      findMany: vi.fn(
        async ({ where }: { where?: { providerKey?: string; resolvedAt?: null } } = {}) => {
          return gpsProviderOutages.filter(
            (o) =>
              (!where?.providerKey || o.providerKey === where.providerKey) &&
              (where?.resolvedAt !== null || o.resolvedAt === null),
          );
        },
      ),
    },
    systemSetting: {
      findUnique: vi.fn(async ({ where }: { where: { key: string } }) => {
        return systemSettings.find((s) => s.key === where.key) ?? null;
      }),
    },
    auditLog: {
      create: vi.fn(async ({ data }: { data: Partial<MockAuditLogRow> }) => {
        const row: MockAuditLogRow = {
          id: randomUUID(),
          actorUserId: data.actorUserId ?? null,
          actorRole: data.actorRole ?? null,
          action: data.action!,
          entityType: data.entityType!,
          entityId: data.entityId ?? null,
          beforeState: data.beforeState ?? null,
          afterState: data.afterState ?? null,
          ipAddress: data.ipAddress ?? null,
          userAgent: data.userAgent ?? null,
          traceId: data.traceId ?? null,
          createdAt: new Date(),
        };
        auditLogs.push(row);
        return { ...row };
      }),
    },
  };

  return prismaMock;
}

function createInMemoryRedis() {
  const store = new Map<string, { value: string; ttlSeconds?: number }>();
  const client = {
    status: 'ready',
    set: vi.fn(async (key: string, value: string, _mode?: string, ttlSeconds?: number) => {
      store.set(key, { value, ttlSeconds });
      return 'OK';
    }),
    get: vi.fn(async (key: string) => store.get(key)?.value ?? null),
    del: vi.fn(async (key: string) => (store.delete(key) ? 1 : 0)),
  };

  return {
    store,
    client,
    service: {
      ping: vi.fn().mockResolvedValue({ ok: true, latencyMs: 1 }),
      getClient: vi.fn(() => client),
    },
  };
}

function connectSocket(
  baseUrl: string,
  options: {
    token?: string;
    headerToken?: string;
    authExtra?: Record<string, unknown>;
    origin?: string;
  } = {},
): ClientSocket {
  const auth: Record<string, unknown> = { ...(options.authExtra ?? {}) };
  if (options.token !== undefined) {
    auth.token = options.token;
  }
  const extraHeaders: Record<string, string> = {};
  if (options.headerToken !== undefined) {
    extraHeaders.Authorization = `Bearer ${options.headerToken}`;
  }
  if (options.origin !== undefined) {
    extraHeaders.origin = options.origin;
  }

  return createSocketClient(baseUrl, {
    path: '/socket.io',
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
    auth,
    extraHeaders,
  });
}

function waitForEvent<T = unknown>(socket: ClientSocket, event: string, timeoutMs = 3000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, onEvent);
      reject(new Error(`Timed out waiting for socket event "${event}"`));
    }, timeoutMs);

    function onEvent(payload: T) {
      clearTimeout(timer);
      resolve(payload);
    }

    socket.once(event, onEvent);
  });
}

function waitForConnectAndReady(socket: ClientSocket, timeoutMs = 3000): Promise<{
  userId: string;
  role: string;
  rooms: string[];
}> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Timed out waiting for realtime:connected'));
    }, timeoutMs);

    const onReady = (payload: { userId: string; role: string; rooms: string[] }) => {
      cleanup();
      resolve(payload);
    };
    const onDisconnect = (reason: string) => {
      cleanup();
      reject(new Error(`Socket disconnected unexpectedly during connect: ${reason}`));
    };
    const onConnectError = (err: Error) => {
      cleanup();
      reject(err);
    };

    const cleanup = () => {
      clearTimeout(timer);
      socket.off(REALTIME_SERVER_EVENTS.CONNECTED, onReady);
      socket.off('disconnect', onDisconnect);
      socket.off('connect_error', onConnectError);
    };

    socket.once(REALTIME_SERVER_EVENTS.CONNECTED, onReady);
    socket.once('disconnect', onDisconnect);
    socket.once('connect_error', onConnectError);
  });
}

function waitForForcedDisconnect(socket: ClientSocket, timeoutMs = 3000): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Expected socket to disconnect or fail connection, but it stayed open'));
    }, timeoutMs);

    const onDisconnect = (reason: string) => {
      cleanup();
      resolve(reason);
    };
    const onConnectError = (err: Error) => {
      cleanup();
      resolve(`connect_error:${err.message}`);
    };
    const cleanup = () => {
      clearTimeout(timer);
      socket.off('disconnect', onDisconnect);
      socket.off('connect_error', onConnectError);
    };

    socket.once('disconnect', onDisconnect);
    socket.once('connect_error', onConnectError);
  });
}

async function seedUserWithToken(
  app: INestApplication,
  prisma: ReturnType<typeof createInMemoryRealtimePrisma>,
  params: {
    role: 'CUSTOMER' | 'DRIVER' | 'ADMIN';
    status?: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
    driverStatus?: 'ACTIVE' | 'OFF_DUTY' | 'SUSPENDED' | 'ARCHIVED';
    createDriverProfile?: boolean;
    phone?: string;
    email?: string;
  },
) {
  const passwordService = app.get(PasswordService);
  const jwtService = app.get(JwtTokenService);
  const hash = await passwordService.hashPassword('StrongPass!2026');
  const suffix = randomUUID().slice(0, 8);
  const userId = randomUUID();
  const now = new Date();

  const userRow: MockUserRow = {
    id: userId,
    email: params.email ?? `${params.role.toLowerCase()}.${suffix}@smartfleet.eg`,
    phone: params.phone ?? `+2010${Math.floor(10000000 + Math.random() * 89999999)}`,
    passwordHash: hash,
    fullName: `Realtime ${params.role} ${suffix}`,
    primaryRole: params.role,
    status: params.status ?? 'ACTIVE',
    preferredLocale: 'ar',
    emailVerifiedAt: null,
    phoneVerifiedAt: null,
    lastLoginAt: null,
    archivedAt: params.status === 'ARCHIVED' ? now : null,
    createdAt: now,
    updatedAt: now,
  };
  prisma._state.users.push(userRow);

  let driverId: string | null = null;
  if (params.role === 'DRIVER' && params.createDriverProfile !== false) {
    driverId = randomUUID();
    const dStatus = params.driverStatus ?? 'ACTIVE';
    prisma._state.drivers.push({
      id: driverId,
      userId,
      licenseNumber: `LIC-${suffix}`,
      licenseExpiryAt: new Date(Date.now() + 365 * 86_400_000),
      nationalIdLast4: '1234',
      status: dStatus,
      isAvailableForFlexible: true,
      notes: null,
      archivedAt: dStatus === 'ARCHIVED' ? now : null,
      createdAt: now,
      updatedAt: now,
    });
  }

  const token = jwtService.signAccessToken({
    id: userId,
    primaryRole: params.role,
  });

  return { userId, driverId, token, user: userRow };
}

describe('RealtimeModule — Socket.IO Gateway, Redis Pub/Sub Bridge & Reconnect Snapshot Sync (Task 3.3)', () => {
  let app: INestApplication | undefined;
  let prisma: ReturnType<typeof createInMemoryRealtimePrisma>;
  let redisMock: ReturnType<typeof createInMemoryRedis>;
  let baseUrl = '';
  const openSockets: ClientSocket[] = [];

  function trackSocket(socket: ClientSocket): ClientSocket {
    openSockets.push(socket);
    return socket;
  }

  beforeEach(() => {
    prisma = createInMemoryRealtimePrisma();
    redisMock = createInMemoryRedis();
  });

  afterEach(async () => {
    for (const sock of openSockets.splice(0, openSockets.length)) {
      try {
        sock.removeAllListeners();
        sock.disconnect();
      } catch {
        // ignore cleanup error
      }
    }
    if (app) {
      await app.close();
      app = undefined;
    }
    vi.restoreAllMocks();
  });

  async function bootAppWithSocketServer(): Promise<INestApplication> {
    const prevSkip = process.env.SKIP_DB_CONNECT_ON_BOOT;
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.SKIP_DB_CONNECT_ON_BOOT = 'true';
    process.env.NODE_ENV = 'test';

    try {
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
                  CORS_ORIGINS: 'http://localhost:3000',
                  GPS_PROVIDER: 'mock',
                  JWT_ACCESS_SECRET: 'test_access_secret_key_at_least_32_characters_long',
                  JWT_REFRESH_SECRET: 'test_refresh_secret_key_at_least_32_characters_long',
                  SKIP_DB_CONNECT_ON_BOOT: 'true',
                }),
            ],
          }),
          AppModule,
        ],
      })
        .overrideProvider(PrismaService)
        .useValue(prisma)
        .overrideProvider(RedisService)
        .useValue(redisMock.service)
        .compile();

      app = moduleRef.createNestApplication();
      configureApp(app, { corsOrigins: ['http://localhost:3000'] });
      await app.listen(0, '127.0.0.1');
      const addr = app.getHttpServer().address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      return app;
    } finally {
      if (prevSkip === undefined) delete process.env.SKIP_DB_CONNECT_ON_BOOT;
      else process.env.SKIP_DB_CONNECT_ON_BOOT = prevSkip;
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
    }
  }

  it('RedisIoAdapter enforces CORS allowlist, path /socket.io, attaches Redis adapter when connected, and degrades gracefully when disabled/unreachable', async () => {
    const booted = await bootAppWithSocketServer();

    // Disallowed CORS origin is rejected cleanly during handshake
    const blockedCorsSocket = trackSocket(
      connectSocket(baseUrl, {
        token: 'dummy',
        origin: 'https://evil-attacker.example.com',
      }),
    );
    const corsResult = await waitForForcedDisconnect(blockedCorsSocket);
    expect(corsResult).toContain('connect_error');

    // Allowed CORS origin passes handshake
    const allowedCustomer = await seedUserWithToken(booted, prisma, { role: 'CUSTOMER' });
    const allowedCorsSocket = trackSocket(
      connectSocket(baseUrl, {
        token: allowedCustomer.token,
        origin: 'http://localhost:3000',
      }),
    );
    const allowedReady = await waitForConnectAndReady(allowedCorsSocket);
    expect(allowedReady.userId).toBe(allowedCustomer.userId);

    // configureWebSockets helper attaches and falls back gracefully in test mode
    const wiredAdapter = await configureWebSockets(booted, {
      corsOrigins: ['http://localhost:3000'],
    });
    expect(wiredAdapter.isRedisAdapterAttached()).toBe(false);

    // Graceful fallback in test / unreachable Redis mode
    const fallbackAdapter = new RedisIoAdapter(booted, {
      corsOrigins: ['http://localhost:3000'],
    });
    expect(await fallbackAdapter.connectToRedis()).toBe(false);
    expect(fallbackAdapter.isRedisAdapterAttached()).toBe(false);

    // Unreachable Redis failure does not crash boot
    const failingClient = {
      status: 'wait',
      on: vi.fn(),
      connect: vi.fn().mockRejectedValue(new Error('ECONNREFUSED redis://:secret_pw@127.0.0.1:6379')),
      quit: vi.fn().mockResolvedValue('OK'),
      disconnect: vi.fn(),
    };
    const failingAdapter = new RedisIoAdapter(booted, {
      corsOrigins: ['http://localhost:3000'],
      enableRedisAdapter: true,
      redisClientFactory: () => ({
        pubClient: failingClient as never,
        subClient: { ...failingClient } as never,
      }),
    });
    expect(await failingAdapter.connectToRedis()).toBe(false);
    expect(failingAdapter.isRedisAdapterAttached()).toBe(false);

    // Connected Redis pub/sub pair attaches @socket.io/redis-adapter
    const fakePub = {
      status: 'ready',
      on: vi.fn(),
      connect: vi.fn().mockResolvedValue(undefined),
      publish: vi.fn().mockResolvedValue(1),
      quit: vi.fn().mockResolvedValue('OK'),
      disconnect: vi.fn(),
    };
    const fakeSub = {
      status: 'ready',
      on: vi.fn(),
      connect: vi.fn().mockResolvedValue(undefined),
      subscribe: vi.fn().mockResolvedValue(1),
      pSubscribe: vi.fn().mockResolvedValue(undefined),
      quit: vi.fn().mockResolvedValue('OK'),
      disconnect: vi.fn(),
    };
    const activeAdapter = new RedisIoAdapter(booted, {
      corsOrigins: ['http://localhost:3000'],
      enableRedisAdapter: true,
      redisClientFactory: () => ({
        pubClient: fakePub as never,
        subClient: fakeSub as never,
      }),
    });
    expect(await activeAdapter.connectToRedis()).toBe(true);
    expect(activeAdapter.isRedisAdapterAttached()).toBe(true);
    await activeAdapter.close(undefined as never);
  });

  it('disconnects unauthenticated, invalid-JWT, suspended/archived User, and suspended/archived Driver sockets immediately without joining rooms', async () => {
    const booted = await bootAppWithSocketServer();

    const suspendedUser = await seedUserWithToken(booted, prisma, {
      role: 'CUSTOMER',
      status: 'SUSPENDED',
    });
    const archivedUser = await seedUserWithToken(booted, prisma, {
      role: 'CUSTOMER',
      status: 'ARCHIVED',
    });
    const suspendedDriver = await seedUserWithToken(booted, prisma, {
      role: 'DRIVER',
      status: 'ACTIVE',
      driverStatus: 'SUSPENDED',
    });
    const archivedDriver = await seedUserWithToken(booted, prisma, {
      role: 'DRIVER',
      status: 'ACTIVE',
      driverStatus: 'ARCHIVED',
    });

    // 1. Missing token
    const noTokenSocket = trackSocket(connectSocket(baseUrl));
    await waitForForcedDisconnect(noTokenSocket);
    expect(noTokenSocket.connected).toBe(false);

    // 2. Invalid / malformed JWT
    const badJwtSocket = trackSocket(connectSocket(baseUrl, { token: 'invalid.jwt.token' }));
    await waitForForcedDisconnect(badJwtSocket);
    expect(badJwtSocket.connected).toBe(false);

    // 3. Suspended & Archived User accounts
    const suspSocket = trackSocket(connectSocket(baseUrl, { token: suspendedUser.token }));
    await waitForForcedDisconnect(suspSocket);
    expect(suspSocket.connected).toBe(false);

    const archSocket = trackSocket(connectSocket(baseUrl, { token: archivedUser.token }));
    await waitForForcedDisconnect(archSocket);
    expect(archSocket.connected).toBe(false);

    // 4. Suspended & Archived Driver operational profiles (even when User.status === 'ACTIVE')
    const suspDriverSock = trackSocket(
      connectSocket(baseUrl, { headerToken: suspendedDriver.token }),
    );
    await waitForForcedDisconnect(suspDriverSock);
    expect(suspDriverSock.connected).toBe(false);

    const archDriverSock = trackSocket(connectSocket(baseUrl, { token: archivedDriver.token }));
    await waitForForcedDisconnect(archDriverSock);
    expect(archDriverSock.connected).toBe(false);

    // Suspended/archived drivers cannot receive events emitted to their driver:<driverId> room
    const publisher = booted.get(RealtimePublisherService);
    const suspDriverGotUpdate = vi.fn();
    suspDriverSock.on('gps.position.updated', suspDriverGotUpdate);
    publisher.emitGpsPositionUpdated(
      { tripIds: [], driverIds: [suspendedDriver.driverId!] },
      {
        vehicleId: randomUUID(),
        deviceId: randomUUID(),
        externalDeviceId: 'MOCK-SUSP',
        latitude: 30.04,
        longitude: 31.23,
        speedKmh: 20,
        headingDeg: 0,
        locationFreshness: LocationFreshness.LIVE,
        source: GpsSource.MOCK_DEV,
        isSpikeFlagged: false,
        recordedAt: new Date().toISOString(),
        receivedAt: new Date().toISOString(),
      },
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(suspDriverGotUpdate).not.toHaveBeenCalled();
  });

  it('auto-joins Admin to admin:fleet and delivers in-process GpsEventsService and simulated Redis Pub/Sub events for all 5 WorkerRealtimeEvent schemas', async () => {
    const booted = await bootAppWithSocketServer();
    const gpsEvents = booted.get(GpsEventsService);
    const bridge = booted.get(RealtimeBridgeService);

    const admin = await seedUserWithToken(booted, prisma, { role: 'ADMIN' });
    const driver = await seedUserWithToken(booted, prisma, { role: 'DRIVER', driverStatus: 'ACTIVE' });
    const customer = await seedUserWithToken(booted, prisma, { role: 'CUSTOMER' });
    const otherCustomer = await seedUserWithToken(booted, prisma, { role: 'CUSTOMER' });

    const vehicleId = randomUUID();
    const deviceId = randomUUID();
    const tripId = randomUUID();
    const bookingId = randomUUID();
    const tripRequestId = randomUUID();

    prisma._state.vehicles.push({
      id: vehicleId,
      plateNumber: 'أ ب ج 101',
      fleetCode: 'FLT-101',
      make: 'Toyota',
      model: 'HiAce',
      modelYear: 2025,
      color: 'White',
      vehicleType: 'MICROBUS',
      seatCapacity: 14,
      status: 'ACTIVE',
      lastLatitude: 30.0444,
      lastLongitude: 31.2357,
      lastSpeedKmh: 45,
      lastHeadingDeg: 90,
      lastGpsRecordedAt: new Date(),
      lastGpsReceivedAt: new Date(),
      locationFreshness: 'LIVE',
      archivedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    prisma._state.vehicleAssignments.push({
      id: randomUUID(),
      vehicleId,
      driverId: driver.driverId!,
      assignedByUserId: admin.userId,
      assignedAt: new Date(),
      unassignedAt: null,
      isCurrent: true,
      notes: null,
      createdAt: new Date(),
    });
    prisma._state.trips.push({
      id: tripId,
      tripKind: TripKind.FIXED_ROUTE,
      status: TripStatus.IN_PROGRESS,
      routeId: null,
      vehicleId,
      driverId: driver.driverId!,
      originNameAr: 'رمسيس',
      originLat: 30.06,
      originLng: 31.24,
      destinationNameAr: 'مدينة نصر',
      destinationLat: 30.05,
      destinationLng: 31.33,
      scheduledDepartureAt: new Date(),
      scheduledArrivalAt: null,
      actualDepartureAt: new Date(),
      actualArrivalAt: null,
      totalSeatCapacity: 14,
      bookedSeatsCount: 2,
      seatPrice: '50.00',
      fullVehiclePrice: '600.00',
      allowSeatBooking: true,
      allowFullVehicleBooking: true,
      cancellationReason: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    prisma._state.bookings.push({
      id: bookingId,
      bookingCode: 'BK-RT-001',
      customerId: customer.userId,
      tripId,
      tripRequestId: null,
      bookingType: BookingType.SEAT,
      status: BookingStatus.CONFIRMED,
      paymentMethod: PaymentMethod.CASH,
      paymentStatus: PaymentStatus.UNPAID,
      seatCount: 2,
      unitPrice: '50.00',
      totalAmount: '100.00',
      currency: 'EGP',
      holdExpiresAt: null,
      confirmedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // Connect Admin using Authorization header & spoofed authExtra (must be ignored)
    const adminSock = trackSocket(
      connectSocket(baseUrl, {
        headerToken: admin.token,
        authExtra: { role: 'CUSTOMER', userId: otherCustomer.userId },
      }),
    );
    const adminReady = await waitForConnectAndReady(adminSock);
    expect(adminReady.userId).toBe(admin.userId);
    expect(adminReady.role).toBe('ADMIN');
    expect(adminReady.rooms).toContain(ADMIN_FLEET_ROOM);

    // Connect Driver & Customer & OtherCustomer
    const driverSock = trackSocket(connectSocket(baseUrl, { token: driver.token }));
    const driverReady = await waitForConnectAndReady(driverSock);
    expect(driverReady.rooms).toContain(driverRoom(driver.driverId!));
    expect(driverReady.rooms).not.toContain(ADMIN_FLEET_ROOM);

    const custSock = trackSocket(connectSocket(baseUrl, { token: customer.token }));
    const custReady = await waitForConnectAndReady(custSock);
    expect(custReady.rooms).toContain(customerRoom(customer.userId));
    expect(custReady.rooms).not.toContain(ADMIN_FLEET_ROOM);

    const otherSock = trackSocket(connectSocket(baseUrl, { token: otherCustomer.token }));
    await waitForConnectAndReady(otherSock);

    // Subscribe Customer to booked trip & own booking
    const tripSubAck = await custSock.emitWithAck(REALTIME_CLIENT_EVENTS.SUBSCRIBE_TRIP, { tripId });
    expect(tripSubAck).toEqual({
      ok: true,
      data: { room: tripRoom(tripId), tripId },
    });
    const bookSubAck = await custSock.emitWithAck(REALTIME_CLIENT_EVENTS.SUBSCRIBE_BOOKING, {
      bookingId,
    });
    expect(bookSubAck).toEqual({
      ok: true,
      data: { room: bookingRoom(bookingId), bookingId },
    });

    // 1. In-process GpsEventsService -> gps.position.updated
    const adminPosP = waitForEvent<Record<string, unknown>>(adminSock, 'gps.position.updated');
    const driverPosP = waitForEvent<Record<string, unknown>>(driverSock, 'gps.position.updated');
    const custPosP = waitForEvent<Record<string, unknown>>(custSock, 'gps.position.updated');
    const otherGotPos = vi.fn();
    otherSock.on('gps.position.updated', otherGotPos);

    gpsEvents.emitPositionUpdated({
      vehicleId,
      deviceId,
      externalDeviceId: 'MOCK-CAI-01',
      latitude: 30.0555,
      longitude: 31.2888,
      speedKmh: 58,
      headingDeg: 110,
      locationFreshness: LocationFreshness.LIVE,
      source: GpsSource.MOCK_DEV,
      isSpikeFlagged: false,
      recordedAt: new Date('2026-12-08T12:10:00.000Z'),
      receivedAt: new Date('2026-12-08T12:10:01.000Z'),
    });

    const [adminPos, driverPos, custPos] = await Promise.all([adminPosP, driverPosP, custPosP]);
    expect(adminPos.vehicleId).toBe(vehicleId);
    expect(adminPos.externalDeviceId).toBe('MOCK-CAI-01');
    expect(driverPos.vehicleId).toBe(vehicleId);
    expect(driverPos.deviceId).toBeUndefined();
    expect(custPos).toMatchObject({
      tripId,
      latitude: 30.0555,
      longitude: 31.2888,
      locationFreshness: 'LIVE',
    });
    expect(custPos.vehicleId).toBeUndefined();
    expect(custPos.deviceId).toBeUndefined();
    expect(custPos.externalDeviceId).toBeUndefined();
    expect(custPos.driverId).toBeUndefined();
    expect(otherGotPos).not.toHaveBeenCalled();

    // 2. In-process GpsEventsService -> gps.outage.opened (Admin ONLY, credential redacted)
    const adminOutageP = waitForEvent<Record<string, unknown>>(adminSock, 'gps.outage.opened');
    const custGotOutage = vi.fn();
    const driverGotOutage = vi.fn();
    custSock.on('gps.outage.opened', custGotOutage);
    driverSock.on('gps.outage.opened', driverGotOutage);

    gpsEvents.emitOutageEvent({
      type: 'gps.outage.opened',
      providerKey: 'itrack',
      outageId: randomUUID(),
      errorCode: 'GPS_PROVIDER_UNAVAILABLE',
      circuitState: 'OPEN',
      consecutiveFailures: 5,
      message: 'Failed auth for apiKey=secret_vendor_token_123',
      timestampUtc: new Date('2026-12-08T12:11:00.000Z'),
    });

    const adminOutage = await adminOutageP;
    expect(adminOutage.circuitState).toBe('OPEN');
    expect(String(adminOutage.message)).not.toContain('secret_vendor_token_123');
    expect(custGotOutage).not.toHaveBeenCalled();
    expect(driverGotOutage).not.toHaveBeenCalled();

    // 3. Simulated Redis Pub/Sub channel subscription & delivery across ALL 5 WorkerRealtimeEvent types
    const mockSubEmitter = new EventEmitter();
    const mockSubClient = {
      status: 'ready',
      on: (evt: 'message' | 'error', listener: (...args: unknown[]) => void) =>
        mockSubEmitter.on(evt, listener),
      subscribe: vi.fn(async () => 1),
      unsubscribe: vi.fn(async () => 1),
    };
    expect(await bridge.startRedisSubscriber(mockSubClient)).toBe(true);
    expect(mockSubClient.subscribe).toHaveBeenCalledWith('fleet:realtime:events');

    // 3a. gps.position.updated via Redis Pub/Sub channel 'message' listener
    const redisAdminPosP = waitForEvent<Record<string, unknown>>(adminSock, 'gps.position.updated');
    const redisCustPosP = waitForEvent<Record<string, unknown>>(custSock, 'gps.position.updated');
    mockSubEmitter.emit(
      'message',
      'fleet:realtime:events',
      JSON.stringify({
        type: 'gps.position.updated',
        vehicleId,
        deviceId,
        externalDeviceId: 'MOCK-CAI-01',
        latitude: 30.0611,
        longitude: 31.3001,
        speedKmh: 62,
        headingDeg: 105,
        locationFreshness: 'LIVE',
        source: 'MOCK_DEV',
        isSpikeFlagged: false,
        recordedAt: '2026-12-08T12:12:00.000Z',
        receivedAt: '2026-12-08T12:12:01.000Z',
      }),
    );
    expect((await redisAdminPosP).latitude).toBe(30.0611);
    expect((await redisCustPosP).latitude).toBe(30.0611);

    // 3b. gps.freshness.changed via Redis Pub/Sub
    const adminFreshP = waitForEvent<Record<string, unknown>>(adminSock, 'gps.freshness.changed');
    const driverFreshP = waitForEvent<Record<string, unknown>>(driverSock, 'gps.freshness.changed');
    const custFreshP = waitForEvent<Record<string, unknown>>(custSock, 'gps.freshness.changed');
    await bridge.handleRedisMessage(
      JSON.stringify({
        type: 'gps.freshness.changed',
        vehicleId,
        deviceId,
        previousFreshness: 'LIVE',
        nextFreshness: 'STALE',
        lastGpsRecordedAt: '2026-12-08T12:12:00.000Z',
        evaluatedAt: '2026-12-08T12:15:00.000Z',
      }),
    );
    expect((await adminFreshP).nextFreshness).toBe('STALE');
    expect((await driverFreshP).nextFreshness).toBe('STALE');
    const custFresh = await custFreshP;
    expect(custFresh).toMatchObject({ tripId, nextFreshness: 'STALE' });
    expect(custFresh.vehicleId).toBeUndefined();

    // 3c. gps.outage.resolved via Redis Pub/Sub
    const outageResolvedP = waitForEvent<Record<string, unknown>>(adminSock, 'gps.outage.resolved');
    await bridge.handleRedisMessage(
      JSON.stringify({
        type: 'gps.outage.resolved',
        providerKey: 'itrack',
        outageId: randomUUID(),
        errorCode: 'GPS_PROVIDER_UNAVAILABLE',
        circuitState: 'CLOSED',
        consecutiveFailures: 0,
        message: 'GPS provider outage resolved',
        timestampUtc: '2026-12-08T12:16:00.000Z',
      }),
    );
    expect((await outageResolvedP).circuitState).toBe('CLOSED');

    // 3d. booking.updated via Redis Pub/Sub
    const adminBookingP = waitForEvent<Record<string, unknown>>(adminSock, 'booking.updated');
    const custBookingP = waitForEvent<Record<string, unknown>>(custSock, 'booking.updated');
    const otherGotBooking = vi.fn();
    otherSock.on('booking.updated', otherGotBooking);
    await bridge.handleRedisMessage(
      JSON.stringify({
        type: 'booking.updated',
        bookingId,
        bookingCode: 'BK-RT-001',
        customerId: customer.userId,
        tripId,
        previousStatus: 'PENDING',
        status: 'EXPIRED',
        releasedSeats: 2,
        expiredAt: '2026-12-08T12:17:00.000Z',
      }),
    );
    expect((await adminBookingP).status).toBe('EXPIRED');
    expect((await custBookingP).bookingId).toBe(bookingId);
    expect(otherGotBooking).not.toHaveBeenCalled();

    // 3e. trip_request.updated via Redis Pub/Sub
    const adminReqP = waitForEvent<Record<string, unknown>>(adminSock, 'trip_request.updated');
    const custReqP = waitForEvent<Record<string, unknown>>(custSock, 'trip_request.updated');
    const otherGotReq = vi.fn();
    otherSock.on('trip_request.updated', otherGotReq);
    await bridge.handleRedisMessage(
      JSON.stringify({
        type: 'trip_request.updated',
        tripRequestId,
        customerId: customer.userId,
        previousStatus: 'OPEN',
        status: 'EXPIRED',
        expiredAt: '2026-12-08T12:18:00.000Z',
      }),
    );
    expect((await adminReqP).tripRequestId).toBe(tripRequestId);
    expect((await custReqP).status).toBe('EXPIRED');
    expect(otherGotReq).not.toHaveBeenCalled();

    // Malformed Redis message does not throw or break bridge
    await expect(bridge.handleRedisMessage('{bad-json')).resolves.toBeUndefined();
    await expect(bridge.handleRedisMessage(JSON.stringify({ type: 'unknown.evt' }))).resolves.toBeUndefined();
  });

  it('enforces backend ownership checks on subscribe:trip / subscribe:booking with AUTH_FORBIDDEN + AuditLog and prevents cross-tenant / spike / RBAC leaks', async () => {
    const booted = await bootAppWithSocketServer();
    const gpsEvents = booted.get(GpsEventsService);

    const admin = await seedUserWithToken(booted, prisma, { role: 'ADMIN' });
    const driver1 = await seedUserWithToken(booted, prisma, { role: 'DRIVER' });
    const driver2 = await seedUserWithToken(booted, prisma, { role: 'DRIVER' });
    const custA = await seedUserWithToken(booted, prisma, { role: 'CUSTOMER' });
    const custB = await seedUserWithToken(booted, prisma, { role: 'CUSTOMER' });

    const veh1Id = randomUUID();
    const veh2Id = randomUUID();
    const trip1Id = randomUUID();
    const trip2Id = randomUUID();
    const bookingBId = randomUUID();
    const cancelledBookingAId = randomUUID();

    prisma._state.vehicles.push(
      {
        id: veh1Id,
        plateNumber: 'ق ر س 111',
        fleetCode: 'FLT-111',
        make: 'Hyundai',
        model: 'H1',
        modelYear: 2024,
        color: 'Silver',
        vehicleType: 'VAN',
        seatCapacity: 8,
        status: 'ACTIVE',
        lastLatitude: 30.04,
        lastLongitude: 31.23,
        lastSpeedKmh: 30,
        lastHeadingDeg: 0,
        lastGpsRecordedAt: new Date(),
        lastGpsReceivedAt: new Date(),
        locationFreshness: 'LIVE',
        archivedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: veh2Id,
        plateNumber: 'ع ف ق 222',
        fleetCode: 'FLT-222',
        make: 'Toyota',
        model: 'Coaster',
        modelYear: 2024,
        color: 'White',
        vehicleType: 'BUS',
        seatCapacity: 24,
        status: 'ACTIVE',
        lastLatitude: 30.1,
        lastLongitude: 31.3,
        lastSpeedKmh: 50,
        lastHeadingDeg: 45,
        lastGpsRecordedAt: new Date(),
        lastGpsReceivedAt: new Date(),
        locationFreshness: 'LIVE',
        archivedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    );

    prisma._state.trips.push(
      {
        id: trip1Id,
        tripKind: TripKind.FIXED_ROUTE,
        status: TripStatus.READY,
        routeId: null,
        vehicleId: veh1Id,
        driverId: driver1.driverId!,
        originNameAr: 'المعادي',
        originLat: 29.96,
        originLng: 31.25,
        destinationNameAr: 'التجمع',
        destinationLat: 30.01,
        destinationLng: 31.43,
        scheduledDepartureAt: new Date(),
        scheduledArrivalAt: null,
        actualDepartureAt: null,
        actualArrivalAt: null,
        totalSeatCapacity: 8,
        bookedSeatsCount: 1,
        seatPrice: '80.00',
        fullVehiclePrice: '500.00',
        allowSeatBooking: true,
        allowFullVehicleBooking: true,
        cancellationReason: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: trip2Id,
        tripKind: TripKind.FIXED_ROUTE,
        status: TripStatus.IN_PROGRESS,
        routeId: null,
        vehicleId: veh2Id,
        driverId: driver2.driverId!,
        originNameAr: 'الدقي',
        originLat: 30.03,
        originLng: 31.21,
        destinationNameAr: 'الشيخ زايد',
        destinationLat: 30.04,
        destinationLng: 30.98,
        scheduledDepartureAt: new Date(),
        scheduledArrivalAt: null,
        actualDepartureAt: new Date(),
        actualArrivalAt: null,
        totalSeatCapacity: 24,
        bookedSeatsCount: 1,
        seatPrice: '60.00',
        fullVehiclePrice: '1200.00',
        allowSeatBooking: true,
        allowFullVehicleBooking: true,
        cancellationReason: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    );

    prisma._state.bookings.push(
      {
        id: bookingBId,
        bookingCode: 'BK-CUST-B',
        customerId: custB.userId,
        tripId: trip2Id,
        tripRequestId: null,
        bookingType: BookingType.SEAT,
        status: BookingStatus.CONFIRMED,
        paymentMethod: PaymentMethod.CASH,
        paymentStatus: PaymentStatus.UNPAID,
        seatCount: 1,
        unitPrice: '60.00',
        totalAmount: '60.00',
        currency: 'EGP',
        holdExpiresAt: null,
        confirmedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: cancelledBookingAId,
        bookingCode: 'BK-CUST-A-CANC',
        customerId: custA.userId,
        tripId: trip1Id,
        tripRequestId: null,
        bookingType: BookingType.SEAT,
        status: BookingStatus.CANCELLED,
        paymentMethod: PaymentMethod.CASH,
        paymentStatus: PaymentStatus.UNPAID,
        seatCount: 1,
        unitPrice: '80.00',
        totalAmount: '80.00',
        currency: 'EGP',
        holdExpiresAt: null,
        confirmedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    );

    const custASock = trackSocket(connectSocket(baseUrl, { token: custA.token }));
    await waitForConnectAndReady(custASock);

    const driver1Sock = trackSocket(connectSocket(baseUrl, { token: driver1.token }));
    await waitForConnectAndReady(driver1Sock);

    // Invalid UUID -> VALIDATION_ERROR
    expect(
      await custASock.emitWithAck(REALTIME_CLIENT_EVENTS.SUBSCRIBE_TRIP, { tripId: 'not-a-uuid' }),
    ).toMatchObject({ ok: false, errorCode: 'VALIDATION_ERROR' });

    // Customer A cannot subscribe to Customer B's booking (even with spoofed role/userId)
    expect(
      await custASock.emitWithAck(REALTIME_CLIENT_EVENTS.SUBSCRIBE_BOOKING, {
        bookingId: bookingBId,
        role: 'ADMIN',
        userId: custB.userId,
      }),
    ).toMatchObject({ ok: false, errorCode: 'AUTH_FORBIDDEN' });

    // Customer A cannot subscribe to Trip 2 (no booking) or Trip 1 (only CANCELLED booking)
    expect(
      await custASock.emitWithAck(REALTIME_CLIENT_EVENTS.SUBSCRIBE_TRIP, { tripId: trip2Id }),
    ).toMatchObject({ ok: false, errorCode: 'AUTH_FORBIDDEN' });
    expect(
      await custASock.emitWithAck(REALTIME_CLIENT_EVENTS.SUBSCRIBE_TRIP, { tripId: trip1Id }),
    ).toMatchObject({ ok: false, errorCode: 'AUTH_FORBIDDEN' });

    // Driver 1 cannot subscribe to Driver 2's trip or booking on Trip 2
    expect(
      await driver1Sock.emitWithAck(REALTIME_CLIENT_EVENTS.SUBSCRIBE_TRIP, { tripId: trip2Id }),
    ).toMatchObject({ ok: false, errorCode: 'AUTH_FORBIDDEN' });
    expect(
      await driver1Sock.emitWithAck(REALTIME_CLIENT_EVENTS.SUBSCRIBE_BOOKING, {
        bookingId: bookingBId,
      }),
    ).toMatchObject({ ok: false, errorCode: 'AUTH_FORBIDDEN' });

    // Driver 1 CAN subscribe to Trip 1 (assigned)
    expect(
      await driver1Sock.emitWithAck(REALTIME_CLIENT_EVENTS.SUBSCRIBE_TRIP, { tripId: trip1Id }),
    ).toMatchObject({ ok: true, data: { room: tripRoom(trip1Id) } });

    // Audit logs recorded AUTH_FORBIDDEN entries
    const forbiddenAudits = prisma._state.auditLogs.filter((a) => a.action === 'AUTH_FORBIDDEN');
    expect(forbiddenAudits.length).toBeGreaterThanOrEqual(5);

    // Driver 1 does NOT receive Vehicle 2 GPS updates; spike-flagged GPS does NOT leak to driver/trip rooms
    const driver1GotPos = vi.fn();
    driver1Sock.on('gps.position.updated', driver1GotPos);

    const adminSock = trackSocket(connectSocket(baseUrl, { token: admin.token }));
    await waitForConnectAndReady(adminSock);
    const adminSpikeP = waitForEvent<Record<string, unknown>>(adminSock, 'gps.position.updated');

    // Vehicle 2 update -> Driver 1 must not see it
    gpsEvents.emitPositionUpdated({
      vehicleId: veh2Id,
      deviceId: randomUUID(),
      externalDeviceId: 'MOCK-222',
      latitude: 30.11,
      longitude: 31.31,
      speedKmh: 55,
      headingDeg: 90,
      locationFreshness: LocationFreshness.LIVE,
      source: GpsSource.MOCK_DEV,
      isSpikeFlagged: false,
      recordedAt: new Date(),
      receivedAt: new Date(),
    });

    // Vehicle 1 spike-flagged update -> Admin gets diagnostic, Driver 1 / Trip 1 do NOT get jump
    gpsEvents.emitPositionUpdated({
      vehicleId: veh1Id,
      deviceId: randomUUID(),
      externalDeviceId: 'MOCK-111',
      latitude: 31.2,
      longitude: 29.9,
      speedKmh: 950,
      headingDeg: 320,
      locationFreshness: LocationFreshness.LIVE,
      source: GpsSource.MOCK_DEV,
      isSpikeFlagged: true,
      recordedAt: new Date(),
      receivedAt: new Date(),
    });

    const spikeEvt = await adminSpikeP;
    expect(spikeEvt.isSpikeFlagged).toBe(true);
    await new Promise((r) => setTimeout(r, 80));
    expect(driver1GotPos).not.toHaveBeenCalled();

    // Unsubscribe works cleanly
    expect(
      await driver1Sock.emitWithAck(REALTIME_CLIENT_EVENTS.UNSUBSCRIBE_TRIP, { tripId: trip1Id }),
    ).toEqual({ ok: true, data: { room: tripRoom(trip1Id), tripId: trip1Id } });

    // Admin with gps:read and bookings:manage removed does NOT join admin:fleet
    const adminRole = prisma._state.roles.find((r) => r.key === 'ADMIN')!;
    const gpsReadPerm = prisma._state.permissions.find((p) => p.code === PERMISSIONS.GPS_READ)!;
    const bookingsManagePerm = prisma._state.permissions.find(
      (p) => p.code === PERMISSIONS.BOOKINGS_MANAGE,
    )!;
    const idx1 = prisma._state.rolePermissions.findIndex(
      (rp) => rp.roleId === adminRole.id && rp.permissionId === gpsReadPerm.id,
    );
    if (idx1 >= 0) prisma._state.rolePermissions.splice(idx1, 1);
    const idx2 = prisma._state.rolePermissions.findIndex(
      (rp) => rp.roleId === adminRole.id && rp.permissionId === bookingsManagePerm.id,
    );
    if (idx2 >= 0) prisma._state.rolePermissions.splice(idx2, 1);

    const restrictedAdminSock = trackSocket(connectSocket(baseUrl, { token: admin.token }));
    const restrictedReady = await waitForConnectAndReady(restrictedAdminSock);
    expect(restrictedReady.rooms).not.toContain(ADMIN_FLEET_ROOM);
  });

  it('serves strictly role-scoped reconnect snapshots via sync:snapshot (ack + realtime:snapshot) and GET /api/v1/realtime/snapshot without cross-tenant or PII leaks', async () => {
    const booted = await bootAppWithSocketServer();

    const admin = await seedUserWithToken(booted, prisma, { role: 'ADMIN' });
    const driver1 = await seedUserWithToken(booted, prisma, { role: 'DRIVER' });
    const driver2 = await seedUserWithToken(booted, prisma, { role: 'DRIVER' });
    const cust1 = await seedUserWithToken(booted, prisma, { role: 'CUSTOMER' });
    const cust2 = await seedUserWithToken(booted, prisma, { role: 'CUSTOMER' });

    const now = new Date();
    const veh1Id = randomUUID();
    const veh2Id = randomUUID();
    const trip1Id = randomUUID();
    const trip2Id = randomUUID();
    const cust1ConfirmedId = randomUUID();
    const cust1CancelledId = randomUUID();
    const cust2ConfirmedId = randomUUID();

    prisma._state.vehicles.push(
      {
        id: veh1Id,
        plateNumber: 'أ ب 1111',
        fleetCode: 'FLT-11',
        make: 'Toyota',
        model: 'HiAce',
        modelYear: 2025,
        color: 'White',
        vehicleType: 'MICROBUS',
        seatCapacity: 14,
        status: 'ACTIVE',
        lastLatitude: 30.0444,
        lastLongitude: 31.2357,
        lastSpeedKmh: 40,
        lastHeadingDeg: 90,
        lastGpsRecordedAt: new Date(now.getTime() - 10_000),
        lastGpsReceivedAt: now,
        locationFreshness: 'LIVE',
        archivedAt: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: veh2Id,
        plateNumber: 'ج د 2222',
        fleetCode: 'FLT-22',
        make: 'Mercedes',
        model: 'Sprinter',
        modelYear: 2025,
        color: 'Silver',
        vehicleType: 'VAN',
        seatCapacity: 16,
        status: 'ACTIVE',
        lastLatitude: 30.1234,
        lastLongitude: 31.4321,
        lastSpeedKmh: 55,
        lastHeadingDeg: 180,
        lastGpsRecordedAt: new Date(now.getTime() - 180_000),
        lastGpsReceivedAt: now,
        locationFreshness: 'STALE',
        archivedAt: null,
        createdAt: now,
        updatedAt: now,
      },
    );

    prisma._state.vehicleAssignments.push(
      {
        id: randomUUID(),
        vehicleId: veh1Id,
        driverId: driver1.driverId!,
        assignedByUserId: admin.userId,
        assignedAt: now,
        unassignedAt: null,
        isCurrent: true,
        notes: null,
        createdAt: now,
      },
      {
        id: randomUUID(),
        vehicleId: veh2Id,
        driverId: driver2.driverId!,
        assignedByUserId: admin.userId,
        assignedAt: now,
        unassignedAt: null,
        isCurrent: true,
        notes: null,
        createdAt: now,
      },
    );

    prisma._state.trips.push(
      {
        id: trip1Id,
        tripKind: TripKind.FIXED_ROUTE,
        status: TripStatus.IN_PROGRESS,
        routeId: null,
        vehicleId: veh1Id,
        driverId: driver1.driverId!,
        originNameAr: 'التحرير',
        originLat: 30.04,
        originLng: 31.23,
        destinationNameAr: 'المطار',
        destinationLat: 30.12,
        destinationLng: 31.4,
        scheduledDepartureAt: new Date(now.getTime() + 600_000),
        scheduledArrivalAt: null,
        actualDepartureAt: now,
        actualArrivalAt: null,
        totalSeatCapacity: 14,
        bookedSeatsCount: 2,
        seatPrice: '75.00',
        fullVehiclePrice: '900.00',
        allowSeatBooking: true,
        allowFullVehicleBooking: true,
        cancellationReason: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: trip2Id,
        tripKind: TripKind.FIXED_ROUTE,
        status: TripStatus.DRIVER_ASSIGNED,
        routeId: null,
        vehicleId: veh2Id,
        driverId: driver2.driverId!,
        originNameAr: 'المهندسين',
        originLat: 30.05,
        originLng: 31.2,
        destinationNameAr: 'أكتوبر',
        destinationLat: 29.97,
        destinationLng: 30.94,
        scheduledDepartureAt: new Date(now.getTime() + 1_200_000),
        scheduledArrivalAt: null,
        actualDepartureAt: null,
        actualArrivalAt: null,
        totalSeatCapacity: 16,
        bookedSeatsCount: 1,
        seatPrice: '65.00',
        fullVehiclePrice: '950.00',
        allowSeatBooking: true,
        allowFullVehicleBooking: true,
        cancellationReason: null,
        createdAt: now,
        updatedAt: now,
      },
    );

    prisma._state.bookings.push(
      {
        id: cust1ConfirmedId,
        bookingCode: 'BK-C1-ACTIVE',
        customerId: cust1.userId,
        tripId: trip1Id,
        tripRequestId: null,
        bookingType: BookingType.SEAT,
        status: BookingStatus.CONFIRMED,
        paymentMethod: PaymentMethod.ONLINE,
        paymentStatus: PaymentStatus.PAID,
        seatCount: 2,
        unitPrice: '75.00',
        totalAmount: '150.00',
        currency: 'EGP',
        holdExpiresAt: null,
        confirmedAt: now,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: cust1CancelledId,
        bookingCode: 'BK-C1-CANC',
        customerId: cust1.userId,
        tripId: trip2Id,
        tripRequestId: null,
        bookingType: BookingType.SEAT,
        status: BookingStatus.CANCELLED,
        paymentMethod: PaymentMethod.CASH,
        paymentStatus: PaymentStatus.UNPAID,
        seatCount: 1,
        unitPrice: '65.00',
        totalAmount: '65.00',
        currency: 'EGP',
        holdExpiresAt: null,
        confirmedAt: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: cust2ConfirmedId,
        bookingCode: 'BK-C2-ACTIVE',
        customerId: cust2.userId,
        tripId: trip2Id,
        tripRequestId: null,
        bookingType: BookingType.SEAT,
        status: BookingStatus.PENDING,
        paymentMethod: PaymentMethod.CASH,
        paymentStatus: PaymentStatus.UNPAID,
        seatCount: 1,
        unitPrice: '65.00',
        totalAmount: '65.00',
        currency: 'EGP',
        holdExpiresAt: new Date(now.getTime() + 600_000),
        confirmedAt: null,
        createdAt: now,
        updatedAt: now,
      },
    );

    prisma._state.gpsProviderOutages.push({
      id: randomUUID(),
      providerKey: 'itrack',
      errorCode: 'GPS_PROVIDER_TIMEOUT',
      circuitState: 'OPEN',
      consecutiveFailures: 5,
      message: 'Provider timeout token=should_redact_outage',
      startedAt: now,
      resolvedAt: null,
      createdAt: now,
    });

    // Unauthenticated REST fallback -> 401
    await request(booted.getHttpServer()).get('/api/v1/realtime/snapshot').expect(401);

    // 1. ADMIN snapshot via socket + REST
    const adminSock = trackSocket(connectSocket(baseUrl, { token: admin.token }));
    await waitForConnectAndReady(adminSock);
    const adminEmitP = waitForEvent<Record<string, unknown>>(adminSock, 'realtime:snapshot');
    const adminAck = (await adminSock.emitWithAck(REALTIME_CLIENT_EVENTS.SYNC_SNAPSHOT, {})) as {
      ok: boolean;
      data: Record<string, unknown>;
    };
    const adminEmitted = await adminEmitP;
    expect(adminAck.ok).toBe(true);
    expect(adminAck.data.role).toBe('ADMIN');
    expect(adminEmitted.role).toBe('ADMIN');
    expect((adminAck.data.fleet as { total: number }).total).toBe(2);
    expect((adminAck.data.openOutages as Array<{ message: string }>)[0]?.message).not.toContain(
      'should_redact_outage',
    );
    expect(typeof adminAck.data.generatedAtUtc).toBe('string');

    const adminRest = await request(booted.getHttpServer())
      .get('/api/v1/realtime/snapshot')
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200);
    expect(adminRest.body.role).toBe('ADMIN');
    expect(adminRest.body.fleet.total).toBe(2);

    // 2. DRIVER snapshot via socket + REST (strictly own vehicle & own trips)
    const driverSock = trackSocket(connectSocket(baseUrl, { token: driver1.token }));
    await waitForConnectAndReady(driverSock);
    const driverAck = (await driverSock.emitWithAck(REALTIME_CLIENT_EVENTS.SYNC_SNAPSHOT, {})) as {
      ok: boolean;
      data: {
        role: string;
        vehicle: { vehicleId: string; locationFreshness: string } | null;
        trips: Array<{ id: string }>;
      };
    };
    expect(driverAck.ok).toBe(true);
    expect(driverAck.data.role).toBe('DRIVER');
    expect(driverAck.data.vehicle?.vehicleId).toBe(veh1Id);
    expect(driverAck.data.vehicle?.locationFreshness).toBe('LIVE');
    expect(driverAck.data.trips.map((t) => t.id)).toEqual([trip1Id]);

    const driverRest = await request(booted.getHttpServer())
      .get('/api/v1/realtime/snapshot')
      .set('Authorization', `Bearer ${driver1.token}`)
      .expect(200);
    expect(driverRest.body.vehicle.vehicleId).toBe(veh1Id);
    expect(driverRest.body.trips.map((t: { id: string }) => t.id)).toEqual([trip1Id]);

    // 3. CUSTOMER snapshot via socket + REST (strictly own PENDING/CONFIRMED bookings + sanitized trip marker; ZERO vehicleId/driverId/phone/unrelated fleet)
    const custSock = trackSocket(connectSocket(baseUrl, { token: cust1.token }));
    await waitForConnectAndReady(custSock);
    const custEmitP = waitForEvent<Record<string, unknown>>(custSock, 'realtime:snapshot');
    const custAck = (await custSock.emitWithAck(REALTIME_CLIENT_EVENTS.SYNC_SNAPSHOT, {})) as {
      ok: boolean;
      data: {
        role: string;
        bookings: Array<{ bookingId: string; tripId: string }>;
        trackedTrips: Array<{ tripId: string; marker: { latitude: number; longitude: number } | null }>;
      };
    };
    await custEmitP;
    expect(custAck.ok).toBe(true);
    expect(custAck.data.role).toBe('CUSTOMER');
    expect(custAck.data.bookings).toHaveLength(1);
    expect(custAck.data.bookings[0]?.bookingId).toBe(cust1ConfirmedId);
    expect(custAck.data.trackedTrips).toHaveLength(1);
    expect(custAck.data.trackedTrips[0]?.tripId).toBe(trip1Id);
    expect(custAck.data.trackedTrips[0]?.marker?.latitude).toBe(30.0444);

    const custSerialized = JSON.stringify(custAck.data);
    expect(custSerialized).not.toContain(veh1Id);
    expect(custSerialized).not.toContain(veh2Id);
    expect(custSerialized).not.toContain(driver1.driverId!);
    expect(custSerialized).not.toContain(driver2.driverId!);
    expect(custSerialized).not.toContain(cust2ConfirmedId);
    expect(custSerialized).not.toContain(cust1CancelledId);
    expect(custSerialized).not.toContain('vehicleId');
    expect(custSerialized).not.toContain('driverId');
    expect(custSerialized).not.toContain(driver1.user.phone);

    const custRest = await request(booted.getHttpServer())
      .get('/api/v1/realtime/snapshot')
      .set('Authorization', `Bearer ${cust1.token}`)
      .expect(200);
    expect(custRest.body.bookings).toHaveLength(1);
    expect(custRest.body.trackedTrips).toHaveLength(1);
    expect(JSON.stringify(custRest.body)).not.toContain('vehicleId');
    expect(JSON.stringify(custRest.body)).not.toContain('driverId');
  });

  it('exposes Phase 4 RealtimePublisherService methods delivering scoped payloads without secret leakage', async () => {
    const booted = await bootAppWithSocketServer();
    const publisher = booted.get(RealtimePublisherService);

    const admin = await seedUserWithToken(booted, prisma, { role: 'ADMIN' });
    const driver = await seedUserWithToken(booted, prisma, { role: 'DRIVER' });
    const customer = await seedUserWithToken(booted, prisma, { role: 'CUSTOMER' });

    const tripId = randomUUID();
    const bookingId = randomUUID();
    const tripRequestId = randomUUID();

    prisma._state.trips.push({
      id: tripId,
      tripKind: TripKind.FIXED_ROUTE,
      status: TripStatus.IN_PROGRESS,
      routeId: null,
      vehicleId: randomUUID(),
      driverId: driver.driverId!,
      originNameAr: 'أ',
      originLat: 30,
      originLng: 31,
      destinationNameAr: 'ب',
      destinationLat: 30.1,
      destinationLng: 31.1,
      scheduledDepartureAt: new Date(),
      scheduledArrivalAt: null,
      actualDepartureAt: null,
      actualArrivalAt: null,
      totalSeatCapacity: 10,
      bookedSeatsCount: 1,
      seatPrice: '50.00',
      fullVehiclePrice: '400.00',
      allowSeatBooking: true,
      allowFullVehicleBooking: true,
      cancellationReason: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    prisma._state.bookings.push({
      id: bookingId,
      bookingCode: 'BK-PUB-1',
      customerId: customer.userId,
      tripId,
      tripRequestId: null,
      bookingType: BookingType.SEAT,
      status: BookingStatus.CONFIRMED,
      paymentMethod: PaymentMethod.CASH,
      paymentStatus: PaymentStatus.UNPAID,
      seatCount: 1,
      unitPrice: '50.00',
      totalAmount: '50.00',
      currency: 'EGP',
      holdExpiresAt: null,
      confirmedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const adminSock = trackSocket(connectSocket(baseUrl, { token: admin.token }));
    const driverSock = trackSocket(connectSocket(baseUrl, { token: driver.token }));
    const custSock = trackSocket(connectSocket(baseUrl, { token: customer.token }));
    await Promise.all([
      waitForConnectAndReady(adminSock),
      waitForConnectAndReady(driverSock),
      waitForConnectAndReady(custSock),
    ]);

    await custSock.emitWithAck(REALTIME_CLIENT_EVENTS.SUBSCRIBE_TRIP, { tripId });
    await custSock.emitWithAck(REALTIME_CLIENT_EVENTS.SUBSCRIBE_BOOKING, { bookingId });

    // 1. publishTripStatusUpdated
    const tripEvtP = waitForEvent<Record<string, unknown>>(custSock, 'trip.status.updated');
    const drvTripEvtP = waitForEvent<Record<string, unknown>>(driverSock, 'trip.status.updated');
    publisher.publishTripStatusUpdated({
      tripId,
      driverId: driver.driverId,
      previousStatus: TripStatus.READY,
      status: TripStatus.IN_PROGRESS,
      updatedAt: new Date().toISOString(),
    });
    const custTripEvt = await tripEvtP;
    expect(custTripEvt.status).toBe(TripStatus.IN_PROGRESS);
    expect(custTripEvt.driverId).toBeUndefined();
    expect((await drvTripEvtP).tripId).toBe(tripId);

    // 2. publishTripRequestUpdated
    const reqEvtP = waitForEvent<Record<string, unknown>>(custSock, 'trip_request.updated');
    publisher.publishTripRequestUpdated({
      tripRequestId,
      customerId: customer.userId,
      previousStatus: TripRequestStatus.OPEN,
      status: TripRequestStatus.ACCEPTED,
      acceptedByDriverId: driver.driverId,
      tripId,
      updatedAt: new Date().toISOString(),
    });
    expect((await reqEvtP).status).toBe(TripRequestStatus.ACCEPTED);

    // 3. publishBookingUpdated
    const bkEvtP = waitForEvent<Record<string, unknown>>(custSock, 'booking.updated');
    publisher.publishBookingUpdated({
      bookingId,
      bookingCode: 'BK-PUB-1',
      customerId: customer.userId,
      tripId,
      driverId: driver.driverId,
      previousStatus: BookingStatus.PENDING,
      status: BookingStatus.CONFIRMED,
      paymentStatus: PaymentStatus.PAID,
      updatedAt: new Date().toISOString(),
    });
    expect((await bkEvtP).status).toBe(BookingStatus.CONFIRMED);

    // 4. publishNotificationCreated
    const notifEvtP = waitForEvent<Record<string, unknown>>(custSock, 'notification.created');
    publisher.publishNotificationCreated({
      notificationId: randomUUID(),
      userId: customer.userId,
      type: NotificationType.BOOKING_CONFIRMED,
      titleAr: 'تم تأكيد الحجز',
      bodyAr: 'رحلتك مؤكدة الآن secret=should_be_redacted',
      entityType: 'Booking',
      entityId: bookingId,
      createdAt: new Date().toISOString(),
    });
    const notif = await notifEvtP;
    expect(notif.type).toBe(NotificationType.BOOKING_CONFIRMED);
    expect(String(notif.bodyAr)).not.toContain('should_be_redacted');
  });

  it('omits customer trackedTrips[].marker and live trip GPS updates on SCHEDULED/ACCEPTING_REQUESTS/COMPLETED/CANCELLED trips even with pre-assigned vehicle, returning live coordinates only in DRIVER_ASSIGNED/READY/IN_PROGRESS', async () => {
    const booted = await bootAppWithSocketServer();
    const gpsEvents = booted.get(GpsEventsService);

    const admin = await seedUserWithToken(booted, prisma, { role: 'ADMIN' });
    const driver = await seedUserWithToken(booted, prisma, { role: 'DRIVER' });
    const customer = await seedUserWithToken(booted, prisma, { role: 'CUSTOMER' });

    const now = new Date();
    const vehicleId = randomUUID();
    const deviceId = randomUUID();
    const tripId = randomUUID();
    const bookingId = randomUUID();

    prisma._state.vehicles.push({
      id: vehicleId,
      plateNumber: 'س ق م 777',
      fleetCode: 'FLT-777',
      make: 'Toyota',
      model: 'HiAce',
      modelYear: 2025,
      color: 'White',
      vehicleType: 'MICROBUS',
      seatCapacity: 14,
      status: 'ACTIVE',
      lastLatitude: 30.0444,
      lastLongitude: 31.2357,
      lastSpeedKmh: 42,
      lastHeadingDeg: 95,
      lastGpsRecordedAt: new Date(now.getTime() - 5_000),
      lastGpsReceivedAt: now,
      locationFreshness: 'LIVE',
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    });

    const tripRow: MockTripRow = {
      id: tripId,
      tripKind: TripKind.FIXED_ROUTE,
      status: TripStatus.SCHEDULED,
      routeId: null,
      vehicleId,
      driverId: driver.driverId!,
      originNameAr: 'وسط البلد',
      originLat: 30.04,
      originLng: 31.23,
      destinationNameAr: 'مدينة نصر',
      destinationLat: 30.06,
      destinationLng: 31.33,
      scheduledDepartureAt: new Date(now.getTime() + 1_800_000),
      scheduledArrivalAt: null,
      actualDepartureAt: null,
      actualArrivalAt: null,
      totalSeatCapacity: 14,
      bookedSeatsCount: 1,
      seatPrice: '70.00',
      fullVehiclePrice: '900.00',
      allowSeatBooking: true,
      allowFullVehicleBooking: true,
      cancellationReason: null,
      createdAt: now,
      updatedAt: now,
    };
    prisma._state.trips.push(tripRow);

    prisma._state.bookings.push({
      id: bookingId,
      bookingCode: 'BK-SCHED-001',
      customerId: customer.userId,
      tripId,
      tripRequestId: null,
      bookingType: BookingType.SEAT,
      status: BookingStatus.CONFIRMED,
      paymentMethod: PaymentMethod.CASH,
      paymentStatus: PaymentStatus.UNPAID,
      seatCount: 1,
      unitPrice: '70.00',
      totalAmount: '70.00',
      currency: 'EGP',
      holdExpiresAt: null,
      confirmedAt: now,
      createdAt: now,
      updatedAt: now,
    });

    const adminSock = trackSocket(connectSocket(baseUrl, { token: admin.token }));
    const custSock = trackSocket(connectSocket(baseUrl, { token: customer.token }));
    await Promise.all([waitForConnectAndReady(adminSock), waitForConnectAndReady(custSock)]);

    // Customer joins trip:<tripId> room (to observe lifecycle transitions), must NOT get GPS markers pre-dispatch
    expect(
      await custSock.emitWithAck(REALTIME_CLIENT_EVENTS.SUBSCRIBE_TRIP, { tripId }),
    ).toMatchObject({ ok: true, data: { room: tripRoom(tripId) } });

    const custGotScheduledGps = vi.fn();
    custSock.on('gps.position.updated', custGotScheduledGps);

    // Non-tracking statuses must all return marker === null in sync:snapshot & REST snapshot
    for (const nonTrackingStatus of [
      TripStatus.SCHEDULED,
      TripStatus.ACCEPTING_REQUESTS,
      TripStatus.COMPLETED,
      TripStatus.CANCELLED,
    ]) {
      tripRow.status = nonTrackingStatus;

      const sockAck = (await custSock.emitWithAck(REALTIME_CLIENT_EVENTS.SYNC_SNAPSHOT, {})) as {
        ok: boolean;
        data: {
          trackedTrips: Array<{ tripId: string; status: string; marker: unknown }>;
        };
      };
      expect(sockAck.ok).toBe(true);
      expect(sockAck.data.trackedTrips).toHaveLength(1);
      expect(sockAck.data.trackedTrips[0]?.status).toBe(nonTrackingStatus);
      expect(sockAck.data.trackedTrips[0]?.marker).toBeNull();

      const restRes = await request(booted.getHttpServer())
        .get('/api/v1/realtime/snapshot')
        .set('Authorization', `Bearer ${customer.token}`)
        .expect(200);
      expect(restRes.body.trackedTrips).toHaveLength(1);
      expect(restRes.body.trackedTrips[0]?.marker).toBeNull();
    }

    // Live GPS update during SCHEDULED or ACCEPTING_REQUESTS must reach Admin only, NOT customer trip room
    for (const preDispatchStatus of [TripStatus.SCHEDULED, TripStatus.ACCEPTING_REQUESTS]) {
      tripRow.status = preDispatchStatus;
      const adminPosP = waitForEvent<Record<string, unknown>>(adminSock, 'gps.position.updated');
      gpsEvents.emitPositionUpdated({
        vehicleId,
        deviceId,
        externalDeviceId: 'MOCK-777',
        latitude: 30.0501,
        longitude: 31.2401,
        speedKmh: 35,
        headingDeg: 90,
        locationFreshness: LocationFreshness.LIVE,
        source: GpsSource.MOCK_DEV,
        isSpikeFlagged: false,
        recordedAt: new Date(),
        receivedAt: new Date(),
      });
      await adminPosP;
    }
    await new Promise((r) => setTimeout(r, 80));
    expect(custGotScheduledGps).not.toHaveBeenCalled();

    // Active tracking statuses MUST return live coordinates in both snapshot endpoints
    for (const trackingStatus of [
      TripStatus.DRIVER_ASSIGNED,
      TripStatus.READY,
      TripStatus.IN_PROGRESS,
    ]) {
      tripRow.status = trackingStatus;

      const sockAck = (await custSock.emitWithAck(REALTIME_CLIENT_EVENTS.SYNC_SNAPSHOT, {})) as {
        ok: boolean;
        data: {
          trackedTrips: Array<{
            tripId: string;
            status: string;
            marker: {
              latitude: number | null;
              longitude: number | null;
              locationFreshness: string;
            } | null;
          }>;
        };
      };
      expect(sockAck.ok).toBe(true);
      expect(sockAck.data.trackedTrips[0]?.marker).toMatchObject({
        latitude: 30.0444,
        longitude: 31.2357,
        locationFreshness: 'LIVE',
      });

      const restRes = await request(booted.getHttpServer())
        .get('/api/v1/realtime/snapshot')
        .set('Authorization', `Bearer ${customer.token}`)
        .expect(200);
      expect(restRes.body.trackedTrips[0]?.marker).toMatchObject({
        latitude: 30.0444,
        longitude: 31.2357,
        locationFreshness: 'LIVE',
      });
    }

    // Live GPS update once trip is DRIVER_ASSIGNED DOES deliver sanitized marker to customer trip room
    tripRow.status = TripStatus.DRIVER_ASSIGNED;
    const custLivePosP = waitForEvent<Record<string, unknown>>(custSock, 'gps.position.updated');
    gpsEvents.emitPositionUpdated({
      vehicleId,
      deviceId,
      externalDeviceId: 'MOCK-777',
      latitude: 30.0612,
      longitude: 31.2512,
      speedKmh: 48,
      headingDeg: 100,
      locationFreshness: LocationFreshness.LIVE,
      source: GpsSource.MOCK_DEV,
      isSpikeFlagged: false,
      recordedAt: new Date(),
      receivedAt: new Date(),
    });
    const custLivePos = await custLivePosP;
    expect(custLivePos).toMatchObject({
      tripId,
      latitude: 30.0612,
      longitude: 31.2512,
      locationFreshness: 'LIVE',
    });
    expect(custLivePos.vehicleId).toBeUndefined();
    expect(custLivePos.driverId).toBeUndefined();
  });

  it('strips acceptedByDriverId from customer-bound trip_request.updated payload while keeping it for Admin and the assigned Driver', async () => {
    const booted = await bootAppWithSocketServer();
    const publisher = booted.get(RealtimePublisherService);

    const admin = await seedUserWithToken(booted, prisma, { role: 'ADMIN' });
    const assignedDriver = await seedUserWithToken(booted, prisma, { role: 'DRIVER' });
    const otherDriver = await seedUserWithToken(booted, prisma, { role: 'DRIVER' });
    const customer = await seedUserWithToken(booted, prisma, { role: 'CUSTOMER' });

    const adminSock = trackSocket(connectSocket(baseUrl, { token: admin.token }));
    const assignedDriverSock = trackSocket(connectSocket(baseUrl, { token: assignedDriver.token }));
    const otherDriverSock = trackSocket(connectSocket(baseUrl, { token: otherDriver.token }));
    const custSock = trackSocket(connectSocket(baseUrl, { token: customer.token }));

    await Promise.all([
      waitForConnectAndReady(adminSock),
      waitForConnectAndReady(assignedDriverSock),
      waitForConnectAndReady(otherDriverSock),
      waitForConnectAndReady(custSock),
    ]);

    const tripRequestId = randomUUID();
    const tripId = randomUUID();

    const adminEvtP = waitForEvent<Record<string, unknown>>(adminSock, 'trip_request.updated');
    const driverEvtP = waitForEvent<Record<string, unknown>>(
      assignedDriverSock,
      'trip_request.updated',
    );
    const custEvtP = waitForEvent<Record<string, unknown>>(custSock, 'trip_request.updated');
    const otherDriverGotEvt = vi.fn();
    otherDriverSock.on('trip_request.updated', otherDriverGotEvt);

    publisher.publishTripRequestUpdated({
      tripRequestId,
      customerId: customer.userId,
      previousStatus: TripRequestStatus.OPEN,
      status: TripRequestStatus.ACCEPTED,
      acceptedByDriverId: assignedDriver.driverId!,
      tripId,
      updatedAt: '2026-12-08T14:30:00.000Z',
    });

    const [adminEvt, driverEvt, custEvt] = await Promise.all([adminEvtP, driverEvtP, custEvtP]);

    expect(adminEvt).toMatchObject({
      tripRequestId,
      status: TripRequestStatus.ACCEPTED,
      acceptedByDriverId: assignedDriver.driverId!,
      tripId,
    });
    expect(driverEvt).toMatchObject({
      tripRequestId,
      status: TripRequestStatus.ACCEPTED,
      acceptedByDriverId: assignedDriver.driverId!,
      tripId,
    });

    expect(custEvt).toMatchObject({
      tripRequestId,
      status: TripRequestStatus.ACCEPTED,
      driverAssigned: true,
      tripId,
    });
    expect('acceptedByDriverId' in custEvt).toBe(false);
    expect(custEvt.acceptedByDriverId).toBeUndefined();
    expect(JSON.stringify(custEvt)).not.toContain(assignedDriver.driverId!);

    await new Promise((r) => setTimeout(r, 60));
    expect(otherDriverGotEvt).not.toHaveBeenCalled();
  });

  it('cleans up RedisIoAdapter adapterConstructor/clients on close() & dispose() and detaches RealtimeBridgeService listeners even for non-owned subscriber clients', async () => {
    const booted = await bootAppWithSocketServer();

    // 1. RedisIoAdapter close() resets adapterConstructor and closes clients
    const makePair = () => ({
      pub: {
        status: 'ready',
        on: vi.fn(),
        connect: vi.fn().mockResolvedValue(undefined),
        publish: vi.fn().mockResolvedValue(1),
        quit: vi.fn().mockResolvedValue('OK'),
        disconnect: vi.fn(),
      },
      sub: {
        status: 'ready',
        on: vi.fn(),
        connect: vi.fn().mockResolvedValue(undefined),
        subscribe: vi.fn().mockResolvedValue(1),
        pSubscribe: vi.fn().mockResolvedValue(undefined),
        quit: vi.fn().mockResolvedValue('OK'),
        disconnect: vi.fn(),
      },
    });

    const pair1 = makePair();
    const adapter1 = new RedisIoAdapter(booted, {
      corsOrigins: ['http://localhost:3000'],
      enableRedisAdapter: true,
      redisClientFactory: () => ({
        pubClient: pair1.pub as never,
        subClient: pair1.sub as never,
      }),
    });
    expect(await adapter1.connectToRedis()).toBe(true);
    expect(adapter1.isRedisAdapterAttached()).toBe(true);
    await adapter1.close(undefined as never);
    expect(adapter1.isRedisAdapterAttached()).toBe(false);
    expect(pair1.pub.quit).toHaveBeenCalledTimes(1);
    expect(pair1.sub.quit).toHaveBeenCalledTimes(1);

    // 2. RedisIoAdapter dispose() closes Redis clients and resets adapterConstructor
    const pair2 = makePair();
    const adapter2 = new RedisIoAdapter(booted, {
      corsOrigins: ['http://localhost:3000'],
      enableRedisAdapter: true,
      redisClientFactory: () => ({
        pubClient: pair2.pub as never,
        subClient: pair2.sub as never,
      }),
    });
    expect(await adapter2.connectToRedis()).toBe(true);
    expect(adapter2.isRedisAdapterAttached()).toBe(true);
    await adapter2.dispose();
    expect(adapter2.isRedisAdapterAttached()).toBe(false);
    expect(pair2.pub.quit).toHaveBeenCalledTimes(1);
    expect(pair2.sub.quit).toHaveBeenCalledTimes(1);

    // 3. RealtimeBridgeService detaches bound error & message listeners on stopRedisSubscriber() even when ownsSubClient === false
    const bridge = booted.get(RealtimeBridgeService);
    const sharedEmitter = new EventEmitter();
    const nonOwnedSubClient = {
      status: 'ready',
      on: (evt: 'message' | 'error', listener: (...args: unknown[]) => void) =>
        sharedEmitter.on(evt, listener),
      off: (evt: 'message' | 'error', listener: (...args: unknown[]) => void) =>
        sharedEmitter.off(evt, listener),
      subscribe: vi.fn(async () => 1),
      unsubscribe: vi.fn(async () => 1),
      quit: vi.fn(async () => 'OK'),
      disconnect: vi.fn(),
    };

    expect(await bridge.startRedisSubscriber(nonOwnedSubClient)).toBe(true);
    expect(sharedEmitter.listenerCount('error')).toBe(1);
    expect(sharedEmitter.listenerCount('message')).toBe(1);

    await bridge.stopRedisSubscriber();
    expect(sharedEmitter.listenerCount('error')).toBe(0);
    expect(sharedEmitter.listenerCount('message')).toBe(0);
    expect(nonOwnedSubClient.unsubscribe).toHaveBeenCalledWith('fleet:realtime:events');
    expect(nonOwnedSubClient.quit).not.toHaveBeenCalled();
    expect(nonOwnedSubClient.disconnect).not.toHaveBeenCalled();
  });

  it('supports nullable deviceId/externalDeviceId for manual position events and keeps MANUAL_ADMIN/MANUAL_DRIVER snapshots LIVE indefinitely', async () => {
    const parsedNullable = workerGpsPositionUpdatedSchema.parse({
      type: 'gps.position.updated',
      vehicleId: randomUUID(),
      deviceId: null,
      externalDeviceId: null,
      latitude: 30.0561,
      longitude: 31.3301,
      speedKmh: null,
      headingDeg: null,
      locationFreshness: 'LIVE',
      source: 'MANUAL_ADMIN',
      isSpikeFlagged: false,
      recordedAt: '2026-12-12T10:00:00.000Z',
      receivedAt: '2026-12-12T10:00:01.000Z',
    });
    expect(parsedNullable.deviceId).toBeNull();
    expect(parsedNullable.externalDeviceId).toBeNull();

    const booted = await bootAppWithSocketServer();
    const bridge = booted.get(RealtimeBridgeService);
    const admin = await seedUserWithToken(booted, prisma, { role: 'ADMIN' });
    const driver = await seedUserWithToken(booted, prisma, { role: 'DRIVER' });
    const customer = await seedUserWithToken(booted, prisma, { role: 'CUSTOMER' });

    const now = new Date();
    const oldPinTime = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const vehicleId = randomUUID();
    const tripId = randomUUID();

    prisma._state.vehicles.push({
      id: vehicleId,
      plateNumber: 'ي د 7777',
      fleetCode: 'FLT-MAN-RT',
      make: 'Toyota',
      model: 'HiAce',
      modelYear: 2025,
      color: 'White',
      vehicleType: 'MICROBUS',
      seatCapacity: 14,
      status: 'ACTIVE',
      lastLatitude: 30.0561,
      lastLongitude: 31.3301,
      lastSpeedKmh: null,
      lastHeadingDeg: null,
      lastGpsRecordedAt: oldPinTime,
      lastGpsReceivedAt: oldPinTime,
      locationFreshness: 'LIVE',
      positionSource: GpsSource.MANUAL_ADMIN,
      manualZoneNameAr: 'مدينة نصر',
      isManualDispatchEnabled: true,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    });

    prisma._state.vehicleAssignments.push({
      id: randomUUID(),
      vehicleId,
      driverId: driver.driverId!,
      assignedByUserId: admin.userId,
      assignedAt: now,
      unassignedAt: null,
      isCurrent: true,
      notes: null,
      createdAt: now,
    });

    prisma._state.trips.push({
      id: tripId,
      tripKind: 'FIXED_ROUTE',
      status: 'IN_PROGRESS',
      routeId: null,
      vehicleId,
      driverId: driver.driverId!,
      originNameAr: 'مدينة نصر',
      originLat: 30.0561,
      originLng: 31.3301,
      destinationNameAr: 'المعادي',
      destinationLat: 29.96,
      destinationLng: 31.25,
      scheduledDepartureAt: now,
      scheduledArrivalAt: null,
      actualDepartureAt: now,
      actualArrivalAt: null,
      totalSeatCapacity: 14,
      bookedSeatsCount: 1,
      seatPrice: '50.00',
      fullVehiclePrice: '600.00',
      allowSeatBooking: true,
      allowFullVehicleBooking: true,
      cancellationReason: null,
      createdAt: now,
      updatedAt: now,
    });

    prisma._state.bookings.push({
      id: randomUUID(),
      bookingCode: 'BK-MANUAL-RT-01',
      customerId: customer.userId,
      tripId,
      tripRequestId: null,
      bookingType: 'SEAT',
      seatCount: 1,
      unitPrice: '50.00',
      totalAmount: '50.00',
      currency: 'EGP',
      status: 'CONFIRMED',
      paymentStatus: 'UNPAID',
      paymentMethod: 'CASH',
      holdExpiresAt: null,
      confirmedAt: now,
      createdAt: now,
      updatedAt: now,
    });

    // 1. Bridge broadcasts Redis Pub/Sub manual position (deviceId=null, externalDeviceId=null)
    const adminSock = trackSocket(connectSocket(baseUrl, { token: admin.token }));
    const driverSock = trackSocket(connectSocket(baseUrl, { token: driver.token }));
    const custSock = trackSocket(connectSocket(baseUrl, { token: customer.token }));
    await Promise.all([
      waitForConnectAndReady(adminSock),
      waitForConnectAndReady(driverSock),
      waitForConnectAndReady(custSock),
    ]);
    await custSock.emitWithAck(REALTIME_CLIENT_EVENTS.SUBSCRIBE_TRIP, { tripId });

    const adminPosP = waitForEvent<Record<string, unknown>>(adminSock, 'gps.position.updated');
    const driverPosP = waitForEvent<Record<string, unknown>>(driverSock, 'gps.position.updated');
    const custPosP = waitForEvent<Record<string, unknown>>(custSock, 'gps.position.updated');

    await bridge.handleRedisMessage(
      JSON.stringify({
        type: 'gps.position.updated',
        vehicleId,
        deviceId: null,
        externalDeviceId: null,
        latitude: 30.0561,
        longitude: 31.3301,
        speedKmh: null,
        headingDeg: null,
        locationFreshness: 'LIVE',
        source: 'MANUAL_ADMIN',
        isSpikeFlagged: false,
        recordedAt: now.toISOString(),
        receivedAt: now.toISOString(),
      }),
    );

    const adminEvt = await adminPosP;
    const driverEvt = await driverPosP;
    const custEvt = await custPosP;
    expect(adminEvt.deviceId).toBeNull();
    expect(adminEvt.externalDeviceId).toBeNull();
    expect(adminEvt.source).toBe('MANUAL_ADMIN');
    expect(driverEvt.vehicleId).toBe(vehicleId);
    expect(custEvt.locationFreshness).toBe('LIVE');
    expect(custEvt.vehicleId).toBeUndefined();
    expect(custEvt.deviceId).toBeUndefined();

    // 2. Snapshot stays LIVE for MANUAL_ADMIN even with 7-day-old recordedAt
    const driverSnapRes = await request(booted.getHttpServer())
      .get('/api/v1/realtime/snapshot')
      .set('Authorization', `Bearer ${driver.token}`)
      .expect(200);
    expect(driverSnapRes.body.vehicle.locationFreshness).toBe('LIVE');

    const custSnapRes = await request(booted.getHttpServer())
      .get('/api/v1/realtime/snapshot')
      .set('Authorization', `Bearer ${customer.token}`)
      .expect(200);
    expect(custSnapRes.body.trackedTrips[0]?.marker?.locationFreshness).toBe('LIVE');
  });
});
