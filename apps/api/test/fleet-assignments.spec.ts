import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { UserRole } from '@smart-fleet/shared/enums';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { validateEnv } from '../src/config/env';
import { PasswordService } from '../src/modules/auth/password.service';
import { DriversService } from '../src/modules/drivers/drivers.service';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSIONS,
  PERMISSION_CATALOG,
  SYSTEM_ROLE_DEFINITIONS,
} from '../src/modules/rbac/rbac.constants';
import { RedisService } from '../src/modules/redis/redis.service';
import { VehiclesService } from '../src/modules/vehicles/vehicles.service';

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

function createInMemoryFleetPrisma() {
  const users: MockUserRow[] = [];
  const drivers: MockDriverRow[] = [];
  const vehicles: MockVehicleRow[] = [];
  const vehicleAssignments: MockVehicleAssignmentRow[] = [];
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

  function hydrateAssignment(
    row: MockVehicleAssignmentRow,
    include?: Record<string, unknown>,
  ): Record<string, unknown> {
    const out: Record<string, unknown> = { ...row };
    if (include?.vehicle) {
      const v = vehicles.find((item) => item.id === row.vehicleId) ?? null;
      const vCfg =
        typeof include.vehicle === 'object' ? (include.vehicle as { select?: Record<string, unknown> }) : undefined;
      out.vehicle = v ? (vCfg?.select ? applySelect({ ...v }, vCfg.select) : { ...v }) : null;
    }
    if (include?.driver) {
      const d = drivers.find((item) => item.id === row.driverId) ?? null;
      const dCfg =
        typeof include.driver === 'object'
          ? (include.driver as {
              select?: Record<string, unknown>;
              include?: Record<string, unknown>;
            })
          : undefined;
      out.driver = d ? hydrateDriver(d, dCfg?.include, dCfg?.select) : null;
    }
    if (include?.assignedByUser) {
      const u = row.assignedByUserId
        ? users.find((item) => item.id === row.assignedByUserId) ?? null
        : null;
      const uCfg =
        typeof include.assignedByUser === 'object'
          ? (include.assignedByUser as { select?: Record<string, unknown> })
          : undefined;
      out.assignedByUser = u ? (uCfg?.select ? applySelect({ ...u }, uCfg.select) : { ...u }) : null;
    }
    return out;
  }

  function hydrateDriver(
    driver: MockDriverRow,
    include?: Record<string, unknown>,
    select?: Record<string, unknown>,
  ): Record<string, unknown> {
    const out: Record<string, unknown> = { ...driver };
    const userRelationCfg = include?.user ?? select?.user;
    if (userRelationCfg) {
      const u = users.find((item) => item.id === driver.userId) ?? null;
      const uCfg =
        typeof userRelationCfg === 'object'
          ? (userRelationCfg as { select?: Record<string, unknown> })
          : undefined;
      out.user = u ? (uCfg?.select ? applySelect({ ...u }, uCfg.select) : { ...u }) : null;
    }
    const vaRelationCfg = include?.vehicleAssignments ?? select?.vehicleAssignments;
    if (vaRelationCfg) {
      const vaCfg =
        typeof vaRelationCfg === 'object'
          ? (vaRelationCfg as {
              where?: { isCurrent?: boolean };
              take?: number;
              include?: Record<string, unknown>;
              select?: Record<string, unknown>;
            })
          : {};
      let list = vehicleAssignments.filter((va) => va.driverId === driver.id);
      if (vaCfg.where?.isCurrent !== undefined) {
        list = list.filter((va) => va.isCurrent === vaCfg.where?.isCurrent);
      }
      if (typeof vaCfg.take === 'number') {
        list = list.slice(0, vaCfg.take);
      }
      out.vehicleAssignments = list.map((va) => hydrateAssignment(va, vaCfg.include ?? vaCfg.select));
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

  function hydrateVehicle(
    vehicle: MockVehicleRow,
    include?: Record<string, unknown>,
    select?: Record<string, unknown>,
  ): Record<string, unknown> {
    const out: Record<string, unknown> = { ...vehicle };
    const assignmentsCfg = include?.assignments ?? select?.assignments;
    if (assignmentsCfg) {
      const aCfg =
        typeof assignmentsCfg === 'object'
          ? (assignmentsCfg as {
              where?: { isCurrent?: boolean };
              take?: number;
              include?: Record<string, unknown>;
              select?: Record<string, unknown>;
            })
          : {};
      let list = vehicleAssignments.filter((va) => va.vehicleId === vehicle.id);
      if (aCfg.where?.isCurrent !== undefined) {
        list = list.filter((va) => va.isCurrent === aCfg.where?.isCurrent);
      }
      if (typeof aCfg.take === 'number') {
        list = list.slice(0, aCfg.take);
      }
      out.assignments = list.map((va) => hydrateAssignment(va, aCfg.include ?? aCfg.select));
    }
    if (!select) return out;
    const picked = applySelect(out, select);
    if (select.assignments && out.assignments !== undefined) {
      picked.assignments = out.assignments;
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

  function matchesDriverWhere(d: MockDriverRow, where?: Record<string, unknown>): boolean {
    if (!where) return true;
    if (where.id && d.id !== where.id) return false;
    if (where.userId && d.userId !== where.userId) return false;
    if (where.status && d.status !== where.status) return false;
    if (typeof where.isAvailableForFlexible === 'boolean' && d.isAvailableForFlexible !== where.isAvailableForFlexible) {
      return false;
    }
    if (Array.isArray(where.OR)) {
      const owner = users.find((u) => u.id === d.userId);
      const matched = where.OR.some((clause: Record<string, unknown>) => {
        if (clause.licenseNumber && typeof clause.licenseNumber === 'object' && 'contains' in clause.licenseNumber) {
          const needle = String((clause.licenseNumber as { contains: string }).contains).toLowerCase();
          if (d.licenseNumber.toLowerCase().includes(needle)) return true;
        }
        if (clause.user && typeof clause.user === 'object' && owner) {
          const userWhere = clause.user as Record<string, unknown>;
          for (const [field, cond] of Object.entries(userWhere)) {
            if (cond && typeof cond === 'object' && 'contains' in cond) {
              const needle = String((cond as { contains: string }).contains).toLowerCase();
              const val = String((owner as unknown as Record<string, unknown>)[field] ?? '').toLowerCase();
              if (val.includes(needle)) return true;
            }
          }
        }
        return false;
      });
      if (!matched) return false;
    }
    return true;
  }

  function matchesVehicleWhere(v: MockVehicleRow, where?: Record<string, unknown>): boolean {
    if (!where) return true;
    if (where.id && v.id !== where.id) return false;
    if (where.status && v.status !== where.status) return false;
    if (where.vehicleType && v.vehicleType !== where.vehicleType) return false;
    if (Array.isArray(where.OR)) {
      const matched = where.OR.some((clause: Record<string, unknown>) => {
        for (const [field, cond] of Object.entries(clause)) {
          if (cond && typeof cond === 'object' && 'contains' in cond) {
            const needle = String((cond as { contains: string }).contains).toLowerCase();
            const val = String((v as unknown as Record<string, unknown>)[field] ?? '').toLowerCase();
            if (val.includes(needle)) return true;
          }
        }
        return false;
      });
      if (!matched) return false;
    }
    return true;
  }

  const prismaCore = {
    users,
    drivers,
    vehicles,
    vehicleAssignments,
    sessions,
    roles,
    permissions,
    rolePermissions,
    auditLogs,
    $queryRaw: vi.fn().mockResolvedValue([]),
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
      findFirst: vi.fn().mockImplementation(async ({ where }) => {
        return (
          users.find((u) => {
            if (Array.isArray(where?.OR)) {
              return where.OR.some(
                (clause: { phone?: string; email?: string }) =>
                  (clause.phone && u.phone === clause.phone) ||
                  (clause.email && u.email?.toLowerCase() === clause.email.toLowerCase()),
              );
            }
            return where?.id ? u.id === where.id : false;
          }) ?? null
        );
      }),
      create: vi.fn().mockImplementation(async ({ data }) => {
        if (users.some((u) => u.phone === data.phone)) {
          throw makeUniqueError('phone');
        }
        if (data.email && users.some((u) => u.email?.toLowerCase() === String(data.email).toLowerCase())) {
          throw makeUniqueError('email');
        }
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
          emailVerifiedAt: data.emailVerifiedAt ?? null,
          phoneVerifiedAt: data.phoneVerifiedAt ?? null,
          lastLoginAt: data.lastLoginAt ?? null,
          archivedAt: data.archivedAt ?? null,
          createdAt: now,
          updatedAt: now,
        };
        users.push(created);
        return { ...created };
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
          if (where.licenseNumber) return d.licenseNumber === where.licenseNumber;
          return false;
        });
        if (!found) return null;
        return hydrateDriver(found, include, select);
      }),
      findMany: vi.fn().mockImplementation(async ({ where, include, skip = 0, take = 20 } = {}) => {
        return [...drivers]
          .reverse()
          .filter((d) => matchesDriverWhere(d, where))
          .slice(skip, skip + take)
          .map((d) => hydrateDriver(d, include));
      }),
      count: vi.fn().mockImplementation(async ({ where } = {}) => {
        return drivers.filter((d) => matchesDriverWhere(d, where)).length;
      }),
      create: vi.fn().mockImplementation(async ({ data, include }) => {
        if (drivers.some((d) => d.userId === data.userId)) {
          throw makeUniqueError('user_id');
        }
        if (drivers.some((d) => d.licenseNumber === data.licenseNumber)) {
          throw makeUniqueError('license_number');
        }
        const now = new Date();
        const created: MockDriverRow = {
          id: data.id ?? randomUUID(),
          userId: data.userId,
          licenseNumber: data.licenseNumber,
          licenseExpiryAt: data.licenseExpiryAt instanceof Date ? data.licenseExpiryAt : new Date(data.licenseExpiryAt),
          nationalIdLast4: data.nationalIdLast4 ?? null,
          status: data.status ?? 'OFF_DUTY',
          isAvailableForFlexible: data.isAvailableForFlexible ?? true,
          notes: data.notes ?? null,
          archivedAt: data.archivedAt ?? null,
          createdAt: now,
          updatedAt: now,
        };
        drivers.push(created);
        return hydrateDriver(created, include);
      }),
      update: vi.fn().mockImplementation(async ({ where, data, include }) => {
        const idx = drivers.findIndex((d) => d.id === where.id);
        if (idx === -1) throw new Error('Driver not found');
        if (
          data.licenseNumber &&
          drivers.some((d) => d.id !== where.id && d.licenseNumber === data.licenseNumber)
        ) {
          throw makeUniqueError('license_number');
        }
        const updated: MockDriverRow = {
          ...drivers[idx]!,
          ...data,
          updatedAt: new Date(),
        };
        drivers[idx] = updated;
        return hydrateDriver(updated, include);
      }),
    },
    vehicle: {
      findUnique: vi.fn().mockImplementation(async ({ where, include, select }) => {
        const found = vehicles.find((v) => {
          if (where.id) return v.id === where.id;
          if (where.plateNumber) return v.plateNumber === where.plateNumber;
          if (where.fleetCode) return v.fleetCode === where.fleetCode;
          return false;
        });
        if (!found) return null;
        return hydrateVehicle(found, include, select);
      }),
      findFirst: vi.fn().mockImplementation(async ({ where } = {}) => {
        return (
          vehicles.find((v) => {
            if (Array.isArray(where?.OR)) {
              return where.OR.some(
                (clause: { plateNumber?: string; fleetCode?: string }) =>
                  (clause.plateNumber && v.plateNumber === clause.plateNumber) ||
                  (clause.fleetCode && v.fleetCode === clause.fleetCode),
              );
            }
            return matchesVehicleWhere(v, where);
          }) ?? null
        );
      }),
      findMany: vi.fn().mockImplementation(async ({ where, include, select, skip = 0, take = 20 } = {}) => {
        return [...vehicles]
          .reverse()
          .filter((v) => matchesVehicleWhere(v, where))
          .slice(skip, skip + take)
          .map((v) => hydrateVehicle(v, include, select));
      }),
      count: vi.fn().mockImplementation(async ({ where } = {}) => {
        return vehicles.filter((v) => matchesVehicleWhere(v, where)).length;
      }),
      create: vi.fn().mockImplementation(async ({ data, include, select }) => {
        if (vehicles.some((v) => v.plateNumber === data.plateNumber)) {
          throw makeUniqueError('plate_number');
        }
        if (vehicles.some((v) => v.fleetCode === data.fleetCode)) {
          throw makeUniqueError('fleet_code');
        }
        if (typeof data.seatCapacity !== 'number' || data.seatCapacity <= 0) {
          throw new Error('CHECK constraint vehicles_seat_capacity_pos_chk violated');
        }
        const now = new Date();
        const created: MockVehicleRow = {
          id: data.id ?? randomUUID(),
          plateNumber: data.plateNumber,
          fleetCode: data.fleetCode,
          make: data.make,
          model: data.model,
          modelYear: data.modelYear ?? null,
          color: data.color ?? null,
          vehicleType: data.vehicleType,
          seatCapacity: data.seatCapacity,
          status: data.status ?? 'ACTIVE',
          lastLatitude: null,
          lastLongitude: null,
          lastSpeedKmh: null,
          lastHeadingDeg: null,
          lastGpsRecordedAt: null,
          lastGpsReceivedAt: null,
          locationFreshness: 'UNKNOWN',
          archivedAt: data.archivedAt ?? null,
          createdAt: now,
          updatedAt: now,
        };
        vehicles.push(created);
        return hydrateVehicle(created, include, select);
      }),
      update: vi.fn().mockImplementation(async ({ where, data, include, select }) => {
        const idx = vehicles.findIndex((v) => v.id === where.id);
        if (idx === -1) throw new Error('Vehicle not found');
        if (
          data.plateNumber &&
          vehicles.some((v) => v.id !== where.id && v.plateNumber === data.plateNumber)
        ) {
          throw makeUniqueError('plate_number');
        }
        if (
          data.fleetCode &&
          vehicles.some((v) => v.id !== where.id && v.fleetCode === data.fleetCode)
        ) {
          throw makeUniqueError('fleet_code');
        }
        const updated: MockVehicleRow = {
          ...vehicles[idx]!,
          ...data,
          updatedAt: new Date(),
        };
        if (updated.seatCapacity <= 0) {
          throw new Error('CHECK constraint vehicles_seat_capacity_pos_chk violated');
        }
        vehicles[idx] = updated;
        return hydrateVehicle(updated, include, select);
      }),
    },
    vehicleAssignment: {
      findFirst: vi.fn().mockImplementation(async ({ where, include } = {}) => {
        const found = vehicleAssignments.find((va) => {
          if (where?.id && va.id !== where.id) return false;
          if (where?.vehicleId && va.vehicleId !== where.vehicleId) return false;
          if (where?.driverId && va.driverId !== where.driverId) return false;
          if (typeof where?.isCurrent === 'boolean' && va.isCurrent !== where.isCurrent) return false;
          return true;
        });
        return found ? hydrateAssignment(found, include) : null;
      }),
      findMany: vi.fn().mockImplementation(async ({ where, include, skip = 0, take = 20 } = {}) => {
        const filtered = vehicleAssignments.filter((va) => {
          if (where?.vehicleId && va.vehicleId !== where.vehicleId) return false;
          if (where?.driverId && va.driverId !== where.driverId) return false;
          if (typeof where?.isCurrent === 'boolean' && va.isCurrent !== where.isCurrent) return false;
          return true;
        });
        filtered.sort((a, b) => {
          if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
          const assignedDiff = b.assignedAt.getTime() - a.assignedAt.getTime();
          if (assignedDiff !== 0) return assignedDiff;
          return b.createdAt.getTime() - a.createdAt.getTime();
        });
        return filtered.slice(skip, skip + take).map((va) => hydrateAssignment(va, include));
      }),
      count: vi.fn().mockImplementation(async ({ where } = {}) => {
        return vehicleAssignments.filter((va) => {
          if (where?.vehicleId && va.vehicleId !== where.vehicleId) return false;
          if (where?.driverId && va.driverId !== where.driverId) return false;
          if (typeof where?.isCurrent === 'boolean' && va.isCurrent !== where.isCurrent) return false;
          return true;
        }).length;
      }),
      create: vi.fn().mockImplementation(async ({ data, include }) => {
        const isCurrent = data.isCurrent ?? true;
        const assignedAt = data.assignedAt instanceof Date ? data.assignedAt : new Date(data.assignedAt ?? Date.now());
        const unassignedAt = data.unassignedAt ? new Date(data.unassignedAt) : null;

        if (isCurrent && unassignedAt !== null) {
          throw new Error('CHECK constraint vehicle_assignments_active_dates_chk violated');
        }
        if (isCurrent) {
          if (vehicleAssignments.some((va) => va.vehicleId === data.vehicleId && va.isCurrent)) {
            throw makeUniqueError('vehicle_assignments_active_vehicle_uniq');
          }
          if (vehicleAssignments.some((va) => va.driverId === data.driverId && va.isCurrent)) {
            throw makeUniqueError('vehicle_assignments_active_driver_uniq');
          }
        }
        const created: MockVehicleAssignmentRow = {
          id: data.id ?? randomUUID(),
          vehicleId: data.vehicleId,
          driverId: data.driverId,
          assignedByUserId: data.assignedByUserId ?? null,
          assignedAt,
          unassignedAt,
          isCurrent,
          notes: data.notes ?? null,
          createdAt: new Date(),
        };
        vehicleAssignments.push(created);
        return hydrateAssignment(created, include);
      }),
      update: vi.fn().mockImplementation(async ({ where, data, include }) => {
        const idx = vehicleAssignments.findIndex((va) => va.id === where.id);
        if (idx === -1) throw new Error('Assignment not found');
        const updated: MockVehicleAssignmentRow = {
          ...vehicleAssignments[idx]!,
          ...data,
        };
        vehicleAssignments[idx] = updated;
        return hydrateAssignment(updated, include);
      }),
      updateMany: vi.fn().mockImplementation(async ({ where, data }) => {
        let count = 0;
        for (const va of vehicleAssignments) {
          if (where?.vehicleId && va.vehicleId !== where.vehicleId) continue;
          if (where?.driverId && va.driverId !== where.driverId) continue;
          if (typeof where?.isCurrent === 'boolean' && va.isCurrent !== where.isCurrent) continue;
          if (Array.isArray(where?.OR)) {
            const orMatched = where.OR.some(
              (clause: { vehicleId?: string; driverId?: string }) =>
                (clause.vehicleId && va.vehicleId === clause.vehicleId) ||
                (clause.driverId && va.driverId === clause.driverId),
            );
            if (!orMatched) continue;
          }
          Object.assign(va, data);
          if (va.isCurrent && va.unassignedAt !== null) {
            throw new Error('CHECK constraint vehicle_assignments_active_dates_chk violated');
          }
          count += 1;
        }
        return { count };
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
      findUnique: vi.fn().mockImplementation(async ({ where, include }) => {
        const found = sessions.find(
          (s) =>
            (where.id && s.id === where.id) ||
            (where.refreshTokenHash && s.refreshTokenHash === where.refreshTokenHash),
        );
        if (!found) return null;
        if (include?.user) {
          const user = users.find((u) => u.id === found.userId) ?? null;
          return { ...found, user: user ? hydrateUser(user, { driverProfile: true }) : null };
        }
        return { ...found };
      }),
      updateMany: vi.fn().mockImplementation(async ({ where, data }) => {
        let count = 0;
        for (const s of sessions) {
          if (where.id && s.id !== where.id) continue;
          if (where.userId && s.userId !== where.userId) continue;
          if (where.tokenFamilyId && s.tokenFamilyId !== where.tokenFamilyId) continue;
          if (where.revokedAt === null && s.revokedAt !== null) continue;
          Object.assign(s, data);
          count += 1;
        }
        return { count };
      }),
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

  return {
    ...prismaCore,
    $transaction: async <T>(fn: (tx: typeof prismaCore) => Promise<T>): Promise<T> => {
      const usersSnap = users.map((x) => ({ ...x }));
      const driversSnap = drivers.map((x) => ({ ...x }));
      const vehiclesSnap = vehicles.map((x) => ({ ...x }));
      const assignmentsSnap = vehicleAssignments.map((x) => ({ ...x }));
      const sessionsSnap = sessions.map((x) => ({ ...x }));
      const auditSnap = auditLogs.map((x) => ({ ...x }));
      try {
        return await fn(prismaCore);
      } catch (err) {
        users.splice(0, users.length, ...usersSnap);
        drivers.splice(0, drivers.length, ...driversSnap);
        vehicles.splice(0, vehicles.length, ...vehiclesSnap);
        vehicleAssignments.splice(0, vehicleAssignments.length, ...assignmentsSnap);
        sessions.splice(0, sessions.length, ...sessionsSnap);
        auditLogs.splice(0, auditLogs.length, ...auditSnap);
        throw err;
      }
    },
  };
}

describe('DriversModule, VehiclesModule & Transactional VehicleAssignment History (TDD)', () => {
  let app: INestApplication | undefined;
  let prismaMock: ReturnType<typeof createInMemoryFleetPrisma>;
  let passwordService: PasswordService;

  beforeEach(async () => {
    prismaMock = createInMemoryFleetPrisma();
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
  });

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
  });

  async function seedUser(opts: {
    phone: string;
    email?: string | null;
    password: string;
    fullName: string;
    primaryRole: 'CUSTOMER' | 'DRIVER' | 'ADMIN';
    status?: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
  }) {
    const id = randomUUID();
    const passwordHash = await passwordService.hashPassword(opts.password);
    prismaMock.users.push({
      id,
      email: opts.email ?? null,
      phone: opts.phone,
      passwordHash,
      fullName: opts.fullName,
      primaryRole: opts.primaryRole,
      status: opts.status ?? 'ACTIVE',
      preferredLocale: 'ar',
      emailVerifiedAt: null,
      phoneVerifiedAt: null,
      lastLoginAt: null,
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

  it('rejects unauthenticated requests to all admin fleet and driver self endpoints with 401', async () => {
    const sampleId = randomUUID();

    await request(app!.getHttpServer()).get('/api/v1/admin/drivers').expect(401);
    await request(app!.getHttpServer()).post('/api/v1/admin/drivers').send({}).expect(401);
    await request(app!.getHttpServer()).get(`/api/v1/admin/drivers/${sampleId}`).expect(401);
    await request(app!.getHttpServer()).patch(`/api/v1/admin/drivers/${sampleId}`).send({}).expect(401);

    await request(app!.getHttpServer()).get('/api/v1/driver/me').expect(401);
    await request(app!.getHttpServer()).get('/api/v1/driver/me/vehicle').expect(401);

    await request(app!.getHttpServer()).get('/api/v1/admin/vehicles').expect(401);
    await request(app!.getHttpServer()).post('/api/v1/admin/vehicles').send({}).expect(401);
    await request(app!.getHttpServer()).get(`/api/v1/admin/vehicles/${sampleId}`).expect(401);
    await request(app!.getHttpServer()).patch(`/api/v1/admin/vehicles/${sampleId}`).send({}).expect(401);
    await request(app!.getHttpServer())
      .post(`/api/v1/admin/vehicles/${sampleId}/assign-driver`)
      .send({})
      .expect(401);
    await request(app!.getHttpServer())
      .post(`/api/v1/admin/vehicles/${sampleId}/unassign-driver`)
      .send({})
      .expect(401);
    await request(app!.getHttpServer())
      .get(`/api/v1/admin/vehicles/${sampleId}/assignments`)
      .expect(401);
  });

  it('creates Driver (new User(DRIVER) + existing non-ADMIN User) and Vehicle while rejecting invalid seatCapacity, invalid Egypt phone, and ADMIN promotion', async () => {
    const admin = await seedUser({
      phone: '+201000000010',
      email: 'fleet.admin@smartfleet.eg',
      password: 'AdminPass#2026',
      fullName: 'مدير الأسطول',
      primaryRole: 'ADMIN',
    });
    const customer = await seedUser({
      phone: '+201000000011',
      email: 'promote.me@smartfleet.eg',
      password: 'CustPass#2026',
      fullName: 'سائق مرشح',
      primaryRole: 'CUSTOMER',
    });
    const adminToken = await loginAs('fleet.admin@smartfleet.eg', 'AdminPass#2026');

    // Invalid Egypt phone rejected
    await request(app!.getHttpServer())
      .post('/api/v1/admin/drivers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        user: {
          fullName: 'سائق برقم خاطئ',
          phone: '01912345678',
          password: 'DriverPass#2026',
        },
        licenseNumber: 'EG-DRV-BADPHONE',
        licenseExpiryAt: '2029-12-31T00:00:00.000Z',
      })
      .expect(400);

    // Cannot promote an ADMIN user into a Driver
    await request(app!.getHttpServer())
      .post('/api/v1/admin/drivers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        userId: admin.id,
        licenseNumber: 'EG-DRV-ADMIN',
        licenseExpiryAt: '2029-12-31T00:00:00.000Z',
      })
      .expect(400);

    // Create Driver + new User(DRIVER) atomically
    const createNewRes = await request(app!.getHttpServer())
      .post('/api/v1/admin/drivers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        user: {
          fullName: 'محمود السيد',
          phone: '01012345678',
          email: 'mahmoud.driver@smartfleet.eg',
          password: 'DriverPass#2026',
          preferredLocale: 'ar',
        },
        licenseNumber: 'EG-LIC-1001',
        licenseExpiryAt: '2029-12-31T00:00:00.000Z',
        nationalIdLast4: '4321',
        status: 'ACTIVE',
      })
      .expect(201);

    expect(createNewRes.body.licenseNumber).toBe('EG-LIC-1001');
    expect(createNewRes.body.user.phone).toBe('+201012345678');
    expect(createNewRes.body.user.primaryRole).toBe(UserRole.DRIVER);
    expect(createNewRes.body.user.passwordHash).toBeUndefined();
    expect(JSON.stringify(createNewRes.body)).not.toContain('scrypt$');

    // Create Driver for existing CUSTOMER User (promotes safely to DRIVER)
    const promoteRes = await request(app!.getHttpServer())
      .post('/api/v1/admin/drivers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        userId: customer.id,
        licenseNumber: 'EG-LIC-1002',
        licenseExpiryAt: '2029-12-31T00:00:00.000Z',
        status: 'ACTIVE',
      })
      .expect(201);

    expect(promoteRes.body.userId).toBe(customer.id);
    expect(promoteRes.body.user.primaryRole).toBe(UserRole.DRIVER);

    // Duplicate licenseNumber -> 409
    await request(app!.getHttpServer())
      .post('/api/v1/admin/drivers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        user: {
          fullName: 'سائق مكرر',
          phone: '01122334455',
          password: 'DriverPass#2026',
        },
        licenseNumber: 'EG-LIC-1001',
        licenseExpiryAt: '2029-12-31T00:00:00.000Z',
      })
      .expect(409);

    // Vehicle creation rejects seatCapacity <= 0 or > 100
    await request(app!.getHttpServer())
      .post('/api/v1/admin/vehicles')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        plateNumber: 'ق هـ أ 123',
        fleetCode: 'BUS-BAD-0',
        make: 'Toyota',
        model: 'HiAce',
        vehicleType: 'MINIBUS',
        seatCapacity: 0,
      })
      .expect(400);

    await request(app!.getHttpServer())
      .post('/api/v1/admin/vehicles')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        plateNumber: 'ق هـ أ 124',
        fleetCode: 'BUS-BAD-101',
        make: 'Toyota',
        model: 'Coaster',
        vehicleType: 'COACH',
        seatCapacity: 101,
      })
      .expect(400);

    const userCountBeforeVehicle = prismaMock.users.length;
    const vehicleRes = await request(app!.getHttpServer())
      .post('/api/v1/admin/vehicles')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        plateNumber: 'أ ب ج 456',
        fleetCode: 'VAN-001',
        make: 'Toyota',
        model: 'HiAce',
        modelYear: 2025,
        color: 'أبيض',
        vehicleType: 'MINIBUS',
        seatCapacity: 14,
      })
      .expect(201);

    expect(vehicleRes.body.plateNumber).toBe('أ ب ج 456');
    expect(vehicleRes.body.fleetCode).toBe('VAN-001');
    expect(vehicleRes.body.seatCapacity).toBe(14);
    expect(vehicleRes.body.status).toBe('ACTIVE');
    // Strict entity separation: creating a vehicle never creates a User row
    expect(prismaMock.users.length).toBe(userCountBeforeVehicle);

    // Admin list/get/update endpoints for drivers and vehicles
    const listDriversRes = await request(app!.getHttpServer())
      .get('/api/v1/admin/drivers?search=EG-LIC-1001&status=ACTIVE')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(listDriversRes.body.items).toHaveLength(1);
    expect(listDriversRes.body.items[0].id).toBe(createNewRes.body.id);
    expect(JSON.stringify(listDriversRes.body)).not.toContain('scrypt$');

    const getDriverRes = await request(app!.getHttpServer())
      .get(`/api/v1/admin/drivers/${createNewRes.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(getDriverRes.body.licenseNumber).toBe('EG-LIC-1001');

    await request(app!.getHttpServer())
      .get(`/api/v1/admin/drivers/${randomUUID()}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(404);

    const listVehiclesRes = await request(app!.getHttpServer())
      .get('/api/v1/admin/vehicles?search=VAN-001&status=ACTIVE')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(listVehiclesRes.body.items).toHaveLength(1);
    expect(listVehiclesRes.body.items[0].id).toBe(vehicleRes.body.id);

    const patchedVehicleRes = await request(app!.getHttpServer())
      .patch(`/api/v1/admin/vehicles/${vehicleRes.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ seatCapacity: 15, color: 'فضي' })
      .expect(200);
    expect(patchedVehicleRes.body.seatCapacity).toBe(15);
    expect(patchedVehicleRes.body.color).toBe('فضي');

    const getVehicleRes = await request(app!.getHttpServer())
      .get(`/api/v1/admin/vehicles/${vehicleRes.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(getVehicleRes.body.seatCapacity).toBe(15);

    // Pagination bounds on drivers & vehicles
    await request(app!.getHttpServer())
      .get('/api/v1/admin/drivers?limit=101')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
    await request(app!.getHttpServer())
      .get('/api/v1/admin/vehicles?page=100001')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
    await request(app!.getHttpServer())
      .get('/api/v1/admin/vehicles/not-a-uuid')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
  });

  it('performs transactional driver swaps preserving historical VehicleAssignment records and rejects SUSPENDED/ARCHIVED drivers or ARCHIVED vehicles', async () => {
    await seedUser({
      phone: '+201000000020',
      email: 'ops.admin@smartfleet.eg',
      password: 'AdminPass#2026',
      fullName: 'مدير التشغيل',
      primaryRole: 'ADMIN',
    });
    const adminToken = await loginAs('ops.admin@smartfleet.eg', 'AdminPass#2026');

    const driverARes = await request(app!.getHttpServer())
      .post('/api/v1/admin/drivers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        user: {
          fullName: 'سائق أول',
          phone: '01033330001',
          password: 'DriverPass#2026',
        },
        licenseNumber: 'LIC-SWAP-1',
        licenseExpiryAt: '2029-01-01T00:00:00.000Z',
        status: 'ACTIVE',
      })
      .expect(201);

    const driverBRes = await request(app!.getHttpServer())
      .post('/api/v1/admin/drivers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        user: {
          fullName: 'سائق ثاني',
          phone: '01033330002',
          password: 'DriverPass#2026',
        },
        licenseNumber: 'LIC-SWAP-2',
        licenseExpiryAt: '2029-01-01T00:00:00.000Z',
        status: 'ACTIVE',
      })
      .expect(201);

    const suspendedDriverRes = await request(app!.getHttpServer())
      .post('/api/v1/admin/drivers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        user: {
          fullName: 'سائق موقوف',
          phone: '01033330003',
          password: 'DriverPass#2026',
        },
        licenseNumber: 'LIC-SUSP-3',
        licenseExpiryAt: '2029-01-01T00:00:00.000Z',
        status: 'ACTIVE',
      })
      .expect(201);

    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/drivers/${suspendedDriverRes.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'SUSPENDED' })
      .expect(200);

    const vehicle1Res = await request(app!.getHttpServer())
      .post('/api/v1/admin/vehicles')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        plateNumber: 'س م ص 101',
        fleetCode: 'FL-101',
        make: 'Mercedes',
        model: 'Sprinter',
        vehicleType: 'MINIBUS',
        seatCapacity: 16,
      })
      .expect(201);

    const vehicle2Res = await request(app!.getHttpServer())
      .post('/api/v1/admin/vehicles')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        plateNumber: 'س م ص 102',
        fleetCode: 'FL-102',
        make: 'Toyota',
        model: 'HiAce',
        vehicleType: 'MINIBUS',
        seatCapacity: 14,
      })
      .expect(201);

    const archivedVehicleRes = await request(app!.getHttpServer())
      .post('/api/v1/admin/vehicles')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        plateNumber: 'س م ص 999',
        fleetCode: 'FL-999',
        make: 'Hyundai',
        model: 'H1',
        vehicleType: 'VAN',
        seatCapacity: 8,
      })
      .expect(201);

    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/vehicles/${archivedVehicleRes.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'ARCHIVED' })
      .expect(200);

    // Reject suspended driver & archived vehicle
    await request(app!.getHttpServer())
      .post(`/api/v1/admin/vehicles/${vehicle1Res.body.id}/assign-driver`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ driverId: suspendedDriverRes.body.id })
      .expect(409);

    await request(app!.getHttpServer())
      .post(`/api/v1/admin/vehicles/${archivedVehicleRes.body.id}/assign-driver`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ driverId: driverARes.body.id })
      .expect(409);

    // Reject ARCHIVED driver and ACTIVE driver whose linked User is SUSPENDED
    const archivedDriverRes = await request(app!.getHttpServer())
      .post('/api/v1/admin/drivers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        user: {
          fullName: 'سائق مؤرشف',
          phone: '01033330004',
          password: 'DriverPass#2026',
        },
        licenseNumber: 'LIC-ARCH-4',
        licenseExpiryAt: '2029-01-01T00:00:00.000Z',
        status: 'ACTIVE',
      })
      .expect(201);
    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/drivers/${archivedDriverRes.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'ARCHIVED' })
      .expect(200);
    await request(app!.getHttpServer())
      .post(`/api/v1/admin/vehicles/${vehicle1Res.body.id}/assign-driver`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ driverId: archivedDriverRes.body.id })
      .expect(409);

    const inactiveUserDriverRes = await request(app!.getHttpServer())
      .post('/api/v1/admin/drivers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        user: {
          fullName: 'سائق حسابه موقوف',
          phone: '01033330005',
          password: 'DriverPass#2026',
        },
        licenseNumber: 'LIC-INACT-5',
        licenseExpiryAt: '2029-01-01T00:00:00.000Z',
        status: 'ACTIVE',
      })
      .expect(201);
    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/users/${inactiveUserDriverRes.body.userId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'SUSPENDED', reason: 'فحص حساب غير نشط' })
      .expect(200);
    await request(app!.getHttpServer())
      .post(`/api/v1/admin/vehicles/${vehicle1Res.body.id}/assign-driver`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ driverId: inactiveUserDriverRes.body.id })
      .expect(409);

    await request(app!.getHttpServer())
      .post(`/api/v1/admin/vehicles/${vehicle1Res.body.id}/assign-driver`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ driverId: randomUUID() })
      .expect(404);

    // Assign Driver A -> Vehicle 1
    const assign1 = await request(app!.getHttpServer())
      .post(`/api/v1/admin/vehicles/${vehicle1Res.body.id}/assign-driver`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ driverId: driverARes.body.id, notes: 'الوردية الصباحية' })
      .expect(200);

    expect(assign1.body.isCurrent).toBe(true);
    expect(assign1.body.unassignedAt).toBeNull();
    expect(assign1.body.driverId).toBe(driverARes.body.id);

    // Idempotent re-assignment of same (Vehicle 1, Driver A) does NOT create a duplicate row
    const assign1Repeat = await request(app!.getHttpServer())
      .post(`/api/v1/admin/vehicles/${vehicle1Res.body.id}/assign-driver`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ driverId: driverARes.body.id, notes: 'الوردية الصباحية' })
      .expect(200);

    expect(assign1Repeat.body.id).toBe(assign1.body.id);
    expect(prismaMock.vehicleAssignments).toHaveLength(1);

    // Swap Vehicle 1 -> Driver B (closes Driver A's assignment, preserves history!)
    const assign2 = await request(app!.getHttpServer())
      .post(`/api/v1/admin/vehicles/${vehicle1Res.body.id}/assign-driver`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ driverId: driverBRes.body.id, notes: 'الوردية المسائية' })
      .expect(200);

    expect(assign2.body.isCurrent).toBe(true);
    expect(assign2.body.driverId).toBe(driverBRes.body.id);

    const historyRes = await request(app!.getHttpServer())
      .get(`/api/v1/admin/vehicles/${vehicle1Res.body.id}/assignments`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(historyRes.body.total).toBe(2);
    expect(historyRes.body.items[0].driverId).toBe(driverBRes.body.id);
    expect(historyRes.body.items[0].isCurrent).toBe(true);
    expect(historyRes.body.items[0].unassignedAt).toBeNull();
    expect(historyRes.body.items[1].driverId).toBe(driverARes.body.id);
    expect(historyRes.body.items[1].isCurrent).toBe(false);
    expect(historyRes.body.items[1].unassignedAt).toBeTruthy();

    // Assign Driver B to Vehicle 2 -> closes Driver B's active assignment on Vehicle 1 atomically!
    const assignBToV2 = await request(app!.getHttpServer())
      .post(`/api/v1/admin/vehicles/${vehicle2Res.body.id}/assign-driver`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ driverId: driverBRes.body.id })
      .expect(200);
    expect(assignBToV2.body.isCurrent).toBe(true);

    const v1ActiveAfterMove = prismaMock.vehicleAssignments.filter(
      (va) => va.vehicleId === vehicle1Res.body.id && va.isCurrent,
    );
    expect(v1ActiveAfterMove).toHaveLength(0);

    // Unassign Vehicle 2 -> closes active assignment + logs VEHICLE_DRIVER_UNASSIGNED
    const unassignRes = await request(app!.getHttpServer())
      .post(`/api/v1/admin/vehicles/${vehicle2Res.body.id}/unassign-driver`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'صيانة دورية' })
      .expect(200);
    expect(unassignRes.body.isCurrent).toBe(false);
    expect(unassignRes.body.unassignedAt).toBeTruthy();

    // Unassigning again when none active -> 409
    await request(app!.getHttpServer())
      .post(`/api/v1/admin/vehicles/${vehicle2Res.body.id}/unassign-driver`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({})
      .expect(409);

    const assignedAudits = prismaMock.auditLogs.filter((a) => a.action === 'VEHICLE_DRIVER_ASSIGNED');
    const unassignedAudits = prismaMock.auditLogs.filter(
      (a) => a.action === 'VEHICLE_DRIVER_UNASSIGNED',
    );
    expect(assignedAudits.length).toBeGreaterThanOrEqual(3);
    expect(unassignedAudits.length).toBeGreaterThanOrEqual(1);
  });

  it('soft-archives Driver and Vehicle without deleting records, closes active assignments, and revokes Driver sessions when user is archived/suspended', async () => {
    await seedUser({
      phone: '+201000000030',
      email: 'archive.admin@smartfleet.eg',
      password: 'AdminPass#2026',
      fullName: 'مدير الأرشفة',
      primaryRole: 'ADMIN',
    });
    const adminToken = await loginAs('archive.admin@smartfleet.eg', 'AdminPass#2026');

    const driver1Res = await request(app!.getHttpServer())
      .post('/api/v1/admin/drivers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        user: {
          fullName: 'سائق للأرشفة',
          phone: '01044440001',
          password: 'DriverPass#2026',
        },
        licenseNumber: 'LIC-ARCH-1',
        licenseExpiryAt: '2029-01-01T00:00:00.000Z',
        status: 'ACTIVE',
      })
      .expect(201);

    // Driver logs in to create an active UserSession
    const driverToken = await loginAs('01044440001', 'DriverPass#2026');
    expect(
      prismaMock.sessions.filter((s) => s.userId === driver1Res.body.userId && s.revokedAt === null),
    ).toHaveLength(1);

    const vehicle1Res = await request(app!.getHttpServer())
      .post('/api/v1/admin/vehicles')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        plateNumber: 'أ ر ش 111',
        fleetCode: 'ARCH-V1',
        make: 'Toyota',
        model: 'HiAce',
        vehicleType: 'MINIBUS',
        seatCapacity: 14,
      })
      .expect(201);

    await request(app!.getHttpServer())
      .post(`/api/v1/admin/vehicles/${vehicle1Res.body.id}/assign-driver`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ driverId: driver1Res.body.id })
      .expect(200);

    // Archive driver AND user -> closes active assignment, revokes active sessions, keeps DB rows!
    const archivedDriver = await request(app!.getHttpServer())
      .patch(`/api/v1/admin/drivers/${driver1Res.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'ARCHIVED', userStatus: 'ARCHIVED', reason: 'انتهاء التعاقد' })
      .expect(200);

    expect(archivedDriver.body.status).toBe('ARCHIVED');
    expect(archivedDriver.body.archivedAt).toBeTruthy();
    expect(prismaMock.drivers.find((d) => d.id === driver1Res.body.id)).toBeDefined();
    expect(
      prismaMock.vehicleAssignments.filter(
        (va) => va.driverId === driver1Res.body.id && va.isCurrent,
      ),
    ).toHaveLength(0);
    expect(
      prismaMock.sessions.filter((s) => s.userId === driver1Res.body.userId && s.revokedAt === null),
    ).toHaveLength(0);

    // Driver's old JWT is rejected immediately (401)
    await request(app!.getHttpServer())
      .get('/api/v1/driver/me')
      .set('Authorization', `Bearer ${driverToken}`)
      .expect(401);

    // Now test archiving a Vehicle while assigned to Driver 2
    const driver2Res = await request(app!.getHttpServer())
      .post('/api/v1/admin/drivers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        user: {
          fullName: 'سائق نشط ثان',
          phone: '01044440002',
          password: 'DriverPass#2026',
        },
        licenseNumber: 'LIC-ARCH-2',
        licenseExpiryAt: '2029-01-01T00:00:00.000Z',
        status: 'ACTIVE',
      })
      .expect(201);

    const vehicle2Res = await request(app!.getHttpServer())
      .post('/api/v1/admin/vehicles')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        plateNumber: 'أ ر ش 222',
        fleetCode: 'ARCH-V2',
        make: 'Toyota',
        model: 'Coaster',
        vehicleType: 'COACH',
        seatCapacity: 28,
      })
      .expect(201);

    await request(app!.getHttpServer())
      .post(`/api/v1/admin/vehicles/${vehicle2Res.body.id}/assign-driver`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ driverId: driver2Res.body.id })
      .expect(200);

    const archivedVehicle = await request(app!.getHttpServer())
      .patch(`/api/v1/admin/vehicles/${vehicle2Res.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'ARCHIVED', reason: 'خروج من الخدمة' })
      .expect(200);

    expect(archivedVehicle.body.status).toBe('ARCHIVED');
    expect(archivedVehicle.body.archivedAt).toBeTruthy();
    expect(prismaMock.vehicles.find((v) => v.id === vehicle2Res.body.id)).toBeDefined();
    expect(
      prismaMock.vehicleAssignments.filter(
        (va) => va.vehicleId === vehicle2Res.body.id && va.isCurrent,
      ),
    ).toHaveLength(0);
    // Assignment history row is preserved!
    expect(
      prismaMock.vehicleAssignments.filter((va) => va.vehicleId === vehicle2Res.body.id),
    ).toHaveLength(1);
  });

  it('scopes /driver/me and /driver/me/vehicle strictly to authenticated DRIVER and blocks DRIVER/CUSTOMER cross-role fleet access with 403', async () => {
    expect(DEFAULT_ROLE_PERMISSIONS[UserRole.DRIVER]).toContain(PERMISSIONS.DRIVER_SELF_READ);
    expect(DEFAULT_ROLE_PERMISSIONS[UserRole.DRIVER]).toContain(
      PERMISSIONS.DRIVER_SELF_VEHICLE_READ,
    );
    expect(DEFAULT_ROLE_PERMISSIONS[UserRole.DRIVER]).not.toContain(PERMISSIONS.DRIVERS_MANAGE);
    expect(DEFAULT_ROLE_PERMISSIONS[UserRole.DRIVER]).not.toContain(PERMISSIONS.VEHICLES_MANAGE);
    expect(DEFAULT_ROLE_PERMISSIONS[UserRole.CUSTOMER]).not.toContain(PERMISSIONS.DRIVER_SELF_READ);
    expect(DEFAULT_ROLE_PERMISSIONS[UserRole.CUSTOMER]).not.toContain(
      PERMISSIONS.DRIVER_SELF_VEHICLE_READ,
    );

    await seedUser({
      phone: '+201000000040',
      email: 'rbac.admin@smartfleet.eg',
      password: 'AdminPass#2026',
      fullName: 'مدير الصلاحيات',
      primaryRole: 'ADMIN',
    });
    await seedUser({
      phone: '+201055550001',
      email: 'cust.rbac@smartfleet.eg',
      password: 'CustPass#2026',
      fullName: 'عميل عادي',
      primaryRole: 'CUSTOMER',
    });

    const adminToken = await loginAs('rbac.admin@smartfleet.eg', 'AdminPass#2026');
    const customerToken = await loginAs('01055550001', 'CustPass#2026');

    const driverARes = await request(app!.getHttpServer())
      .post('/api/v1/admin/drivers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        user: {
          fullName: 'كابتن أحمد',
          phone: '01055550002',
          password: 'DriverPass#2026',
        },
        licenseNumber: 'LIC-SELF-A',
        licenseExpiryAt: '2029-05-01T00:00:00.000Z',
        status: 'ACTIVE',
      })
      .expect(201);

    const driverBRes = await request(app!.getHttpServer())
      .post('/api/v1/admin/drivers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        user: {
          fullName: 'كابتن كريم',
          phone: '01055550003',
          password: 'DriverPass#2026',
        },
        licenseNumber: 'LIC-SELF-B',
        licenseExpiryAt: '2029-05-01T00:00:00.000Z',
        status: 'ACTIVE',
      })
      .expect(201);

    const vehicle1Res = await request(app!.getHttpServer())
      .post('/api/v1/admin/vehicles')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        plateNumber: 'ع ع ع 100',
        fleetCode: 'SELF-V1',
        make: 'Toyota',
        model: 'HiAce',
        vehicleType: 'MINIBUS',
        seatCapacity: 14,
      })
      .expect(201);

    const vehicle2Res = await request(app!.getHttpServer())
      .post('/api/v1/admin/vehicles')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        plateNumber: 'ع ع ع 200',
        fleetCode: 'SELF-V2',
        make: 'Nissan',
        model: 'Urvan',
        vehicleType: 'MINIBUS',
        seatCapacity: 15,
      })
      .expect(201);

    const driverAToken = await loginAs('01055550002', 'DriverPass#2026');
    const driverBToken = await loginAs('01055550003', 'DriverPass#2026');

    // Unassigned driver A sees own profile and null vehicle
    const meARes = await request(app!.getHttpServer())
      .get('/api/v1/driver/me')
      .set('Authorization', `Bearer ${driverAToken}`)
      .expect(200);
    expect(meARes.body.id).toBe(driverARes.body.id);
    expect(meARes.body.user.passwordHash).toBeUndefined();
    expect(meARes.body.currentAssignment).toBeNull();

    const unassignedVehRes = await request(app!.getHttpServer())
      .get('/api/v1/driver/me/vehicle')
      .set('Authorization', `Bearer ${driverAToken}`)
      .expect(200);
    expect(unassignedVehRes.body.driverId).toBe(driverARes.body.id);
    expect(unassignedVehRes.body.vehicle).toBeNull();
    expect(unassignedVehRes.body.assignment).toBeNull();

    // Assign Vehicle 1 -> Driver A and Vehicle 2 -> Driver B
    await request(app!.getHttpServer())
      .post(`/api/v1/admin/vehicles/${vehicle1Res.body.id}/assign-driver`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ driverId: driverARes.body.id })
      .expect(200);
    await request(app!.getHttpServer())
      .post(`/api/v1/admin/vehicles/${vehicle2Res.body.id}/assign-driver`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ driverId: driverBRes.body.id })
      .expect(200);

    // Driver A sees ONLY Vehicle 1, even if attempting query param spoofing for Driver B / Vehicle 2!
    const driverAVehRes = await request(app!.getHttpServer())
      .get(
        `/api/v1/driver/me/vehicle?driverId=${driverBRes.body.id}&vehicleId=${vehicle2Res.body.id}`,
      )
      .set('Authorization', `Bearer ${driverAToken}`)
      .expect(200);
    expect(driverAVehRes.body.driverId).toBe(driverARes.body.id);
    expect(driverAVehRes.body.vehicle.id).toBe(vehicle1Res.body.id);
    expect(driverAVehRes.body.vehicle.plateNumber).toBe('ع ع ع 100');

    const driverBVehRes = await request(app!.getHttpServer())
      .get('/api/v1/driver/me/vehicle')
      .set('Authorization', `Bearer ${driverBToken}`)
      .expect(200);
    expect(driverBVehRes.body.driverId).toBe(driverBRes.body.id);
    expect(driverBVehRes.body.vehicle.id).toBe(vehicle2Res.body.id);

    // Swap Vehicle 1 from Driver A to Driver B -> Driver A immediately sees vehicle: null, Driver B sees Vehicle 1
    await request(app!.getHttpServer())
      .post(`/api/v1/admin/vehicles/${vehicle1Res.body.id}/assign-driver`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ driverId: driverBRes.body.id })
      .expect(200);

    const driverAAfterSwap = await request(app!.getHttpServer())
      .get('/api/v1/driver/me/vehicle')
      .set('Authorization', `Bearer ${driverAToken}`)
      .expect(200);
    expect(driverAAfterSwap.body.assigned).toBe(false);
    expect(driverAAfterSwap.body.vehicle).toBeNull();

    const driverBAfterSwap = await request(app!.getHttpServer())
      .get('/api/v1/driver/me/vehicle')
      .set('Authorization', `Bearer ${driverBToken}`)
      .expect(200);
    expect(driverBAfterSwap.body.assigned).toBe(true);
    expect(driverBAfterSwap.body.vehicle.id).toBe(vehicle1Res.body.id);

    // Driver attempting any admin fleet route -> 403 Forbidden
    await request(app!.getHttpServer())
      .get('/api/v1/admin/drivers')
      .set('Authorization', `Bearer ${driverAToken}`)
      .expect(403);
    await request(app!.getHttpServer())
      .get('/api/v1/admin/vehicles')
      .set('Authorization', `Bearer ${driverAToken}`)
      .expect(403);
    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/vehicles/${vehicle1Res.body.id}`)
      .set('Authorization', `Bearer ${driverAToken}`)
      .send({ color: 'أسود' })
      .expect(403);
    await request(app!.getHttpServer())
      .post(`/api/v1/admin/vehicles/${vehicle2Res.body.id}/assign-driver`)
      .set('Authorization', `Bearer ${driverAToken}`)
      .send({ driverId: driverARes.body.id })
      .expect(403);

    // Customer attempting /driver/me, /driver/me/vehicle, or /admin/* -> 403 Forbidden
    await request(app!.getHttpServer())
      .get('/api/v1/driver/me')
      .set('Authorization', `Bearer ${customerToken}`)
      .expect(403);
    await request(app!.getHttpServer())
      .get('/api/v1/driver/me/vehicle')
      .set('Authorization', `Bearer ${customerToken}`)
      .expect(403);
    await request(app!.getHttpServer())
      .get('/api/v1/admin/drivers')
      .set('Authorization', `Bearer ${customerToken}`)
      .expect(403);
    await request(app!.getHttpServer())
      .get('/api/v1/admin/vehicles')
      .set('Authorization', `Bearer ${customerToken}`)
      .expect(403);

    // Admin attempting driver-only /driver/me/vehicle -> 403 Forbidden
    await request(app!.getHttpServer())
      .get('/api/v1/driver/me/vehicle')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(403);
  });

  it('rolls back transactional swap cleanly if audit persistence fails mid-transaction', async () => {
    const vehiclesService = app!.get(VehiclesService);
    const driversService = app!.get(DriversService);
    const admin = await seedUser({
      phone: '+201000000050',
      email: 'tx.admin@smartfleet.eg',
      password: 'AdminPass#2026',
      fullName: 'مدير المعاملات',
      primaryRole: 'ADMIN',
    });

    const d1 = await driversService.createDriver(
      {
        user: {
          fullName: 'سائق معاملة 1',
          phone: '01066660001',
          password: 'DriverPass#2026',
          preferredLocale: 'ar',
        },
        licenseNumber: 'LIC-TX-1',
        licenseExpiryAt: new Date('2029-01-01T00:00:00.000Z'),
        status: 'ACTIVE',
        isAvailableForFlexible: true,
      },
      { userId: admin.id, actorRole: UserRole.ADMIN },
    );

    const d2 = await driversService.createDriver(
      {
        user: {
          fullName: 'سائق معاملة 2',
          phone: '01066660002',
          password: 'DriverPass#2026',
          preferredLocale: 'ar',
        },
        licenseNumber: 'LIC-TX-2',
        licenseExpiryAt: new Date('2029-01-01T00:00:00.000Z'),
        status: 'ACTIVE',
        isAvailableForFlexible: true,
      },
      { userId: admin.id, actorRole: UserRole.ADMIN },
    );

    const v1 = await vehiclesService.createVehicle(
      {
        plateNumber: 'ت ر ز 101',
        fleetCode: 'TX-V1',
        make: 'Toyota',
        model: 'HiAce',
        vehicleType: 'MINIBUS',
        seatCapacity: 14,
        status: 'ACTIVE',
      },
      { userId: admin.id, actorRole: UserRole.ADMIN },
    );

    const initialAssignment = await vehiclesService.assignDriverToVehicle(
      v1.id,
      d1.id,
      { userId: admin.id, actorRole: UserRole.ADMIN },
      'أول تعيين',
    );
    expect(initialAssignment.isCurrent).toBe(true);

    prismaMock.auditLog.create.mockRejectedValueOnce(new Error('Simulated DB failure'));
    await expect(
      vehiclesService.assignDriverToVehicle(
        v1.id,
        d2.id,
        { userId: admin.id, actorRole: UserRole.ADMIN },
        'تبديل سائق',
      ),
    ).rejects.toThrow('Simulated DB failure');

    // Rollback preserved original active assignment for Driver 1!
    const currentAfterRollback = prismaMock.vehicleAssignments.filter(
      (va) => va.vehicleId === v1.id && va.isCurrent,
    );
    expect(currentAfterRollback).toHaveLength(1);
    expect(currentAfterRollback[0]?.driverId).toBe(d1.id);
  });

  it('acquires deterministic FOR UPDATE row locks via $queryRaw and maps P2002 assignment races to 409 Conflict', async () => {
    const vehiclesService = app!.get(VehiclesService);
    const driversService = app!.get(DriversService);
    const admin = await seedUser({
      phone: '+201000000060',
      email: 'lock.admin@smartfleet.eg',
      password: 'AdminPass#2026',
      fullName: 'مدير الأقفال',
      primaryRole: 'ADMIN',
    });

    const d1 = await driversService.createDriver(
      {
        user: {
          fullName: 'سائق قفل 1',
          phone: '01077770001',
          password: 'DriverPass#2026',
          preferredLocale: 'ar',
        },
        licenseNumber: 'LIC-LOCK-1',
        licenseExpiryAt: new Date('2029-01-01T00:00:00.000Z'),
        status: 'ACTIVE',
        isAvailableForFlexible: true,
      },
      { userId: admin.id, actorRole: UserRole.ADMIN },
    );

    const v1 = await vehiclesService.createVehicle(
      {
        plateNumber: 'ق ف ل 101',
        fleetCode: 'LOCK-V1',
        make: 'Toyota',
        model: 'HiAce',
        vehicleType: 'MINIBUS',
        seatCapacity: 14,
        status: 'ACTIVE',
      },
      { userId: admin.id, actorRole: UserRole.ADMIN },
    );

    prismaMock.$queryRaw.mockClear();

    await vehiclesService.assignDriverToVehicle(
      v1.id,
      d1.id,
      { userId: admin.id, actorRole: UserRole.ADMIN },
      'تعيين بأقفال صفوف',
    );

    const assignLockQueries = prismaMock.$queryRaw.mock.calls.map((call) => ({
      sql: (call[0] as TemplateStringsArray).join('?'),
      param: call[1],
    }));
    expect(assignLockQueries).toEqual([
      { sql: 'SELECT id FROM vehicles WHERE id = ?::uuid FOR UPDATE', param: v1.id },
      { sql: 'SELECT id FROM drivers WHERE id = ?::uuid FOR UPDATE', param: d1.id },
    ]);

    // Unassigning locks the vehicle row FOR UPDATE
    prismaMock.$queryRaw.mockClear();
    await vehiclesService.unassignVehicle(v1.id, { userId: admin.id, actorRole: UserRole.ADMIN });
    expect(
      prismaMock.$queryRaw.mock.calls.map((call) => ({
        sql: (call[0] as TemplateStringsArray).join('?'),
        param: call[1],
      })),
    ).toEqual([{ sql: 'SELECT id FROM vehicles WHERE id = ?::uuid FOR UPDATE', param: v1.id }]);

    // Archiving vehicle / suspending driver also lock target rows FOR UPDATE
    prismaMock.$queryRaw.mockClear();
    await vehiclesService.updateVehicle(
      v1.id,
      { status: 'ARCHIVED' },
      { userId: admin.id, actorRole: UserRole.ADMIN },
    );
    expect(
      prismaMock.$queryRaw.mock.calls.map((call) => ({
        sql: (call[0] as TemplateStringsArray).join('?'),
        param: call[1],
      })),
    ).toEqual([{ sql: 'SELECT id FROM vehicles WHERE id = ?::uuid FOR UPDATE', param: v1.id }]);

    prismaMock.$queryRaw.mockClear();
    await driversService.updateDriver(
      d1.id,
      { status: 'SUSPENDED' },
      { userId: admin.id, actorRole: UserRole.ADMIN },
    );
    expect(
      prismaMock.$queryRaw.mock.calls.map((call) => ({
        sql: (call[0] as TemplateStringsArray).join('?'),
        param: call[1],
      })),
    ).toEqual([{ sql: 'SELECT id FROM drivers WHERE id = ?::uuid FOR UPDATE', param: d1.id }]);

    // P2002 race inside assignDriverToVehicle maps cleanly to 409 ConflictException (not 500)
    const d2 = await driversService.createDriver(
      {
        user: {
          fullName: 'سائق سباق 2',
          phone: '01077770002',
          password: 'DriverPass#2026',
          preferredLocale: 'ar',
        },
        licenseNumber: 'LIC-RACE-2',
        licenseExpiryAt: new Date('2029-01-01T00:00:00.000Z'),
        status: 'ACTIVE',
        isAvailableForFlexible: true,
      },
      { userId: admin.id, actorRole: UserRole.ADMIN },
    );
    const v2 = await vehiclesService.createVehicle(
      {
        plateNumber: 'س ب ق 202',
        fleetCode: 'RACE-V2',
        make: 'Toyota',
        model: 'HiAce',
        vehicleType: 'MINIBUS',
        seatCapacity: 14,
        status: 'ACTIVE',
      },
      { userId: admin.id, actorRole: UserRole.ADMIN },
    );

    prismaMock.vehicleAssignment.create.mockRejectedValueOnce(
      makeUniqueError('vehicle_assignments_active_vehicle_uniq'),
    );
    await expect(
      vehiclesService.assignDriverToVehicle(v2.id, d2.id, {
        userId: admin.id,
        actorRole: UserRole.ADMIN,
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('synchronizes driver.status, disables isAvailableForFlexible, closes active assignments, and preserves user.archivedAt when underlying user is suspended or archived', async () => {
    await seedUser({
      phone: '+201000000070',
      email: 'sync.admin@smartfleet.eg',
      password: 'AdminPass#2026',
      fullName: 'مدير المزامنة',
      primaryRole: 'ADMIN',
    });
    const adminToken = await loginAs('sync.admin@smartfleet.eg', 'AdminPass#2026');

    const driver1Res = await request(app!.getHttpServer())
      .post('/api/v1/admin/drivers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        user: {
          fullName: 'سائق مزامنة إيقاف',
          phone: '01088880001',
          password: 'DriverPass#2026',
        },
        licenseNumber: 'LIC-SYNC-1',
        licenseExpiryAt: '2029-01-01T00:00:00.000Z',
        status: 'ACTIVE',
        isAvailableForFlexible: true,
      })
      .expect(201);

    const driver2Res = await request(app!.getHttpServer())
      .post('/api/v1/admin/drivers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        user: {
          fullName: 'سائق مزامنة أرشفة',
          phone: '01088880002',
          password: 'DriverPass#2026',
        },
        licenseNumber: 'LIC-SYNC-2',
        licenseExpiryAt: '2029-01-01T00:00:00.000Z',
        status: 'ACTIVE',
        isAvailableForFlexible: true,
      })
      .expect(201);

    await loginAs('01088880001', 'DriverPass#2026');
    await loginAs('01088880002', 'DriverPass#2026');

    const v1Res = await request(app!.getHttpServer())
      .post('/api/v1/admin/vehicles')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        plateNumber: 'م ز م 101',
        fleetCode: 'SYNC-V1',
        make: 'Toyota',
        model: 'HiAce',
        vehicleType: 'MINIBUS',
        seatCapacity: 14,
      })
      .expect(201);

    const v2Res = await request(app!.getHttpServer())
      .post('/api/v1/admin/vehicles')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        plateNumber: 'م ز م 102',
        fleetCode: 'SYNC-V2',
        make: 'Toyota',
        model: 'Coaster',
        vehicleType: 'COACH',
        seatCapacity: 28,
      })
      .expect(201);

    await request(app!.getHttpServer())
      .post(`/api/v1/admin/vehicles/${v1Res.body.id}/assign-driver`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ driverId: driver1Res.body.id })
      .expect(200);

    await request(app!.getHttpServer())
      .post(`/api/v1/admin/vehicles/${v2Res.body.id}/assign-driver`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ driverId: driver2Res.body.id })
      .expect(200);

    // 1) Suspending ONLY via userStatus (even with conflicting status/isAvailableForFlexible) enforces SUSPENDED, disables flexible, closes assignment, revokes sessions
    const suspendedRes = await request(app!.getHttpServer())
      .patch(`/api/v1/admin/drivers/${driver1Res.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        userStatus: 'SUSPENDED',
        status: 'ACTIVE',
        isAvailableForFlexible: true,
        reason: 'إيقاف حساب المستخدم',
      })
      .expect(200);

    expect(suspendedRes.body.status).toBe('SUSPENDED');
    expect(suspendedRes.body.isAvailableForFlexible).toBe(false);
    expect(suspendedRes.body.user.status).toBe('SUSPENDED');
    expect(suspendedRes.body.user.archivedAt).toBeNull();
    expect(suspendedRes.body.currentAssignment).toBeNull();
    expect(
      prismaMock.vehicleAssignments.filter(
        (va) => va.driverId === driver1Res.body.id && va.isCurrent,
      ),
    ).toHaveLength(0);
    expect(
      prismaMock.sessions.filter((s) => s.userId === driver1Res.body.userId && s.revokedAt === null),
    ).toHaveLength(0);

    // 2) Archiving via archiveUser: true enforces ARCHIVED, disables flexible, closes assignment, preserves user.archivedAt
    const archivedRes = await request(app!.getHttpServer())
      .patch(`/api/v1/admin/drivers/${driver2Res.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        archiveUser: true,
        reason: 'أرشفة حساب المستخدم',
      })
      .expect(200);

    expect(archivedRes.body.status).toBe('ARCHIVED');
    expect(archivedRes.body.archivedAt).toBeTruthy();
    expect(archivedRes.body.isAvailableForFlexible).toBe(false);
    expect(archivedRes.body.user.status).toBe('ARCHIVED');
    expect(archivedRes.body.user.archivedAt).toBeTruthy();
    expect(archivedRes.body.currentAssignment).toBeNull();
    expect(
      prismaMock.vehicleAssignments.filter(
        (va) => va.driverId === driver2Res.body.id && va.isCurrent,
      ),
    ).toHaveLength(0);
    expect(
      prismaMock.sessions.filter((s) => s.userId === driver2Res.body.userId && s.revokedAt === null),
    ).toHaveLength(0);

    // Re-fetching driver preserves user.archivedAt and re-archiving does not overwrite existing user.archivedAt
    const firstUserArchivedAt = archivedRes.body.user.archivedAt;
    const fetchedArchived = await request(app!.getHttpServer())
      .get(`/api/v1/admin/drivers/${driver2Res.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(fetchedArchived.body.user.archivedAt).toBe(firstUserArchivedAt);

    const reArchived = await request(app!.getHttpServer())
      .patch(`/api/v1/admin/drivers/${driver2Res.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userStatus: 'ARCHIVED' })
      .expect(200);
    expect(reArchived.body.user.archivedAt).toBe(firstUserArchivedAt);
  });

  it('audits idempotent assignment notes updates, rejects reason-only PATCH payloads (400), preserves tie-break ordering, and covers 409/400/404 error paths', async () => {
    const admin = await seedUser({
      phone: '+201000000080',
      email: 'errors.admin@smartfleet.eg',
      password: 'AdminPass#2026',
      fullName: 'مدير الأخطاء',
      primaryRole: 'ADMIN',
    });
    const suspendedCandidate = await seedUser({
      phone: '+201000000081',
      email: 'suspended.candidate@smartfleet.eg',
      password: 'CustPass#2026',
      fullName: 'مرشح موقوف',
      primaryRole: 'CUSTOMER',
      status: 'SUSPENDED',
    });
    const adminToken = await loginAs('errors.admin@smartfleet.eg', 'AdminPass#2026');

    const d1Res = await request(app!.getHttpServer())
      .post('/api/v1/admin/drivers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        user: {
          fullName: 'سائق اختبار أخطاء 1',
          phone: '01099990001',
          email: 'err.drv1@smartfleet.eg',
          password: 'DriverPass#2026',
        },
        licenseNumber: 'LIC-ERR-1',
        licenseExpiryAt: '2029-01-01T00:00:00.000Z',
        status: 'ACTIVE',
      })
      .expect(201);

    const d2Res = await request(app!.getHttpServer())
      .post('/api/v1/admin/drivers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        user: {
          fullName: 'سائق اختبار أخطاء 2',
          phone: '01099990002',
          email: 'err.drv2@smartfleet.eg',
          password: 'DriverPass#2026',
        },
        licenseNumber: 'LIC-ERR-2',
        licenseExpiryAt: '2029-01-01T00:00:00.000Z',
        status: 'ACTIVE',
      })
      .expect(201);

    const v1Res = await request(app!.getHttpServer())
      .post('/api/v1/admin/vehicles')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        plateNumber: 'خ ط أ 101',
        fleetCode: 'ERR-V1',
        make: 'Toyota',
        model: 'HiAce',
        vehicleType: 'MINIBUS',
        seatCapacity: 14,
      })
      .expect(201);

    const v2Res = await request(app!.getHttpServer())
      .post('/api/v1/admin/vehicles')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        plateNumber: 'خ ط أ 102',
        fleetCode: 'ERR-V2',
        make: 'Toyota',
        model: 'Coaster',
        vehicleType: 'COACH',
        seatCapacity: 28,
      })
      .expect(201);

    // 400 when PATCH body contains only { reason } or {}
    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/drivers/${d1Res.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'سبب فقط بدون حقول' })
      .expect(400);

    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/vehicles/${v1Res.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'سبب فقط بدون حقول' })
      .expect(400);

    // 409 duplicate phone, duplicate email, duplicate driver profile, duplicate license
    await request(app!.getHttpServer())
      .post('/api/v1/admin/drivers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        user: {
          fullName: 'هاتف مكرر',
          phone: '01099990001',
          password: 'DriverPass#2026',
        },
        licenseNumber: 'LIC-ERR-DUP-PHONE',
        licenseExpiryAt: '2029-01-01T00:00:00.000Z',
      })
      .expect(409);

    await request(app!.getHttpServer())
      .post('/api/v1/admin/drivers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        user: {
          fullName: 'بريد مكرر',
          phone: '01099990009',
          email: 'err.drv1@smartfleet.eg',
          password: 'DriverPass#2026',
        },
        licenseNumber: 'LIC-ERR-DUP-EMAIL',
        licenseExpiryAt: '2029-01-01T00:00:00.000Z',
      })
      .expect(409);

    await request(app!.getHttpServer())
      .post('/api/v1/admin/drivers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        userId: d1Res.body.userId,
        licenseNumber: 'LIC-ERR-DUP-PROFILE',
        licenseExpiryAt: '2029-01-01T00:00:00.000Z',
      })
      .expect(409);

    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/drivers/${d2Res.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ licenseNumber: 'LIC-ERR-1' })
      .expect(409);

    // 400 creating driver profile for inactive (SUSPENDED) user
    await request(app!.getHttpServer())
      .post('/api/v1/admin/drivers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        userId: suspendedCandidate.id,
        licenseNumber: 'LIC-ERR-SUSP-USER',
        licenseExpiryAt: '2029-01-01T00:00:00.000Z',
      })
      .expect(400);

    // 409 duplicate plateNumber / fleetCode on create & update
    await request(app!.getHttpServer())
      .post('/api/v1/admin/vehicles')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        plateNumber: 'خ ط أ 101',
        fleetCode: 'ERR-V-NEW',
        make: 'Toyota',
        model: 'HiAce',
        vehicleType: 'MINIBUS',
        seatCapacity: 14,
      })
      .expect(409);

    await request(app!.getHttpServer())
      .patch(`/api/v1/admin/vehicles/${v2Res.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ plateNumber: 'خ ط أ 101' })
      .expect(409);

    // 404 on unassign-driver when vehicle is missing
    await request(app!.getHttpServer())
      .post(`/api/v1/admin/vehicles/${randomUUID()}/unassign-driver`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'مركبة غير موجودة' })
      .expect(404);

    // Idempotent assignDriverToVehicle updates notes AND writes an AuditLog entry
    const firstAssign = await request(app!.getHttpServer())
      .post(`/api/v1/admin/vehicles/${v1Res.body.id}/assign-driver`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ driverId: d1Res.body.id, notes: 'ملاحظة أولى' })
      .expect(200);

    const auditCountBeforeNotesUpdate = prismaMock.auditLogs.length;
    const notesUpdatedAssign = await request(app!.getHttpServer())
      .post(`/api/v1/admin/vehicles/${v1Res.body.id}/assign-driver`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ driverId: d1Res.body.id, notes: 'ملاحظة محدثة' })
      .expect(200);

    expect(notesUpdatedAssign.body.id).toBe(firstAssign.body.id);
    expect(notesUpdatedAssign.body.notes).toBe('ملاحظة محدثة');
    expect(prismaMock.auditLogs.length).toBe(auditCountBeforeNotesUpdate + 1);
    const lastAudit = prismaMock.auditLogs[prismaMock.auditLogs.length - 1]!;
    expect(lastAudit.entityType).toBe('VehicleAssignment');
    expect(lastAudit.entityId).toBe(firstAssign.body.id);
    expect(lastAudit.afterState).toMatchObject({ notes: 'ملاحظة محدثة' });

    // Tie-breaker orderBy: two closed assignments sharing the exact same assignedAt sort by createdAt desc
    const tiedAssignedAt = new Date('2026-01-01T10:00:00.000Z');
    prismaMock.vehicleAssignments.push(
      {
        id: randomUUID(),
        vehicleId: v2Res.body.id,
        driverId: d1Res.body.id,
        assignedByUserId: admin.id,
        assignedAt: tiedAssignedAt,
        unassignedAt: new Date('2026-01-01T11:00:00.000Z'),
        isCurrent: false,
        notes: 'أقدم createdAt',
        createdAt: new Date('2026-01-01T10:00:01.000Z'),
      },
      {
        id: randomUUID(),
        vehicleId: v2Res.body.id,
        driverId: d2Res.body.id,
        assignedByUserId: admin.id,
        assignedAt: tiedAssignedAt,
        unassignedAt: new Date('2026-01-01T12:00:00.000Z'),
        isCurrent: false,
        notes: 'أحدث createdAt',
        createdAt: new Date('2026-01-01T10:00:05.000Z'),
      },
    );

    const tieHistoryRes = await request(app!.getHttpServer())
      .get(`/api/v1/admin/vehicles/${v2Res.body.id}/assignments`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(tieHistoryRes.body.items[0].notes).toBe('أحدث createdAt');
    expect(tieHistoryRes.body.items[1].notes).toBe('أقدم createdAt');
  });
});
