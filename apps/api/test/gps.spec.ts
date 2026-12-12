import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type INestApplication, ServiceUnavailableException } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import {
  GpsErrorCode,
  GpsSource,
  LocationFreshness,
} from '@smart-fleet/shared/enums';
import { CAIRO_HUB_PRESETS } from '@smart-fleet/shared/contracts/gps';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { validateEnv } from '../src/config/env';
import { PasswordService } from '../src/modules/auth/password.service';
import { GpsEventsService } from '../src/modules/gps/gps.events';
import { GpsIngestionService } from '../src/modules/gps/gps-ingestion.service';
import { GpsModule } from '../src/modules/gps/gps.module';
import { GpsProviderError } from '../src/modules/gps/gps-provider.interface';
import { GpsProviderRegistry } from '../src/modules/gps/gps-provider.registry';
import { GpsService } from '../src/modules/gps/gps.service';
import { ITrackGpsAdapter } from '../src/modules/gps/providers/itrack-gps.adapter';
import { MockGpsProvider } from '../src/modules/gps/providers/mock-gps.provider';
import { HealthModule } from '../src/modules/health/health.module';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_CATALOG,
  SYSTEM_ROLE_DEFINITIONS,
} from '../src/modules/rbac/rbac.constants';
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
  positionSource:
    | 'ITRACK_WEBHOOK'
    | 'ITRACK_POLL'
    | 'MOCK_DEV'
    | 'MANUAL_ADMIN'
    | 'MANUAL_DRIVER'
    | null;
  manualZoneNameAr: string | null;
  isManualDispatchEnabled: boolean;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface MockTripRow {
  id: string;
  driverId: string | null;
  vehicleId: string | null;
  status: string;
  scheduledDepartureAt: Date;
  createdAt: Date;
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

interface MockGpsPositionRow {
  id: string;
  vehicleId: string;
  deviceId: string | null;
  latitude: number;
  longitude: number;
  speedKmh: number | null;
  headingDeg: number | null;
  source: 'ITRACK_WEBHOOK' | 'ITRACK_POLL' | 'MOCK_DEV' | 'MANUAL_ADMIN' | 'MANUAL_DRIVER';
  freshnessAtIngest: 'LIVE' | 'STALE' | 'OFFLINE' | 'UNKNOWN';
  isSpikeFlagged: boolean;
  rawPayloadHash: string | null;
  recordedAt: Date;
  receivedAt: Date;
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

function makeUniqueError(target: string) {
  return Object.assign(new Error(`Unique constraint failed on ${target}`), {
    code: 'P2002',
    meta: { target: [target] },
  });
}

function createInMemoryGpsPrisma() {
  const users: MockUserRow[] = [];
  const drivers: MockDriverRow[] = [];
  const vehicles: MockVehicleRow[] = [];
  const vehicleAssignments: MockVehicleAssignmentRow[] = [];
  const trips: MockTripRow[] = [];
  const gpsDevices: MockGpsDeviceRow[] = [];
  const gpsPositions: MockGpsPositionRow[] = [];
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
          : { id: drv.id, status: drv.status }
        : null;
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

    if (!select) return out;
    const picked = applySelect(out, select);
    if (select.gpsDevice && out.gpsDevice !== undefined) picked.gpsDevice = out.gpsDevice;
    if (select.assignments && out.assignments !== undefined) picked.assignments = out.assignments;
    return picked;
  }

  function hydrateGpsDevice(
    device: MockGpsDeviceRow,
    include?: Record<string, unknown>,
    select?: Record<string, unknown>,
  ): Record<string, unknown> {
    const out: Record<string, unknown> = { ...device };
    const vehCfg = include?.vehicle ?? select?.vehicle;
    if (vehCfg) {
      const v = device.vehicleId
        ? vehicles.find((item) => item.id === device.vehicleId) ?? null
        : null;
      const cfg =
        typeof vehCfg === 'object' ? (vehCfg as { select?: Record<string, unknown> }) : undefined;
      out.vehicle = v ? (cfg?.select ? applySelect({ ...v }, cfg.select) : { ...v }) : null;
    }

    if (!select) return out;
    const picked = applySelect(out, select);
    if (select.vehicle && out.vehicle !== undefined) picked.vehicle = out.vehicle;
    return picked;
  }

  function matchesDeviceWhere(d: MockGpsDeviceRow, where?: Record<string, unknown>): boolean {
    if (!where) return true;
    if (where.id && d.id !== where.id) return false;
    if (where.providerKey && d.providerKey !== where.providerKey) return false;
    if (where.externalDeviceId && d.externalDeviceId !== where.externalDeviceId) return false;
    if (typeof where.isActive === 'boolean' && d.isActive !== where.isActive) return false;
    if (where.lastFreshness && d.lastFreshness !== where.lastFreshness) return false;
    if (where.vehicleId !== undefined) {
      if (where.vehicleId === null && d.vehicleId !== null) return false;
      if (
        typeof where.vehicleId === 'object' &&
        where.vehicleId !== null &&
        'not' in where.vehicleId &&
        (where.vehicleId as { not: unknown }).not === null &&
        d.vehicleId === null
      ) {
        return false;
      }
      if (typeof where.vehicleId === 'string' && d.vehicleId !== where.vehicleId) return false;
    }
    if (Array.isArray(where.OR)) {
      const matched = where.OR.some((clause: Record<string, unknown>) => {
        for (const [field, cond] of Object.entries(clause)) {
          if (field === 'vehicle' && cond && typeof cond === 'object') {
            const v = d.vehicleId ? vehicles.find((item) => item.id === d.vehicleId) : null;
            if (!v) continue;
            for (const [vf, vCond] of Object.entries(cond as Record<string, unknown>)) {
              if (vCond && typeof vCond === 'object' && 'contains' in vCond) {
                const needle = String((vCond as { contains: string }).contains).toLowerCase();
                const val = String((v as unknown as Record<string, unknown>)[vf] ?? '').toLowerCase();
                if (val.includes(needle)) return true;
              }
            }
          } else if (cond && typeof cond === 'object' && 'contains' in cond) {
            const needle = String((cond as { contains: string }).contains).toLowerCase();
            const val = String((d as unknown as Record<string, unknown>)[field] ?? '').toLowerCase();
            if (val.includes(needle)) return true;
          }
        }
        return false;
      });
      if (!matched) return false;
    }
    return true;
  }

  type SqlBool = boolean | null; // null represents SQL UNKNOWN under 3-valued logic

  function sqlAnd(a: SqlBool, b: SqlBool): SqlBool {
    if (a === false || b === false) return false;
    if (a === null || b === null) return null;
    return true;
  }

  function sqlOr(a: SqlBool, b: SqlBool): SqlBool {
    if (a === true || b === true) return true;
    if (a === null || b === null) return null;
    return false;
  }

  function sqlNot(a: SqlBool): SqlBool {
    if (a === null) return null;
    return !a;
  }

  function evalScalarFilter3Valued(actual: unknown, cond: unknown): SqlBool {
    if (cond === null) {
      return actual === null;
    }
    if (cond instanceof Date) {
      if (actual === null || actual === undefined) return null;
      return actual instanceof Date && actual.getTime() === cond.getTime();
    }
    if (typeof cond !== 'object') {
      if (actual === null || actual === undefined) return null;
      return actual === cond;
    }

    const obj = cond as {
      equals?: unknown;
      not?: unknown;
      in?: unknown[];
      notIn?: unknown[];
      contains?: string;
    };
    let acc: SqlBool = true;

    if ('equals' in obj) {
      const eqRes: SqlBool =
        obj.equals === null
          ? actual === null
          : actual === null || actual === undefined
            ? null
            : obj.equals instanceof Date
              ? actual instanceof Date && actual.getTime() === obj.equals.getTime()
              : actual === obj.equals;
      acc = sqlAnd(acc, eqRes);
    }

    if ('not' in obj) {
      const notRes: SqlBool =
        obj.not === null
          ? actual !== null
          : actual === null || actual === undefined
            ? null
            : actual !== obj.not;
      acc = sqlAnd(acc, notRes);
    }

    if (Array.isArray(obj.in)) {
      const inRes: SqlBool =
        obj.in.length === 0
          ? false
          : actual === null || actual === undefined
            ? null
            : obj.in.includes(actual);
      acc = sqlAnd(acc, inRes);
    }

    if (Array.isArray(obj.notIn)) {
      const notInRes: SqlBool =
        obj.notIn.length === 0
          ? true
          : actual === null || actual === undefined
            ? null
            : !obj.notIn.includes(actual);
      acc = sqlAnd(acc, notInRes);
    }

    if ('contains' in obj && obj.contains !== undefined) {
      const needle = String(obj.contains).toLowerCase();
      const containsRes: SqlBool =
        actual === null || actual === undefined
          ? null
          : String(actual).toLowerCase().includes(needle);
      acc = sqlAnd(acc, containsRes);
    }

    return acc;
  }

  function evalVehicleWhere3Valued(v: MockVehicleRow, where?: Record<string, unknown>): SqlBool {
    if (!where) return true;
    let acc: SqlBool = true;

    for (const [key, cond] of Object.entries(where)) {
      if (cond === undefined) continue;
      if (key === 'AND') {
        const clauses = Array.isArray(cond) ? cond : [cond];
        for (const clause of clauses) {
          acc = sqlAnd(acc, evalVehicleWhere3Valued(v, clause as Record<string, unknown>));
        }
        continue;
      }
      if (key === 'OR') {
        if (Array.isArray(cond)) {
          let orAcc: SqlBool = false;
          for (const clause of cond) {
            orAcc = sqlOr(orAcc, evalVehicleWhere3Valued(v, clause as Record<string, unknown>));
          }
          acc = sqlAnd(acc, orAcc);
        }
        continue;
      }
      if (key === 'NOT') {
        const clauses = Array.isArray(cond) ? cond : [cond];
        for (const clause of clauses) {
          acc = sqlAnd(acc, sqlNot(evalVehicleWhere3Valued(v, clause as Record<string, unknown>)));
        }
        continue;
      }

      const actual = (v as unknown as Record<string, unknown>)[key];
      acc = sqlAnd(acc, evalScalarFilter3Valued(actual, cond));
    }

    return acc;
  }

  function matchesVehicleWhere(v: MockVehicleRow, where?: Record<string, unknown>): boolean {
    return evalVehicleWhere3Valued(v, where) === true;
  }

  function matchesPositionWhere(p: MockGpsPositionRow, where?: Record<string, unknown>): boolean {
    if (!where) return true;
    if (where.vehicleId && p.vehicleId !== where.vehicleId) return false;
    if (where.deviceId && p.deviceId !== where.deviceId) return false;
    if (typeof where.isSpikeFlagged === 'boolean' && p.isSpikeFlagged !== where.isSpikeFlagged) {
      return false;
    }
    if (where.recordedAt && typeof where.recordedAt === 'object') {
      const range = where.recordedAt as { gte?: Date; lte?: Date; gt?: Date; lt?: Date };
      const ms = p.recordedAt.getTime();
      if (range.gte && ms < range.gte.getTime()) return false;
      if (range.lte && ms > range.lte.getTime()) return false;
      if (range.gt && ms <= range.gt.getTime()) return false;
      if (range.lt && ms >= range.lt.getTime()) return false;
    }
    return true;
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

    if (sql.includes('INSERT INTO "gps_positions"')) {
      const [
        vehicleId,
        deviceId,
        latitude,
        longitude,
        _ptLng,
        _ptLat,
        speedKmh,
        headingDeg,
        source,
        freshnessAtIngest,
        isSpikeFlagged,
        rawPayloadHash,
        recordedAt,
        receivedAt,
      ] = values;

      const lat = Number(latitude);
      const lng = Number(longitude);
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        lat < -90 ||
        lat > 90 ||
        lng < -180 ||
        lng > 180 ||
        (lat === 0 && lng === 0)
      ) {
        throw new Error('Check constraint gps_positions_coords_valid_chk violated');
      }
      if (speedKmh !== null && speedKmh !== undefined && Number(speedKmh) < 0) {
        throw new Error('Check constraint gps_positions_speed_non_neg_chk violated');
      }

      const id = randomUUID();
      gpsPositions.push({
        id,
        vehicleId: String(vehicleId),
        deviceId: deviceId === null || deviceId === undefined ? null : String(deviceId),
        latitude: lat,
        longitude: lng,
        speedKmh: speedKmh === null || speedKmh === undefined ? null : Number(speedKmh),
        headingDeg: headingDeg === null || headingDeg === undefined ? null : Number(headingDeg),
        source: String(source) as MockGpsPositionRow['source'],
        freshnessAtIngest: String(freshnessAtIngest) as MockGpsPositionRow['freshnessAtIngest'],
        isSpikeFlagged: Boolean(isSpikeFlagged),
        rawPayloadHash:
          rawPayloadHash === null || rawPayloadHash === undefined ? null : String(rawPayloadHash),
        recordedAt: recordedAt instanceof Date ? recordedAt : new Date(String(recordedAt)),
        receivedAt: receivedAt instanceof Date ? receivedAt : new Date(String(receivedAt)),
      });
      return [{ id }];
    }

    if (sql.includes('SELECT 1 AS ok')) {
      return [{ ok: 1 }];
    }
    if (sql.includes('PostGIS_Version')) {
      return [{ version: '3.4 USE_GEOS=1' }];
    }

    return [];
  };

  const handleRawExecute = async (
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<number> => {
    const sql = strings.join(' ? ');

    if (sql.includes('UPDATE "vehicles"') && sql.includes('"last_latitude" = NULL')) {
      const [isManualDispatchEnabled, vehicleId] = values;
      const v = vehicles.find((item) => item.id === String(vehicleId));
      if (!v) return 0;
      v.lastLatitude = null;
      v.lastLongitude = null;
      v.lastSpeedKmh = null;
      v.lastHeadingDeg = null;
      v.lastGpsRecordedAt = null;
      v.lastGpsReceivedAt = null;
      v.positionSource = null;
      v.manualZoneNameAr = null;
      v.locationFreshness = 'UNKNOWN';
      if (isManualDispatchEnabled !== null && isManualDispatchEnabled !== undefined) {
        v.isManualDispatchEnabled = Boolean(isManualDispatchEnabled);
      }
      v.updatedAt = new Date();
      return 1;
    }

    if (sql.includes('/* manual_position_update */') && sql.includes('"vehicles"')) {
      const [
        latitude,
        longitude,
        _ptLng,
        _ptLat,
        recordedAt,
        receivedAt,
        positionSource,
        manualZoneNameAr,
        isManualDispatchEnabled,
        nextStatus,
        vehicleId,
      ] = values;
      const lat = Number(latitude);
      const lng = Number(longitude);
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        lat < -90 ||
        lat > 90 ||
        lng < -180 ||
        lng > 180 ||
        (lat === 0 && lng === 0)
      ) {
        throw new Error('Check constraint vehicles_lat_lng_bounds_chk violated');
      }
      const v = vehicles.find((item) => item.id === String(vehicleId));
      if (!v) return 0;
      v.lastLatitude = lat;
      v.lastLongitude = lng;
      v.lastSpeedKmh = null;
      v.lastHeadingDeg = null;
      v.lastGpsRecordedAt = recordedAt instanceof Date ? recordedAt : new Date(String(recordedAt));
      v.lastGpsReceivedAt = receivedAt instanceof Date ? receivedAt : new Date(String(receivedAt));
      v.locationFreshness = 'LIVE';
      v.positionSource = String(positionSource) as MockVehicleRow['positionSource'];
      v.manualZoneNameAr =
        manualZoneNameAr === null || manualZoneNameAr === undefined
          ? null
          : String(manualZoneNameAr);
      if (isManualDispatchEnabled !== null && isManualDispatchEnabled !== undefined) {
        v.isManualDispatchEnabled = Boolean(isManualDispatchEnabled);
      }
      if (nextStatus !== null && nextStatus !== undefined) {
        v.status = String(nextStatus) as MockVehicleRow['status'];
      }
      v.updatedAt = new Date();
      return 1;
    }

    if (sql.includes('UPDATE "vehicles"') && sql.includes('"last_latitude"')) {
      const [
        latitude,
        longitude,
        _ptLng,
        _ptLat,
        speedKmh,
        headingDeg,
        recordedAt,
        receivedAt,
        locationFreshness,
        positionSource,
        vehicleId,
        guardRecordedAt,
      ] = values;

      const lat = Number(latitude);
      const lng = Number(longitude);
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        lat < -90 ||
        lat > 90 ||
        lng < -180 ||
        lng > 180 ||
        (lat === 0 && lng === 0)
      ) {
        throw new Error('Check constraint vehicles_lat_lng_bounds_chk violated');
      }

      const recDate = recordedAt instanceof Date ? recordedAt : new Date(String(recordedAt));
      const guardDate =
        guardRecordedAt instanceof Date
          ? guardRecordedAt
          : guardRecordedAt
            ? new Date(String(guardRecordedAt))
            : recDate;

      const v = vehicles.find((item) => item.id === String(vehicleId));
      if (!v) return 0;
      if (v.lastGpsRecordedAt && v.lastGpsRecordedAt.getTime() >= guardDate.getTime()) {
        return 0;
      }

      v.lastLatitude = lat;
      v.lastLongitude = lng;
      v.lastSpeedKmh = speedKmh === null || speedKmh === undefined ? null : Number(speedKmh);
      v.lastHeadingDeg = headingDeg === null || headingDeg === undefined ? null : Number(headingDeg);
      v.lastGpsRecordedAt = recDate;
      v.lastGpsReceivedAt = receivedAt instanceof Date ? receivedAt : new Date(String(receivedAt));
      v.locationFreshness = String(locationFreshness) as MockVehicleRow['locationFreshness'];
      if (positionSource !== null && positionSource !== undefined) {
        v.positionSource = String(positionSource) as MockVehicleRow['positionSource'];
      }
      v.updatedAt = new Date();
      return 1;
    }

    return 0;
  };

  const prismaMock = {
    _state: {
      users,
      drivers,
      vehicles,
      vehicleAssignments,
      trips,
      gpsDevices,
      gpsPositions,
      gpsProviderOutages,
      systemSettings,
      sessions,
      auditLogs,
      rowLocks,
    },
    ping: vi.fn().mockResolvedValue({
      dbOk: true,
      postgisOk: true,
      postgisVersion: '3.4 USE_GEOS=1',
      latencyMs: 1,
    }),
    $queryRaw: vi.fn(handleRawQuery),
    $executeRaw: vi.fn(handleRawExecute),
    $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => {
      return cb(prismaMock);
    }),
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
          archivedAt: null,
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
          if (!found) return null;
          const out: Record<string, unknown> = { ...found };
          const userCfg = include?.user ?? select?.user;
          if (userCfg) {
            const u = users.find((item) => item.id === found.userId) ?? null;
            const cfg = typeof userCfg === 'object' ? (userCfg as { select?: Record<string, unknown> }) : undefined;
            out.user = u ? (cfg?.select ? applySelect({ ...u }, cfg.select) : { ...u }) : null;
          }
          const assignCfg = include?.vehicleAssignments ?? select?.vehicleAssignments;
          if (assignCfg) {
            const cfg =
              typeof assignCfg === 'object'
                ? (assignCfg as {
                    where?: { isCurrent?: boolean };
                    take?: number;
                    include?: { vehicle?: { select?: Record<string, unknown> } };
                  })
                : undefined;
            let matched = vehicleAssignments.filter((a) => a.driverId === found.id);
            if (cfg?.where?.isCurrent !== undefined) {
              matched = matched.filter((a) => a.isCurrent === cfg.where?.isCurrent);
            }
            if (cfg?.take !== undefined) matched = matched.slice(0, cfg.take);
            out.vehicleAssignments = matched.map((a) => {
              const aOut: Record<string, unknown> = { ...a };
              if (cfg?.include?.vehicle) {
                const v = vehicles.find((item) => item.id === a.vehicleId) ?? null;
                aOut.vehicle = v
                  ? cfg.include.vehicle.select
                    ? applySelect({ ...v }, cfg.include.vehicle.select)
                    : { ...v }
                  : null;
              }
              return aOut;
            });
          }
          return select ? applySelect(out, select) : out;
        },
      ),
    },
    trip: {
      findFirst: vi.fn(
        async ({
          where,
          select,
        }: {
          where?: {
            driverId?: string;
            status?: { in?: string[] };
            vehicleId?: { not?: null };
            vehicle?: { archivedAt?: null; status?: { not?: string } };
          };
          select?: Record<string, unknown>;
        } = {}) => {
          const matched = trips
            .filter((t) => {
              if (where?.driverId && t.driverId !== where.driverId) return false;
              if (where?.status?.in && !where.status.in.includes(t.status)) return false;
              if (where?.vehicleId?.not === null && t.vehicleId === null) return false;
              if (where?.vehicle) {
                const v = t.vehicleId ? vehicles.find((item) => item.id === t.vehicleId) : null;
                if (!v) return false;
                if (where.vehicle.archivedAt === null && v.archivedAt !== null) return false;
                if (where.vehicle.status?.not && v.status === where.vehicle.status.not) return false;
              }
              return true;
            })
            .sort((a, b) => a.scheduledDepartureAt.getTime() - b.scheduledDepartureAt.getTime());
          const first = matched[0] ?? null;
          return first ? (select ? applySelect({ ...first }, select) : { ...first }) : null;
        },
      ),
    },
    vehicle: {
      findUnique: vi.fn(
        async ({
          where,
          include,
          select,
        }: {
          where: { id?: string; plateNumber?: string; fleetCode?: string };
          include?: Record<string, unknown>;
          select?: Record<string, unknown>;
        }) => {
          const found =
            vehicles.find(
              (v) =>
                (where.id && v.id === where.id) ||
                (where.plateNumber && v.plateNumber === where.plateNumber) ||
                (where.fleetCode && v.fleetCode === where.fleetCode),
            ) ?? null;
          return found ? hydrateVehicle(found, include, select) : null;
        },
      ),
      findMany: vi.fn(
        async ({
          where,
          include,
          select,
          skip = 0,
          take,
        }: {
          where?: Record<string, unknown>;
          include?: Record<string, unknown>;
          select?: Record<string, unknown>;
          skip?: number;
          take?: number;
        } = {}) => {
          const filtered = vehicles.filter((v) => matchesVehicleWhere(v, where));
          const sliced = take !== undefined ? filtered.slice(skip, skip + take) : filtered.slice(skip);
          return sliced.map((v) => hydrateVehicle(v, include, select));
        },
      ),
      count: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) => {
        return vehicles.filter((v) => matchesVehicleWhere(v, where)).length;
      }),
      update: vi.fn(
        async ({
          where,
          data,
          include,
          select,
        }: {
          where: { id: string };
          data: Partial<MockVehicleRow>;
          include?: Record<string, unknown>;
          select?: Record<string, unknown>;
        }) => {
          const v = vehicles.find((item) => item.id === where.id);
          if (!v) throw new Error('Vehicle not found');
          Object.assign(v, data, { updatedAt: new Date() });
          return hydrateVehicle(v, include, select);
        },
      ),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where?: Record<string, unknown>;
          data: Partial<MockVehicleRow>;
        }) => {
          let count = 0;
          for (const v of vehicles) {
            if (!matchesVehicleWhere(v, where)) continue;
            Object.assign(v, data, { updatedAt: new Date() });
            count += 1;
          }
          return { count };
        },
      ),
    },
    gPSDevice: {
      findUnique: vi.fn(
        async ({
          where,
          include,
          select,
        }: {
          where: {
            id?: string;
            imei?: string;
            vehicleId?: string;
            providerKey_externalDeviceId?: { providerKey: string; externalDeviceId: string };
          };
          include?: Record<string, unknown>;
          select?: Record<string, unknown>;
        }) => {
          const found =
            gpsDevices.find((d) => {
              if (where.id && d.id === where.id) return true;
              if (where.imei && d.imei === where.imei) return true;
              if (where.vehicleId && d.vehicleId === where.vehicleId) return true;
              if (
                where.providerKey_externalDeviceId &&
                d.providerKey === where.providerKey_externalDeviceId.providerKey &&
                d.externalDeviceId === where.providerKey_externalDeviceId.externalDeviceId
              ) {
                return true;
              }
              return false;
            }) ?? null;
          return found ? hydrateGpsDevice(found, include, select) : null;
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
          const found = gpsDevices.find((d) => matchesDeviceWhere(d, where)) ?? null;
          return found ? hydrateGpsDevice(found, include, select) : null;
        },
      ),
      findMany: vi.fn(
        async ({
          where,
          include,
          select,
          skip = 0,
          take,
        }: {
          where?: Record<string, unknown>;
          include?: Record<string, unknown>;
          select?: Record<string, unknown>;
          skip?: number;
          take?: number;
        } = {}) => {
          const filtered = gpsDevices
            .filter((d) => matchesDeviceWhere(d, where))
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
          const sliced = take !== undefined ? filtered.slice(skip, skip + take) : filtered.slice(skip);
          return sliced.map((d) => hydrateGpsDevice(d, include, select));
        },
      ),
      count: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) => {
        return gpsDevices.filter((d) => matchesDeviceWhere(d, where)).length;
      }),
      create: vi.fn(
        async ({
          data,
          include,
          select,
        }: {
          data: Partial<MockGpsDeviceRow>;
          include?: Record<string, unknown>;
          select?: Record<string, unknown>;
        }) => {
          if (
            gpsDevices.some(
              (d) =>
                d.providerKey === data.providerKey && d.externalDeviceId === data.externalDeviceId,
            )
          ) {
            throw makeUniqueError('provider_key_external_device_id');
          }
          if (data.imei && gpsDevices.some((d) => d.imei === data.imei)) {
            throw makeUniqueError('imei');
          }
          if (data.vehicleId && gpsDevices.some((d) => d.vehicleId === data.vehicleId)) {
            throw makeUniqueError('vehicle_id');
          }
          const now = new Date();
          const row: MockGpsDeviceRow = {
            id: randomUUID(),
            providerKey: data.providerKey!,
            externalDeviceId: data.externalDeviceId!,
            imei: data.imei ?? null,
            label: data.label ?? null,
            vehicleId: data.vehicleId ?? null,
            isActive: data.isActive ?? true,
            lastSeenAt: data.lastSeenAt ?? null,
            lastFreshness: data.lastFreshness ?? 'UNKNOWN',
            metadata: data.metadata ?? null,
            createdAt: now,
            updatedAt: now,
          };
          gpsDevices.push(row);
          return hydrateGpsDevice(row, include, select);
        },
      ),
      update: vi.fn(
        async ({
          where,
          data,
          include,
          select,
        }: {
          where: { id: string };
          data: Partial<MockGpsDeviceRow>;
          include?: Record<string, unknown>;
          select?: Record<string, unknown>;
        }) => {
          const d = gpsDevices.find((item) => item.id === where.id);
          if (!d) throw new Error('GPSDevice not found');
          if (
            data.imei !== undefined &&
            data.imei !== null &&
            gpsDevices.some((other) => other.id !== d.id && other.imei === data.imei)
          ) {
            throw makeUniqueError('imei');
          }
          if (
            data.vehicleId !== undefined &&
            data.vehicleId !== null &&
            gpsDevices.some((other) => other.id !== d.id && other.vehicleId === data.vehicleId)
          ) {
            throw makeUniqueError('vehicle_id');
          }
          const normalizedData = { ...data };
          if ((normalizedData.metadata as unknown) === Prisma.DbNull) {
            normalizedData.metadata = null;
          }
          Object.assign(d, normalizedData, { updatedAt: new Date() });
          return hydrateGpsDevice(d, include, select);
        },
      ),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where?: Record<string, unknown>;
          data: Partial<MockGpsDeviceRow>;
        }) => {
          let count = 0;
          for (const d of gpsDevices) {
            if (!matchesDeviceWhere(d, where)) continue;
            const normalizedData = { ...data };
            if ((normalizedData.metadata as unknown) === Prisma.DbNull) {
              normalizedData.metadata = null;
            }
            Object.assign(d, normalizedData, { updatedAt: new Date() });
            count += 1;
          }
          return { count };
        },
      ),
    },
    gPSPosition: {
      findMany: vi.fn(
        async ({
          where,
          select,
          orderBy,
          skip = 0,
          take,
        }: {
          where?: Record<string, unknown>;
          select?: Record<string, unknown>;
          orderBy?: { recordedAt?: 'asc' | 'desc' };
          skip?: number;
          take?: number;
        } = {}) => {
          const filtered = gpsPositions.filter((p) => matchesPositionWhere(p, where));
          filtered.sort((a, b) =>
            orderBy?.recordedAt === 'asc'
              ? a.recordedAt.getTime() - b.recordedAt.getTime()
              : b.recordedAt.getTime() - a.recordedAt.getTime(),
          );
          const sliced = take !== undefined ? filtered.slice(skip, skip + take) : filtered.slice(skip);
          return sliced.map((p) => (select ? applySelect({ ...p }, select) : { ...p }));
        },
      ),
      count: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) => {
        return gpsPositions.filter((p) => matchesPositionWhere(p, where)).length;
      }),
    },
    gpsProviderOutage: {
      findFirst: vi.fn(
        async ({
          where,
          orderBy,
        }: {
          where?: { providerKey?: string; resolvedAt?: null };
          orderBy?: { startedAt?: 'asc' | 'desc' };
        } = {}) => {
          const matches = gpsProviderOutages.filter((o) => {
            if (where?.providerKey && o.providerKey !== where.providerKey) return false;
            if (where?.resolvedAt === null && o.resolvedAt !== null) return false;
            return true;
          });
          matches.sort((a, b) =>
            orderBy?.startedAt === 'asc'
              ? a.startedAt.getTime() - b.startedAt.getTime()
              : b.startedAt.getTime() - a.startedAt.getTime(),
          );
          return matches[0] ? { ...matches[0] } : null;
        },
      ),
      findMany: vi.fn(
        async ({
          where,
          take,
        }: {
          where?: { providerKey?: string; resolvedAt?: null };
          take?: number;
        } = {}) => {
          const matches = gpsProviderOutages
            .filter((o) => {
              if (where?.providerKey && o.providerKey !== where.providerKey) return false;
              if (where?.resolvedAt === null && o.resolvedAt !== null) return false;
              return true;
            })
            .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
          const sliced = take !== undefined ? matches.slice(0, take) : matches;
          return sliced.map((o) => ({ ...o }));
        },
      ),
      create: vi.fn(async ({ data }: { data: Partial<MockGpsProviderOutageRow> }) => {
        const now = new Date();
        const row: MockGpsProviderOutageRow = {
          id: randomUUID(),
          providerKey: data.providerKey!,
          errorCode: data.errorCode!,
          circuitState: data.circuitState ?? 'CLOSED',
          consecutiveFailures: data.consecutiveFailures ?? 1,
          message: data.message!,
          startedAt: data.startedAt ?? now,
          resolvedAt: data.resolvedAt ?? null,
          createdAt: now,
        };
        gpsProviderOutages.push(row);
        return { ...row };
      }),
      update: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string };
          data: Partial<MockGpsProviderOutageRow>;
        }) => {
          const row = gpsProviderOutages.find((o) => o.id === where.id);
          if (!row) throw new Error('Outage not found');
          Object.assign(row, data);
          return { ...row };
        },
      ),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { providerKey?: string; resolvedAt?: null };
          data: Partial<MockGpsProviderOutageRow>;
        }) => {
          let count = 0;
          for (const row of gpsProviderOutages) {
            if (where.providerKey && row.providerKey !== where.providerKey) continue;
            if (where.resolvedAt === null && row.resolvedAt !== null) continue;
            Object.assign(row, data);
            count += 1;
          }
          return { count };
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

async function seedActors(app: INestApplication, prisma: ReturnType<typeof createInMemoryGpsPrisma>) {
  const passwordService = app.get(PasswordService);
  const hash = await passwordService.hashPassword('StrongPass!2026');

  const createAndLogin = async (
    email: string,
    phone: string,
    role: 'CUSTOMER' | 'DRIVER' | 'ADMIN',
  ) => {
    const user = await prisma.user.create({
      data: {
        email,
        phone,
        passwordHash: hash,
        fullName: `Test ${role}`,
        primaryRole: role,
        status: 'ACTIVE',
      },
    });
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: email, password: 'StrongPass!2026' })
      .expect(200);
    return {
      userId: user.id as string,
      token: res.body.accessToken as string,
    };
  };

  const admin = await createAndLogin('admin.gps@smartfleet.eg', '+201001112233', 'ADMIN');
  const driver = await createAndLogin('driver.gps@smartfleet.eg', '+201112223344', 'DRIVER');
  const customer = await createAndLogin('cust.gps@smartfleet.eg', '+201223334455', 'CUSTOMER');

  return { admin, driver, customer };
}

function addVehicleToState(
  prisma: ReturnType<typeof createInMemoryGpsPrisma>,
  overrides: Partial<MockVehicleRow> = {},
): MockVehicleRow {
  const now = new Date();
  const row: MockVehicleRow = {
    id: randomUUID(),
    plateNumber: `ق ن أ ${Math.floor(1000 + Math.random() * 8999)}`,
    fleetCode: `FLT-${Math.floor(100 + Math.random() * 899)}`,
    make: 'Toyota',
    model: 'HiAce',
    modelYear: 2024,
    color: 'White',
    vehicleType: 'MICROBUS',
    seatCapacity: 14,
    status: 'ACTIVE',
    lastLatitude: null,
    lastLongitude: null,
    lastSpeedKmh: null,
    lastHeadingDeg: null,
    lastGpsRecordedAt: null,
    lastGpsReceivedAt: null,
    locationFreshness: 'UNKNOWN',
    positionSource: null,
    manualZoneNameAr: null,
    isManualDispatchEnabled: true,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
  prisma._state.vehicles.push(row);
  return row;
}

describe('GpsModule, MockGpsProvider, ITrackGpsAdapter & Readiness GPS Telemetry (Task 3.1)', () => {
  let app: INestApplication | undefined;
  let prisma: ReturnType<typeof createInMemoryGpsPrisma>;
  let redisMock: ReturnType<typeof createInMemoryRedis>;

  beforeEach(() => {
    prisma = createInMemoryGpsPrisma();
    redisMock = createInMemoryRedis();
  });

  afterEach(async () => {
    vi.useRealTimers();
    if (app) {
      await app.close();
      app = undefined;
    }
    vi.restoreAllMocks();
  });

  async function bootFullApp(envOverrides: Record<string, string> = {}) {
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
                  ...envOverrides,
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
      await app.init();
      return app;
    } finally {
      if (prevSkip === undefined) delete process.env.SKIP_DB_CONNECT_ON_BOOT;
      else process.env.SKIP_DB_CONNECT_ON_BOOT = prevSkip;
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
    }
  }

  it('enforces 401 unauthenticated and 403 non-ADMIN RBAC across all /api/v1/admin/gps/* endpoints', async () => {
    const booted = await bootFullApp();
    const { admin, driver, customer } = await seedActors(booted, prisma);
    const vehicle = addVehicleToState(prisma);
    const dummyId = randomUUID();

    // Unauthenticated -> 401
    await request(booted.getHttpServer()).get('/api/v1/admin/gps/health').expect(401);
    await request(booted.getHttpServer()).get('/api/v1/admin/gps/devices').expect(401);
    await request(booted.getHttpServer())
      .post('/api/v1/admin/gps/devices')
      .send({ providerKey: 'mock', externalDeviceId: 'UNAUTH-1' })
      .expect(401);
    await request(booted.getHttpServer())
      .patch(`/api/v1/admin/gps/devices/${dummyId}`)
      .send({ label: 'Blocked' })
      .expect(401);
    await request(booted.getHttpServer()).get('/api/v1/admin/gps/positions/live').expect(401);
    await request(booted.getHttpServer())
      .get(`/api/v1/admin/gps/vehicles/${vehicle.id}/history`)
      .expect(401);
    await request(booted.getHttpServer()).post('/api/v1/admin/gps/poll-now').expect(401);

    // CUSTOMER & DRIVER -> 403
    for (const actor of [customer, driver]) {
      await request(booted.getHttpServer())
        .get('/api/v1/admin/gps/health')
        .set('Authorization', `Bearer ${actor.token}`)
        .expect(403);
      await request(booted.getHttpServer())
        .get('/api/v1/admin/gps/devices')
        .set('Authorization', `Bearer ${actor.token}`)
        .expect(403);
      await request(booted.getHttpServer())
        .post('/api/v1/admin/gps/devices')
        .set('Authorization', `Bearer ${actor.token}`)
        .send({ providerKey: 'mock', externalDeviceId: 'FORBIDDEN-1' })
        .expect(403);
      await request(booted.getHttpServer())
        .patch(`/api/v1/admin/gps/devices/${dummyId}`)
        .set('Authorization', `Bearer ${actor.token}`)
        .send({ label: 'Denied' })
        .expect(403);
      await request(booted.getHttpServer())
        .get('/api/v1/admin/gps/positions/live')
        .set('Authorization', `Bearer ${actor.token}`)
        .expect(403);
      await request(booted.getHttpServer())
        .get(`/api/v1/admin/gps/vehicles/${vehicle.id}/history`)
        .set('Authorization', `Bearer ${actor.token}`)
        .expect(403);
      await request(booted.getHttpServer())
        .post('/api/v1/admin/gps/poll-now')
        .set('Authorization', `Bearer ${actor.token}`)
        .expect(403);
    }

    // ADMIN -> 200
    const healthRes = await request(booted.getHttpServer())
      .get('/api/v1/admin/gps/health')
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200);
    expect(healthRes.body.provider).toBe('mock');
    expect(healthRes.body.healthy).toBe(true);
  });

  it('creates, filters, binds/unbinds GPS devices with 409 conflict checks, metadata redaction, and transactional audit logging', async () => {
    const booted = await bootFullApp();
    const { admin } = await seedActors(booted, prisma);

    const activeVehicle = addVehicleToState(prisma, {
      plateNumber: 'أ ب ج 101',
      fleetCode: 'FLT-101',
      positionSource: GpsSource.MANUAL_ADMIN,
      manualZoneNameAr: 'مدينة نصر',
      isManualDispatchEnabled: false,
    });
    const secondVehicle = addVehicleToState(prisma, { plateNumber: 'د هـ و 202', fleetCode: 'FLT-202' });
    const archivedVehicle = addVehicleToState(prisma, {
      plateNumber: 'م أ ر 999',
      fleetCode: 'FLT-999',
      status: 'ARCHIVED',
      archivedAt: new Date(),
    });

    // Reject linking to ARCHIVED vehicle -> 409
    const archivedRes = await request(booted.getHttpServer())
      .post('/api/v1/admin/gps/devices')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        providerKey: 'mock',
        externalDeviceId: 'DEV-ARCHIVED',
        vehicleId: archivedVehicle.id,
      })
      .expect(409);
    expect(archivedRes.body.errorCode).toBe('VEHICLE_ARCHIVED');

    // Create linked device
    const createdRes = await request(booted.getHttpServer())
      .post('/api/v1/admin/gps/devices')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        providerKey: 'mock',
        externalDeviceId: 'MOCK-UNIT-101',
        imei: '359881090000101',
        label: 'وحدة حافلة القاهرة 101',
        vehicleId: activeVehicle.id,
        metadata: { firmware: 'v2.4', apiKey: 'should_be_redacted' },
      })
      .expect(201);

    expect(createdRes.body.externalDeviceId).toBe('MOCK-UNIT-101');
    expect(createdRes.body.vehicleId).toBe(activeVehicle.id);
    expect(createdRes.body.vehicle).toMatchObject({
      id: activeVehicle.id,
      positionSource: GpsSource.MANUAL_ADMIN,
      manualZoneNameAr: 'مدينة نصر',
      isManualDispatchEnabled: false,
    });
    expect(createdRes.body.metadata).toEqual({
      firmware: 'v2.4',
      apiKey: '[REDACTED]',
    });

    // Duplicate (providerKey, externalDeviceId) -> 409
    await request(booted.getHttpServer())
      .post('/api/v1/admin/gps/devices')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        providerKey: 'mock',
        externalDeviceId: 'MOCK-UNIT-101',
      })
      .expect(409);

    // Duplicate IMEI -> 409
    await request(booted.getHttpServer())
      .post('/api/v1/admin/gps/devices')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        providerKey: 'mock',
        externalDeviceId: 'MOCK-UNIT-102',
        imei: '359881090000101',
      })
      .expect(409);

    // Already linked vehicle -> 409
    await request(booted.getHttpServer())
      .post('/api/v1/admin/gps/devices')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        providerKey: 'mock',
        externalDeviceId: 'MOCK-UNIT-103',
        vehicleId: activeVehicle.id,
      })
      .expect(409);

    // Create an unlinked inactive itrack device
    const unlinkedRes = await request(booted.getHttpServer())
      .post('/api/v1/admin/gps/devices')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        providerKey: 'itrack',
        externalDeviceId: 'ITRACK-SPARE-1',
        isActive: false,
      })
      .expect(201);

    // Filter devices: linked=true, providerKey=mock, isActive=true
    const filteredRes = await request(booted.getHttpServer())
      .get('/api/v1/admin/gps/devices?providerKey=mock&isActive=true&linked=true&freshness=UNKNOWN')
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200);
    expect(filteredRes.body.total).toBe(1);
    expect(filteredRes.body.items[0].id).toBe(createdRes.body.id);
    expect(filteredRes.body.items[0].vehicle).toMatchObject({
      positionSource: GpsSource.MANUAL_ADMIN,
      manualZoneNameAr: 'مدينة نصر',
      isManualDispatchEnabled: false,
    });

    // Filter devices: linked=false
    const unlinkedListRes = await request(booted.getHttpServer())
      .get('/api/v1/admin/gps/devices?linked=false')
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200);
    expect(unlinkedListRes.body.total).toBe(1);
    expect(unlinkedListRes.body.items[0].id).toBe(unlinkedRes.body.id);

    // Search devices across externalDeviceId, imei, label, and linked vehicle plate/fleetCode
    for (const searchTerm of ['MOCK-UNIT-101', '359881090000101', 'القاهرة 101', 'FLT-101']) {
      const searchRes = await request(booted.getHttpServer())
        .get(`/api/v1/admin/gps/devices?search=${encodeURIComponent(searchTerm)}`)
        .set('Authorization', `Bearer ${admin.token}`)
        .expect(200);
      expect(searchRes.body.total).toBe(1);
      expect(searchRes.body.items[0].id).toBe(createdRes.body.id);
    }

    const emptySearchRes = await request(booted.getHttpServer())
      .get('/api/v1/admin/gps/devices?search=NO_SUCH_GPS_UNIT')
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200);
    expect(emptySearchRes.body.total).toBe(0);
    expect(emptySearchRes.body.items).toEqual([]);

    // Reject empty/reason-only PATCH -> 400
    await request(booted.getHttpServer())
      .patch(`/api/v1/admin/gps/devices/${createdRes.body.id}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ reason: 'just a reason' })
      .expect(400);

    // Rebind to secondVehicle + update label
    const reboundRes = await request(booted.getHttpServer())
      .patch(`/api/v1/admin/gps/devices/${createdRes.body.id}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        label: 'وحدة محدثة 202',
        vehicleId: secondVehicle.id,
        reason: 'Transferring unit to bus 202',
      })
      .expect(200);
    expect(reboundRes.body.vehicleId).toBe(secondVehicle.id);
    expect(reboundRes.body.label).toBe('وحدة محدثة 202');
    expect(reboundRes.body.vehicle).toMatchObject({
      id: secondVehicle.id,
      positionSource: null,
      manualZoneNameAr: null,
      isManualDispatchEnabled: true,
    });

    // Unbind (vehicleId: null) and reject ARCHIVED target on PATCH (409)
    await request(booted.getHttpServer())
      .patch(`/api/v1/admin/gps/devices/${createdRes.body.id}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ vehicleId: archivedVehicle.id })
      .expect(409);

    const unboundRes = await request(booted.getHttpServer())
      .patch(`/api/v1/admin/gps/devices/${createdRes.body.id}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ vehicleId: null, isActive: false })
      .expect(200);
    expect(unboundRes.body.vehicleId).toBeNull();
    expect(unboundRes.body.isActive).toBe(false);

    const deviceAudits = prisma._state.auditLogs.filter((a) => a.entityType === 'GPSDevice');
    expect(deviceAudits.length).toBeGreaterThanOrEqual(4);
    expect(JSON.stringify(deviceAudits)).not.toContain('should_be_redacted');
  });

  it('rejects Null Island, NaN/out-of-range coords, future clock skew >+120s, and older/duplicate timestamps without regressing Vehicle state', async () => {
    const booted = await bootFullApp();
    const ingestion = booted.get(GpsIngestionService);
    const events = booted.get(GpsEventsService);

    const vehicle = addVehicleToState(prisma);
    const device = await prisma.gPSDevice.create({
      data: {
        providerKey: 'mock',
        externalDeviceId: 'DEV-INGEST-1',
        vehicleId: vehicle.id,
        isActive: true,
      },
    });

    const emittedEvents: unknown[] = [];
    const unsubscribe = events.onPositionUpdated((evt) => {
      emittedEvents.push(evt);
    });

    const t0 = new Date('2026-12-08T12:00:00.000Z');
    const validRes = await ingestion.ingestSinglePosition(
      'mock',
      {
        externalDeviceId: 'DEV-INGEST-1',
        latitude: 30.0444,
        longitude: 31.2357,
        speed: 55,
        heading: 90,
        recordedAt: new Date(t0.getTime() - 10_000),
        source: GpsSource.MOCK_DEV,
      },
      { nowUtc: t0 },
    );

    expect(validRes.accepted).toBe(true);
    expect(emittedEvents).toHaveLength(1);
    expect(prisma._state.gpsPositions).toHaveLength(1);
    const updatedVehicle = prisma._state.vehicles.find((v) => v.id === vehicle.id)!;
    expect(updatedVehicle.lastLatitude).toBe(30.0444);
    expect(updatedVehicle.lastLongitude).toBe(31.2357);
    expect(updatedVehicle.locationFreshness).toBe('LIVE');
    expect(redisMock.store.get(`gps:vehicle:latest:${vehicle.id}`)).toBeDefined();

    // Null Island (0, 0), NaN, out-of-range, and clock skew > +120s must be rejected cleanly
    const badPayloads = [
      { latitude: 0, longitude: 0, recordedAt: t0, expected: GpsErrorCode.GPS_INVALID_COORDINATES },
      {
        latitude: Number.NaN,
        longitude: 31.2357,
        recordedAt: t0,
        expected: GpsErrorCode.GPS_INVALID_COORDINATES,
      },
      {
        latitude: 91,
        longitude: 31.2357,
        recordedAt: t0,
        expected: GpsErrorCode.GPS_INVALID_COORDINATES,
      },
      {
        latitude: 30.05,
        longitude: -181,
        recordedAt: t0,
        expected: GpsErrorCode.GPS_INVALID_COORDINATES,
      },
      {
        latitude: 30.05,
        longitude: 31.24,
        recordedAt: new Date(t0.getTime() + 121_000),
        expected: GpsErrorCode.GPS_CLOCK_SKEW,
      },
    ];

    for (const bad of badPayloads) {
      const res = await ingestion.ingestSinglePosition(
        'mock',
        {
          externalDeviceId: 'DEV-INGEST-1',
          latitude: bad.latitude,
          longitude: bad.longitude,
          speed: 40,
          heading: 10,
          recordedAt: bad.recordedAt,
          source: GpsSource.MOCK_DEV,
        },
        { nowUtc: t0 },
      );
      expect(res.accepted).toBe(false);
      expect(res.errorCode).toBe(bad.expected);
    }

    // Older / equal timestamp (recordedAt <= lastGpsRecordedAt) must not regress state
    const olderRes = await ingestion.ingestSinglePosition(
      'mock',
      {
        externalDeviceId: 'DEV-INGEST-1',
        latitude: 29.9999,
        longitude: 31.1111,
        speed: 12,
        heading: 0,
        recordedAt: new Date(t0.getTime() - 10_000), // equal
        source: GpsSource.MOCK_DEV,
      },
      { nowUtc: t0 },
    );
    expect(olderRes.accepted).toBe(false);

    const muchOlderRes = await ingestion.ingestSinglePosition(
      'mock',
      {
        externalDeviceId: 'DEV-INGEST-1',
        latitude: 29.8888,
        longitude: 31.0001,
        speed: 10,
        heading: 0,
        recordedAt: new Date(t0.getTime() - 60_000), // older
        source: GpsSource.MOCK_DEV,
      },
      { nowUtc: t0 },
    );
    expect(muchOlderRes.accepted).toBe(false);

    // Valid position preserved untouched
    expect(updatedVehicle.lastLatitude).toBe(30.0444);
    expect(updatedVehicle.lastLongitude).toBe(31.2357);
    expect(updatedVehicle.lastGpsRecordedAt?.getTime()).toBe(t0.getTime() - 10_000);
    expect(prisma._state.gpsPositions).toHaveLength(1);
    expect(prisma._state.rowLocks.some((l) => l.table === 'vehicles' && l.id === vehicle.id)).toBe(
      true,
    );
    expect(prisma._state.rowLocks.some((l) => l.table === 'gps_devices' && l.id === device.id)).toBe(
      true,
    );

    unsubscribe();
  });

  it('flags TELEPORTATION_SPIKE (>220 km/h) on GPSPosition.isSpikeFlagged without blindly overwriting Vehicle coordinates and exposes paginated history', async () => {
    const booted = await bootFullApp();
    const { admin } = await seedActors(booted, prisma);
    const ingestion = booted.get(GpsIngestionService);

    const vehicle = addVehicleToState(prisma);
    await prisma.gPSDevice.create({
      data: {
        providerKey: 'mock',
        externalDeviceId: 'DEV-SPIKE-1',
        vehicleId: vehicle.id,
        isActive: true,
      },
    });

    const t0 = new Date('2026-12-08T12:00:00.000Z');
    await ingestion.ingestSinglePosition(
      'mock',
      {
        externalDeviceId: 'DEV-SPIKE-1',
        latitude: 30.0444, // Cairo
        longitude: 31.2357,
        speed: 60,
        heading: 330,
        recordedAt: new Date(t0.getTime() - 60_000),
        source: GpsSource.MOCK_DEV,
      },
      { nowUtc: t0 },
    );

    // Jump ~180km to Alexandria in 60s (>10,000 km/h)
    const spikeRes = await ingestion.ingestSinglePosition(
      'mock',
      {
        externalDeviceId: 'DEV-SPIKE-1',
        latitude: 31.2001,
        longitude: 29.9187,
        speed: 65,
        heading: 320,
        recordedAt: t0,
        source: GpsSource.MOCK_DEV,
      },
      { nowUtc: t0 },
    );

    expect(spikeRes.accepted).toBe(true);
    expect(spikeRes.isSpikeFlagged).toBe(true);

    // Vehicle retains last valid non-spike position
    const storedVehicle = prisma._state.vehicles.find((v) => v.id === vehicle.id)!;
    expect(storedVehicle.lastLatitude).toBe(30.0444);
    expect(storedVehicle.lastLongitude).toBe(31.2357);

    // History returns both points, with spike flagged
    const historyRes = await request(booted.getHttpServer())
      .get(`/api/v1/admin/gps/vehicles/${vehicle.id}/history?page=1&limit=10`)
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200);

    expect(historyRes.body.total).toBe(2);
    expect(historyRes.body.items[0].isSpikeFlagged).toBe(true);
    expect(historyRes.body.items[1].isSpikeFlagged).toBe(false);

    // ?includeSpikes=false filters out flagged spike rows cleanly
    const nonSpikeHistoryRes = await request(booted.getHttpServer())
      .get(`/api/v1/admin/gps/vehicles/${vehicle.id}/history?includeSpikes=false&page=1&limit=10`)
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200);
    expect(nonSpikeHistoryRes.body.total).toBe(1);
    expect(nonSpikeHistoryRes.body.items).toHaveLength(1);
    expect(nonSpikeHistoryRes.body.items[0].isSpikeFlagged).toBe(false);
    expect(nonSpikeHistoryRes.body.items[0].latitude).toBe(30.0444);

    // Limit > 100 rejected with 400
    await request(booted.getHttpServer())
      .get(`/api/v1/admin/gps/vehicles/${vehicle.id}/history?limit=101`)
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(400);

    // Invalid range (from > to) -> 400
    await request(booted.getHttpServer())
      .get(
        `/api/v1/admin/gps/vehicles/${vehicle.id}/history?from=2026-12-08T13:00:00.000Z&to=2026-12-08T12:00:00.000Z`,
      )
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(400);

    // Unknown vehicle -> 404
    await request(booted.getHttpServer())
      .get(`/api/v1/admin/gps/vehicles/${randomUUID()}/history`)
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(404);
  });

  it('sweeps LIVE -> STALE -> OFFLINE -> UNKNOWN accurately, isolates failing event listeners, degrades gracefully on Redis error, and serves /positions/live honestly', async () => {
    const booted = await bootFullApp();
    const { admin } = await seedActors(booted, prisma);
    const ingestion = booted.get(GpsIngestionService);
    const events = booted.get(GpsEventsService);

    const vLive = addVehicleToState(prisma, { plateNumber: 'ل أ ي 1', fleetCode: 'FLT-LIVE' });
    const vStale = addVehicleToState(prisma, { plateNumber: 'س ت ل 2', fleetCode: 'FLT-STALE' });
    const vUnknown = addVehicleToState(prisma, { plateNumber: 'م ج ه 3', fleetCode: 'FLT-UNK' });
    addVehicleToState(prisma, {
      plateNumber: 'م أ ر 4',
      fleetCode: 'FLT-ARCH',
      status: 'ARCHIVED',
      archivedAt: new Date(),
    });

    await prisma.gPSDevice.create({
      data: {
        providerKey: 'mock',
        externalDeviceId: 'DEV-SWEEP-LIVE',
        vehicleId: vLive.id,
        isActive: true,
      },
    });
    await prisma.gPSDevice.create({
      data: {
        providerKey: 'mock',
        externalDeviceId: 'DEV-SWEEP-STALE',
        vehicleId: vStale.id,
        isActive: true,
      },
    });

    const baseTime = new Date('2026-12-08T12:00:00.000Z');
    await ingestion.ingestSinglePosition(
      'mock',
      {
        externalDeviceId: 'DEV-SWEEP-LIVE',
        latitude: 30.05,
        longitude: 31.25,
        speed: 45,
        heading: 120,
        recordedAt: new Date(baseTime.getTime() - 10_000),
        source: GpsSource.MOCK_DEV,
      },
      { nowUtc: baseTime },
    );
    await ingestion.ingestSinglePosition(
      'mock',
      {
        externalDeviceId: 'DEV-SWEEP-STALE',
        latitude: 30.06,
        longitude: 31.26,
        speed: 0,
        heading: 0,
        recordedAt: new Date(baseTime.getTime() - 25_000),
        source: GpsSource.MOCK_DEV,
      },
      { nowUtc: baseTime },
    );

    // Faulty event listener must not crash sweep or ingestion
    const badUnsub = events.onFreshnessChanged(() => {
      throw new Error('Listener failure isolated');
    });
    const transitions: Array<{ vehicleId: string; nextFreshness: string }> = [];
    const goodUnsub = events.onFreshnessChanged((evt) => {
      transitions.push({ vehicleId: evt.vehicleId, nextFreshness: evt.nextFreshness });
    });

    // Advance clock +90s -> vLive age=100s (STALE), vStale age=115s (STALE)
    const sweep1 = await ingestion.sweepStaleness(new Date(baseTime.getTime() + 90_000));
    expect(sweep1.transitionedToStale).toBe(2);
    expect(vLive.locationFreshness).toBe('STALE');
    expect(vStale.locationFreshness).toBe('STALE');
    expect(vUnknown.locationFreshness).toBe('UNKNOWN');
    expect(transitions).toHaveLength(2);

    // Advance clock +350s -> both become OFFLINE
    const sweep2 = await ingestion.sweepStaleness(new Date(baseTime.getTime() + 350_000));
    expect(sweep2.transitionedToOffline).toBe(2);
    expect(vLive.locationFreshness).toBe('OFFLINE');
    expect(vStale.locationFreshness).toBe('OFFLINE');

    // Graceful Redis failure degradation during ingestion
    redisMock.client.set.mockRejectedValueOnce(new Error('Redis write timeout'));
    const nowUtc = new Date();
    const afterRedisErr = await ingestion.ingestSinglePosition(
      'mock',
      {
        externalDeviceId: 'DEV-SWEEP-LIVE',
        latitude: 30.07,
        longitude: 31.27,
        speed: 52,
        heading: 45,
        recordedAt: new Date(nowUtc.getTime() - 5_000),
        source: GpsSource.MOCK_DEV,
      },
      { nowUtc },
    );
    expect(afterRedisErr.accepted).toBe(true);
    expect(vLive.locationFreshness).toBe('LIVE');

    // Also test live endpoint honesty: if vStale has old recordedAt (120s ago) even with DB field still 'LIVE',
    // /positions/live classifies it honestly as STALE (never LIVE)
    vStale.lastGpsRecordedAt = new Date(Date.now() - 120_000);
    vStale.locationFreshness = 'LIVE';

    const liveRes = await request(booted.getHttpServer())
      .get('/api/v1/admin/gps/positions/live')
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200);

    expect(liveRes.body.total).toBe(3); // excludes ARCHIVED vehicle
    const liveEntry = liveRes.body.items.find(
      (i: { vehicleId: string }) => i.vehicleId === vLive.id,
    );
    const staleEntry = liveRes.body.items.find(
      (i: { vehicleId: string }) => i.vehicleId === vStale.id,
    );
    const unkEntry = liveRes.body.items.find(
      (i: { vehicleId: string }) => i.vehicleId === vUnknown.id,
    );
    expect(liveEntry.locationFreshness).toBe('LIVE');
    expect(staleEntry.locationFreshness).toBe('STALE');
    expect(unkEntry.locationFreshness).toBe('UNKNOWN');

    badUnsub();
    goodUnsub();
  });

  it('blocks MockGpsProvider resolution and execution in NODE_ENV=production unless ALLOW_MOCK_GPS_IN_PRODUCTION=true', async () => {
    const blockedModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [
            () => ({
              nodeEnv: 'production',
              gpsProvider: 'mock',
              allowMockGpsInProduction: false,
            }),
          ],
        }),
        GpsModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(RedisService)
      .useValue(redisMock.service)
      .compile();

    const blockedRegistry = blockedModule.get(GpsProviderRegistry);
    const blockedMock = blockedModule.get(MockGpsProvider);
    const blockedGpsService = blockedModule.get(GpsService);

    expect(() => blockedRegistry.getActiveProvider()).toThrow(/GPS_MOCK_FORBIDDEN_IN_PRODUCTION/);
    expect(() => blockedRegistry.getProvider('mock')).toThrow(/GPS_MOCK_FORBIDDEN_IN_PRODUCTION/);
    await expect(blockedMock.authenticate()).rejects.toThrow(/GPS_MOCK_FORBIDDEN_IN_PRODUCTION/);
    await expect(blockedMock.fetchLatestPositions()).rejects.toThrow(
      /GPS_MOCK_FORBIDDEN_IN_PRODUCTION/,
    );
    await expect(blockedGpsService.pollNow({})).rejects.toThrow(/GPS_MOCK_FORBIDDEN_IN_PRODUCTION/);
    await blockedModule.close();

    // Explicit override allows mock in production
    const allowedModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [
            () => ({
              nodeEnv: 'production',
              gpsProvider: 'mock',
              allowMockGpsInProduction: true,
            }),
          ],
        }),
        GpsModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(RedisService)
      .useValue(redisMock.service)
      .compile();

    const allowedRegistry = allowedModule.get(GpsProviderRegistry);
    const provider = allowedRegistry.getActiveProvider();
    expect(provider.providerKey).toBe('mock');
    const fixes = await provider.fetchLatestPositions();
    expect(fixes.length).toBeGreaterThanOrEqual(3);
    expect(fixes.some((f) => f.isDeviceOffline === true)).toBe(true);
    await allowedModule.close();
  });

  it('enforces ITrackGpsAdapter contract boundary (ITRACK_CONTRACT_NOT_FINALIZED, zero fabricated endpoints, fixture normalization, outage lifecycle & secret redaction)', async () => {
    // 1. Test ITrackGpsAdapter directly when env credentials are provided (must NOT leak secrets and must raise ITRACK_CONTRACT_NOT_FINALIZED)
    const itrackModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [
            () =>
              validateEnv({
                NODE_ENV: 'test',
                GPS_PROVIDER: 'itrack',
                ITRACK_BASE_URL: 'https://vendor-itrack-secret-host.example.com',
                ITRACK_API_KEY: 'super_secret_itrack_key_987654',
                ITRACK_PASSWORD: 'super_secret_itrack_password',
                ITRACK_WEBHOOK_SECRET: 'super_secret_webhook_hmac',
              }),
          ],
        }),
        GpsModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(RedisService)
      .useValue(redisMock.service)
      .compile();

    const itrackAdapter = itrackModule.get(ITrackGpsAdapter);
    const ingestion = itrackModule.get(GpsIngestionService);
    const gpsService = itrackModule.get(GpsService);

    for (const op of [
      () => itrackAdapter.authenticate(),
      () => itrackAdapter.fetchDevices(),
      () => itrackAdapter.fetchLatestPositions(),
      () => itrackAdapter.fetchPositionHistory('UNIT-1', new Date(), new Date()),
      () => itrackAdapter.parseWebhook({}, Buffer.from('{}')),
    ]) {
      try {
        await op();
        expect.unreachable('Expected ITrackGpsAdapter to fail closed with ITRACK_CONTRACT_NOT_FINALIZED');
      } catch (err) {
        expect(err).toBeInstanceOf(GpsProviderError);
        const typed = err as GpsProviderError;
        expect(typed.errorCode).toBe(GpsErrorCode.GPS_PROVIDER_AUTH_FAILED);
        expect(typed.message).toContain('ITRACK_CONTRACT_NOT_FINALIZED');
        expect(typed.message).not.toContain('super_secret_itrack_key_987654');
        expect(typed.message).not.toContain('super_secret_itrack_password');
        expect(typed.message).not.toContain('super_secret_webhook_hmac');
      }
    }

    const itrackHealth = await itrackAdapter.healthCheck();
    expect(itrackHealth.provider).toBe('itrack');
    expect(itrackHealth.healthy).toBe(false);
    expect(itrackHealth.lastErrorCode).toBe('ITRACK_CONTRACT_NOT_FINALIZED');

    // Contract fixture test with sanitized canonical payload
    const vehicle = addVehicleToState(prisma);
    await prisma.gPSDevice.create({
      data: {
        providerKey: 'itrack',
        externalDeviceId: 'ITRACK-CANON-01',
        vehicleId: vehicle.id,
        isActive: true,
      },
    });
    const nowUtc = new Date();
    const canonicalFixes = itrackAdapter.normalizeCanonicalFixturePositions([
      {
        externalDeviceId: 'ITRACK-CANON-01',
        latitude: 30.0561,
        longitude: 31.2394,
        speed: 48,
        heading: 180,
        recordedAt: new Date(nowUtc.getTime() - 12_000).toISOString(),
        source: GpsSource.ITRACK_POLL,
        metadata: { apiKey: 'secret_in_fixture_metadata', unit: 'v1' },
      },
    ]);
    expect(canonicalFixes).toHaveLength(1);
    expect(canonicalFixes[0]?.rawPayloadHash).toMatch(/^[a-f0-9]{64}$/);
    expect(canonicalFixes[0]?.metadata).toEqual({
      apiKey: '[REDACTED]',
      unit: 'v1',
    });

    const ingestCanon = await ingestion.ingestRawPositions('itrack', canonicalFixes, { nowUtc });
    expect(ingestCanon.ingested).toBe(1);
    expect(vehicle.locationFreshness).toBe('LIVE');

    await itrackModule.close();

    // 2. Test POST /api/v1/admin/gps/poll-now outage opening, circuit open after 5 failures, redaction, & recovery
    const booted = await bootFullApp({ GPS_PROVIDER: 'mock' });
    const { admin } = await seedActors(booted, prisma);
    const mockProvider = booted.get(MockGpsProvider);
    const vPoll = addVehicleToState(prisma);
    await prisma.gPSDevice.create({
      data: {
        providerKey: 'mock',
        externalDeviceId: 'POLL-BUS-1',
        vehicleId: vPoll.id,
        isActive: true,
      },
    });

    // Inject failure with leaked raw credential pattern
    const fetchSpy = vi
      .spyOn(mockProvider, 'fetchLatestPositions')
      .mockRejectedValue(
        new Error(
          'Upstream error ITRACK_API_KEY=raw_secret_key_555 Authorization: Bearer tok_secret_888',
        ),
      );

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const failRes = await request(booted.getHttpServer())
        .post('/api/v1/admin/gps/poll-now')
        .set('Authorization', `Bearer ${admin.token}`)
        .expect(200);

      expect(failRes.body.ok).toBe(false);
      expect(failRes.body.outage.consecutiveFailures).toBe(attempt);
      expect(failRes.body.outage.circuitState).toBe(attempt >= 5 ? 'OPEN' : 'CLOSED');
      expect(JSON.stringify(failRes.body)).not.toContain('raw_secret_key_555');
      expect(JSON.stringify(failRes.body)).not.toContain('tok_secret_888');
    }

    expect(prisma._state.gpsProviderOutages).toHaveLength(1);
    expect(prisma._state.gpsProviderOutages[0]?.consecutiveFailures).toBe(5);
    expect(prisma._state.gpsProviderOutages[0]?.circuitState).toBe('OPEN');
    expect(prisma._state.gpsProviderOutages[0]?.message).not.toContain('raw_secret_key_555');
    expect(prisma._state.gpsProviderOutages[0]?.message).not.toContain('tok_secret_888');

    const degradedHealth = await request(booted.getHttpServer())
      .get('/api/v1/admin/gps/health')
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200);
    expect(degradedHealth.body.healthy).toBe(false);
    expect(degradedHealth.body.circuitState).toBe('OPEN');

    // Recover provider -> next poll-now resolves open outage & ingests telemetry
    fetchSpy.mockRestore();
    const okRes = await request(booted.getHttpServer())
      .post('/api/v1/admin/gps/poll-now')
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200);
    expect(okRes.body.ok).toBe(true);
    expect(okRes.body.resolvedOutagesCount).toBe(1);
    expect(okRes.body.ingestion.ingested).toBe(1);
    expect(prisma._state.gpsProviderOutages[0]?.resolvedAt).not.toBeNull();
    expect(vPoll.locationFreshness).toBe('LIVE');

    // Unused variable guard
    expect(gpsService).toBeDefined();
  });

  it('enriches /api/v1/ready with checks.gps without breaking DB/Redis readiness on temporary GPS outage and keeps no-*Unsafe SQL invariant', async () => {
    // 1. Static check: zero *Unsafe raw SQL in gps module & prisma-locks
    const gpsDir = path.resolve(__dirname, '../src/modules/gps');
    const lockFile = path.resolve(__dirname, '../src/common/utils/prisma-locks.ts');
    const filesToCheck = [
      lockFile,
      ...fs
        .readdirSync(gpsDir, { recursive: true })
        .map((rel) => path.join(gpsDir, String(rel)))
        .filter((full) => full.endsWith('.ts')),
    ];
    for (const filePath of filesToCheck) {
      const content = fs.readFileSync(filePath, 'utf8');
      expect(content).not.toContain('$executeRawUnsafe');
      expect(content).not.toContain('$queryRawUnsafe');
    }

    // Also verify itrack-gps.adapter.ts has zero hardcoded vendor URLs/endpoints
    const itrackSource = fs.readFileSync(
      path.join(gpsDir, 'providers/itrack-gps.adapter.ts'),
      'utf8',
    );
    expect(itrackSource).not.toMatch(/https?:\/\//i);
    expect(itrackSource).toContain('ITRACK_CONTRACT_NOT_FINALIZED');

    // 2. /api/v1/ready with GPS_PROVIDER=itrack (contract not finalized -> external GPS unhealthy, core DB/Redis healthy -> 200 OK!)
    const itrackReadyModule = await Test.createTestingModule({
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
                GPS_PROVIDER: 'itrack',
                JWT_ACCESS_SECRET: 'test_access_secret_key_at_least_32_characters_long',
                JWT_REFRESH_SECRET: 'test_refresh_secret_key_at_least_32_characters_long',
                SKIP_DB_CONNECT_ON_BOOT: 'true',
              }),
          ],
        }),
        HealthModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(RedisService)
      .useValue(redisMock.service)
      .compile();

    const itrackReadyApp = itrackReadyModule.createNestApplication();
    configureApp(itrackReadyApp, { corsOrigins: ['http://localhost:3000'] });
    await itrackReadyApp.init();

    const readyRes = await request(itrackReadyApp.getHttpServer()).get('/api/v1/ready').expect(200);
    expect(readyRes.body.status).toBe('ok');
    expect(readyRes.body.checks.database.status).toBe('up');
    expect(readyRes.body.checks.postgis.status).toBe('up');
    expect(readyRes.body.checks.redis.status).toBe('up');
    expect(readyRes.body.checks.gpsConfig.status).toBe('ok');
    expect(readyRes.body.checks.gps).toMatchObject({
      provider: 'itrack',
      configured: false,
      healthy: false,
      circuitState: 'CLOSED',
      lastSuccessfulSyncAt: null,
      errorCode: 'ITRACK_CONTRACT_NOT_FINALIZED',
    });
    await itrackReadyApp.close();

    // 3. Invalid prod mock config -> 503 degraded
    const badProdModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [
            () => ({
              nodeEnv: 'production',
              gpsProvider: 'mock',
              allowMockGpsInProduction: false,
            }),
          ],
        }),
        HealthModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(RedisService)
      .useValue(redisMock.service)
      .compile();

    const badProdApp = badProdModule.createNestApplication();
    configureApp(badProdApp, { corsOrigins: ['http://localhost:3000'] });
    await badProdApp.init();

    const badReadyRes = await request(badProdApp.getHttpServer()).get('/api/v1/ready').expect(503);
    expect(badReadyRes.body.status).toBe('degraded');
    expect(badReadyRes.body.checks.gpsConfig.status).toBe('invalid');
    expect(badReadyRes.body.checks.gps.healthy).toBe(false);
    expect(badReadyRes.body.checks.gps.errorCode).toBe('GPS_MOCK_FORBIDDEN_IN_PRODUCTION');
    await badProdApp.close();
  });

  it('moves MockGpsProvider LIVE vehicles smoothly across consecutive pollNow() calls at 1s and 15s intervals with zero TELEPORTATION_SPIKE flags', async () => {
    const booted = await bootFullApp({ GPS_PROVIDER: 'mock' });
    const { admin } = await seedActors(booted, prisma);

    const vLive = addVehicleToState(prisma, { fleetCode: 'FLT-MOCK-LIVE' });
    const vStale = addVehicleToState(prisma, { fleetCode: 'FLT-MOCK-STALE' });
    const vOffline = addVehicleToState(prisma, { fleetCode: 'FLT-MOCK-OFFLINE' });

    await prisma.gPSDevice.create({
      data: {
        providerKey: 'mock',
        externalDeviceId: 'MOCK-CAI-LIVE-01',
        vehicleId: vLive.id,
        isActive: true,
      },
    });
    await prisma.gPSDevice.create({
      data: {
        providerKey: 'mock',
        externalDeviceId: 'MOCK-CAI-STALE-01',
        vehicleId: vStale.id,
        isActive: true,
      },
    });
    await prisma.gPSDevice.create({
      data: {
        providerKey: 'mock',
        externalDeviceId: 'MOCK-CAI-OFFLINE-01',
        vehicleId: vOffline.id,
        isActive: true,
      },
    });

    const baseEpochMs = Date.now();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(baseEpochMs);

    const liveSnapshots: Array<{ lat: number; lng: number; recordedAtMs: number }> = [];
    const pollOffsetsMs = [0, 1_000, 2_000, 17_000, 32_000, 47_000];

    for (const offsetMs of pollOffsetsMs) {
      vi.setSystemTime(baseEpochMs + offsetMs);
      const pollRes = await request(booted.getHttpServer())
        .post('/api/v1/admin/gps/poll-now')
        .set('Authorization', `Bearer ${admin.token}`)
        .expect(200);

      expect(pollRes.body.ok).toBe(true);
      expect(pollRes.body.ingestion.ingested).toBe(3);
      expect(pollRes.body.ingestion.spikesFlagged).toBe(0);
      expect(vLive.locationFreshness).toBe('LIVE');
      expect(vLive.lastLatitude).not.toBeNull();
      expect(vLive.lastLongitude).not.toBeNull();
      expect(vLive.lastGpsRecordedAt).not.toBeNull();

      liveSnapshots.push({
        lat: vLive.lastLatitude!,
        lng: vLive.lastLongitude!,
        recordedAtMs: vLive.lastGpsRecordedAt!.getTime(),
      });
    }

    expect(liveSnapshots).toHaveLength(6);
    for (let i = 1; i < liveSnapshots.length; i += 1) {
      const prev = liveSnapshots[i - 1]!;
      const curr = liveSnapshots[i]!;
      expect(curr.recordedAtMs).toBeGreaterThan(prev.recordedAtMs);
      expect(curr.lat !== prev.lat || curr.lng !== prev.lng).toBe(true);
    }

    const livePositions = prisma._state.gpsPositions.filter((p) => p.vehicleId === vLive.id);
    expect(livePositions).toHaveLength(6);
    expect(livePositions.every((p) => p.isSpikeFlagged === false)).toBe(true);

    expect(vStale.locationFreshness).toBe('STALE');
    expect(vOffline.locationFreshness).toBe('OFFLINE');
    const stalePositions = prisma._state.gpsPositions.filter((p) => p.vehicleId === vStale.id);
    const offlinePositions = prisma._state.gpsPositions.filter((p) => p.vehicleId === vOffline.id);
    expect(stalePositions.every((p) => p.isSpikeFlagged === false)).toBe(true);
    expect(offlinePositions.every((p) => p.isSpikeFlagged === false)).toBe(true);
  });

  it('guards sweepStaleness() atomically against TOCTOU races with concurrent ingestSinglePosition() commits', async () => {
    const booted = await bootFullApp();
    const ingestion = booted.get(GpsIngestionService);
    const events = booted.get(GpsEventsService);

    const vehicle = addVehicleToState(prisma, { fleetCode: 'FLT-TOCTOU' });
    const device = await prisma.gPSDevice.create({
      data: {
        providerKey: 'mock',
        externalDeviceId: 'DEV-TOCTOU-1',
        vehicleId: vehicle.id,
        isActive: true,
      },
    });

    const t0 = new Date('2026-12-08T12:00:00.000Z');
    await ingestion.ingestSinglePosition(
      'mock',
      {
        externalDeviceId: 'DEV-TOCTOU-1',
        latitude: 30.0444,
        longitude: 31.2357,
        speed: 45,
        heading: 60,
        recordedAt: new Date(t0.getTime() - 10_000),
        source: GpsSource.MOCK_DEV,
      },
      { nowUtc: t0 },
    );

    const sweepTime = new Date(t0.getTime() + 90_000);
    const freshnessEvents: unknown[] = [];
    const unsubscribe = events.onFreshnessChanged((evt) => {
      freshnessEvents.push(evt);
    });

    const originalTx = prisma.$transaction;
    prisma.$transaction.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) => {
      // Simulate concurrent fresh fix committing after sweepStaleness() read findMany()
      // and right before sweepStaleness() enters its per-vehicle transaction.
      await ingestion.ingestSinglePosition(
        'mock',
        {
          externalDeviceId: 'DEV-TOCTOU-1',
          latitude: 30.0555,
          longitude: 31.2455,
          speed: 52,
          heading: 85,
          recordedAt: new Date(sweepTime.getTime() - 5_000),
          source: GpsSource.MOCK_DEV,
        },
        { nowUtc: sweepTime },
      );

      return originalTx(cb);
    });

    const sweepRes = await ingestion.sweepStaleness(sweepTime);
    unsubscribe();

    expect(sweepRes.transitionedToStale).toBe(0);
    expect(sweepRes.transitionedToOffline).toBe(0);
    expect(sweepRes.transitions).toHaveLength(0);
    expect(freshnessEvents).toHaveLength(0);

    const storedVehicle = prisma._state.vehicles.find((v) => v.id === vehicle.id)!;
    const storedDevice = prisma._state.gpsDevices.find((d) => d.id === device.id)!;
    expect(storedVehicle.locationFreshness).toBe('LIVE');
    expect(storedVehicle.lastLatitude).toBe(30.0555);
    expect(storedVehicle.lastLongitude).toBe(31.2455);
    expect(storedVehicle.lastGpsRecordedAt?.getTime()).toBe(sweepTime.getTime() - 5_000);
    expect(storedDevice.lastFreshness).toBe('LIVE');

    const cached = await ingestion.readVehicleSnapshotCache(vehicle.id);
    expect(cached?.locationFreshness).toBe('LIVE');
    expect(cached?.latitude).toBe(30.0555);
  });

  it('handles concurrent GPSDevice rebinding in ingestSinglePosition() via bounded retry preserving vehicles -> gps_devices lock order', async () => {
    const booted = await bootFullApp();
    const ingestion = booted.get(GpsIngestionService);

    const vehicleA = addVehicleToState(prisma, { fleetCode: 'FLT-REBIND-A' });
    const vehicleB = addVehicleToState(prisma, { fleetCode: 'FLT-REBIND-B' });
    const device = await prisma.gPSDevice.create({
      data: {
        providerKey: 'mock',
        externalDeviceId: 'DEV-REBIND-1',
        vehicleId: vehicleA.id,
        isActive: true,
      },
    });

    const t0 = new Date('2026-12-08T12:00:00.000Z');
    const originalFindUnique = prisma.gPSDevice.findUnique.getMockImplementation()!;
    let deviceReads = 0;
    prisma.gPSDevice.findUnique.mockImplementation(async (args) => {
      deviceReads += 1;
      if (deviceReads === 2) {
        // Rebind happens between pre-tx lookup (#1) and inside-tx re-read (#2)
        const stored = prisma._state.gpsDevices.find((d) => d.id === device.id)!;
        stored.vehicleId = vehicleB.id;
      }
      return originalFindUnique(args);
    });

    prisma._state.rowLocks.length = 0;
    const outcome = await ingestion.ingestSinglePosition(
      'mock',
      {
        externalDeviceId: 'DEV-REBIND-1',
        latitude: 30.06,
        longitude: 31.26,
        speed: 48,
        heading: 90,
        recordedAt: new Date(t0.getTime() - 5_000),
        source: GpsSource.MOCK_DEV,
      },
      { nowUtc: t0 },
    );

    expect(outcome.accepted).toBe(true);
    expect(outcome.status).toBe('INGESTED');
    expect(outcome.vehicleId).toBe(vehicleB.id);
    expect(vehicleA.lastLatitude).toBeNull();
    expect(vehicleB.lastLatitude).toBe(30.06);
    expect(vehicleB.locationFreshness).toBe('LIVE');

    const lockSliceForB = prisma._state.rowLocks.slice(-2);
    expect(lockSliceForB).toEqual([
      { table: 'vehicles', id: vehicleB.id },
      { table: 'gps_devices', id: device.id },
    ]);

    // Exhausting bounded retry (rebound twice in a row) returns clean DEVICE_REBOUND without mutating either vehicle
    const vehicleC = addVehicleToState(prisma, { fleetCode: 'FLT-REBIND-C' });
    deviceReads = 0;
    prisma.gPSDevice.findUnique.mockImplementation(async (args) => {
      deviceReads += 1;
      const stored = prisma._state.gpsDevices.find((d) => d.id === device.id)!;
      if (deviceReads === 2) stored.vehicleId = vehicleA.id;
      if (deviceReads === 3) stored.vehicleId = vehicleC.id;
      return originalFindUnique(args);
    });

    const reboundOutcome = await ingestion.ingestSinglePosition(
      'mock',
      {
        externalDeviceId: 'DEV-REBIND-1',
        latitude: 30.07,
        longitude: 31.27,
        speed: 48,
        heading: 90,
        recordedAt: new Date(t0.getTime() - 1_000),
        source: GpsSource.MOCK_DEV,
      },
      { nowUtc: t0 },
    );

    expect(reboundOutcome.accepted).toBe(false);
    expect(reboundOutcome.status).toBe('DEVICE_REBOUND');
    expect(reboundOutcome.errorCode).toBe('GPS_DEVICE_REBOUND');
    expect(vehicleC.lastLatitude).toBeNull();
  });

  it('maps GPS_PROVIDER_UNCONFIGURED in pollNow() to ServiceUnavailableException (503) instead of 500', async () => {
    const booted = await bootFullApp({ GPS_PROVIDER: 'mock' });
    const { admin } = await seedActors(booted, prisma);
    const registry = booted.get(GpsProviderRegistry);
    const gpsService = booted.get(GpsService);

    vi.spyOn(registry, 'getActiveProvider').mockImplementation(() => {
      throw new GpsProviderError(
        'GPS_PROVIDER must be configured explicitly in production.',
        GpsErrorCode.GPS_PROVIDER_AUTH_FAILED,
        { contractStatus: 'GPS_PROVIDER_UNCONFIGURED' },
      );
    });

    await expect(gpsService.pollNow({})).rejects.toBeInstanceOf(ServiceUnavailableException);

    const res = await request(booted.getHttpServer())
      .post('/api/v1/admin/gps/poll-now')
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(503);
    expect(res.body.statusCode).toBe(503);
    expect(res.body.errorCode).toBe('GPS_PROVIDER_UNCONFIGURED');
  });

  it('supports PATCH /admin/vehicles/:id/manual-location pinning & clearing with RBAC, audit logs, cache, and realtime emission', async () => {
    const booted = await bootFullApp({ GPS_PROVIDER: 'manual' });
    const { admin, driver, customer } = await seedActors(booted, prisma);
    const gpsEvents = booted.get(GpsEventsService);
    const vehicle = addVehicleToState(prisma, {
      fleetCode: 'FLT-PIN-1',
      status: 'MAINTENANCE',
    });

    const emittedUpdates: Array<Record<string, unknown>> = [];
    const emittedFreshness: Array<Record<string, unknown>> = [];
    gpsEvents.onPositionUpdated((evt) => {
      emittedUpdates.push(evt as unknown as Record<string, unknown>);
    });
    gpsEvents.onFreshnessChanged((evt) => {
      emittedFreshness.push(evt as unknown as Record<string, unknown>);
    });

    // Unauthenticated & non-ADMIN rejected
    await request(booted.getHttpServer())
      .patch(`/api/v1/admin/vehicles/${vehicle.id}/manual-location`)
      .send({ latitude: 30.0561, longitude: 31.3301 })
      .expect(401);
    for (const actor of [driver, customer]) {
      await request(booted.getHttpServer())
        .patch(`/api/v1/admin/vehicles/${vehicle.id}/manual-location`)
        .set('Authorization', `Bearer ${actor.token}`)
        .send({ latitude: 30.0561, longitude: 31.3301 })
        .expect(403);
    }

    // Null Island rejected
    await request(booted.getHttpServer())
      .patch(`/api/v1/admin/vehicles/${vehicle.id}/manual-location`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ latitude: 0, longitude: 0 })
      .expect(400);

    // Pin coords with zoneNameAr & markActive
    const pinRes = await request(booted.getHttpServer())
      .patch(`/api/v1/admin/vehicles/${vehicle.id}/manual-location`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        latitude: 30.0561,
        longitude: 31.3301,
        zoneNameAr: 'مدينة نصر',
        markActive: true,
        isManualDispatchEnabled: true,
        notes: 'تثبيت نقطة تشغيل يدوية',
      })
      .expect(200);

    expect(pinRes.body.id).toBe(vehicle.id);
    expect(pinRes.body.status).toBe('ACTIVE');
    expect(pinRes.body.lastLatitude).toBeCloseTo(30.0561, 4);
    expect(pinRes.body.lastLongitude).toBeCloseTo(31.3301, 4);
    expect(pinRes.body.locationFreshness).toBe('LIVE');
    expect(pinRes.body.positionSource).toBe(GpsSource.MANUAL_ADMIN);
    expect(pinRes.body.manualZoneNameAr).toBe('مدينة نصر');
    expect(pinRes.body.isManualDispatchEnabled).toBe(true);
    expect(pinRes.body.telemetryMode).toBe('MANUAL');

    // GPSPosition row written with nullable deviceId = null & source = MANUAL_ADMIN
    const insertedPos = prisma._state.gpsPositions.find((p) => p.vehicleId === vehicle.id);
    expect(insertedPos).toBeDefined();
    expect(insertedPos?.deviceId).toBeNull();
    expect(insertedPos?.source).toBe(GpsSource.MANUAL_ADMIN);

    // AuditLog + Redis snapshot + post-commit realtime event
    expect(
      prisma._state.auditLogs.some(
        (a) => a.action === 'VEHICLE_MANUAL_LOCATION_UPDATED' && a.entityId === vehicle.id,
      ),
    ).toBe(true);
    expect(redisMock.store.has(`gps:vehicle:latest:${vehicle.id}`)).toBe(true);
    expect(emittedUpdates).toHaveLength(1);
    expect(emittedUpdates[0]).toMatchObject({
      vehicleId: vehicle.id,
      deviceId: null,
      externalDeviceId: null,
      latitude: 30.0561,
      longitude: 31.3301,
      locationFreshness: LocationFreshness.LIVE,
      source: GpsSource.MANUAL_ADMIN,
    });

    // Clear location resets position, source, zone, freshness = UNKNOWN, deletes cache, logs audit
    const clearRes = await request(booted.getHttpServer())
      .patch(`/api/v1/admin/vehicles/${vehicle.id}/manual-location`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        clearLocation: true,
        isManualDispatchEnabled: false,
        notes: 'إلغاء التثبيت بعد الصيانة',
      })
      .expect(200);

    expect(clearRes.body.lastLatitude).toBeNull();
    expect(clearRes.body.lastLongitude).toBeNull();
    expect(clearRes.body.positionSource).toBeNull();
    expect(clearRes.body.manualZoneNameAr).toBeNull();
    expect(clearRes.body.locationFreshness).toBe('UNKNOWN');
    expect(clearRes.body.isManualDispatchEnabled).toBe(false);
    expect(clearRes.body.telemetryMode).toBe('UNPINNED');
    expect(redisMock.store.has(`gps:vehicle:latest:${vehicle.id}`)).toBe(false);
    expect(
      prisma._state.auditLogs.some(
        (a) => a.action === 'VEHICLE_MANUAL_LOCATION_CLEARED' && a.entityId === vehicle.id,
      ),
    ).toBe(true);
    expect(emittedFreshness.some((f) => f.nextFreshness === LocationFreshness.UNKNOWN)).toBe(true);
  });

  it('supports PATCH /driver/me/vehicle/location with trip-first vehicle resolution, hub presets, anti-spoofing, and 409/403 guards', async () => {
    const booted = await bootFullApp({ GPS_PROVIDER: 'manual' });
    const passwordService = booted.get(PasswordService);
    const hash = await passwordService.hashPassword('StrongPass!2026');

    const createDriverAndLogin = async (email: string, phone: string, driverStatus: 'ACTIVE' | 'OFF_DUTY' = 'ACTIVE') => {
      const user = await prisma.user.create({
        data: {
          email,
          phone,
          passwordHash: hash,
          fullName: `Driver ${email}`,
          primaryRole: 'DRIVER',
          status: 'ACTIVE',
        },
      });
      const driverRow: MockDriverRow = {
        id: randomUUID(),
        userId: user.id as string,
        licenseNumber: `LIC-${Math.floor(10000 + Math.random() * 89999)}`,
        licenseExpiryAt: new Date(Date.now() + 86_400_000 * 365),
        nationalIdLast4: '1234',
        status: driverStatus,
        isAvailableForFlexible: true,
        notes: null,
        archivedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      prisma._state.drivers.push(driverRow);
      const loginRes = await request(booted.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ identifier: email, password: 'StrongPass!2026' })
        .expect(200);
      return { userId: user.id as string, driverRow, token: loginRes.body.accessToken as string };
    };

    const { admin, customer } = await seedActors(booted, prisma);
    const assignedDriver = await createDriverAndLogin('drv.checkin@smartfleet.eg', '+201055551111', 'ACTIVE');
    const unassignedDriver = await createDriverAndLogin('drv.idle@smartfleet.eg', '+201055552222', 'ACTIVE');
    const offDutyDriver = await createDriverAndLogin('drv.offduty@smartfleet.eg', '+201055553333', 'OFF_DUTY');

    const standingVehicle = addVehicleToState(prisma, { fleetCode: 'FLT-STAND-1' });
    const tripVehicle = addVehicleToState(prisma, { fleetCode: 'FLT-TRIP-1' });
    const victimVehicle = addVehicleToState(prisma, { fleetCode: 'FLT-VICTIM-1' });

    prisma._state.vehicleAssignments.push({
      id: randomUUID(),
      vehicleId: standingVehicle.id,
      driverId: assignedDriver.driverRow.id,
      assignedByUserId: admin.userId,
      assignedAt: new Date(),
      unassignedAt: null,
      isCurrent: true,
      notes: null,
      createdAt: new Date(),
    });
    prisma._state.vehicleAssignments.push({
      id: randomUUID(),
      vehicleId: victimVehicle.id,
      driverId: offDutyDriver.driverRow.id,
      assignedByUserId: admin.userId,
      assignedAt: new Date(),
      unassignedAt: null,
      isCurrent: true,
      notes: null,
      createdAt: new Date(),
    });

    // CUSTOMER & ADMIN cannot invoke driver check-in
    for (const actor of [customer, admin]) {
      await request(booted.getHttpServer())
        .patch('/api/v1/driver/me/vehicle/location')
        .set('Authorization', `Bearer ${actor.token}`)
        .send({ hubCode: 'RAMSES' })
        .expect(403);
    }

    // Off-duty driver rejected
    await request(booted.getHttpServer())
      .patch('/api/v1/driver/me/vehicle/location')
      .set('Authorization', `Bearer ${offDutyDriver.token}`)
      .send({ hubCode: 'RAMSES' })
      .expect(403);

    // Unassigned driver receives 409 Conflict
    const idleRes = await request(booted.getHttpServer())
      .patch('/api/v1/driver/me/vehicle/location')
      .set('Authorization', `Bearer ${unassignedDriver.token}`)
      .send({ hubCode: 'RAMSES' })
      .expect(409);
    expect(idleRes.body.errorCode).toBe('DRIVER_NO_ACTIVE_VEHICLE');

    // Standing assignment check-in with Cairo hub preset + spoofed vehicleId ignored
    const ramses = CAIRO_HUB_PRESETS.find((h) => h.code === 'RAMSES')!;
    const standingRes = await request(booted.getHttpServer())
      .patch('/api/v1/driver/me/vehicle/location')
      .set('Authorization', `Bearer ${assignedDriver.token}`)
      .send({
        hubCode: 'RAMSES',
        vehicleId: victimVehicle.id, // Attempted IDOR spoof must be ignored
        notes: 'وصلت موقف رمسيس',
      })
      .expect(200);

    expect(standingRes.body.id).toBe(standingVehicle.id);
    expect(standingRes.body.lastLatitude).toBeCloseTo(ramses.latitude, 4);
    expect(standingRes.body.lastLongitude).toBeCloseTo(ramses.longitude, 4);
    expect(standingRes.body.positionSource).toBe(GpsSource.MANUAL_DRIVER);
    expect(standingRes.body.manualZoneNameAr).toBe(ramses.nameAr);
    expect(victimVehicle.lastLatitude).toBeNull();

    // When driver has an active Trip (IN_PROGRESS), trip vehicle takes precedence over standing assignment
    prisma._state.trips.push({
      id: randomUUID(),
      driverId: assignedDriver.driverRow.id,
      vehicleId: tripVehicle.id,
      status: 'IN_PROGRESS',
      scheduledDepartureAt: new Date(Date.now() + 600_000),
      createdAt: new Date(),
    });

    const gpsCheckInRes = await request(booted.getHttpServer())
      .patch('/api/v1/driver/me/vehicle/location')
      .set('Authorization', `Bearer ${assignedDriver.token}`)
      .send({
        useDeviceGps: true,
        latitude: 30.0131,
        longitude: 31.2089,
        accuracyMeters: 15,
        zoneNameAr: 'ميدان الجيزة',
        vehicleId: victimVehicle.id,
      })
      .expect(200);

    expect(gpsCheckInRes.body.id).toBe(tripVehicle.id);
    expect(gpsCheckInRes.body.lastLatitude).toBeCloseTo(30.0131, 4);
    expect(gpsCheckInRes.body.lastLongitude).toBeCloseTo(31.2089, 4);
    expect(gpsCheckInRes.body.positionSource).toBe(GpsSource.MANUAL_DRIVER);
    expect(gpsCheckInRes.body.manualZoneNameAr).toBe('ميدان الجيزة');
    expect(victimVehicle.lastLatitude).toBeNull();
  });

  it('keeps manual pins LIVE indefinitely during staleness sweeps and live position queries while expiring hardware fixes', async () => {
    const booted = await bootFullApp({ GPS_PROVIDER: 'manual' });
    const { admin } = await seedActors(booted, prisma);
    const ingestion = booted.get(GpsIngestionService);

    const oldDate = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000); // 14 days ago
    const manualAdminVehicle = addVehicleToState(prisma, {
      fleetCode: 'FLT-MAN-ADM',
      lastLatitude: 30.05,
      lastLongitude: 31.25,
      lastGpsRecordedAt: oldDate,
      lastGpsReceivedAt: oldDate,
      locationFreshness: 'LIVE',
      positionSource: GpsSource.MANUAL_ADMIN,
      manualZoneNameAr: 'مدينة نصر',
    });
    const manualDriverVehicle = addVehicleToState(prisma, {
      fleetCode: 'FLT-MAN-DRV',
      lastLatitude: 30.06,
      lastLongitude: 31.24,
      lastGpsRecordedAt: oldDate,
      lastGpsReceivedAt: oldDate,
      locationFreshness: 'LIVE',
      positionSource: GpsSource.MANUAL_DRIVER,
      manualZoneNameAr: 'رمسيس',
    });
    const hardwareVehicle = addVehicleToState(prisma, {
      fleetCode: 'FLT-HW-OLD',
      lastLatitude: 30.07,
      lastLongitude: 31.23,
      lastGpsRecordedAt: oldDate,
      lastGpsReceivedAt: oldDate,
      locationFreshness: 'LIVE',
      positionSource: GpsSource.ITRACK_POLL,
    });

    const sweepRes = await ingestion.sweepStaleness(new Date());
    expect(sweepRes.transitions).toHaveLength(1);
    expect(sweepRes.transitionedToOffline).toBe(1);
    expect(manualAdminVehicle.locationFreshness).toBe('LIVE');
    expect(manualDriverVehicle.locationFreshness).toBe('LIVE');
    expect(hardwareVehicle.locationFreshness).toBe('OFFLINE');

    const liveRes = await request(booted.getHttpServer())
      .get('/api/v1/admin/gps/positions/live')
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200);

    const items = liveRes.body.items as Array<Record<string, unknown>>;
    const adminItem = items.find((i) => i.vehicleId === manualAdminVehicle.id);
    const driverItem = items.find((i) => i.vehicleId === manualDriverVehicle.id);
    const hwItem = items.find((i) => i.vehicleId === hardwareVehicle.id);

    expect(adminItem?.locationFreshness).toBe('LIVE');
    expect(adminItem?.positionSource).toBe(GpsSource.MANUAL_ADMIN);
    expect(adminItem?.telemetryMode).toBe('MANUAL');
    expect(driverItem?.locationFreshness).toBe('LIVE');
    expect(driverItem?.positionSource).toBe(GpsSource.MANUAL_DRIVER);
    expect(driverItem?.telemetryMode).toBe('MANUAL');
    expect(hwItem?.locationFreshness).toBe('OFFLINE');
    expect(hwItem?.telemetryMode).toBe('GPS');
  });

  it('decays vehicles with SQL NULL positionSource during sweepStaleness() while skipping MANUAL_ADMIN and MANUAL_DRIVER', async () => {
    const booted = await bootFullApp({ GPS_PROVIDER: 'manual' });
    const ingestion = booted.get(GpsIngestionService);

    const nowUtc = new Date('2026-12-12T12:00:00.000Z');
    const oldDate = new Date(nowUtc.getTime() - 10 * 60 * 1000);

    const nullSourceVehicle = addVehicleToState(prisma, {
      fleetCode: 'FLT-NULL-SRC',
      lastLatitude: 30.05,
      lastLongitude: 31.25,
      lastGpsRecordedAt: oldDate,
      lastGpsReceivedAt: oldDate,
      locationFreshness: 'LIVE',
      positionSource: null,
    });
    const manualAdminVehicle = addVehicleToState(prisma, {
      fleetCode: 'FLT-NULL-TEST-ADM',
      lastLatitude: 30.06,
      lastLongitude: 31.26,
      lastGpsRecordedAt: oldDate,
      lastGpsReceivedAt: oldDate,
      locationFreshness: 'LIVE',
      positionSource: GpsSource.MANUAL_ADMIN,
    });
    const manualDriverVehicle = addVehicleToState(prisma, {
      fleetCode: 'FLT-NULL-TEST-DRV',
      lastLatitude: 30.07,
      lastLongitude: 31.27,
      lastGpsRecordedAt: oldDate,
      lastGpsReceivedAt: oldDate,
      locationFreshness: 'LIVE',
      positionSource: GpsSource.MANUAL_DRIVER,
    });

    // Verify SQL 3-valued NULL semantics in mock evaluator for both NOT/in and notIn without explicit IS NULL
    expect(
      await prisma.vehicle.count({
        where: {
          NOT: {
            positionSource: {
              in: [GpsSource.MANUAL_ADMIN, GpsSource.MANUAL_DRIVER],
            },
          },
        },
      }),
    ).toBe(0);
    expect(
      await prisma.vehicle.count({
        where: {
          positionSource: {
            notIn: [GpsSource.MANUAL_ADMIN, GpsSource.MANUAL_DRIVER],
          },
        },
      }),
    ).toBe(0);

    const sweepRes = await ingestion.sweepStaleness(nowUtc);
    expect(sweepRes.transitionedToOffline).toBe(1);
    expect(sweepRes.transitions.map((t) => t.vehicleId)).toEqual([nullSourceVehicle.id]);
    expect(nullSourceVehicle.locationFreshness).toBe('OFFLINE');
    expect(manualAdminVehicle.locationFreshness).toBe('LIVE');
    expect(manualDriverVehicle.locationFreshness).toBe('LIVE');
  });

  it('reports healthy MANUAL_OPERATIONS_MODE telemetry and returns 409 GPS_PROVIDER_MANUAL_MODE on external poll/webhook in manual mode', async () => {
    const booted = await bootFullApp({ GPS_PROVIDER: 'manual' });
    const { admin } = await seedActors(booted, prisma);
    const gpsService = booted.get(GpsService);

    const readiness = await gpsService.getReadinessTelemetry();
    expect(readiness.provider).toBe('manual');
    expect(readiness.configured).toBe(true);
    expect(readiness.healthy).toBe(true);
    expect(readiness.circuitState).toBe('CLOSED');
    expect(readiness.reasonCode).toBe('MANUAL_OPERATIONS_MODE');

    const healthRes = await request(booted.getHttpServer())
      .get('/api/v1/admin/gps/health')
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200);
    expect(healthRes.body.provider).toBe('manual');
    expect(healthRes.body.healthy).toBe(true);

    const pollRes = await request(booted.getHttpServer())
      .post('/api/v1/admin/gps/poll-now')
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(409);
    expect(pollRes.body.errorCode).toBe(GpsErrorCode.GPS_PROVIDER_MANUAL_MODE);
    expect(prisma._state.gpsProviderOutages).toHaveLength(0);

    await expect(
      gpsService.ingestProviderWebhook({ payload: {}, nowUtc: new Date() }),
    ).rejects.toMatchObject({
      status: 409,
    });
    expect(prisma._state.gpsProviderOutages).toHaveLength(0);
  });
});
