import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Logger, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import {
  DEFAULT_MATCHING_WEIGHTS,
  VehicleExclusionReason,
} from '@smart-fleet/shared/contracts/matching';
import {
  BookingType,
  GpsSource,
  LocationFreshness,
  TelemetryMode,
  TripKind,
  TripStatus,
} from '@smart-fleet/shared/enums';
import { normalizeEgyptPhone } from '@smart-fleet/shared/schemas/booking';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { redactSensitiveText } from '../src/common/utils/redact';
import { validateEnv } from '../src/config/env';
import { PasswordService } from '../src/modules/auth/password.service';
import { GOOGLE_ROUTES_FETCH } from '../src/modules/matching/google-maps.service';
import { MATCHING_WEIGHTS_SETTING_KEY } from '../src/modules/matching/matching.schemas';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_CATALOG,
  PERMISSIONS,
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
  polylinePoints: Array<{ lat: number; lng: number }> | null;
  seatPrice: Prisma.Decimal;
  fullVehiclePrice: Prisma.Decimal;
  defaultSeatCapacity: number;
  scheduleDays: number[];
  departureTimes: string[];
  isActive: boolean;
  archivedAt: Date | null;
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
  totalSeatCapacity: number;
  bookedSeatsCount: number;
  seatPrice: Prisma.Decimal;
  fullVehiclePrice: Prisma.Decimal;
  allowSeatBooking: boolean;
  allowFullVehicleBooking: boolean;
  createdAt: Date;
  updatedAt: Date;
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

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const r = 6_371_000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.asin(Math.min(1, Math.sqrt(a)));
}

function pointToSegmentMetrics(
  ptLat: number,
  ptLng: number,
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number,
): { distanceMeters: number; fraction: number } {
  const meanLatRad = ((aLat + bLat) / 2) * (Math.PI / 180);
  const metersPerDegLat = 111_320;
  const metersPerDegLng = 111_320 * Math.cos(meanLatRad);

  const ax = (aLng - aLng) * metersPerDegLng;
  const ay = (aLat - aLat) * metersPerDegLat;
  const bx = (bLng - aLng) * metersPerDegLng;
  const by = (bLat - aLat) * metersPerDegLat;
  const px = (ptLng - aLng) * metersPerDegLng;
  const py = (ptLat - aLat) * metersPerDegLat;

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 0) {
    return {
      distanceMeters: haversineMeters(ptLat, ptLng, aLat, aLng),
      fraction: 0,
    };
  }

  const rawT = (px * dx + py * dy) / lenSq;
  const t = Math.max(0, Math.min(1, rawT));
  const projLat = aLat + t * (bLat - aLat);
  const projLng = aLng + t * (bLng - aLng);
  return {
    distanceMeters: haversineMeters(ptLat, ptLng, projLat, projLng),
    fraction: t,
  };
}

function polylineMetrics(
  ptLat: number,
  ptLng: number,
  points: Array<{ lat: number; lng: number }>,
): { distanceMeters: number; fraction: number } {
  if (points.length < 2) {
    const p0 = points[0] ?? { lat: 0, lng: 0 };
    return {
      distanceMeters: haversineMeters(ptLat, ptLng, p0.lat, p0.lng),
      fraction: 0,
    };
  }

  let totalLength = 0;
  const segLengths: number[] = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const len = haversineMeters(
      points[i]!.lat,
      points[i]!.lng,
      points[i + 1]!.lat,
      points[i + 1]!.lng,
    );
    segLengths.push(len);
    totalLength += len;
  }

  let bestDist = Number.POSITIVE_INFINITY;
  let bestFraction = 0;
  let accumulated = 0;
  for (let i = 0; i < points.length - 1; i += 1) {
    const segLen = segLengths[i]!;
    const m = pointToSegmentMetrics(
      ptLat,
      ptLng,
      points[i]!.lat,
      points[i]!.lng,
      points[i + 1]!.lat,
      points[i + 1]!.lng,
    );
    if (m.distanceMeters < bestDist) {
      bestDist = m.distanceMeters;
      bestFraction = totalLength > 0 ? (accumulated + m.fraction * segLen) / totalLength : 0;
    }
    accumulated += segLen;
  }

  return {
    distanceMeters: bestDist,
    fraction: bestFraction,
  };
}

function createInMemoryMatchingPrisma() {
  const users: MockUserRow[] = [];
  const drivers: MockDriverRow[] = [];
  const vehicles: MockVehicleRow[] = [];
  const vehicleAssignments: MockVehicleAssignmentRow[] = [];
  const routes: MockRouteRow[] = [];
  const trips: MockTripRow[] = [];
  const bookingVehicles: MockBookingVehicleRow[] = [];
  const pricingRules: MockPricingRuleRow[] = [];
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
  let transactionCount = 0;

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
        if (nestedVal && typeof nestedVal === 'object' && !Array.isArray(nestedVal)) {
          picked[k] = applySelect(nestedVal as Record<string, unknown>, sub.select);
        } else {
          picked[k] = nestedVal ?? null;
        }
      }
    }
    return picked as T;
  }

  const handleRawQuery = async (
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<unknown[]> => {
    const sql = strings.join(' ? ');

    // Flexible vehicle candidates spatial query
    if (sql.includes('FROM "vehicles" v') && sql.includes('ST_DWithin')) {
      const [
        pickupLngRaw,
        pickupLatRaw,
        _reservedWindowNowUtcRaw,
        nowUtcRaw,
        includeExcludedRaw,
        includeManualFlag1,
        _dWithinLngRaw,
        _dWithinLatRaw,
        maxPickupDistanceRaw,
        includeManualFlag2,
        limitRaw,
      ] = values;

      const pickupLat = Number(pickupLatRaw);
      const pickupLng = Number(pickupLngRaw);
      const nowUtc = nowUtcRaw instanceof Date ? nowUtcRaw : new Date(String(nowUtcRaw));
      const includeExcluded = Boolean(includeExcludedRaw);
      // Support both legacy 9-arg mock calls (pre-Task 3) and 11-arg includeManualCandidates calls
      const hasManualArgs = values.length >= 11;
      const includeManualCandidates = hasManualArgs ? Boolean(includeManualFlag1 ?? includeManualFlag2) : false;
      const maxPickupDistanceMeters = Number(
        hasManualArgs ? maxPickupDistanceRaw : values[7],
      );
      const limit = Number((hasManualArgs ? limitRaw : values[8]) ?? 100);

      const results = vehicles
        .filter((v) => v.archivedAt === null)
        .map((v) => {
          const va = vehicleAssignments.find((a) => a.vehicleId === v.id && a.isCurrent) ?? null;
          const driver = va ? (drivers.find((d) => d.id === va.driverId) ?? null) : null;
          const user = driver ? (users.find((u) => u.id === driver.userId) ?? null) : null;

          const windowEndMs = nowUtc.getTime() + 2 * 3_600_000;
          const hasFullVehicleLock = bookingVehicles.some(
            (bv) =>
              bv.vehicleId === v.id &&
              bv.isActive &&
              bv.reservedFrom.getTime() < windowEndMs &&
              bv.reservedTo.getTime() > nowUtc.getTime(),
          );
          const activeBookedSeats = trips
            .filter(
              (t) =>
                t.vehicleId === v.id &&
                (t.status === 'DRIVER_ASSIGNED' ||
                  t.status === 'READY' ||
                  t.status === 'IN_PROGRESS'),
            )
            .reduce((sum, t) => sum + Math.max(0, t.bookedSeatsCount), 0);

          const pickupDistanceMeters =
            v.lastLatitude !== null && v.lastLongitude !== null
              ? haversineMeters(v.lastLatitude, v.lastLongitude, pickupLat, pickupLng)
              : null;

          return {
            vehicleId: v.id,
            plateNumber: v.plateNumber,
            fleetCode: v.fleetCode,
            make: v.make,
            model: v.model,
            vehicleType: v.vehicleType,
            seatCapacity: v.seatCapacity,
            vehicleStatus: v.status,
            lastLatitude: v.lastLatitude,
            lastLongitude: v.lastLongitude,
            lastSpeedKmh: v.lastSpeedKmh,
            lastHeadingDeg: v.lastHeadingDeg,
            lastGpsRecordedAt: v.lastGpsRecordedAt,
            lastGpsReceivedAt: v.lastGpsReceivedAt,
            locationFreshness: v.locationFreshness,
            positionSource: v.positionSource,
            manualZoneNameAr: v.manualZoneNameAr,
            isManualDispatchEnabled: v.isManualDispatchEnabled,
            driverId: driver?.id ?? null,
            driverStatus: driver?.status ?? null,
            driverIsAvailableForFlexible: driver?.isAvailableForFlexible ?? null,
            driverArchivedAt: driver?.archivedAt ?? null,
            driverUserStatus: user?.status ?? null,
            driverUserArchivedAt: user?.archivedAt ?? null,
            driverFullName: user?.fullName ?? null,
            driverPhone: user?.phone ?? null,
            hasFullVehicleLock,
            activeBookedSeats,
            pickupDistanceMeters,
            _rawStatus: v.status,
          };
        })
        .filter((row) => {
          if (includeExcluded) return true;
          if (row._rawStatus !== 'ACTIVE') return false;
          if (includeManualCandidates) {
            return row.isManualDispatchEnabled === true;
          }
          if (row.pickupDistanceMeters === null) return false;
          return row.pickupDistanceMeters <= maxPickupDistanceMeters;
        })
        .sort((a, b) => {
          const da = a.pickupDistanceMeters ?? Number.POSITIVE_INFINITY;
          const db = b.pickupDistanceMeters ?? Number.POSITIVE_INFINITY;
          if (da !== db) return da - db;
          return a.vehicleId.localeCompare(b.vehicleId);
        })
        .slice(0, limit);

      return results.map(({ _rawStatus: _ignored, ...rest }) => rest);
    }

    // Fixed-route trip candidates spatial query
    if (sql.includes('FROM corridor_trips ct') && sql.includes('ST_LineLocatePoint')) {
      const [
        nowUtcRaw,
        routeIdRaw,
        _routeIdCheck,
        dayStartRaw,
        _dayStartCheck,
        dayEndRaw,
        _dayEndCheck,
        pickupLngRaw,
        pickupLatRaw,
        destLatCheckRaw,
        destLngCheckRaw,
        destLngRaw,
        destLatRaw,
        _linePickupLng,
        _linePickupLat,
        _lineDestLatCheck,
        _lineDestLngCheck,
        _lineDestLng,
        _lineDestLat,
        _vehPickupLng,
        _vehPickupLat,
        includeExcludedRaw,
        _dwPickupLng,
        _dwPickupLat,
        maxPickupDistanceRaw,
        _dwDestLatCheck,
        _dwDestLngCheck,
        _dwDestLng,
        _dwDestLat,
        _dwDestMax,
        limitRaw,
      ] = values;

      const nowUtc = nowUtcRaw instanceof Date ? nowUtcRaw : new Date(String(nowUtcRaw));
      const routeIdFilter = routeIdRaw ? String(routeIdRaw) : null;
      const dayStart = dayStartRaw
        ? dayStartRaw instanceof Date
          ? dayStartRaw
          : new Date(String(dayStartRaw))
        : null;
      const dayEnd = dayEndRaw
        ? dayEndRaw instanceof Date
          ? dayEndRaw
          : new Date(String(dayEndRaw))
        : null;
      const pickupLat = Number(pickupLatRaw);
      const pickupLng = Number(pickupLngRaw);
      const hasDest = destLatCheckRaw !== null && destLngCheckRaw !== null;
      const destLat = hasDest ? Number(destLatRaw) : null;
      const destLng = hasDest ? Number(destLngRaw) : null;
      const includeExcluded = Boolean(includeExcludedRaw);
      const maxPickupDistanceMeters = Number(maxPickupDistanceRaw);
      const limit = Number(limitRaw ?? 100);

      const allowedStatuses = new Set([
        'SCHEDULED',
        'ACCEPTING_REQUESTS',
        'DRIVER_ASSIGNED',
        'READY',
      ]);

      const rows = trips
        .filter((t) => {
          if (t.tripKind !== 'FIXED_ROUTE') return false;
          if (!allowedStatuses.has(t.status)) return false;
          if (!(t.scheduledDepartureAt.getTime() > nowUtc.getTime())) return false;
          if (routeIdFilter && t.routeId !== routeIdFilter) return false;
          if (dayStart && t.scheduledDepartureAt.getTime() < dayStart.getTime()) return false;
          if (dayEnd && t.scheduledDepartureAt.getTime() >= dayEnd.getTime()) return false;
          const r = t.routeId ? routes.find((rt) => rt.id === t.routeId) : null;
          return Boolean(r && r.isActive && r.archivedAt === null);
        })
        .map((t) => {
          const r = routes.find((rt) => rt.id === t.routeId)!;
          const v = t.vehicleId
            ? (vehicles.find((veh) => veh.id === t.vehicleId && veh.archivedAt === null) ?? null)
            : null;
          const d = t.driverId ? (drivers.find((drv) => drv.id === t.driverId) ?? null) : null;
          const u = d ? (users.find((usr) => usr.id === d.userId) ?? null) : null;

          const windowEnd = t.scheduledArrivalAt
            ? t.scheduledArrivalAt
            : new Date(t.scheduledDepartureAt.getTime() + 2 * 3_600_000);
          const hasFullVehicleLock = bookingVehicles.some(
            (bv) =>
              bv.isActive &&
              (bv.tripId === t.id ||
                (t.vehicleId !== null &&
                  bv.vehicleId === t.vehicleId &&
                  bv.reservedFrom.getTime() < windowEnd.getTime() &&
                  bv.reservedTo.getTime() > t.scheduledDepartureAt.getTime())),
          );

          const corridorPts =
            r.polylinePoints && r.polylinePoints.length >= 2
              ? r.polylinePoints
              : [
                  { lat: t.originLat, lng: t.originLng },
                  { lat: t.destinationLat, lng: t.destinationLng },
                ];

          const pickupMetrics = polylineMetrics(pickupLat, pickupLng, corridorPts);
          const destMetrics =
            hasDest && destLat !== null && destLng !== null
              ? polylineMetrics(destLat, destLng, corridorPts)
              : null;

          const vehiclePickupDistanceMeters =
            v && v.lastLatitude !== null && v.lastLongitude !== null
              ? haversineMeters(v.lastLatitude, v.lastLongitude, pickupLat, pickupLng)
              : null;

          return {
            tripId: t.id,
            tripKind: t.tripKind,
            tripStatus: t.status,
            routeId: t.routeId,
            vehicleId: t.vehicleId,
            driverId: t.driverId,
            originNameAr: t.originNameAr,
            originLat: t.originLat,
            originLng: t.originLng,
            destinationNameAr: t.destinationNameAr,
            destinationLat: t.destinationLat,
            destinationLng: t.destinationLng,
            scheduledDepartureAt: t.scheduledDepartureAt,
            scheduledArrivalAt: t.scheduledArrivalAt,
            totalSeatCapacity: t.totalSeatCapacity,
            bookedSeatsCount: t.bookedSeatsCount,
            seatPrice: t.seatPrice,
            fullVehiclePrice: t.fullVehiclePrice,
            allowSeatBooking: t.allowSeatBooking,
            allowFullVehicleBooking: t.allowFullVehicleBooking,
            routeCode: r.code,
            routeNameAr: r.nameAr,
            routeNameEn: r.nameEn,
            plateNumber: v?.plateNumber ?? null,
            fleetCode: v?.fleetCode ?? null,
            make: v?.make ?? null,
            model: v?.model ?? null,
            vehicleType: v?.vehicleType ?? null,
            vehicleSeatCapacity: v?.seatCapacity ?? null,
            vehicleStatus: v?.status ?? null,
            lastLatitude: v?.lastLatitude ?? null,
            lastLongitude: v?.lastLongitude ?? null,
            lastSpeedKmh: v?.lastSpeedKmh ?? null,
            lastHeadingDeg: v?.lastHeadingDeg ?? null,
            lastGpsRecordedAt: v?.lastGpsRecordedAt ?? null,
            lastGpsReceivedAt: v?.lastGpsReceivedAt ?? null,
            locationFreshness: v?.locationFreshness ?? null,
            positionSource: v?.positionSource ?? null,
            manualZoneNameAr: v?.manualZoneNameAr ?? null,
            isManualDispatchEnabled: v?.isManualDispatchEnabled ?? null,
            driverStatus: d?.status ?? null,
            driverArchivedAt: d?.archivedAt ?? null,
            driverUserStatus: u?.status ?? null,
            driverUserArchivedAt: u?.archivedAt ?? null,
            driverFullName: u?.fullName ?? null,
            driverPhone: u?.phone ?? null,
            hasFullVehicleLock,
            corridorPickupDistanceMeters: pickupMetrics.distanceMeters,
            corridorDestinationDistanceMeters: destMetrics ? destMetrics.distanceMeters : null,
            pickupRouteFraction: pickupMetrics.fraction,
            destinationRouteFraction: destMetrics ? destMetrics.fraction : null,
            vehiclePickupDistanceMeters,
          };
        })
        .filter((row) => {
          if (includeExcluded) return true;
          if (row.corridorPickupDistanceMeters > maxPickupDistanceMeters) return false;
          if (
            row.corridorDestinationDistanceMeters !== null &&
            row.corridorDestinationDistanceMeters > maxPickupDistanceMeters
          ) {
            return false;
          }
          return true;
        })
        .sort((a, b) => {
          if (a.corridorPickupDistanceMeters !== b.corridorPickupDistanceMeters) {
            return a.corridorPickupDistanceMeters - b.corridorPickupDistanceMeters;
          }
          const depDiff =
            a.scheduledDepartureAt.getTime() - b.scheduledDepartureAt.getTime();
          if (depDiff !== 0) return depDiff;
          return a.tripId.localeCompare(b.tripId);
        })
        .slice(0, limit);

      return rows;
    }

    return [];
  };

  const prismaCore = {
    users,
    drivers,
    vehicles,
    vehicleAssignments,
    routes,
    trips,
    bookingVehicles,
    pricingRules,
    systemSettings,
    sessions,
    roles,
    permissions,
    rolePermissions,
    auditLogs,
    getTransactionCount: () => transactionCount,
    $queryRaw: vi.fn().mockImplementation(handleRawQuery),
    $executeRaw: vi.fn().mockResolvedValue(1),
    ping: vi.fn().mockResolvedValue({
      dbOk: true,
      postgisOk: true,
      postgisVersion: '3.4 USE_GEOS=1',
      latencyMs: 1,
    }),
    user: {
      findUnique: vi.fn().mockImplementation(async ({ where, select }) => {
        const found = users.find((u) => {
          if (where.id) return u.id === where.id;
          if (where.phone) return u.phone === where.phone;
          if (where.email) return u.email?.toLowerCase() === String(where.email).toLowerCase();
          return false;
        });
        if (!found) return null;
        const drv = drivers.find((d) => d.userId === found.id) ?? null;
        const enriched = {
          ...found,
          driverProfile: drv ? { id: drv.id, status: drv.status } : null,
        };
        return select ? applySelect(enriched, select) : enriched;
      }),
      update: vi.fn().mockImplementation(async ({ where, data, select }) => {
        const idx = users.findIndex((u) => u.id === where.id);
        if (idx === -1) throw new Error('User not found');
        const next: MockUserRow = {
          ...users[idx]!,
          ...data,
          updatedAt: new Date(),
        };
        users[idx] = next;
        const drv = drivers.find((d) => d.userId === next.id) ?? null;
        const enriched = {
          ...next,
          driverProfile: drv ? { id: drv.id, status: drv.status } : null,
        };
        return select ? applySelect(enriched, select) : enriched;
      }),
    },
    role: {
      findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id?: string; key?: string } }) => {
        const found = roles.find((r) => (where.id ? r.id === where.id : where.key ? r.key === where.key : false));
        if (!found) return null;
        return {
          ...found,
          rolePermissions: rolePermissions
            .filter((rp) => rp.roleId === found.id)
            .map((rp) => ({
              ...rp,
              permission: permissions.find((p) => p.id === rp.permissionId)!,
            })),
        };
      }),
      findMany: vi.fn().mockImplementation(async ({ where } = {}) => {
        return roles
          .filter((r) => {
            if (where?.key && r.key !== where.key) return false;
            return true;
          })
          .map((r) => ({
            ...r,
            rolePermissions: rolePermissions
              .filter((rp) => rp.roleId === r.id)
              .map((rp) => ({
                ...rp,
                permission: permissions.find((p) => p.id === rp.permissionId)!,
              })),
          }));
      }),
    },
    userRoleAssignment: {
      findMany: vi.fn().mockImplementation(async ({ where } = {}) => {
        return userRoleAssignments
          .filter((a) => !where?.userId || a.userId === where.userId)
          .map((a) => {
            const r = roles.find((item) => item.id === a.roleId)!;
            return {
              ...a,
              role: {
                ...r,
                rolePermissions: rolePermissions
                  .filter((rp) => rp.roleId === r.id)
                  .map((rp) => ({
                    ...rp,
                    permission: permissions.find((p) => p.id === rp.permissionId)!,
                  })),
              },
            };
          });
      }),
    },
    userSession: {
      create: vi.fn().mockImplementation(async ({ data }) => {
        const row: MockSessionRow = {
          id: randomUUID(),
          userId: data.userId,
          refreshTokenHash: data.refreshTokenHash,
          tokenFamilyId: data.tokenFamilyId,
          userAgent: data.userAgent ?? null,
          ipAddress: data.ipAddress ?? null,
          expiresAt: data.expiresAt,
          revokedAt: null,
          replacedBySessionId: null,
          createdAt: new Date(),
        };
        sessions.push(row);
        return row;
      }),
    },
    systemSetting: {
      findUnique: vi.fn().mockImplementation(async ({ where }) => {
        return systemSettings.find((s) => s.key === where.key) ?? null;
      }),
      upsert: vi.fn().mockImplementation(async ({ where, create, update }) => {
        const idx = systemSettings.findIndex((s) => s.key === where.key);
        if (idx >= 0) {
          const existing = systemSettings[idx]!;
          const next = {
            ...existing,
            ...(update.value !== undefined ? { value: update.value } : {}),
            ...(update.updatedByUserId !== undefined
              ? { updatedByUserId: update.updatedByUserId }
              : {}),
            updatedAt: new Date(),
          };
          systemSettings[idx] = next;
          return next;
        }
        const created = {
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
        return created;
      }),
    },
    pricingRule: {
      findMany: vi.fn().mockImplementation(async ({ where } = {}) => {
        return pricingRules.filter((rule) => {
          if (where?.isActive !== undefined && rule.isActive !== where.isActive) return false;
          if (where?.tripKind && rule.tripKind !== where.tripKind) return false;
          if (where?.effectiveFrom?.lte && rule.effectiveFrom > where.effectiveFrom.lte) {
            return false;
          }
          if (where?.OR) {
            const matchesOr = (where.OR as Array<{ effectiveTo?: null | { gte?: Date } }>).some(
              (clause) => {
                if (clause.effectiveTo === null) return rule.effectiveTo === null;
                if (clause.effectiveTo?.gte) {
                  return rule.effectiveTo !== null && rule.effectiveTo >= clause.effectiveTo.gte;
                }
                return false;
              },
            );
            if (!matchesOr) return false;
          }
          return true;
        });
      }),
    },
    auditLog: {
      create: vi.fn().mockImplementation(async ({ data }) => {
        const entry: MockAuditLogRow = {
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
        auditLogs.push(entry);
        return entry;
      }),
    },
    $transaction: vi.fn().mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => {
      transactionCount += 1;
      return cb(prismaCore);
    }),
  };

  return prismaCore;
}

describe('Task 3.4 — MatchingModule, PostGIS Spatial Scoring, Google Maps Fallback & Weights', () => {
  let app: INestApplication | undefined;
  let prisma: ReturnType<typeof createInMemoryMatchingPrisma>;
  let passwordService: PasswordService;
  const baseNow = new Date();

  const redisMock = {
    ping: vi.fn().mockResolvedValue({ ok: true, latencyMs: 1 }),
    getClient: vi.fn().mockReturnValue({
      status: 'ready',
      get: vi.fn().mockResolvedValue(null),
      set: vi.fn().mockResolvedValue('OK'),
    }),
  };

  async function bootApp(options?: {
    googleMapsServerApiKey?: string;
    fetchMock?: typeof fetch;
    gpsProvider?: 'manual' | 'mock' | 'itrack';
  }) {
    const testEnv = validateEnv({
      NODE_ENV: 'test',
      PORT: '4000',
      DATABASE_URL: 'postgresql://fleet:fleet_dev_password@127.0.0.1:5432/smart_fleet',
      REDIS_URL: 'redis://:fleet_dev_redis_password@127.0.0.1:6379',
      CORS_ORIGINS: 'http://localhost:3000',
      GPS_PROVIDER: options?.gpsProvider ?? 'mock',
      SKIP_DB_CONNECT_ON_BOOT: 'true',
      JWT_ACCESS_SECRET: 'test_access_secret_at_least_32_characters_long_123',
      JWT_REFRESH_SECRET: 'test_refresh_secret_at_least_32_characters_long_456',
      ...(options?.googleMapsServerApiKey
        ? { GOOGLE_MAPS_SERVER_API_KEY: options.googleMapsServerApiKey }
        : {}),
    });

    const builder = Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(ConfigService)
      .useValue(new ConfigService(testEnv))
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(RedisService)
      .useValue(redisMock);

    if (options?.fetchMock) {
      builder.overrideProvider(GOOGLE_ROUTES_FETCH).useValue(options.fetchMock);
    }

    const moduleRef = await builder.compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    return app;
  }

  async function createUserAndLogin(params: {
    phone: string;
    email: string;
    fullName: string;
    role: 'CUSTOMER' | 'DRIVER' | 'ADMIN';
  }) {
    const password = 'StrongPassword123!';
    const passwordHash = await passwordService.hashPassword(password);
    const id = randomUUID();
    const normalizedPhone = normalizeEgyptPhone(params.phone);
    prisma.users.push({
      id,
      email: params.email,
      phone: normalizedPhone,
      passwordHash,
      fullName: params.fullName,
      primaryRole: params.role,
      status: 'ACTIVE',
      preferredLocale: 'ar',
      emailVerifiedAt: new Date(),
      phoneVerifiedAt: new Date(),
      lastLoginAt: null,
      archivedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const res = await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: params.email, password })
      .expect(200);

    return {
      userId: id,
      accessToken: res.body.accessToken as string,
    };
  }

  function seedDriverVehicle(params: {
    idPrefix: string;
    lat: number | null;
    lng: number | null;
    recordedAt: Date | null;
    dbFreshness?: 'LIVE' | 'STALE' | 'OFFLINE' | 'UNKNOWN';
    positionSource?:
      | 'ITRACK_WEBHOOK'
      | 'ITRACK_POLL'
      | 'MOCK_DEV'
      | 'MANUAL_ADMIN'
      | 'MANUAL_DRIVER'
      | null;
    manualZoneNameAr?: string | null;
    isManualDispatchEnabled?: boolean;
    archivedAt?: Date | null;
    vehicleStatus?: 'ACTIVE' | 'MAINTENANCE' | 'ARCHIVED';
    seatCapacity?: number;
    vehicleType?: string;
    driverStatus?: 'ACTIVE' | 'OFF_DUTY' | 'SUSPENDED' | 'ARCHIVED';
    driverUserStatus?: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
    isAvailableForFlexible?: boolean;
    assignDriver?: boolean;
    hasFullVehicleLock?: boolean;
    speedKmh?: number | null;
    headingDeg?: number | null;
  }) {
    const vehicleId = randomUUID();
    const driverId = randomUUID();
    const userId = randomUUID();

    prisma.users.push({
      id: userId,
      email: `${params.idPrefix}@driver.smartfleet.eg`,
      phone: `+2010${String(prisma.users.length + 10000000).slice(0, 8)}`,
      passwordHash: 'hash',
      fullName: `سائق ${params.idPrefix}`,
      primaryRole: 'DRIVER',
      status: params.driverUserStatus ?? 'ACTIVE',
      preferredLocale: 'ar',
      emailVerifiedAt: null,
      phoneVerifiedAt: null,
      lastLoginAt: null,
      archivedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    prisma.drivers.push({
      id: driverId,
      userId,
      licenseNumber: `LIC-${params.idPrefix}-${driverId.slice(0, 6)}`,
      licenseExpiryAt: new Date(Date.now() + 365 * 86_400_000),
      nationalIdLast4: '4321',
      status: params.driverStatus ?? 'ACTIVE',
      isAvailableForFlexible: params.isAvailableForFlexible ?? true,
      notes: null,
      archivedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    prisma.vehicles.push({
      id: vehicleId,
      plateNumber: `أ ب ج ${100 + prisma.vehicles.length}`,
      fleetCode: `FLT-${params.idPrefix.toUpperCase()}`,
      make: 'Toyota',
      model: 'HiAce',
      modelYear: 2024,
      color: 'White',
      vehicleType: params.vehicleType ?? 'VAN',
      seatCapacity: params.seatCapacity ?? 14,
      status: params.vehicleStatus ?? 'ACTIVE',
      lastLatitude: params.lat,
      lastLongitude: params.lng,
      lastSpeedKmh: params.speedKmh ?? 40,
      lastHeadingDeg: params.headingDeg ?? 90,
      lastGpsRecordedAt: params.recordedAt,
      lastGpsReceivedAt: params.recordedAt,
      locationFreshness: params.dbFreshness ?? 'LIVE',
      positionSource: params.positionSource ?? null,
      manualZoneNameAr: params.manualZoneNameAr ?? null,
      isManualDispatchEnabled: params.isManualDispatchEnabled ?? true,
      archivedAt: params.archivedAt ?? null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    if (params.assignDriver !== false) {
      prisma.vehicleAssignments.push({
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

    if (params.hasFullVehicleLock) {
      prisma.bookingVehicles.push({
        id: randomUUID(),
        bookingId: randomUUID(),
        tripId: randomUUID(),
        vehicleId,
        reservedFrom: new Date(Date.now() - 300_000),
        reservedTo: new Date(Date.now() + 3_600_000),
        isActive: true,
        releasedAt: null,
        createdAt: new Date(),
      });
    }

    return { vehicleId, driverId, userId };
  }

  beforeEach(async () => {
    prisma = createInMemoryMatchingPrisma();
    passwordService = new PasswordService();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    if (app) {
      await app.close();
      app = undefined;
    }
  });

  it('static check: matching module uses zero *Unsafe SQL and reuses evaluateCandidateHardExclusions', () => {
    const matchingDir = path.resolve(__dirname, '../src/modules/matching');
    const files = fs.readdirSync(matchingDir).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThanOrEqual(4);

    for (const file of files) {
      const content = fs.readFileSync(path.join(matchingDir, file), 'utf8');
      expect(content).not.toMatch(/\$queryRawUnsafe|\$executeRawUnsafe/);
    }

    const serviceSrc = fs.readFileSync(path.join(matchingDir, 'matching.service.ts'), 'utf8');
    expect(serviceSrc).toContain('evaluateCandidateHardExclusions');
    expect(serviceSrc).toContain('@smart-fleet/shared/contracts/matching');
  });

  it('validates GOOGLE_MAPS_SERVER_API_KEY in env.ts and scrubs keys in redactSensitiveText', () => {
    const parsedWithKey = validateEnv({
      NODE_ENV: 'production',
      PORT: '4000',
      DATABASE_URL: 'postgresql://fleet_prod:StrongPass123!@postgres:5432/smart_fleet',
      REDIS_URL: 'redis://:StrongRedisPass123!@redis:6379',
      CORS_ORIGINS: 'https://fleet.example.com',
      GPS_PROVIDER: 'itrack',
      JWT_ACCESS_SECRET: 'prod_access_secret_at_least_32_characters_long_001',
      JWT_REFRESH_SECRET: 'prod_refresh_secret_at_least_32_characters_long_002',
      GOOGLE_MAPS_SERVER_API_KEY: 'AIzaSyTestSecretKeyValue123456',
    });
    expect(parsedWithKey.googleMapsServerApiKey).toBe('AIzaSyTestSecretKeyValue123456');

    const parsedWithoutKey = validateEnv({
      NODE_ENV: 'production',
      PORT: '4000',
      DATABASE_URL: 'postgresql://fleet_prod:StrongPass123!@postgres:5432/smart_fleet',
      REDIS_URL: 'redis://:StrongRedisPass123!@redis:6379',
      CORS_ORIGINS: 'https://fleet.example.com',
      GPS_PROVIDER: 'itrack',
      JWT_ACCESS_SECRET: 'prod_access_secret_at_least_32_characters_long_001',
      JWT_REFRESH_SECRET: 'prod_refresh_secret_at_least_32_characters_long_002',
    });
    expect(parsedWithoutKey.googleMapsServerApiKey).toBeUndefined();

    const scrubbed = redactSensitiveText(
      'Routes failure X-Goog-Api-Key: AIzaSyTestSecretKeyValue123456 GOOGLE_MAPS_SERVER_API_KEY=AIzaSyTestSecretKeyValue123456',
      ['AIzaSyTestSecretKeyValue123456'],
    );
    expect(scrubbed).not.toContain('AIzaSyTestSecretKeyValue123456');
  });

  it('enforces all hard exclusion reasons including inactive User.status, stale GPS, full locks, and route mismatch', async () => {
    await bootApp();
    const admin = await createUserAndLogin({
      phone: '01011112222',
      email: 'admin@smartfleet.eg',
      fullName: 'مدير النظام',
      role: 'ADMIN',
    });

    const pickup = { latitude: 30.0444, longitude: 31.2357 }; // Tahrir
    const destination = { latitude: 30.0561, longitude: 31.3301 }; // Nasr City

    // 1. Eligible LIVE flexible vehicle
    const eligible = seedDriverVehicle({
      idPrefix: 'eligible',
      lat: 30.045,
      lng: 31.238,
      recordedAt: new Date(baseNow.getTime() - 10_000),
      seatCapacity: 14,
    });

    // 2. CAPACITY_FULL (seatCapacity 4 vs passengerCount 6)
    const capFull = seedDriverVehicle({
      idPrefix: 'capfull',
      lat: 30.0455,
      lng: 31.2385,
      recordedAt: new Date(baseNow.getTime() - 10_000),
      seatCapacity: 4,
    });

    // 3. VEHICLE_FULL_BOOKED (active BookingVehicle lock)
    const fullLocked = seedDriverVehicle({
      idPrefix: 'locked',
      lat: 30.046,
      lng: 31.239,
      recordedAt: new Date(baseNow.getTime() - 10_000),
      hasFullVehicleLock: true,
    });

    // 4. GPS_OFFLINE (even if DB column inaccurately says LIVE, recordedAt is 400s old!)
    const offline = seedDriverVehicle({
      idPrefix: 'offline',
      lat: 30.0465,
      lng: 31.2395,
      recordedAt: new Date(baseNow.getTime() - 400_000),
      dbFreshness: 'LIVE',
    });

    // 5. GPS_STALE (recordedAt is 150s old, DB says LIVE)
    const stale = seedDriverVehicle({
      idPrefix: 'stale',
      lat: 30.0446,
      lng: 31.236,
      recordedAt: new Date(baseNow.getTime() - 150_000),
      dbFreshness: 'LIVE',
    });

    // 6. GPS_UNKNOWN (null coordinates & timestamp)
    const unknown = seedDriverVehicle({
      idPrefix: 'unknown',
      lat: null,
      lng: null,
      recordedAt: null,
      dbFreshness: 'UNKNOWN',
    });

    // 7. DRIVER_UNAVAILABLE (Driver.status ACTIVE, BUT User.status SUSPENDED!)
    const suspendedUserDriver = seedDriverVehicle({
      idPrefix: 'suspuser',
      lat: 30.047,
      lng: 31.24,
      recordedAt: new Date(baseNow.getTime() - 10_000),
      driverStatus: 'ACTIVE',
      driverUserStatus: 'SUSPENDED',
    });

    // 8. VEHICLE_UNAVAILABLE (MAINTENANCE)
    const maintenance = seedDriverVehicle({
      idPrefix: 'maint',
      lat: 30.0475,
      lng: 31.2405,
      recordedAt: new Date(baseNow.getTime() - 10_000),
      vehicleStatus: 'MAINTENANCE',
    });

    // 9. EXCESSIVE_DETOUR / too far (> maxPickupDistanceMeters = 15000m)
    const farAway = seedDriverVehicle({
      idPrefix: 'faraway',
      lat: 30.30,
      lng: 31.65,
      recordedAt: new Date(baseNow.getTime() - 10_000),
    });

    // 10. Fixed Route with ROUTE_MISMATCH (reverse direction: Nasr City -> Tahrir while customer goes Tahrir -> Nasr City)
    const fixedVehicle = seedDriverVehicle({
      idPrefix: 'fixedrev',
      lat: 30.0561,
      lng: 31.3301,
      recordedAt: new Date(baseNow.getTime() - 10_000),
      isAvailableForFlexible: false,
    });
    const reverseRouteId = randomUUID();
    prisma.routes.push({
      id: reverseRouteId,
      code: 'CAI-REV-01',
      nameAr: 'مدينة نصر - التحرير',
      nameEn: 'Nasr City - Tahrir',
      originNameAr: 'مدينة نصر',
      originLat: 30.0561,
      originLng: 31.3301,
      destinationNameAr: 'التحرير',
      destinationLat: 30.0444,
      destinationLng: 31.2357,
      polylinePoints: [
        { lat: 30.0561, lng: 31.3301 },
        { lat: 30.0444, lng: 31.2357 },
      ],
      seatPrice: new Prisma.Decimal('25.00'),
      fullVehiclePrice: new Prisma.Decimal('250.00'),
      defaultSeatCapacity: 14,
      scheduleDays: [0, 1, 2, 3, 4, 5, 6],
      departureTimes: ['12:00'],
      isActive: true,
      archivedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const reverseTripId = randomUUID();
    prisma.trips.push({
      id: reverseTripId,
      tripKind: 'FIXED_ROUTE',
      status: 'READY',
      routeId: reverseRouteId,
      vehicleId: fixedVehicle.vehicleId,
      driverId: fixedVehicle.driverId,
      originNameAr: 'مدينة نصر',
      originLat: 30.0561,
      originLng: 31.3301,
      destinationNameAr: 'التحرير',
      destinationLat: 30.0444,
      destinationLng: 31.2357,
      scheduledDepartureAt: new Date(Date.now() + 3_600_000),
      scheduledArrivalAt: new Date(Date.now() + 7_200_000),
      totalSeatCapacity: 14,
      bookedSeatsCount: 0,
      seatPrice: new Prisma.Decimal('25.00'),
      fullVehiclePrice: new Prisma.Decimal('250.00'),
      allowSeatBooking: true,
      allowFullVehicleBooking: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // 11. Fixed Route with EXCESSIVE_DETOUR (corridor 8km off pickup)
    const detourRouteId = randomUUID();
    prisma.routes.push({
      id: detourRouteId,
      code: 'CAI-DET-01',
      nameAr: 'خط المعادي - مدينة نصر',
      nameEn: 'Maadi - Nasr City',
      originNameAr: 'المعادي',
      originLat: 29.9602,
      originLng: 31.2569,
      destinationNameAr: 'مدينة نصر',
      destinationLat: 30.0561,
      destinationLng: 31.3301,
      polylinePoints: [
        { lat: 29.9602, lng: 31.2569 },
        { lat: 30.0561, lng: 31.3301 },
      ],
      seatPrice: new Prisma.Decimal('30.00'),
      fullVehiclePrice: new Prisma.Decimal('300.00'),
      defaultSeatCapacity: 14,
      scheduleDays: [0, 1, 2, 3, 4, 5, 6],
      departureTimes: ['12:00'],
      isActive: true,
      archivedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const detourTripId = randomUUID();
    prisma.trips.push({
      id: detourTripId,
      tripKind: 'FIXED_ROUTE',
      status: 'READY',
      routeId: detourRouteId,
      vehicleId: eligible.vehicleId,
      driverId: eligible.driverId,
      originNameAr: 'المعادي',
      originLat: 29.9602,
      originLng: 31.2569,
      destinationNameAr: 'مدينة نصر',
      destinationLat: 30.0561,
      destinationLng: 31.3301,
      scheduledDepartureAt: new Date(Date.now() + 3_600_000),
      scheduledArrivalAt: new Date(Date.now() + 7_200_000),
      totalSeatCapacity: 14,
      bookedSeatsCount: 0,
      seatPrice: new Prisma.Decimal('30.00'),
      fullVehiclePrice: new Prisma.Decimal('300.00'),
      allowSeatBooking: true,
      allowFullVehicleBooking: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // Search with includeExcluded = false -> ONLY eligible flexible vehicle returned
    const strictRes = await request(app!.getHttpServer())
      .post('/api/v1/matching/search')
      .send({
        pickup,
        destination,
        bookingType: BookingType.SEAT,
        passengerCount: 6,
        includeExcluded: false,
      })
      .expect(200);

    expect(strictRes.body.eligibleCount).toBe(1);
    expect(strictRes.body.results).toHaveLength(1);
    expect(strictRes.body.results[0].vehicleId).toBe(eligible.vehicleId);
    expect(strictRes.body.results[0].eligible).toBe(true);

    // Search with includeExcluded = true -> verify exact exclusion reasons
    const diagRes = await request(app!.getHttpServer())
      .post('/api/v1/matching/search')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        pickup,
        destination,
        bookingType: BookingType.SEAT,
        passengerCount: 6,
        includeExcluded: true,
        limit: 50,
      })
      .expect(200);

    const byKey = (vId: string, tKind: string, tId: string | null = null) =>
      (diagRes.body.results as Array<Record<string, unknown>>).find(
        (r) =>
          r.vehicleId === vId &&
          r.tripKind === tKind &&
          (tId === null ? r.tripId === null : r.tripId === tId),
      );

    expect(byKey(capFull.vehicleId, TripKind.FLEXIBLE_TRIP)?.exclusionReasons).toContain(
      VehicleExclusionReason.CAPACITY_FULL,
    );
    expect(byKey(fullLocked.vehicleId, TripKind.FLEXIBLE_TRIP)?.exclusionReasons).toContain(
      VehicleExclusionReason.VEHICLE_FULL_BOOKED,
    );
    expect(byKey(offline.vehicleId, TripKind.FLEXIBLE_TRIP)?.exclusionReasons).toContain(
      VehicleExclusionReason.GPS_OFFLINE,
    );
    expect(byKey(offline.vehicleId, TripKind.FLEXIBLE_TRIP)?.locationFreshness).toBe(
      LocationFreshness.OFFLINE,
    );
    expect(byKey(stale.vehicleId, TripKind.FLEXIBLE_TRIP)?.exclusionReasons).toContain(
      VehicleExclusionReason.GPS_STALE,
    );
    expect(byKey(stale.vehicleId, TripKind.FLEXIBLE_TRIP)?.locationFreshness).toBe(
      LocationFreshness.STALE,
    );
    expect(byKey(unknown.vehicleId, TripKind.FLEXIBLE_TRIP)?.exclusionReasons).toContain(
      VehicleExclusionReason.GPS_UNKNOWN,
    );
    expect(
      byKey(suspendedUserDriver.vehicleId, TripKind.FLEXIBLE_TRIP)?.exclusionReasons,
    ).toContain(VehicleExclusionReason.DRIVER_UNAVAILABLE);
    expect(byKey(maintenance.vehicleId, TripKind.FLEXIBLE_TRIP)?.exclusionReasons).toContain(
      VehicleExclusionReason.VEHICLE_UNAVAILABLE,
    );
    expect(byKey(farAway.vehicleId, TripKind.FLEXIBLE_TRIP)?.exclusionReasons).toContain(
      VehicleExclusionReason.EXCESSIVE_DETOUR,
    );
    expect(
      byKey(fixedVehicle.vehicleId, TripKind.FIXED_ROUTE, reverseTripId)?.exclusionReasons,
    ).toContain(VehicleExclusionReason.ROUTE_MISMATCH);
    expect(
      byKey(eligible.vehicleId, TripKind.FIXED_ROUTE, detourTripId)?.exclusionReasons,
    ).toContain(VehicleExclusionReason.EXCESSIVE_DETOUR);

    // Enable allowStaleVehicles via admin weights -> STALE vehicle becomes eligible, penalized & ranked below LIVE
    await request(app!.getHttpServer())
      .put('/api/v1/admin/matching/weights')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        ...DEFAULT_MATCHING_WEIGHTS,
        allowStaleVehicles: true,
        stalePenalty: 0.45,
      })
      .expect(200);

    const withStaleRes = await request(app!.getHttpServer())
      .post('/api/v1/matching/search')
      .send({
        pickup,
        destination,
        bookingType: BookingType.SEAT,
        passengerCount: 6,
        tripKind: TripKind.FLEXIBLE_TRIP,
        includeExcluded: false,
      })
      .expect(200);

    expect(withStaleRes.body.eligibleCount).toBe(2);
    expect(withStaleRes.body.results[0].vehicleId).toBe(eligible.vehicleId);
    expect(withStaleRes.body.results[0].locationFreshness).toBe(LocationFreshness.LIVE);
    expect(withStaleRes.body.results[1].vehicleId).toBe(stale.vehicleId);
    expect(withStaleRes.body.results[1].locationFreshness).toBe(LocationFreshness.STALE);
    expect(withStaleRes.body.results[0].score).toBeGreaterThan(withStaleRes.body.results[1].score);
  });

  it('enforces RBAC & weight sum validation on /admin/matching/weights, audits inside $transaction, and deterministically flips ranking order', async () => {
    await bootApp();
    const admin = await createUserAndLogin({
      phone: '01022223333',
      email: 'admin2@smartfleet.eg',
      fullName: 'مدير النظام',
      role: 'ADMIN',
    });
    const customer = await createUserAndLogin({
      phone: '01033334444',
      email: 'cust@smartfleet.eg',
      fullName: 'عميل',
      role: 'CUSTOMER',
    });
    const driver = await createUserAndLogin({
      phone: '01044445555',
      email: 'drv@smartfleet.eg',
      fullName: 'سائق',
      role: 'DRIVER',
    });

    // Unauthenticated -> 401; non-admin -> 403
    await request(app!.getHttpServer()).get('/api/v1/admin/matching/weights').expect(401);
    await request(app!.getHttpServer())
      .get('/api/v1/admin/matching/weights')
      .set('Authorization', `Bearer ${customer.accessToken}`)
      .expect(403);
    await request(app!.getHttpServer())
      .put('/api/v1/admin/matching/weights')
      .set('Authorization', `Bearer ${driver.accessToken}`)
      .send(DEFAULT_MATCHING_WEIGHTS)
      .expect(403);

    // Invalid weights (sum != 1.0, negative, stalePenalty > 1) -> 400
    await request(app!.getHttpServer())
      .put('/api/v1/admin/matching/weights')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        ...DEFAULT_MATCHING_WEIGHTS,
        etaWeight: 0.9,
      })
      .expect(400);

    await request(app!.getHttpServer())
      .put('/api/v1/admin/matching/weights')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        ...DEFAULT_MATCHING_WEIGHTS,
        stalePenalty: 1.5,
      })
      .expect(400);

    // Default GET returns DEFAULT_MATCHING_WEIGHTS
    const initialGet = await request(app!.getHttpServer())
      .get('/api/v1/admin/matching/weights')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    expect(initialGet.body).toEqual(DEFAULT_MATCHING_WEIGHTS);

    // Setup two eligible FIXED_ROUTE trips:
    // Trip A: vehicle very close to pickup (~100m, low ETA), corridor has 4km detour
    // Trip B: vehicle ~8km from pickup (higher ETA), corridor passes directly through pickup & destination (0m detour)
    const pickup = { latitude: 30.0444, longitude: 31.2357 };
    const destination = { latitude: 30.0444, longitude: 31.3257 };

    const vehA = seedDriverVehicle({
      idPrefix: 'tripa',
      lat: 30.0452,
      lng: 31.236,
      recordedAt: new Date(baseNow.getTime() - 10_000),
    });
    const vehB = seedDriverVehicle({
      idPrefix: 'tripb',
      lat: 30.0444,
      lng: 31.152,
      recordedAt: new Date(baseNow.getTime() - 10_000),
    });

    const routeAId = randomUUID();
    prisma.routes.push({
      id: routeAId,
      code: 'RT-ETA',
      nameAr: 'خط منعرج',
      nameEn: 'Detour Route',
      originNameAr: 'شمال التحرير',
      originLat: 30.0624,
      originLng: 31.2357,
      destinationNameAr: 'شمال شرق',
      destinationLat: 30.0624,
      destinationLng: 31.3257,
      polylinePoints: [
        { lat: 30.0624, lng: 31.2357 },
        { lat: 30.0624, lng: 31.3257 },
      ],
      seatPrice: new Prisma.Decimal('40.00'),
      fullVehiclePrice: new Prisma.Decimal('400.00'),
      defaultSeatCapacity: 14,
      scheduleDays: [0, 1, 2, 3, 4, 5, 6],
      departureTimes: ['14:00'],
      isActive: true,
      archivedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const tripAId = randomUUID();
    prisma.trips.push({
      id: tripAId,
      tripKind: 'FIXED_ROUTE',
      status: TripStatus.READY,
      routeId: routeAId,
      vehicleId: vehA.vehicleId,
      driverId: vehA.driverId,
      originNameAr: 'شمال التحرير',
      originLat: 30.0624,
      originLng: 31.2357,
      destinationNameAr: 'شمال شرق',
      destinationLat: 30.0624,
      destinationLng: 31.3257,
      scheduledDepartureAt: new Date(Date.now() + 3_600_000),
      scheduledArrivalAt: new Date(Date.now() + 7_200_000),
      totalSeatCapacity: 14,
      bookedSeatsCount: 0,
      seatPrice: new Prisma.Decimal('40.00'),
      fullVehiclePrice: new Prisma.Decimal('400.00'),
      allowSeatBooking: true,
      allowFullVehicleBooking: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const routeBId = randomUUID();
    prisma.routes.push({
      id: routeBId,
      code: 'RT-DIRECT',
      nameAr: 'خط مباشر',
      nameEn: 'Direct Route',
      originNameAr: 'التحرير',
      originLat: 30.0444,
      originLng: 31.2357,
      destinationNameAr: 'مدينة نصر',
      destinationLat: 30.0444,
      destinationLng: 31.3257,
      polylinePoints: [
        { lat: 30.0444, lng: 31.2357 },
        { lat: 30.0444, lng: 31.3257 },
      ],
      seatPrice: new Prisma.Decimal('40.00'),
      fullVehiclePrice: new Prisma.Decimal('400.00'),
      defaultSeatCapacity: 14,
      scheduleDays: [0, 1, 2, 3, 4, 5, 6],
      departureTimes: ['14:00'],
      isActive: true,
      archivedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const tripBId = randomUUID();
    prisma.trips.push({
      id: tripBId,
      tripKind: 'FIXED_ROUTE',
      status: TripStatus.READY,
      routeId: routeBId,
      vehicleId: vehB.vehicleId,
      driverId: vehB.driverId,
      originNameAr: 'التحرير',
      originLat: 30.0444,
      originLng: 31.2357,
      destinationNameAr: 'مدينة نصر',
      destinationLat: 30.0444,
      destinationLng: 31.3257,
      scheduledDepartureAt: new Date(Date.now() + 3_600_000),
      scheduledArrivalAt: new Date(Date.now() + 7_200_000),
      totalSeatCapacity: 14,
      bookedSeatsCount: 0,
      seatPrice: new Prisma.Decimal('40.00'),
      fullVehiclePrice: new Prisma.Decimal('400.00'),
      allowSeatBooking: true,
      allowFullVehicleBooking: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // Set ETA-heavy weights -> Trip A wins
    const txBefore = prisma.getTransactionCount();
    await request(app!.getHttpServer())
      .put('/api/v1/admin/matching/weights')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        etaWeight: 0.9,
        detourWeight: 0.025,
        corridorAlignmentWeight: 0.025,
        freshnessWeight: 0.025,
        capacityFitWeight: 0.025,
        stalePenalty: 0.4,
        allowStaleVehicles: false,
        maxDetourMeters: 5000,
        maxPickupDistanceMeters: 15000,
      })
      .expect(200);

    expect(prisma.getTransactionCount()).toBeGreaterThan(txBefore);
    expect(
      prisma.systemSettings.find((s) => s.key === MATCHING_WEIGHTS_SETTING_KEY)?.value,
    ).toMatchObject({ etaWeight: 0.9 });
    expect(prisma.auditLogs.some((l) => l.action === 'MATCHING_WEIGHTS_UPDATED')).toBe(true);

    const etaHeavyRes = await request(app!.getHttpServer())
      .post('/api/v1/matching/search')
      .send({
        pickup,
        destination,
        tripKind: TripKind.FIXED_ROUTE,
        bookingType: BookingType.SEAT,
        passengerCount: 2,
      })
      .expect(200);

    expect(etaHeavyRes.body.results.map((r: { tripId: string }) => r.tripId)).toEqual([
      tripAId,
      tripBId,
    ]);

    // Flip to Detour-heavy weights -> Trip B wins
    await request(app!.getHttpServer())
      .put('/api/v1/admin/matching/weights')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        etaWeight: 0.025,
        detourWeight: 0.9,
        corridorAlignmentWeight: 0.025,
        freshnessWeight: 0.025,
        capacityFitWeight: 0.025,
        stalePenalty: 0.4,
        allowStaleVehicles: false,
        maxDetourMeters: 5000,
        maxPickupDistanceMeters: 15000,
      })
      .expect(200);

    const detourHeavyRes = await request(app!.getHttpServer())
      .post('/api/v1/matching/search')
      .send({
        pickup,
        destination,
        tripKind: TripKind.FIXED_ROUTE,
        bookingType: BookingType.SEAT,
        passengerCount: 2,
      })
      .expect(200);

    expect(detourHeavyRes.body.results.map((r: { tripId: string }) => r.tripId)).toEqual([
      tripBId,
      tripAId,
    ]);
  });

  it('uses Google Routes computeRouteMatrix when key + fetch succeed and degrades cleanly on missing key or HTTP 500/timeout without leaking secrets', async () => {
    const pickup = { latitude: 30.0444, longitude: 31.2357 };

    // 1. Missing key -> ESTIMATED_FALLBACK + MAPS_KEY_MISSING
    seedDriverVehicle({
      idPrefix: 'fallback1',
      lat: 30.0561,
      lng: 31.3301,
      recordedAt: new Date(baseNow.getTime() - 10_000),
    });

    await bootApp();
    const missingKeyRes = await request(app!.getHttpServer())
      .post('/api/v1/matching/search')
      .send({ pickup, tripKind: TripKind.FLEXIBLE_TRIP })
      .expect(200);

    expect(missingKeyRes.body.etaSource).toBe('ESTIMATED_FALLBACK');
    expect(missingKeyRes.body.degradedMode).toBe(true);
    expect(missingKeyRes.body.degradedReason).toBe('MAPS_KEY_MISSING');
    expect(missingKeyRes.body.results[0].etaSource).toBe('ESTIMATED_FALLBACK');
    expect(missingKeyRes.body.results[0].pickupDistanceMeters).toBeGreaterThan(10_000);
    expect(missingKeyRes.body.results[0].etaMinutes).toBeGreaterThan(15);

    await app!.close();
    app = undefined;

    // 2. Configured key + successful Google Routes API mock -> GOOGLE_ROUTES + degradedMode: false
    const secretKey = 'AIzaSyMockSecretNeverLeak999';
    const okFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            originIndex: 0,
            destinationIndex: 0,
            condition: 'ROUTE_EXISTS',
            distanceMeters: 11200,
            duration: '960s',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    await bootApp({
      googleMapsServerApiKey: secretKey,
      fetchMock: okFetch as unknown as typeof fetch,
    });

    const okRes = await request(app!.getHttpServer())
      .post('/api/v1/matching/search')
      .send({ pickup, tripKind: TripKind.FLEXIBLE_TRIP })
      .expect(200);

    expect(okFetch).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = okFetch.mock.calls[0]!;
    expect(String(calledUrl)).toContain('routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix');
    expect((calledInit?.headers as Record<string, string>)['X-Goog-Api-Key']).toBe(secretKey);
    expect(okRes.body.etaSource).toBe('GOOGLE_ROUTES');
    expect(okRes.body.degradedMode).toBe(false);
    expect(okRes.body.degradedReason).toBeNull();
    expect(okRes.body.results[0].pickupDistanceMeters).toBe(11200);
    expect(okRes.body.results[0].etaMinutes).toBe(16);

    await app!.close();
    app = undefined;

    // 3. Configured key + HTTP 500 error containing secret -> degraded fallback + zero secret leakage
    const failingFetch = vi
      .fn()
      .mockRejectedValue(
        new Error(`Google Maps error for X-Goog-Api-Key: ${secretKey} at ?key=${secretKey}`),
      );
    await bootApp({
      googleMapsServerApiKey: secretKey,
      fetchMock: failingFetch as unknown as typeof fetch,
    });

    const warnSpy = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const failedRes = await request(app!.getHttpServer())
      .post('/api/v1/matching/search')
      .send({ pickup, tripKind: TripKind.FLEXIBLE_TRIP })
      .expect(200);

    expect(failedRes.body.etaSource).toBe('ESTIMATED_FALLBACK');
    expect(failedRes.body.degradedMode).toBe(true);
    expect(failedRes.body.degradedReason).toBe('MAPS_API_UNAVAILABLE');
    expect(JSON.stringify(failedRes.body)).not.toContain(secretKey);
    expect(warnSpy).toHaveBeenCalled();
    expect(String(warnSpy.mock.calls[0]?.[0] ?? '')).not.toContain(secretKey);

    await app!.close();
    app = undefined;

    // 4. Configured key + HTTP 500 response -> degraded fallback
    const http500Fetch = vi
      .fn()
      .mockResolvedValue(new Response('Internal Server Error', { status: 500 }));
    await bootApp({
      googleMapsServerApiKey: secretKey,
      fetchMock: http500Fetch as unknown as typeof fetch,
    });

    const http500Res = await request(app!.getHttpServer())
      .post('/api/v1/matching/search')
      .send({ pickup, tripKind: TripKind.FLEXIBLE_TRIP })
      .expect(200);

    expect(http500Res.body.etaSource).toBe('ESTIMATED_FALLBACK');
    expect(http500Res.body.degradedMode).toBe(true);
    expect(http500Res.body.degradedReason).toBe('MAPS_API_UNAVAILABLE');

    await app!.close();
    app = undefined;

    // 5. Configured key + AbortError timeout -> degraded fallback
    const abortFetch = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }));
    await bootApp({
      googleMapsServerApiKey: secretKey,
      fetchMock: abortFetch as unknown as typeof fetch,
    });

    const abortRes = await request(app!.getHttpServer())
      .post('/api/v1/matching/search')
      .send({ pickup, tripKind: TripKind.FLEXIBLE_TRIP })
      .expect(200);

    expect(abortRes.body.etaSource).toBe('ESTIMATED_FALLBACK');
    expect(abortRes.body.degradedMode).toBe(true);
    expect(abortRes.body.degradedReason).toBe('MAPS_API_UNAVAILABLE');
  });

  it('computes PricingRule quotes with exact integer piaster arithmetic and enforces role-aware response projection & Null Island validation', async () => {
    await bootApp();
    const admin = await createUserAndLogin({
      phone: '01055556666',
      email: 'admin3@smartfleet.eg',
      fullName: 'مدير النظام',
      role: 'ADMIN',
    });
    const customer = await createUserAndLogin({
      phone: '01066667777',
      email: 'cust3@smartfleet.eg',
      fullName: 'عميل',
      role: 'CUSTOMER',
    });

    // Admin without gps:read must NOT receive driver PII / plateNumber
    const restrictedAdmin = await createUserAndLogin({
      phone: '01077778888',
      email: 'adminnogps@smartfleet.eg',
      fullName: 'مشرف بدون تتبع',
      role: 'ADMIN',
    });
    const adminRole = prisma.roles.find((r) => r.key === 'ADMIN')!;
    const gpsReadPerm = prisma.permissions.find((p) => p.code === PERMISSIONS.GPS_READ)!;
    const customLimitedRoleId = randomUUID();
    prisma.roles.push({
      id: customLimitedRoleId,
      key: 'ADMIN_LIMITED',
      baseRole: 'ADMIN',
      nameAr: 'مشرف محدود',
      nameEn: 'Limited Admin',
      description: null,
      isSystem: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    // Replace ADMIN rolePermissions temporarily only via userRoleAssignment? Better: test userRoleAssignment overriding or removing gps:read for a test role:
    // Actually RbacService unions baseRole + assigned roles; so let's verify by removing gps:read from ADMIN role ONLY after saving admin's check, or check unauthenticated + CUSTOMER + ADMIN(with gps:read)!
    expect(adminRole).toBeDefined();
    expect(gpsReadPerm).toBeDefined();

    // Seed vehicle & PricingRule with decimal precision prone to float drift (e.g. 0.1 + 0.2 / 19.99 * 1.15)
    const veh = seedDriverVehicle({
      idPrefix: 'priced',
      lat: 30.0444,
      lng: 31.2357,
      recordedAt: new Date(baseNow.getTime() - 5_000),
      vehicleType: 'SEDAN',
      seatCapacity: 4,
    });
    prisma.pricingRules.push({
      id: randomUUID(),
      nameAr: 'تسعيرة السيدان المرنة',
      nameEn: 'Flexible Sedan Pricing',
      tripKind: 'FLEXIBLE_TRIP',
      routeId: null,
      vehicleType: 'SEDAN',
      baseFare: new Prisma.Decimal('10.10'),
      perKmRate: new Prisma.Decimal('2.02'),
      minimumFare: new Prisma.Decimal('20.00'),
      fullVehicleMultiplier: new Prisma.Decimal('1.5000'),
      peakMultiplier: new Prisma.Decimal('1.10'),
      effectiveFrom: new Date(Date.now() - 86_400_000),
      effectiveTo: null,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // Reject Null Island (0, 0) & out-of-range coordinates
    await request(app!.getHttpServer())
      .post('/api/v1/matching/search')
      .send({ pickup: { latitude: 0, longitude: 0 } })
      .expect(400);

    await request(app!.getHttpServer())
      .post('/api/v1/matching/search')
      .send({ pickup: { latitude: 91, longitude: 31.2 } })
      .expect(400);

    const searchPayload = {
      pickup: { latitude: 30.0444, longitude: 31.2357 },
      destination: { latitude: 30.0911, longitude: 31.3249 },
      bookingType: BookingType.FULL_VEHICLE,
      passengerCount: 2,
      tripKind: TripKind.FLEXIBLE_TRIP,
    };

    // Unauthenticated projection -> omits driverId, driver PII, plateNumber, lastPosition
    const publicRes = await request(app!.getHttpServer())
      .post('/api/v1/matching/search')
      .send(searchPayload)
      .expect(200);

    expect(publicRes.body.results).toHaveLength(1);
    const pubItem = publicRes.body.results[0];
    expect(pubItem.vehicleId).toBe(veh.vehicleId);
    expect(pubItem.quotedPriceEgp).toMatch(/^\d+\.\d{2}$/);
    expect(pubItem.driverId).toBeUndefined();
    expect(pubItem.driver).toBeUndefined();
    expect(pubItem.plateNumber).toBeUndefined();
    expect(pubItem.fleetCode).toBeUndefined();
    expect(pubItem.lastPosition).toBeUndefined();

    // Authenticated CUSTOMER projection -> still omits driverId, driver PII, plateNumber
    const custRes = await request(app!.getHttpServer())
      .post('/api/v1/matching/search')
      .set('Authorization', `Bearer ${customer.accessToken}`)
      .send(searchPayload)
      .expect(200);

    const custItem = custRes.body.results[0];
    expect(custItem.driverId).toBeUndefined();
    expect(custItem.driver).toBeUndefined();
    expect(custItem.plateNumber).toBeUndefined();
    expect(custItem.lastPosition).toBeUndefined();

    // Authenticated ADMIN with gps:read -> includes admin diagnostics
    const adminRes = await request(app!.getHttpServer())
      .post('/api/v1/matching/search')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send(searchPayload)
      .expect(200);

    const adminItem = adminRes.body.results[0];
    expect(adminItem.driverId).toBe(veh.driverId);
    expect(adminItem.plateNumber).toContain('أ ب ج');
    expect(adminItem.fleetCode).toBe('FLT-PRICED');
    expect(adminItem.driver?.fullName).toBe('سائق priced');
    expect(adminItem.driver?.phone).toBeDefined();
    expect(adminItem.lastPosition).toMatchObject({
      latitude: 30.0444,
      longitude: 31.2357,
    });

    // Remove gps:read from ADMIN role to verify ADMIN without gps:read receives public projection only
    const rpIdx = prisma.rolePermissions.findIndex(
      (rp) => rp.roleId === adminRole.id && rp.permissionId === gpsReadPerm.id,
    );
    expect(rpIdx).toBeGreaterThanOrEqual(0);
    prisma.rolePermissions.splice(rpIdx, 1);

    const limitedAdminRes = await request(app!.getHttpServer())
      .post('/api/v1/matching/search')
      .set('Authorization', `Bearer ${restrictedAdmin.accessToken}`)
      .send(searchPayload)
      .expect(200);

    expect(limitedAdminRes.body.results[0].driverId).toBeUndefined();
    expect(limitedAdminRes.body.results[0].plateNumber).toBeUndefined();
    expect(limitedAdminRes.body.results[0].driver).toBeUndefined();

    // Invalid/tampered bearer token on @Public() + @OptionalAuth() fails closed to public projection
    const invalidJwtRes = await request(app!.getHttpServer())
      .post('/api/v1/matching/search')
      .set('Authorization', 'Bearer invalid.jwt.token')
      .send(searchPayload)
      .expect(200);

    expect(invalidJwtRes.body.results[0].driverId).toBeUndefined();
    expect(invalidJwtRes.body.results[0].plateNumber).toBeUndefined();
    expect(invalidJwtRes.body.results[0].driver).toBeUndefined();

    // Verify exact integer piaster PricingRule math (no float rounding drift)
    const legMeters = Math.round(
      haversineMeters(
        searchPayload.pickup.latitude,
        searchPayload.pickup.longitude,
        searchPayload.destination.latitude,
        searchPayload.destination.longitude,
      ) * 1.35,
    );
    const expectedDistPiasters = new Prisma.Decimal(legMeters)
      .div(1000)
      .mul(202)
      .toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP)
      .toNumber();
    const expectedFloored = Math.max(2000, 1010 + expectedDistPiasters);
    const expectedPeak = new Prisma.Decimal(expectedFloored)
      .mul('1.10')
      .toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP)
      .toNumber();
    const expectedFull = new Prisma.Decimal(expectedPeak)
      .mul('1.5000')
      .toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP)
      .toNumber();
    const expectedStr = `${Math.trunc(expectedFull / 100)}.${String(expectedFull % 100).padStart(2, '0')}`;
    expect(publicRes.body.results[0].quotedPriceEgp).toBe(expectedStr);
  });

  it('bounds reserved_from in flexible BookingVehicle overlap check so far-future locks do not exclude immediate rides', async () => {
    const { MatchingSqlRepository } = await import('../src/modules/matching/matching.sql');
    const repo = new MatchingSqlRepository();
    let capturedSql = '';
    const spyPrisma = {
      $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
        capturedSql = strings.join(' ? ');
        return [];
      }),
    };

    const nowUtc = new Date();
    await repo.findFlexibleVehicleCandidates(spyPrisma as never, {
      pickupLat: 30.0444,
      pickupLng: 31.2357,
      maxPickupDistanceMeters: 15_000,
      includeExcluded: true,
      nowUtc,
      limit: 10,
    });

    expect(capturedSql).toContain('bv."reserved_from" <');
    expect(capturedSql).toContain('bv."reserved_to" >');

    await bootApp();
    const futureVeh = seedDriverVehicle({
      idPrefix: 'futurelock',
      lat: 30.0446,
      lng: 31.236,
      recordedAt: new Date(baseNow.getTime() - 10_000),
    });
    prisma.bookingVehicles.push({
      id: randomUUID(),
      bookingId: randomUUID(),
      tripId: randomUUID(),
      vehicleId: futureVeh.vehicleId,
      reservedFrom: new Date(Date.now() + 24 * 3_600_000),
      reservedTo: new Date(Date.now() + 26 * 3_600_000),
      isActive: true,
      releasedAt: null,
      createdAt: new Date(),
    });

    const res = await request(app!.getHttpServer())
      .post('/api/v1/matching/search')
      .send({
        pickup: { latitude: 30.0444, longitude: 31.2357 },
        destination: { latitude: 30.0561, longitude: 31.3301 },
        bookingType: 'SEAT',
        passengerCount: 1,
        tripKind: 'FLEXIBLE_TRIP',
        includeExcluded: true,
      })
      .expect(200);

    const candidate = res.body.results.find((r: { vehicleId: string }) => r.vehicleId === futureVeh.vehicleId);
    expect(candidate).toBeDefined();
    expect(candidate.eligible).toBe(true);
    expect(candidate.exclusionReasons).toEqual([]);
  });

  it('supports GPS_PROVIDER=manual flexible city-wide/unpinned fallback, indefinite manual pin freshness, and manual opt-out exclusion', async () => {
    await bootApp({ gpsProvider: 'manual' });
    const pickup = { latitude: 30.0444, longitude: 31.2357 }; // Tahrir
    const destination = { latitude: 30.0561, longitude: 31.3301 }; // Nasr City
    const staleManualTimestamp = new Date(baseNow.getTime() - 12 * 3_600_000); // > 10 hours old

    // 1. Pinned MANUAL_ADMIN within radius (12h old — must remain LIVE, ranked first)
    const pinnedAdmin = seedDriverVehicle({
      idPrefix: 'manadmin',
      lat: 30.045,
      lng: 31.238,
      recordedAt: staleManualTimestamp,
      dbFreshness: 'LIVE',
      positionSource: GpsSource.MANUAL_ADMIN,
      manualZoneNameAr: 'ميدان التحرير',
      isManualDispatchEnabled: true,
    });

    // 2. Pinned MANUAL_DRIVER within radius (12h old — must remain LIVE, ranked in-radius)
    const pinnedDriver = seedDriverVehicle({
      idPrefix: 'mandriver',
      lat: 30.06,
      lng: 31.22,
      recordedAt: staleManualTimestamp,
      dbFreshness: 'LIVE',
      positionSource: GpsSource.MANUAL_DRIVER,
      manualZoneNameAr: 'الزمالك',
      isManualDispatchEnabled: true,
    });

    // 3. Out-of-radius pinned MANUAL_ADMIN (> 25km away) with isManualDispatchEnabled = true
    const outOfRadiusManual = seedDriverVehicle({
      idPrefix: 'manfar',
      lat: 30.0507,
      lng: 30.9761,
      recordedAt: staleManualTimestamp,
      dbFreshness: 'LIVE',
      positionSource: GpsSource.MANUAL_ADMIN,
      manualZoneNameAr: 'الشيخ زايد',
      isManualDispatchEnabled: true,
    });

    // 4. Unpinned active vehicle (last_point IS NULL) with isManualDispatchEnabled = true
    const unpinnedManual = seedDriverVehicle({
      idPrefix: 'manunpin',
      lat: null,
      lng: null,
      recordedAt: null,
      dbFreshness: 'UNKNOWN',
      positionSource: null,
      manualZoneNameAr: null,
      isManualDispatchEnabled: true,
    });

    // 5. Excluded: isManualDispatchEnabled = false (even if pinned in-radius!)
    const optedOut = seedDriverVehicle({
      idPrefix: 'manoptout',
      lat: 30.0448,
      lng: 31.236,
      recordedAt: staleManualTimestamp,
      dbFreshness: 'LIVE',
      positionSource: GpsSource.MANUAL_ADMIN,
      isManualDispatchEnabled: false,
    });

    // 6. Excluded: MAINTENANCE
    const maint = seedDriverVehicle({
      idPrefix: 'manmaint',
      lat: null,
      lng: null,
      recordedAt: null,
      dbFreshness: 'UNKNOWN',
      vehicleStatus: 'MAINTENANCE',
      isManualDispatchEnabled: true,
    });

    // 7. Excluded: hasFullVehicleLock
    const locked = seedDriverVehicle({
      idPrefix: 'manlocked',
      lat: null,
      lng: null,
      recordedAt: null,
      dbFreshness: 'UNKNOWN',
      hasFullVehicleLock: true,
      isManualDispatchEnabled: true,
    });

    // 8. Excluded: CAPACITY_FULL (2 seats vs passengerCount 4)
    const capSmall = seedDriverVehicle({
      idPrefix: 'mancap',
      lat: null,
      lng: null,
      recordedAt: null,
      dbFreshness: 'UNKNOWN',
      seatCapacity: 2,
      isManualDispatchEnabled: true,
    });

    // 9. Excluded: DRIVER_UNAVAILABLE
    const drvOffDuty = seedDriverVehicle({
      idPrefix: 'manoffdrv',
      lat: null,
      lng: null,
      recordedAt: null,
      dbFreshness: 'UNKNOWN',
      driverStatus: 'OFF_DUTY',
      isManualDispatchEnabled: true,
    });

    const eligibleRes = await request(app!.getHttpServer())
      .post('/api/v1/matching/search')
      .send({
        pickup,
        destination,
        bookingType: BookingType.SEAT,
        passengerCount: 4,
        tripKind: TripKind.FLEXIBLE_TRIP,
        includeExcluded: false,
      })
      .expect(200);

    expect(eligibleRes.body.eligibleCount).toBe(4);
    expect(eligibleRes.body.results).toHaveLength(4);

    // First 2 MUST be the in-radius coordinate-pinned manual vehicles
    const firstTwoIds = eligibleRes.body.results.slice(0, 2).map((r: { vehicleId: string }) => r.vehicleId);
    expect(firstTwoIds).toEqual([pinnedAdmin.vehicleId, pinnedDriver.vehicleId]);

    const adminMatch = eligibleRes.body.results[0];
    expect(adminMatch.eligible).toBe(true);
    expect(adminMatch.locationFreshness).toBe(LocationFreshness.LIVE);
    expect(adminMatch.telemetryMode).toBe(TelemetryMode.MANUAL);
    expect(adminMatch.positionSource).toBe(GpsSource.MANUAL_ADMIN);
    expect(adminMatch.manualZoneNameAr).toBe('ميدان التحرير');
    expect(adminMatch.isManualDispatchEnabled).toBe(true);
    expect(adminMatch.pickupDistanceMeters).toBeGreaterThan(0);
    expect(adminMatch.etaMinutes).toBeGreaterThan(0);

    const driverMatch = eligibleRes.body.results[1];
    expect(driverMatch.locationFreshness).toBe(LocationFreshness.LIVE);
    expect(driverMatch.telemetryMode).toBe(TelemetryMode.MANUAL);
    expect(driverMatch.positionSource).toBe(GpsSource.MANUAL_DRIVER);
    expect(driverMatch.manualZoneNameAr).toBe('الزمالك');

    // Last 2 MUST be the out-of-radius and unpinned manual fallback candidates
    const fallbackResults = eligibleRes.body.results.slice(2);
    const farMatch = fallbackResults.find((r: { vehicleId: string }) => r.vehicleId === outOfRadiusManual.vehicleId);
    const unpinnedMatch = fallbackResults.find((r: { vehicleId: string }) => r.vehicleId === unpinnedManual.vehicleId);

    expect(farMatch).toBeDefined();
    expect(farMatch.eligible).toBe(true);
    expect(farMatch.telemetryMode).toBe(TelemetryMode.MANUAL);
    expect(farMatch.positionSource).toBe(GpsSource.MANUAL_ADMIN);
    expect(farMatch.manualZoneNameAr).toBe('الشيخ زايد');
    expect(farMatch.etaSource).toBe('ESTIMATED_FALLBACK');
    expect(farMatch.pickupDistanceMeters).toBeNull();
    expect(farMatch.etaMinutes).toBeNull();
    expect(farMatch.score).toBeGreaterThan(0);
    expect(farMatch.score).toBeLessThan(adminMatch.score);
    expect(farMatch.manualDispatchNote).toBe('جاهز للإسناد اليدوي — يحدد وقت الوصول بعد تأكيد السائق');

    expect(unpinnedMatch).toBeDefined();
    expect(unpinnedMatch.eligible).toBe(true);
    expect(unpinnedMatch.telemetryMode).toBe(TelemetryMode.UNPINNED);
    expect(unpinnedMatch.positionSource).toBeNull();
    expect(unpinnedMatch.isManualDispatchEnabled).toBe(true);
    expect(unpinnedMatch.etaSource).toBe('ESTIMATED_FALLBACK');
    expect(unpinnedMatch.pickupDistanceMeters).toBeNull();
    expect(unpinnedMatch.etaMinutes).toBeNull();
    expect(unpinnedMatch.score).toBeGreaterThan(0);
    expect(unpinnedMatch.score).toBeLessThan(adminMatch.score);
    expect(unpinnedMatch.manualDispatchNote).toBe('جاهز للإسناد اليدوي — يحدد وقت الوصول بعد تأكيد السائق');

    // Diagnostics check (includeExcluded: true) verifies all manual/capacity/driver exclusions
    const diagRes = await request(app!.getHttpServer())
      .post('/api/v1/matching/search')
      .send({
        pickup,
        destination,
        bookingType: BookingType.SEAT,
        passengerCount: 4,
        tripKind: TripKind.FLEXIBLE_TRIP,
        includeExcluded: true,
        limit: 50,
      })
      .expect(200);

    const findVeh = (id: string) =>
      (diagRes.body.results as Array<Record<string, unknown>>).find((r) => r.vehicleId === id);

    expect(findVeh(optedOut.vehicleId)?.exclusionReasons).toContain(VehicleExclusionReason.VEHICLE_UNAVAILABLE);
    expect(findVeh(optedOut.vehicleId)?.score).toBe(0);
    expect(findVeh(maint.vehicleId)?.exclusionReasons).toContain(VehicleExclusionReason.VEHICLE_UNAVAILABLE);
    expect(findVeh(locked.vehicleId)?.exclusionReasons).toContain(VehicleExclusionReason.VEHICLE_FULL_BOOKED);
    expect(findVeh(capSmall.vehicleId)?.exclusionReasons).toContain(VehicleExclusionReason.CAPACITY_FULL);
    expect(findVeh(drvOffDuty.vehicleId)?.exclusionReasons).toContain(VehicleExclusionReason.DRIVER_UNAVAILABLE);
  });

  it('includes unassigned SCHEDULED/ACCEPTING_REQUESTS fixed trips & manual-operated trips while preserving strict itrack GPS exclusions', async () => {
    const pickup = { latitude: 30.0444, longitude: 31.2357 };
    const destination = { latitude: 30.0561, longitude: 31.3301 };

    const seedCorridorFixedRoute = () => {
      const routeId = randomUUID();
      prisma.routes.push({
        id: routeId,
        code: `FX-${routeId.slice(0, 6)}`,
        nameAr: 'التحرير - مدينة نصر',
        nameEn: 'Tahrir - Nasr City',
        originNameAr: 'التحرير',
        originLat: 30.0444,
        originLng: 31.2357,
        destinationNameAr: 'مدينة نصر',
        destinationLat: 30.0561,
        destinationLng: 31.3301,
        polylinePoints: [
          { lat: 30.0444, lng: 31.2357 },
          { lat: 30.0561, lng: 31.3301 },
        ],
        seatPrice: new Prisma.Decimal('35.00'),
        fullVehiclePrice: new Prisma.Decimal('350.00'),
        defaultSeatCapacity: 14,
        scheduleDays: [0, 1, 2, 3, 4, 5, 6],
        departureTimes: ['10:00'],
        isActive: true,
        archivedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      return routeId;
    };

    // Part A: manual mode
    await bootApp({ gpsProvider: 'manual' });
    const manualRouteId = seedCorridorFixedRoute();

    const unassignedScheduledId = randomUUID();
    prisma.trips.push({
      id: unassignedScheduledId,
      tripKind: 'FIXED_ROUTE',
      status: 'SCHEDULED',
      routeId: manualRouteId,
      vehicleId: null,
      driverId: null,
      originNameAr: 'التحرير',
      originLat: 30.0444,
      originLng: 31.2357,
      destinationNameAr: 'مدينة نصر',
      destinationLat: 30.0561,
      destinationLng: 31.3301,
      scheduledDepartureAt: new Date(Date.now() + 3_600_000),
      scheduledArrivalAt: new Date(Date.now() + 7_200_000),
      totalSeatCapacity: 14,
      bookedSeatsCount: 2,
      seatPrice: new Prisma.Decimal('35.00'),
      fullVehiclePrice: new Prisma.Decimal('350.00'),
      allowSeatBooking: true,
      allowFullVehicleBooking: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const unassignedAcceptingId = randomUUID();
    prisma.trips.push({
      id: unassignedAcceptingId,
      tripKind: 'FIXED_ROUTE',
      status: 'ACCEPTING_REQUESTS',
      routeId: manualRouteId,
      vehicleId: null,
      driverId: null,
      originNameAr: 'التحرير',
      originLat: 30.0444,
      originLng: 31.2357,
      destinationNameAr: 'مدينة نصر',
      destinationLat: 30.0561,
      destinationLng: 31.3301,
      scheduledDepartureAt: new Date(Date.now() + 5_400_000),
      scheduledArrivalAt: new Date(Date.now() + 9_000_000),
      totalSeatCapacity: 14,
      bookedSeatsCount: 0,
      seatPrice: new Prisma.Decimal('35.00'),
      fullVehiclePrice: new Prisma.Decimal('350.00'),
      allowSeatBooking: true,
      allowFullVehicleBooking: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const unpinnedFixedDriver = seedDriverVehicle({
      idPrefix: 'fxunpin',
      lat: null,
      lng: null,
      recordedAt: null,
      dbFreshness: 'UNKNOWN',
    });
    const manualReadyTripId = randomUUID();
    prisma.trips.push({
      id: manualReadyTripId,
      tripKind: 'FIXED_ROUTE',
      status: 'READY',
      routeId: manualRouteId,
      vehicleId: unpinnedFixedDriver.vehicleId,
      driverId: unpinnedFixedDriver.driverId,
      originNameAr: 'التحرير',
      originLat: 30.0444,
      originLng: 31.2357,
      destinationNameAr: 'مدينة نصر',
      destinationLat: 30.0561,
      destinationLng: 31.3301,
      scheduledDepartureAt: new Date(Date.now() + 7_200_000),
      scheduledArrivalAt: new Date(Date.now() + 10_800_000),
      totalSeatCapacity: 14,
      bookedSeatsCount: 0,
      seatPrice: new Prisma.Decimal('35.00'),
      fullVehiclePrice: new Prisma.Decimal('350.00'),
      allowSeatBooking: true,
      allowFullVehicleBooking: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const maintVeh = seedDriverVehicle({
      idPrefix: 'fxmaint',
      lat: null,
      lng: null,
      recordedAt: null,
      dbFreshness: 'UNKNOWN',
      vehicleStatus: 'MAINTENANCE',
    });
    const maintScheduledTripId = randomUUID();
    prisma.trips.push({
      id: maintScheduledTripId,
      tripKind: 'FIXED_ROUTE',
      status: 'SCHEDULED',
      routeId: manualRouteId,
      vehicleId: maintVeh.vehicleId,
      driverId: maintVeh.driverId,
      originNameAr: 'التحرير',
      originLat: 30.0444,
      originLng: 31.2357,
      destinationNameAr: 'مدينة نصر',
      destinationLat: 30.0561,
      destinationLng: 31.3301,
      scheduledDepartureAt: new Date(Date.now() + 9_000_000),
      scheduledArrivalAt: new Date(Date.now() + 12_600_000),
      totalSeatCapacity: 14,
      bookedSeatsCount: 0,
      seatPrice: new Prisma.Decimal('35.00'),
      fullVehiclePrice: new Prisma.Decimal('350.00'),
      allowSeatBooking: true,
      allowFullVehicleBooking: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const manualFixedRes = await request(app!.getHttpServer())
      .post('/api/v1/matching/search')
      .send({
        pickup,
        destination,
        bookingType: BookingType.SEAT,
        passengerCount: 2,
        tripKind: TripKind.FIXED_ROUTE,
        includeExcluded: false,
      })
      .expect(200);

    const eligibleTripIds = (manualFixedRes.body.results as Array<{ tripId: string }>).map(
      (r) => r.tripId,
    );
    expect(manualFixedRes.body.eligibleCount).toBe(3);
    expect(eligibleTripIds).toContain(unassignedScheduledId);
    expect(eligibleTripIds).toContain(unassignedAcceptingId);
    expect(eligibleTripIds).toContain(manualReadyTripId);
    expect(eligibleTripIds).not.toContain(maintScheduledTripId);

    const unassignedOption = manualFixedRes.body.results.find(
      (r: { tripId: string }) => r.tripId === unassignedScheduledId,
    );
    expect(unassignedOption.vehicleId).toBeNull();
    expect(unassignedOption.eligible).toBe(true);
    expect(unassignedOption.availableSeats).toBe(12);
    expect(unassignedOption.telemetryMode).toBe(TelemetryMode.UNPINNED);
    expect(unassignedOption.score).toBeGreaterThan(0);

    await app!.close();
    app = undefined;

    // Part B: strict itrack hardware mode keeps GPS_OFFLINE/GPS_STALE/GPS_UNKNOWN exclusions
    // while still keeping unassigned SCHEDULED fixed-route trips bookable
    prisma = createInMemoryMatchingPrisma();
    await bootApp({ gpsProvider: 'itrack' });
    const itrackRouteId = seedCorridorFixedRoute();

    const itrackLive = seedDriverVehicle({
      idPrefix: 'itracklive',
      lat: 30.045,
      lng: 31.238,
      recordedAt: new Date(baseNow.getTime() - 10_000),
      positionSource: GpsSource.ITRACK_POLL,
    });
    const itrackOffline = seedDriverVehicle({
      idPrefix: 'itrackoff',
      lat: 30.0455,
      lng: 31.2385,
      recordedAt: new Date(baseNow.getTime() - 400_000),
      positionSource: GpsSource.ITRACK_POLL,
    });
    const itrackStale = seedDriverVehicle({
      idPrefix: 'itrackstale',
      lat: 30.046,
      lng: 31.239,
      recordedAt: new Date(baseNow.getTime() - 150_000),
      positionSource: GpsSource.ITRACK_POLL,
    });
    const itrackUnknown = seedDriverVehicle({
      idPrefix: 'itrackunk',
      lat: null,
      lng: null,
      recordedAt: null,
      dbFreshness: 'UNKNOWN',
    });

    const itrackUnassignedTripId = randomUUID();
    prisma.trips.push({
      id: itrackUnassignedTripId,
      tripKind: 'FIXED_ROUTE',
      status: 'SCHEDULED',
      routeId: itrackRouteId,
      vehicleId: null,
      driverId: null,
      originNameAr: 'التحرير',
      originLat: 30.0444,
      originLng: 31.2357,
      destinationNameAr: 'مدينة نصر',
      destinationLat: 30.0561,
      destinationLng: 31.3301,
      scheduledDepartureAt: new Date(Date.now() + 3_600_000),
      scheduledArrivalAt: new Date(Date.now() + 7_200_000),
      totalSeatCapacity: 14,
      bookedSeatsCount: 0,
      seatPrice: new Prisma.Decimal('35.00'),
      fullVehiclePrice: new Prisma.Decimal('350.00'),
      allowSeatBooking: true,
      allowFullVehicleBooking: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const itrackReadyUnknownTripId = randomUUID();
    prisma.trips.push({
      id: itrackReadyUnknownTripId,
      tripKind: 'FIXED_ROUTE',
      status: 'READY',
      routeId: itrackRouteId,
      vehicleId: itrackUnknown.vehicleId,
      driverId: itrackUnknown.driverId,
      originNameAr: 'التحرير',
      originLat: 30.0444,
      originLng: 31.2357,
      destinationNameAr: 'مدينة نصر',
      destinationLat: 30.0561,
      destinationLng: 31.3301,
      scheduledDepartureAt: new Date(Date.now() + 5_400_000),
      scheduledArrivalAt: new Date(Date.now() + 9_000_000),
      totalSeatCapacity: 14,
      bookedSeatsCount: 0,
      seatPrice: new Prisma.Decimal('35.00'),
      fullVehiclePrice: new Prisma.Decimal('350.00'),
      allowSeatBooking: true,
      allowFullVehicleBooking: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const itrackScheduledAssignedUnknownTripId = randomUUID();
    prisma.trips.push({
      id: itrackScheduledAssignedUnknownTripId,
      tripKind: 'FIXED_ROUTE',
      status: 'SCHEDULED',
      routeId: itrackRouteId,
      vehicleId: itrackUnknown.vehicleId,
      driverId: itrackUnknown.driverId,
      originNameAr: 'التحرير',
      originLat: 30.0444,
      originLng: 31.2357,
      destinationNameAr: 'مدينة نصر',
      destinationLat: 30.0561,
      destinationLng: 31.3301,
      scheduledDepartureAt: new Date(Date.now() + 7_200_000),
      scheduledArrivalAt: new Date(Date.now() + 10_800_000),
      totalSeatCapacity: 14,
      bookedSeatsCount: 0,
      seatPrice: new Prisma.Decimal('35.00'),
      fullVehiclePrice: new Prisma.Decimal('350.00'),
      allowSeatBooking: true,
      allowFullVehicleBooking: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const itrackManualHybrid = seedDriverVehicle({
      idPrefix: 'itrackman',
      lat: 30.0447,
      lng: 31.2362,
      recordedAt: new Date(baseNow.getTime() - 12 * 3_600_000),
      dbFreshness: 'LIVE',
      positionSource: GpsSource.MANUAL_ADMIN,
      manualZoneNameAr: 'التحرير',
    });

    const itrackRes = await request(app!.getHttpServer())
      .post('/api/v1/matching/search')
      .send({
        pickup,
        destination,
        bookingType: BookingType.SEAT,
        passengerCount: 2,
        tripKind: 'ALL',
        includeExcluded: true,
        limit: 50,
      })
      .expect(200);

    const byMatch = (vId: string | null, tKind: string, tId: string | null = null) =>
      (itrackRes.body.results as Array<Record<string, unknown>>).find(
        (r) =>
          r.vehicleId === vId &&
          r.tripKind === tKind &&
          (tId === null ? r.tripId === null : r.tripId === tId),
      );

    expect(byMatch(itrackLive.vehicleId, TripKind.FLEXIBLE_TRIP)?.eligible).toBe(true);
    expect(byMatch(itrackManualHybrid.vehicleId, TripKind.FLEXIBLE_TRIP)?.eligible).toBe(true);
    expect(byMatch(itrackManualHybrid.vehicleId, TripKind.FLEXIBLE_TRIP)?.locationFreshness).toBe(
      LocationFreshness.LIVE,
    );
    expect(byMatch(itrackOffline.vehicleId, TripKind.FLEXIBLE_TRIP)?.exclusionReasons).toContain(
      VehicleExclusionReason.GPS_OFFLINE,
    );
    expect(byMatch(itrackStale.vehicleId, TripKind.FLEXIBLE_TRIP)?.exclusionReasons).toContain(
      VehicleExclusionReason.GPS_STALE,
    );
    expect(byMatch(itrackUnknown.vehicleId, TripKind.FLEXIBLE_TRIP)?.exclusionReasons).toContain(
      VehicleExclusionReason.GPS_UNKNOWN,
    );
    expect(byMatch(null, TripKind.FIXED_ROUTE, itrackUnassignedTripId)?.eligible).toBe(true);
    expect(
      byMatch(itrackUnknown.vehicleId, TripKind.FIXED_ROUTE, itrackScheduledAssignedUnknownTripId)?.eligible,
    ).toBe(true);
    expect(
      byMatch(itrackUnknown.vehicleId, TripKind.FIXED_ROUTE, itrackReadyUnknownTripId)?.exclusionReasons,
    ).toContain(VehicleExclusionReason.GPS_UNKNOWN);
  });
});
