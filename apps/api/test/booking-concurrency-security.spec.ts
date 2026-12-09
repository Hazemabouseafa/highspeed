import { createHmac, randomUUID } from 'node:crypto';
import { type INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import type {
  NormalizedPaymentIntent,
  OnlinePaymentProvider,
  VerifiedWebhookResult,
} from '@smart-fleet/shared/contracts/payment';
import {
  BookingStatus,
  NotificationType,
  PaymentStatus,
  TripKind,
  TripStatus,
} from '@smart-fleet/shared/enums';
import { normalizeEgyptPhone } from '@smart-fleet/shared/schemas/booking';
import {
  InvalidStateTransitionError,
  assertBookingTransition,
  assertPaymentTransition,
  assertTripRequestTransition,
  assertTripTransition,
} from '@smart-fleet/shared/state-machines';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { validateEnv } from '../src/config/env';
import { PasswordService } from '../src/modules/auth/password.service';
import { GOOGLE_ROUTES_FETCH } from '../src/modules/matching/google-maps.service';
import { NOTIFICATION_CHANNEL_ADAPTERS } from '../src/modules/notifications/notifications.types';
import { OnlinePaymentProviderRegistry } from '../src/modules/payments/online-payment-provider.registry';
import { HmacWebhookVerifier } from '../src/modules/payments/hmac-webhook.verifier';
import {
  ONLINE_PAYMENT_PROVIDERS,
  PaymentDomainError,
} from '../src/modules/payments/payments.types';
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

interface MockTripRequestRow {
  id: string;
  customerId: string;
  bookingType: 'SEAT' | 'FULL_VEHICLE';
  seatCount: number;
  status: 'OPEN' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED' | 'CANCELLED';
  pickupAddress: string;
  pickupLat: number;
  pickupLng: number;
  destinationAddress: string;
  destinationLat: number;
  destinationLng: number;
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

interface MockPaymentRow {
  id: string;
  bookingId: string;
  merchantOrderId: string;
  method: 'CASH' | 'ONLINE';
  providerKey: string;
  providerReference: string | null;
  status: 'UNPAID' | 'PENDING' | 'PAID' | 'FAILED' | 'PARTIALLY_REFUNDED' | 'REFUNDED';
  amount: Prisma.Decimal;
  refundedAmount: Prisma.Decimal;
  currency: string;
  collectedByUserId: string | null;
  collectedAt: Date | null;
  receiptReference: string | null;
  expiresAt: Date | null;
  paidAt: Date | null;
  metadata: unknown;
  createdAt: Date;
  updatedAt: Date;
}

interface MockPaymentTransactionRow {
  id: string;
  paymentId: string;
  providerKey: string;
  eventType: string;
  providerTransactionId: string | null;
  deliveryId: string | null;
  status: MockPaymentRow['status'];
  rawProviderStatus: string | null;
  amount: Prisma.Decimal;
  currency: string;
  signatureVerified: boolean;
  eventTimestamp: Date | null;
  rawPayload: unknown;
  createdAt: Date;
}

interface MockRefundRow {
  id: string;
  paymentId: string;
  requestedByUserId: string | null;
  refundReference: string | null;
  amount: Prisma.Decimal;
  currency: string;
  status: 'PENDING' | 'SUCCEEDED' | 'FAILED';
  reason: string;
  failureReason: string | null;
  processedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface MockNotificationRow {
  id: string;
  userId: string;
  type: string;
  channel: 'IN_APP' | 'EMAIL' | 'SMS' | 'PUSH';
  deliveryStatus: 'PENDING' | 'SENT' | 'FAILED';
  titleAr: string;
  bodyAr: string;
  entityType: string | null;
  entityId: string | null;
  payload: unknown;
  readAt: Date | null;
  sentAt: Date | null;
  failureReason: string | null;
  retryCount: number;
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
  committed: boolean;
  createdByTxId: string | null;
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

interface TxContext {
  txId: string;
  releases: Array<() => void>;
  rollbacks: Array<() => void>;
  onCommit: Array<() => void>;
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

async function yieldMicrotask(): Promise<void> {
  await Promise.resolve();
}

/**
 * Concurrency-faithful in-memory PostgreSQL/Prisma simulation:
 * - Multiple `$transaction` invocations execute concurrently (no global queue hiding races).
 * - `SELECT ... FOR UPDATE` (`$queryRaw`) acquires real async FIFO per-row mutexes held until commit/rollback.
 * - Uncommitted `idempotency_records` inserts follow PostgreSQL READ COMMITTED + unique-index wait semantics.
 * - Per-transaction undo log rolls back only that transaction's mutations on error.
 */
function createConcurrentPhase4Prisma() {
  const users: MockUserRow[] = [];
  const drivers: MockDriverRow[] = [];
  const vehicles: MockVehicleRow[] = [];
  const vehicleAssignments: MockVehicleAssignmentRow[] = [];
  const routes: MockRouteRow[] = [];
  const routeStops: MockRouteStopRow[] = [];
  const trips: MockTripRow[] = [];
  const tripRequests: MockTripRequestRow[] = [];
  const bookings: MockBookingRow[] = [];
  const bookingStatusHistory: MockBookingStatusHistoryRow[] = [];
  const bookingSeats: MockBookingSeatRow[] = [];
  const bookingVehicles: MockBookingVehicleRow[] = [];
  const payments: MockPaymentRow[] = [];
  const paymentTransactions: MockPaymentTransactionRow[] = [];
  const refunds: MockRefundRow[] = [];
  const notifications: MockNotificationRow[] = [];
  const idempotencyRecords: MockIdempotencyRow[] = [];
  const systemSettings: MockSystemSettingRow[] = [];
  const sessions: MockSessionRow[] = [];
  const auditLogs: MockAuditLogRow[] = [];
  const lockAcquisitionLog: Array<{ txId: string; table: string; id: string }> = [];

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

  function pushRollback<T extends { id: string }>(
    ctx: TxContext | null,
    arr: T[],
    kind: 'insert' | 'update',
    snapshot: T,
  ): void {
    if (!ctx) return;
    if (kind === 'insert') {
      ctx.rollbacks.push(() => {
        const idx = arr.findIndex((item) => item.id === snapshot.id);
        if (idx >= 0) arr.splice(idx, 1);
      });
    } else {
      ctx.rollbacks.push(() => {
        const idx = arr.findIndex((item) => item.id === snapshot.id);
        if (idx >= 0) arr[idx] = snapshot;
      });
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
    const vaCfg = include?.vehicleAssignments ?? select?.vehicleAssignments;
    if (vaCfg) {
      const cfg =
        typeof vaCfg === 'object'
          ? (vaCfg as {
              where?: { isCurrent?: boolean };
              take?: number;
              select?: Record<string, unknown>;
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
        const item: Record<string, unknown> = { ...va };
        const vehCfg = cfg?.select?.vehicle as { select?: Record<string, unknown> } | undefined;
        if (vehCfg) {
          const v = vehicles.find((veh) => veh.id === va.vehicleId) ?? null;
          item.vehicle = v ? (vehCfg.select ? applySelect({ ...v }, vehCfg.select) : { ...v }) : null;
        }
        return cfg?.select ? applySelect(item, cfg.select) : item;
      });
    }
    if (!select) return out;
    const picked = applySelect(out, select);
    if (select.user && out.user !== undefined) picked.user = out.user;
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
    if (include?.driverProfile || select?.driverProfile) {
      const d = drivers.find((item) => item.userId === user.id) ?? null;
      out.driverProfile = d ? { ...d } : null;
    }
    if (!select) return out;
    const picked = applySelect(out, select);
    if (select.driverProfile && out.driverProfile !== undefined) {
      picked.driverProfile = out.driverProfile;
    }
    return picked;
  }

  function hydrateTrip(
    trip: MockTripRow,
    include?: Record<string, unknown>,
    select?: Record<string, unknown>,
  ): Record<string, unknown> {
    const out: Record<string, unknown> = {
      ...trip,
      seatPrice: cloneDecimal(trip.seatPrice),
      fullVehiclePrice: cloneDecimal(trip.fullVehiclePrice),
    };
    const routeCfg = include?.route ?? select?.route;
    if (routeCfg) {
      const r = trip.routeId ? routes.find((item) => item.id === trip.routeId) ?? null : null;
      const cfg =
        typeof routeCfg === 'object' ? (routeCfg as { select?: Record<string, unknown> }) : undefined;
      out.route = r ? (cfg?.select ? applySelect({ ...r }, cfg.select) : { ...r }) : null;
    }
    const vehCfg = include?.vehicle ?? select?.vehicle;
    if (vehCfg) {
      const v = trip.vehicleId ? vehicles.find((item) => item.id === trip.vehicleId) ?? null : null;
      const cfg =
        typeof vehCfg === 'object' ? (vehCfg as { select?: Record<string, unknown> }) : undefined;
      out.vehicle = v ? (cfg?.select ? applySelect({ ...v }, cfg.select) : { ...v }) : null;
    }
    const drvCfg = include?.driver ?? select?.driver;
    if (drvCfg) {
      const d = trip.driverId ? drivers.find((item) => item.id === trip.driverId) ?? null : null;
      const cfg =
        typeof drvCfg === 'object'
          ? (drvCfg as { include?: Record<string, unknown>; select?: Record<string, unknown> })
          : undefined;
      out.driver = d ? hydrateDriver(d, cfg?.include, cfg?.select) : null;
    }
    if (!select) return out;
    const picked = applySelect(out, select);
    for (const rel of ['route', 'vehicle', 'driver']) {
      if (select[rel] && out[rel] !== undefined) picked[rel] = out[rel];
    }
    return picked;
  }

  function hydrateTripRequest(
    reqRow: MockTripRequestRow,
    include?: Record<string, unknown>,
    select?: Record<string, unknown>,
  ): Record<string, unknown> {
    const out: Record<string, unknown> = {
      ...reqRow,
      quotedPrice: cloneDecimal(reqRow.quotedPrice),
    };
    const custCfg = include?.customer ?? select?.customer;
    if (custCfg) {
      const c = users.find((item) => item.id === reqRow.customerId) ?? null;
      const cfg =
        typeof custCfg === 'object' ? (custCfg as { select?: Record<string, unknown> }) : undefined;
      out.customer = c ? (cfg?.select ? applySelect({ ...c }, cfg.select) : { ...c }) : null;
    }
    const drvCfg = include?.acceptedByDriver ?? select?.acceptedByDriver;
    if (drvCfg) {
      const d = reqRow.acceptedByDriverId
        ? drivers.find((item) => item.id === reqRow.acceptedByDriverId) ?? null
        : null;
      const cfg =
        typeof drvCfg === 'object'
          ? (drvCfg as { include?: Record<string, unknown>; select?: Record<string, unknown> })
          : undefined;
      out.acceptedByDriver = d ? hydrateDriver(d, cfg?.include, cfg?.select) : null;
    }
    const tripCfg = include?.trip ?? select?.trip;
    if (tripCfg) {
      const t = reqRow.tripId ? trips.find((item) => item.id === reqRow.tripId) ?? null : null;
      const cfg =
        typeof tripCfg === 'object'
          ? (tripCfg as { include?: Record<string, unknown>; select?: Record<string, unknown> })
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
      if (select[rel] && out[rel] !== undefined) picked[rel] = out[rel];
    }
    return picked;
  }

  function hydrateBooking(
    booking: MockBookingRow,
    include?: Record<string, unknown>,
    select?: Record<string, unknown>,
  ): Record<string, unknown> {
    const out: Record<string, unknown> = {
      ...booking,
      unitPrice: cloneDecimal(booking.unitPrice),
      totalAmount: cloneDecimal(booking.totalAmount),
    };
    const custCfg = include?.customer ?? select?.customer;
    if (custCfg) {
      const c = users.find((item) => item.id === booking.customerId) ?? null;
      const cfg =
        typeof custCfg === 'object' ? (custCfg as { select?: Record<string, unknown> }) : undefined;
      out.customer = c ? (cfg?.select ? applySelect({ ...c }, cfg.select) : { ...c }) : null;
    }
    const tripCfg = include?.trip ?? select?.trip;
    if (tripCfg) {
      const t = trips.find((item) => item.id === booking.tripId) ?? null;
      const cfg =
        typeof tripCfg === 'object'
          ? (tripCfg as { include?: Record<string, unknown>; select?: Record<string, unknown> })
          : undefined;
      out.trip = t ? hydrateTrip(t, cfg?.include, cfg?.select) : null;
    }
    const pickupCfg = include?.pickupStop ?? select?.pickupStop;
    if (pickupCfg) {
      const s = booking.pickupStopId
        ? routeStops.find((item) => item.id === booking.pickupStopId) ?? null
        : null;
      const cfg =
        typeof pickupCfg === 'object' ? (pickupCfg as { select?: Record<string, unknown> }) : undefined;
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
      out.seatAllocations = bookingSeats
        .filter((s) => s.bookingId === booking.id)
        .filter((s) =>
          cfg?.where?.isActive === undefined ? true : s.isActive === cfg.where.isActive,
        )
        .sort((a, b) => a.seatNumber - b.seatNumber)
        .map((s) => (cfg?.select ? applySelect({ ...s }, cfg.select) : { ...s }));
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
      out.statusHistory = bookingStatusHistory
        .filter((h) => h.bookingId === booking.id)
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
        .map((h) => (cfg?.select ? applySelect({ ...h }, cfg.select) : { ...h }));
    }
    if (!select) return out;
    const picked = applySelect(out, select);
    for (const rel of [
      'customer',
      'trip',
      'pickupStop',
      'dropoffStop',
      'seatAllocations',
      'vehicleAllocation',
      'statusHistory',
    ]) {
      if (select[rel] && out[rel] !== undefined) picked[rel] = out[rel];
    }
    return picked;
  }

  function hydratePayment(
    payment: MockPaymentRow,
    include?: Record<string, unknown>,
    select?: Record<string, unknown>,
  ): Record<string, unknown> {
    const out: Record<string, unknown> = {
      ...payment,
      amount: cloneDecimal(payment.amount),
      refundedAmount: cloneDecimal(payment.refundedAmount),
    };
    const bookingCfg = include?.booking ?? select?.booking;
    if (bookingCfg) {
      const b = bookings.find((item) => item.id === payment.bookingId) ?? null;
      const cfg =
        typeof bookingCfg === 'object'
          ? (bookingCfg as { include?: Record<string, unknown>; select?: Record<string, unknown> })
          : undefined;
      out.booking = b ? hydrateBooking(b, cfg?.include, cfg?.select) : null;
    }
    const collectedCfg = include?.collectedByUser ?? select?.collectedByUser;
    if (collectedCfg) {
      const u = payment.collectedByUserId
        ? users.find((item) => item.id === payment.collectedByUserId) ?? null
        : null;
      const cfg =
        typeof collectedCfg === 'object'
          ? (collectedCfg as { select?: Record<string, unknown> })
          : undefined;
      out.collectedByUser = u ? (cfg?.select ? applySelect({ ...u }, cfg.select) : { ...u }) : null;
    }
    const txCfg = include?.transactions ?? select?.transactions;
    if (txCfg) {
      const cfg =
        typeof txCfg === 'object' ? (txCfg as { select?: Record<string, unknown> }) : undefined;
      out.transactions = paymentTransactions
        .filter((t) => t.paymentId === payment.id)
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
        .map((t) => (cfg?.select ? applySelect({ ...t }, cfg.select) : { ...t }));
    }
    const refCfg = include?.refunds ?? select?.refunds;
    if (refCfg) {
      const cfg =
        typeof refCfg === 'object' ? (refCfg as { select?: Record<string, unknown> }) : undefined;
      out.refunds = refunds
        .filter((r) => r.paymentId === payment.id)
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
        .map((r) => (cfg?.select ? applySelect({ ...r }, cfg.select) : { ...r }));
    }
    if (!select) return out;
    const picked = applySelect(out, select);
    for (const rel of ['booking', 'collectedByUser', 'transactions', 'refunds']) {
      if (select[rel] && out[rel] !== undefined) picked[rel] = out[rel];
    }
    return picked;
  }

  function matchesBookingWhere(b: MockBookingRow, where?: Record<string, unknown>): boolean {
    if (!where) return true;
    if (where.id) {
      if (typeof where.id === 'string' && b.id !== where.id) return false;
      if (typeof where.id === 'object' && where.id !== null && 'in' in where.id) {
        if (!(where.id as { in: string[] }).in.includes(b.id)) return false;
      }
    }
    if (where.customerId && b.customerId !== where.customerId) return false;
    if (where.tripId && b.tripId !== where.tripId) return false;
    if (where.bookingType && b.bookingType !== where.bookingType) return false;
    if (where.paymentStatus && b.paymentStatus !== where.paymentStatus) return false;
    if (where.status) {
      if (typeof where.status === 'string' && b.status !== where.status) return false;
      if (typeof where.status === 'object' && where.status !== null && 'in' in where.status) {
        if (!(where.status as { in: string[] }).in.includes(b.status)) return false;
      }
    }
    return true;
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
    return true;
  }

  function filterPayments(where?: Record<string, unknown>): MockPaymentRow[] {
    return payments.filter((p) => {
      if (!where) return true;
      if (where.id && p.id !== where.id) return false;
      if (where.bookingId && p.bookingId !== where.bookingId) return false;
      if (where.method && p.method !== where.method) return false;
      if (where.providerKey && p.providerKey !== where.providerKey) return false;
      if (where.status) {
        if (typeof where.status === 'string' && p.status !== where.status) return false;
        if (typeof where.status === 'object' && where.status !== null && 'in' in where.status) {
          if (!(where.status as { in: string[] }).in.includes(p.status)) return false;
        }
      }
      return true;
    });
  }

  function createClient(ctx: TxContext | null) {
    const insertBookingVehicleRow = (data: {
      bookingId: string;
      tripId: string;
      vehicleId?: string | null;
      reservedFrom: Date;
      reservedTo: Date;
      isActive?: boolean;
      releasedAt?: Date | null;
    }): MockBookingVehicleRow => {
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
      pushRollback(ctx, bookingVehicles, 'insert', created);
      return created;
    };

    const insertBookingSeatRow = (data: {
      bookingId: string;
      tripId: string;
      seatNumber: number;
      isActive?: boolean;
      releasedAt?: Date | null;
    }): MockBookingSeatRow => {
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
      pushRollback(ctx, bookingSeats, 'insert', created);
      return created;
    };

    const handleRawQuery = async (
      strings: TemplateStringsArray,
      ...values: unknown[]
    ): Promise<unknown> => {
      const sql = strings.join(' ? ');

      if (sql.includes('FOR UPDATE')) {
        const match = /FROM\s+"?(\w+)"?\s+WHERE/i.exec(sql);
        const table = match?.[1] ?? 'unknown';
        const id = String(values[0]);
        const release = await acquireLockQueue(`${table}:${id}`);
        if (ctx) {
          lockAcquisitionLog.push({ txId: ctx.txId, table, id });
          ctx.releases.push(release);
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
        const id = randomUUID();
        const now = new Date();
        const row: MockTripRequestRow = {
          id,
          customerId: String(customerId),
          bookingType: String(bookingType) as 'SEAT' | 'FULL_VEHICLE',
          seatCount: Number(seatCount),
          status: 'OPEN',
          pickupAddress: String(pickupAddress),
          pickupLat: Number(pickupLat),
          pickupLng: Number(pickupLng),
          destinationAddress: String(destinationAddress),
          destinationLat: Number(destinationLat),
          destinationLng: Number(destinationLng),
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
        };
        tripRequests.push(row);
        pushRollback(ctx, tripRequests, 'insert', row);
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
        const id = randomUUID();
        const now = new Date();
        const row: MockTripRow = {
          id,
          tripKind: String(tripKind) as 'FIXED_ROUTE' | 'FLEXIBLE_TRIP',
          status: String(status) as MockTripRow['status'],
          routeId: routeId ? String(routeId) : null,
          vehicleId: vehicleId ? String(vehicleId) : null,
          driverId: driverId ? String(driverId) : null,
          originNameAr: String(originNameAr),
          originLat: Number(originLat),
          originLng: Number(originLng),
          destinationNameAr: String(destinationNameAr),
          destinationLat: Number(destinationLat),
          destinationLng: Number(destinationLng),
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
          totalSeatCapacity: Number(totalSeatCapacity),
          bookedSeatsCount: Number(bookedSeatsCount),
          seatPrice: new Prisma.Decimal(String(seatPrice)),
          fullVehiclePrice: new Prisma.Decimal(String(fullVehiclePrice)),
          allowSeatBooking: Boolean(allowSeatBooking),
          allowFullVehicleBooking: Boolean(allowFullVehicleBooking),
          cancellationReason: null,
          createdAt: now,
          updatedAt: now,
        };
        trips.push(row);
        pushRollback(ctx, trips, 'insert', row);
        return [{ id }];
      }

      return [];
    };

    const clientCore = {
      $queryRaw: vi.fn().mockImplementation(handleRawQuery),
      user: {
        findUnique: vi.fn().mockImplementation(async ({ where, include, select }) => {
          await yieldMicrotask();
          const u = users.find(
            (item) =>
              (where.id && item.id === where.id) ||
              (where.email && item.email === where.email) ||
              (where.phone && item.phone === where.phone),
          );
          return u ? hydrateUser(u, include, select) : null;
        }),
        findMany: vi.fn().mockImplementation(async ({ where, select, take } = {}) => {
          await yieldMicrotask();
          const list = users.filter((u) => {
            if (where?.primaryRole && u.primaryRole !== where.primaryRole) return false;
            if (where?.status && u.status !== where.status) return false;
            if (where?.archivedAt === null && u.archivedAt !== null) return false;
            return true;
          });
          const sliced = take !== undefined ? list.slice(0, take) : list;
          return sliced.map((u) => (select ? applySelect({ ...u }, select) : { ...u }));
        }),
        update: vi.fn().mockImplementation(async ({ where, data, include, select }) => {
          await yieldMicrotask();
          const idx = users.findIndex((item) => item.id === where.id);
          if (idx < 0) throw new Error('User not found');
          const prev = { ...users[idx]! };
          const updated: MockUserRow = { ...prev, ...data, updatedAt: new Date() };
          users[idx] = updated;
          pushRollback(ctx, users, 'update', prev);
          return hydrateUser(updated, include, select);
        }),
      },
      driver: {
        findUnique: vi.fn().mockImplementation(async ({ where, include, select }) => {
          await yieldMicrotask();
          const d = drivers.find(
            (item) => (where.id && item.id === where.id) || (where.userId && item.userId === where.userId),
          );
          return d ? hydrateDriver(d, include, select) : null;
        }),
        findMany: vi.fn().mockImplementation(async ({ select, take } = {}) => {
          await yieldMicrotask();
          const list = drivers.filter((d) => d.status === 'ACTIVE' && d.archivedAt === null);
          const sliced = take !== undefined ? list.slice(0, take) : list;
          return sliced.map((d) => (select ? applySelect({ ...d }, select) : { ...d }));
        }),
      },
      vehicle: {
        findUnique: vi.fn().mockImplementation(async ({ where, select }) => {
          await yieldMicrotask();
          const v = vehicles.find((item) => item.id === where.id);
          return v ? applySelect({ ...v }, select) : null;
        }),
      },
      vehicleAssignment: {
        findFirst: vi.fn().mockImplementation(async ({ where, select } = {}) => {
          await yieldMicrotask();
          const va = vehicleAssignments.find((item) => {
            if (where?.driverId && item.driverId !== where.driverId) return false;
            if (where?.vehicleId && item.vehicleId !== where.vehicleId) return false;
            if (where?.isCurrent !== undefined && item.isCurrent !== where.isCurrent) return false;
            return true;
          });
          return va ? (select ? applySelect({ ...va }, select) : { ...va }) : null;
        }),
      },
      routeStop: {
        findUnique: vi.fn().mockImplementation(async ({ where, select }) => {
          await yieldMicrotask();
          const s = routeStops.find((item) => item.id === where.id);
          return s ? (select ? applySelect({ ...s }, select) : { ...s }) : null;
        }),
      },
      trip: {
        findUnique: vi.fn().mockImplementation(async ({ where, include, select }) => {
          await yieldMicrotask();
          const t = trips.find((item) => item.id === where.id);
          return t ? hydrateTrip(t, include, select) : null;
        }),
        findMany: vi.fn().mockImplementation(async ({ where, select } = {}) => {
          await yieldMicrotask();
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
        update: vi.fn().mockImplementation(async ({ where, data, include, select }) => {
          await yieldMicrotask();
          const idx = trips.findIndex((item) => item.id === where.id);
          if (idx < 0) throw new Error('Trip not found');
          const existing = trips[idx]!;
          const prev: MockTripRow = {
            ...existing,
            seatPrice: cloneDecimal(existing.seatPrice),
            fullVehiclePrice: cloneDecimal(existing.fullVehiclePrice),
          };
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
          pushRollback(ctx, trips, 'update', prev);
          return hydrateTrip(updated, include, select);
        }),
      },
      tripRequest: {
        findUnique: vi.fn().mockImplementation(async ({ where, include, select }) => {
          await yieldMicrotask();
          const r = tripRequests.find(
            (item) => (where.id && item.id === where.id) || (where.tripId && item.tripId === where.tripId),
          );
          return r ? hydrateTripRequest(r, include, select) : null;
        }),
        findMany: vi.fn().mockImplementation(async ({ where, include, select, skip = 0, take } = {}) => {
          await yieldMicrotask();
          const filtered = tripRequests.filter((item) => matchesTripRequestWhere(item, where));
          const sliced = take !== undefined ? filtered.slice(skip, skip + take) : filtered.slice(skip);
          return sliced.map((r) => hydrateTripRequest(r, include, select));
        }),
        count: vi.fn().mockImplementation(async ({ where } = {}) => {
          await yieldMicrotask();
          return tripRequests.filter((item) => matchesTripRequestWhere(item, where)).length;
        }),
        updateMany: vi.fn().mockImplementation(async ({ where, data }) => {
          await yieldMicrotask();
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
            const prev: MockTripRequestRow = {
              ...existing,
              quotedPrice: cloneDecimal(existing.quotedPrice),
            };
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
            pushRollback(ctx, tripRequests, 'update', prev);
            count += 1;
          }
          return { count };
        }),
      },
      booking: {
        findUnique: vi.fn().mockImplementation(async ({ where, include, select }) => {
          await yieldMicrotask();
          const b = bookings.find(
            (item) =>
              (where.id && item.id === where.id) ||
              (where.bookingCode && item.bookingCode === where.bookingCode),
          );
          return b ? hydrateBooking(b, include, select) : null;
        }),
        findMany: vi.fn().mockImplementation(async ({ where, include, select, skip = 0, take } = {}) => {
          await yieldMicrotask();
          const filtered = bookings.filter((item) => matchesBookingWhere(item, where));
          const sliced = take !== undefined ? filtered.slice(skip, skip + take) : filtered.slice(skip);
          return sliced.map((b) => hydrateBooking(b, include, select));
        }),
        count: vi.fn().mockImplementation(async ({ where } = {}) => {
          await yieldMicrotask();
          return bookings.filter((item) => matchesBookingWhere(item, where)).length;
        }),
        create: vi.fn().mockImplementation(async ({ data, include, select }) => {
          await yieldMicrotask();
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
            cancelledAt: data.cancelledAt ?? null,
            cancelledByUserId: data.cancelledByUserId ?? null,
            cancellationReason: data.cancellationReason ?? null,
            createdAt: data.createdAt ?? now,
            updatedAt: data.updatedAt ?? now,
          };
          bookings.push(created);
          pushRollback(ctx, bookings, 'insert', created);
          return hydrateBooking(created, include, select);
        }),
        update: vi.fn().mockImplementation(async ({ where, data, include, select }) => {
          await yieldMicrotask();
          const idx = bookings.findIndex((b) => b.id === where.id);
          if (idx < 0) throw new Error('Booking not found');
          const existing = bookings[idx]!;
          const prev: MockBookingRow = {
            ...existing,
            unitPrice: cloneDecimal(existing.unitPrice),
            totalAmount: cloneDecimal(existing.totalAmount),
          };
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
          pushRollback(ctx, bookings, 'update', prev);
          return hydrateBooking(updated, include, select);
        }),
        updateMany: vi.fn().mockImplementation(async ({ where, data }) => {
          await yieldMicrotask();
          let count = 0;
          for (let i = 0; i < bookings.length; i += 1) {
            const existing = bookings[i]!;
            if (!matchesBookingWhere(existing, where)) continue;
            const prev: MockBookingRow = {
              ...existing,
              unitPrice: cloneDecimal(existing.unitPrice),
              totalAmount: cloneDecimal(existing.totalAmount),
            };
            bookings[i] = { ...existing, ...data, updatedAt: new Date() };
            pushRollback(ctx, bookings, 'update', prev);
            count += 1;
          }
          return { count };
        }),
      },
      bookingStatusHistory: {
        create: vi.fn().mockImplementation(async ({ data }) => {
          await yieldMicrotask();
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
          pushRollback(ctx, bookingStatusHistory, 'insert', row);
          return { ...row };
        }),
        createMany: vi.fn().mockImplementation(async ({ data }) => {
          await yieldMicrotask();
          const items = Array.isArray(data) ? data : [data];
          for (const item of items) {
            const row: MockBookingStatusHistoryRow = {
              id: item.id ?? randomUUID(),
              bookingId: item.bookingId,
              fromStatus: item.fromStatus ?? null,
              toStatus: item.toStatus,
              changedByUserId: item.changedByUserId ?? null,
              actorRole: item.actorRole ?? null,
              reason: item.reason ?? null,
              createdAt: item.createdAt ?? new Date(),
            };
            bookingStatusHistory.push(row);
            pushRollback(ctx, bookingStatusHistory, 'insert', row);
          }
          return { count: items.length };
        }),
      },
      bookingSeat: {
        count: vi.fn().mockImplementation(async ({ where } = {}) => {
          await yieldMicrotask();
          return bookingSeats.filter((s) => {
            if (where?.tripId && s.tripId !== where.tripId) return false;
            if (where?.bookingId && s.bookingId !== where.bookingId) return false;
            if (where?.isActive !== undefined && s.isActive !== where.isActive) return false;
            return true;
          }).length;
        }),
        findMany: vi.fn().mockImplementation(async ({ where, select } = {}) => {
          await yieldMicrotask();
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
          await yieldMicrotask();
          return { ...insertBookingSeatRow(data) };
        }),
        createMany: vi.fn().mockImplementation(async ({ data }) => {
          await yieldMicrotask();
          const items = Array.isArray(data) ? data : [data];
          for (const item of items) {
            insertBookingSeatRow(item);
          }
          return { count: items.length };
        }),
        updateMany: vi.fn().mockImplementation(async ({ where, data }) => {
          await yieldMicrotask();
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
            const prev = { ...s };
            bookingSeats[i] = { ...s, ...data };
            pushRollback(ctx, bookingSeats, 'update', prev);
            count += 1;
          }
          return { count };
        }),
      },
      bookingVehicle: {
        findFirst: vi.fn().mockImplementation(async ({ where, select } = {}) => {
          await yieldMicrotask();
          const bv = bookingVehicles.find((item) => {
            if (where?.tripId && item.tripId !== where.tripId) return false;
            if (where?.vehicleId && item.vehicleId !== where.vehicleId) return false;
            if (where?.bookingId && item.bookingId !== where.bookingId) return false;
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
          await yieldMicrotask();
          return { ...insertBookingVehicleRow(data) };
        }),
        updateMany: vi.fn().mockImplementation(async ({ where, data }) => {
          await yieldMicrotask();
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
            const prev = { ...bv };
            bookingVehicles[i] = { ...bv, ...data };
            pushRollback(ctx, bookingVehicles, 'update', prev);
            count += 1;
          }
          return { count };
        }),
      },
      payment: {
        count: vi.fn().mockImplementation(async ({ where } = {}) => {
          await yieldMicrotask();
          return filterPayments(where).length;
        }),
        findUnique: vi.fn().mockImplementation(async ({ where, include, select }) => {
          await yieldMicrotask();
          const p = payments.find(
            (item) =>
              (where.id && item.id === where.id) ||
              (where.merchantOrderId && item.merchantOrderId === where.merchantOrderId),
          );
          return p ? hydratePayment(p, include, select) : null;
        }),
        findFirst: vi.fn().mockImplementation(async ({ where, include, select, orderBy } = {}) => {
          await yieldMicrotask();
          const matched = filterPayments(where).sort((a, b) =>
            orderBy?.createdAt === 'desc'
              ? b.createdAt.getTime() - a.createdAt.getTime()
              : a.createdAt.getTime() - b.createdAt.getTime(),
          );
          const first = matched[0] ?? null;
          return first ? hydratePayment(first, include, select) : null;
        }),
        findMany: vi.fn().mockImplementation(async ({ where, include, select, orderBy, skip = 0, take } = {}) => {
          await yieldMicrotask();
          const list = filterPayments(where).sort((a, b) => {
            const dir = Array.isArray(orderBy) && orderBy[0]?.createdAt === 'asc' ? 1 : -1;
            return dir * (a.createdAt.getTime() - b.createdAt.getTime());
          });
          const sliced = take !== undefined ? list.slice(skip, skip + take) : list.slice(skip);
          return sliced.map((p) => hydratePayment(p, include, select));
        }),
        create: vi.fn().mockImplementation(async ({ data, include, select }) => {
          await yieldMicrotask();
          if (payments.some((p) => p.merchantOrderId === data.merchantOrderId)) {
            throw makeUniqueError('payments_merchant_order_id_key');
          }
          const now = new Date();
          const row: MockPaymentRow = {
            id: data.id ?? randomUUID(),
            bookingId: data.bookingId,
            merchantOrderId: data.merchantOrderId,
            method: data.method,
            providerKey: data.providerKey,
            providerReference: data.providerReference ?? null,
            status: data.status ?? 'UNPAID',
            amount: new Prisma.Decimal(String(data.amount)),
            refundedAmount: new Prisma.Decimal(String(data.refundedAmount ?? 0)),
            currency: data.currency ?? 'EGP',
            collectedByUserId: data.collectedByUserId ?? null,
            collectedAt: data.collectedAt ?? null,
            receiptReference: data.receiptReference ?? null,
            expiresAt: data.expiresAt ?? null,
            paidAt: data.paidAt ?? null,
            metadata: data.metadata ?? null,
            createdAt: data.createdAt ?? now,
            updatedAt: data.updatedAt ?? now,
          };
          payments.push(row);
          pushRollback(ctx, payments, 'insert', row);
          return hydratePayment(row, include, select);
        }),
        update: vi.fn().mockImplementation(async ({ where, data, include, select }) => {
          await yieldMicrotask();
          const idx = payments.findIndex((item) => item.id === where.id);
          if (idx < 0) throw new Error('Payment not found');
          const existing = payments[idx]!;
          const prev: MockPaymentRow = {
            ...existing,
            amount: cloneDecimal(existing.amount),
            refundedAmount: cloneDecimal(existing.refundedAmount),
          };
          const updated: MockPaymentRow = {
            ...existing,
            ...data,
            amount:
              data.amount !== undefined
                ? new Prisma.Decimal(String(data.amount))
                : cloneDecimal(existing.amount),
            refundedAmount:
              data.refundedAmount !== undefined
                ? new Prisma.Decimal(String(data.refundedAmount))
                : cloneDecimal(existing.refundedAmount),
            updatedAt: new Date(),
          };
          payments[idx] = updated;
          pushRollback(ctx, payments, 'update', prev);
          return hydratePayment(updated, include, select);
        }),
      },
      paymentTransaction: {
        findFirst: vi.fn().mockImplementation(async ({ where, select } = {}) => {
          await yieldMicrotask();
          const found = paymentTransactions.find((tx) => {
            if (where?.providerKey && tx.providerKey !== where.providerKey) return false;
            if (where?.paymentId && tx.paymentId !== where.paymentId) return false;
            if (Array.isArray(where?.OR)) {
              return where.OR.some((clause: Record<string, unknown>) => {
                if (clause.deliveryId !== undefined && tx.deliveryId === clause.deliveryId) {
                  return true;
                }
                if (
                  clause.providerTransactionId !== undefined &&
                  tx.providerTransactionId === clause.providerTransactionId
                ) {
                  return true;
                }
                return false;
              });
            }
            return true;
          });
          return found ? (select ? applySelect({ ...found }, select) : { ...found }) : null;
        }),
        create: vi.fn().mockImplementation(async ({ data, select }) => {
          await yieldMicrotask();
          if (
            data.providerTransactionId !== undefined &&
            data.providerTransactionId !== null &&
            paymentTransactions.some(
              (tx) =>
                tx.providerKey === data.providerKey &&
                tx.providerTransactionId === data.providerTransactionId,
            )
          ) {
            throw makeUniqueError('payment_transactions_provider_tx_uniq');
          }
          if (
            data.deliveryId !== undefined &&
            data.deliveryId !== null &&
            paymentTransactions.some(
              (tx) => tx.providerKey === data.providerKey && tx.deliveryId === data.deliveryId,
            )
          ) {
            throw makeUniqueError('payment_transactions_provider_delivery_uniq');
          }
          const row: MockPaymentTransactionRow = {
            id: data.id ?? randomUUID(),
            paymentId: data.paymentId,
            providerKey: data.providerKey,
            eventType: data.eventType,
            providerTransactionId: data.providerTransactionId ?? null,
            deliveryId: data.deliveryId ?? null,
            status: data.status,
            rawProviderStatus: data.rawProviderStatus ?? null,
            amount: new Prisma.Decimal(String(data.amount)),
            currency: data.currency ?? 'EGP',
            signatureVerified: Boolean(data.signatureVerified),
            eventTimestamp: data.eventTimestamp ?? null,
            rawPayload: data.rawPayload ?? null,
            createdAt: data.createdAt ?? new Date(),
          };
          paymentTransactions.push(row);
          pushRollback(ctx, paymentTransactions, 'insert', row);
          return select ? applySelect({ ...row }, select) : { ...row };
        }),
      },
      refund: {
        create: vi.fn().mockImplementation(async ({ data, select }) => {
          await yieldMicrotask();
          if (
            data.refundReference &&
            refunds.some((r) => r.refundReference === data.refundReference)
          ) {
            throw makeUniqueError('refunds_refund_reference_key');
          }
          const now = new Date();
          const row: MockRefundRow = {
            id: data.id ?? randomUUID(),
            paymentId: data.paymentId,
            requestedByUserId: data.requestedByUserId ?? null,
            refundReference: data.refundReference ?? null,
            amount: new Prisma.Decimal(String(data.amount)),
            currency: data.currency ?? 'EGP',
            status: data.status ?? 'PENDING',
            reason: data.reason,
            failureReason: data.failureReason ?? null,
            processedAt: data.processedAt ?? null,
            createdAt: data.createdAt ?? now,
            updatedAt: data.updatedAt ?? now,
          };
          refunds.push(row);
          pushRollback(ctx, refunds, 'insert', row);
          return select ? applySelect({ ...row }, select) : { ...row };
        }),
      },
      notification: {
        create: vi.fn().mockImplementation(async ({ data }) => {
          await yieldMicrotask();
          const now = new Date();
          const row: MockNotificationRow = {
            id: data.id ?? randomUUID(),
            userId: data.userId,
            type: data.type,
            channel: data.channel ?? 'IN_APP',
            deliveryStatus: data.deliveryStatus ?? 'PENDING',
            titleAr: data.titleAr,
            bodyAr: data.bodyAr,
            entityType: data.entityType ?? null,
            entityId: data.entityId ?? null,
            payload: data.payload ?? null,
            readAt: data.readAt ?? null,
            sentAt: data.sentAt ?? null,
            failureReason: data.failureReason ?? null,
            retryCount: data.retryCount ?? 0,
            createdAt: data.createdAt ?? now,
            updatedAt: data.updatedAt ?? now,
          };
          notifications.push(row);
          pushRollback(ctx, notifications, 'insert', row);
          return { ...row };
        }),
        update: vi.fn().mockImplementation(async ({ where, data }) => {
          await yieldMicrotask();
          const idx = notifications.findIndex((item) => item.id === where.id);
          if (idx < 0) throw new Error('Notification not found');
          const prev = { ...notifications[idx]! };
          const updated = { ...prev, ...data, updatedAt: new Date() };
          notifications[idx] = updated;
          pushRollback(ctx, notifications, 'update', prev);
          return { ...updated };
        }),
      },
      idempotencyRecord: {
        findUnique: vi.fn().mockImplementation(async ({ where }) => {
          await yieldMicrotask();
          const comp = where.userId_endpoint_idempotencyKey;
          const found = idempotencyRecords.find((rec) => {
            if (!rec.committed && (!ctx || rec.createdByTxId !== ctx.txId)) {
              return false;
            }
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
          // Simulate PG unique-index insertion lock held until transaction commits or rolls back
          const idemLockKey = `idem:${data.userId}:${data.endpoint}:${data.idempotencyKey}`;
          const release = await acquireLockQueue(idemLockKey);
          if (ctx) {
            ctx.releases.push(release);
          } else {
            release();
          }

          await yieldMicrotask();
          if (
            idempotencyRecords.some(
              (r) =>
                r.userId === data.userId &&
                r.endpoint === data.endpoint &&
                r.idempotencyKey === data.idempotencyKey,
            )
          ) {
            throw makeUniqueError('idempotency_records_user_endpoint_key_uniq');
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
            committed: ctx === null,
            createdByTxId: ctx?.txId ?? null,
          };
          idempotencyRecords.push(created);
          pushRollback(ctx, idempotencyRecords, 'insert', created);
          if (ctx) {
            ctx.onCommit.push(() => {
              const target = idempotencyRecords.find((r) => r.id === created.id);
              if (target) {
                target.committed = true;
                target.createdByTxId = null;
              }
            });
          }
          return { ...created };
        }),
        update: vi.fn().mockImplementation(async ({ where, data }) => {
          await yieldMicrotask();
          const idx = idempotencyRecords.findIndex((r) => r.id === where.id);
          if (idx < 0) throw new Error('IdempotencyRecord not found');
          const prev = { ...idempotencyRecords[idx]! };
          const updated: MockIdempotencyRow = {
            ...prev,
            ...data,
            responseBody:
              data.responseBody === Prisma.DbNull || data.responseBody === Prisma.JsonNull
                ? null
                : data.responseBody !== undefined
                  ? data.responseBody
                  : prev.responseBody,
            updatedAt: new Date(),
          };
          idempotencyRecords[idx] = updated;
          pushRollback(ctx, idempotencyRecords, 'update', prev);
          return { ...updated };
        }),
        updateMany: vi.fn().mockImplementation(async ({ where, data }) => {
          await yieldMicrotask();
          let count = 0;
          for (let i = 0; i < idempotencyRecords.length; i += 1) {
            const rec = idempotencyRecords[i]!;
            if (where?.id && rec.id !== where.id) continue;
            if (where?.expiresAt?.lte && rec.expiresAt.getTime() > where.expiresAt.lte.getTime()) {
              continue;
            }
            const prev = { ...rec };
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
            pushRollback(ctx, idempotencyRecords, 'update', prev);
            count += 1;
          }
          return { count };
        }),
      },
      pricingRule: {
        findMany: vi.fn().mockResolvedValue([]),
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
          pushRollback(ctx, sessions, 'insert', created);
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
          await yieldMicrotask();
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
          pushRollback(ctx, auditLogs, 'insert', created);
          return created;
        }),
      },
    };

    return clientCore;
  }

  const rootClient = createClient(null);

  return {
    ...rootClient,
    _state: {
      users,
      drivers,
      vehicles,
      vehicleAssignments,
      routes,
      routeStops,
      trips,
      tripRequests,
      bookings,
      bookingStatusHistory,
      bookingSeats,
      bookingVehicles,
      payments,
      paymentTransactions,
      refunds,
      notifications,
      idempotencyRecords,
      systemSettings,
      auditLogs,
      lockAcquisitionLog,
    },
    $transaction: async <T>(
      fn: (tx: ReturnType<typeof createClient>) => Promise<T>,
    ): Promise<T> => {
      const txContext: TxContext = {
        txId: randomUUID(),
        releases: [],
        rollbacks: [],
        onCommit: [],
      };
      const txClient = createClient(txContext);

      try {
        const result = await fn(txClient);
        for (const commitHook of txContext.onCommit) {
          commitHook();
        }
        return result;
      } catch (error) {
        for (let i = txContext.rollbacks.length - 1; i >= 0; i -= 1) {
          txContext.rollbacks[i]!();
        }
        throw error;
      } finally {
        for (let i = txContext.releases.length - 1; i >= 0; i -= 1) {
          txContext.releases[i]!();
        }
      }
    },
  };
}

function createConfigurableOnlineProvider(options: {
  providerKey: string;
  webhookSecret: string;
  verifier: HmacWebhookVerifier;
}) {
  const { providerKey, webhookSecret, verifier } = options;
  let nextConfirmStatus: 'PENDING' | 'PAID' | 'FAILED' = 'PAID';

  const adapter: OnlinePaymentProvider & {
    setNextConfirmStatus: (status: 'PENDING' | 'PAID' | 'FAILED') => void;
  } = {
    providerKey,
    supportedIntentTypes: ['HOSTED_LINK', 'DIRECT_WALLET_CONFIRM'],
    setNextConfirmStatus: (status) => {
      nextConfirmStatus = status;
    },
    createIntent: vi.fn(async (input) => {
      const ref = `REF-${input.merchantOrderId}`;
      const intent: NormalizedPaymentIntent = {
        paymentId: input.paymentId,
        bookingId: input.bookingId,
        merchantOrderId: input.merchantOrderId,
        providerKey,
        providerReference: ref,
        amount: input.amount,
        currency: 'EGP',
        status: 'PENDING',
        nextAction: {
          type: 'DIRECT_WALLET_CONFIRM',
          providerReference: ref,
          walletMsisdnMasked: '010****5678',
          walletNetwork: 'VODAFONE_CASH',
          requiresExplicitConfirm: true,
          confirmMethod: 'SERVER_CONFIRM_CALL',
          instructionsAr: 'يرجى تأكيد الدفع من تطبيق المحفظة',
          instructionsEn: 'Please approve the wallet request.',
          ttlSeconds: 300,
          expiresAtUtc: input.expiresAtUtc.toISOString(),
        },
      };
      return intent;
    }),
    confirmIntent: vi.fn(async ({ merchantOrderId, providerReference }) => {
      const amount = '200.00';
      const intent: NormalizedPaymentIntent = {
        paymentId: merchantOrderId,
        bookingId: '',
        merchantOrderId,
        providerKey,
        providerReference,
        amount,
        currency: 'EGP',
        status: nextConfirmStatus,
        nextAction: {
          type: 'DIRECT_WALLET_CONFIRM',
          providerReference,
          walletMsisdnMasked: '010****5678',
          walletNetwork: 'VODAFONE_CASH',
          requiresExplicitConfirm: nextConfirmStatus === 'PENDING',
          confirmMethod: nextConfirmStatus === 'PENDING' ? 'WEBHOOK_ASYNC' : 'SERVER_CONFIRM_CALL',
          instructionsAr:
            nextConfirmStatus === 'PENDING'
              ? 'بانتظار تأكيد المحفظة من الشبكة'
              : 'تم تنفيذ الطلب',
          instructionsEn:
            nextConfirmStatus === 'PENDING' ? 'Awaiting async wallet settlement' : 'Processed',
          ttlSeconds: nextConfirmStatus === 'PENDING' ? 180 : 0,
          expiresAtUtc: new Date(Date.now() + 180_000).toISOString(),
        },
      };
      return intent;
    }),
    fetchPaymentStatus: vi.fn(async ({ merchantOrderId, providerReference }) => ({
      providerStatus: 'PENDING' as const,
      amount: '200.00',
      currency: 'EGP',
      providerTransactionId: null,
      providerReference: providerReference ?? `REF-${merchantOrderId}`,
    })),
    refundPayment: vi.fn(async (req) => ({
      refundReference: `GW-REF-${req.merchantOrderId}-${randomUUID().slice(0, 6)}`,
      status: 'SUCCEEDED' as const,
    })),
    verifyAndParseWebhook: async ({ headers, rawBody }) => {
      const signature = verifier.extractHeader(headers, ['x-payment-signature', 'x-signature-256']);
      if (
        !verifier.verifySignature({
          rawBody,
          signatureHeader: signature,
          secret: webhookSecret,
        })
      ) {
        throw new PaymentDomainError(
          'PAYMENT_WEBHOOK_INVALID',
          401,
          'توقيع Webhook غير صالح',
        );
      }

      const parsed = JSON.parse(rawBody.toString('utf8')) as {
        deliveryId: string;
        eventType: VerifiedWebhookResult['eventType'];
        timestamp: string;
        merchantOrderId: string;
        providerReference?: string | null;
        providerTransactionId?: string | null;
        amount: string;
        currency: string;
        rawStatus?: string;
      };

      const eventTimestampUtc = verifier.validateEventTimestamp(parsed.timestamp);
      return {
        deliveryId: parsed.deliveryId,
        eventType: parsed.eventType,
        eventTimestampUtc,
        merchantOrderId: parsed.merchantOrderId,
        providerReference: parsed.providerReference ?? null,
        providerTransactionId: parsed.providerTransactionId ?? null,
        amount: parsed.amount,
        currency: parsed.currency,
        rawStatus: parsed.rawStatus ?? parsed.eventType,
      };
    },
  };

  return adapter;
}

describe('Phase 4 Critical Concurrency, Invariant & Security Stress Suite (TDD)', () => {
  let app: INestApplication | undefined;
  let prismaMock: ReturnType<typeof createConcurrentPhase4Prisma>;
  let passwordService: PasswordService;
  let verifier: HmacWebhookVerifier;
  let registry: OnlinePaymentProviderRegistry;
  let sandboxAdapter: ReturnType<typeof createConfigurableOnlineProvider>;
  const webhookSecret = 'phase4_concurrency_security_hmac_secret';

  beforeEach(async () => {
    prismaMock = createConcurrentPhase4Prisma();
    passwordService = new PasswordService();
    verifier = new HmacWebhookVerifier();
    sandboxAdapter = createConfigurableOnlineProvider({
      providerKey: 'sandbox_gw',
      webhookSecret,
      verifier,
    });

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
                ONLINE_PAYMENT_PROVIDER: 'sandbox_gw',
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
      .overrideProvider(GOOGLE_ROUTES_FETCH)
      .useValue(vi.fn())
      .overrideProvider(ONLINE_PAYMENT_PROVIDERS)
      .useValue([sandboxAdapter])
      .overrideProvider(NOTIFICATION_CHANNEL_ADAPTERS)
      .useValue([])
      .compile();

    app = moduleRef.createNestApplication();
    configureApp(app, { corsOrigins: ['http://localhost:3000', 'http://127.0.0.1:3000'] });
    await app.init();

    registry = moduleRef.get(OnlinePaymentProviderRegistry);
    registry.setActiveProviderKey('sandbox_gw');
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
    prismaMock._state.users.push({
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
      prismaMock._state.drivers.push({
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

  async function seedEligibleDriverWithVehicle(idx: number, seatCapacity = 14) {
    const drv = await seedUserAndLogin({
      phone: `0102000100${idx}`,
      email: `driver${idx}@race.test`,
      fullName: `سائق ${idx}`,
      primaryRole: 'DRIVER',
    });
    const vehicleId = randomUUID();
    prismaMock._state.vehicles.push({
      id: vehicleId,
      plateNumber: `س ط ${1000 + idx}`,
      fleetCode: `FLT-R-${idx}`,
      make: 'Toyota',
      model: 'HiAce',
      modelYear: 2024,
      color: 'White',
      vehicleType: 'VAN',
      seatCapacity,
      status: 'ACTIVE',
      lastLatitude: 30.0444,
      lastLongitude: 31.2357,
      archivedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    prismaMock._state.vehicleAssignments.push({
      id: randomUUID(),
      vehicleId,
      driverId: drv.driverId!,
      assignedByUserId: null,
      assignedAt: new Date(),
      unassignedAt: null,
      isCurrent: true,
      notes: null,
      createdAt: new Date(),
    });
    return { ...drv, driverId: drv.driverId!, vehicleId };
  }

  function seedFixedRouteAndTrip(opts?: {
    capacity?: number;
    bookedSeatsCount?: number;
    seatPrice?: string;
    fullVehiclePrice?: string;
    driverId?: string | null;
    vehicleId?: string | null;
    status?: MockTripRow['status'];
    departureOffsetMs?: number;
  }) {
    const now = Date.now();
    const capacity = opts?.capacity ?? 14;
    const bookedSeatsCount = opts?.bookedSeatsCount ?? 0;
    const routeId = randomUUID();
    const vehicleId = opts?.vehicleId !== undefined ? opts.vehicleId : randomUUID();

    if (vehicleId && !prismaMock._state.vehicles.some((v) => v.id === vehicleId)) {
      prismaMock._state.vehicles.push({
        id: vehicleId,
        plateNumber: `ق م ${vehicleId.slice(0, 4)}`,
        fleetCode: `FLT-${vehicleId.slice(0, 6)}`,
        make: 'Toyota',
        model: 'HiAce',
        modelYear: 2024,
        color: 'White',
        vehicleType: 'VAN',
        seatCapacity: capacity,
        status: 'ACTIVE',
        lastLatitude: 30.0444,
        lastLongitude: 31.2357,
        archivedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    }

    prismaMock._state.routes.push({
      id: routeId,
      code: `RT-${routeId.slice(0, 6)}`,
      nameAr: 'القاهرة - الإسكندرية',
      nameEn: 'Cairo - Alexandria',
      originNameAr: 'رمسيس، القاهرة',
      originLat: 30.0626,
      originLng: 31.2497,
      destinationNameAr: 'محرم بك، الإسكندرية',
      destinationLat: 31.1992,
      destinationLng: 29.9097,
      seatPrice: new Prisma.Decimal(opts?.seatPrice ?? '100.00'),
      fullVehiclePrice: new Prisma.Decimal(opts?.fullVehiclePrice ?? '1200.00'),
      defaultSeatCapacity: capacity,
      scheduleDays: [0, 1, 2, 3, 4, 5, 6],
      departureTimes: ['09:00'],
      estimatedDurationMinutes: 150,
      isActive: true,
      archivedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const tripId = randomUUID();
    prismaMock._state.trips.push({
      id: tripId,
      tripKind: 'FIXED_ROUTE',
      status: opts?.status ?? 'SCHEDULED',
      routeId,
      vehicleId,
      driverId: opts?.driverId ?? null,
      originNameAr: 'رمسيس، القاهرة',
      originLat: 30.0626,
      originLng: 31.2497,
      destinationNameAr: 'محرم بك، الإسكندرية',
      destinationLat: 31.1992,
      destinationLng: 29.9097,
      scheduledDepartureAt: new Date(now + (opts?.departureOffsetMs ?? 48 * 3_600_000)),
      scheduledArrivalAt: new Date(now + (opts?.departureOffsetMs ?? 48 * 3_600_000) + 150 * 60_000),
      actualDepartureAt: null,
      actualArrivalAt: null,
      totalSeatCapacity: capacity,
      bookedSeatsCount,
      seatPrice: new Prisma.Decimal(opts?.seatPrice ?? '100.00'),
      fullVehiclePrice: new Prisma.Decimal(opts?.fullVehiclePrice ?? '1200.00'),
      allowSeatBooking: true,
      allowFullVehicleBooking: true,
      cancellationReason: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    for (let s = 1; s <= bookedSeatsCount; s += 1) {
      const dummyBookingId = randomUUID();
      prismaMock._state.bookings.push({
        id: dummyBookingId,
        bookingCode: `SF-PRE-${s}-${dummyBookingId.slice(0, 4)}`,
        customerId: randomUUID(),
        tripId,
        tripRequestId: null,
        bookingType: 'SEAT',
        status: 'CONFIRMED',
        paymentMethod: 'CASH',
        paymentStatus: 'UNPAID',
        seatCount: 1,
        unitPrice: new Prisma.Decimal(opts?.seatPrice ?? '100.00'),
        totalAmount: new Prisma.Decimal(opts?.seatPrice ?? '100.00'),
        currency: 'EGP',
        pickupStopId: null,
        dropoffStopId: null,
        pickupAddress: 'رمسيس، القاهرة',
        dropoffAddress: 'محرم بك، الإسكندرية',
        notes: null,
        holdExpiresAt: null,
        confirmedAt: new Date(),
        cancelledAt: null,
        cancelledByUserId: null,
        cancellationReason: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      prismaMock._state.bookingSeats.push({
        id: randomUUID(),
        bookingId: dummyBookingId,
        tripId,
        seatNumber: s,
        isActive: true,
        releasedAt: null,
        createdAt: new Date(),
      });
    }

    return { routeId, tripId, vehicleId };
  }

  function signWebhookPayload(payload: Record<string, unknown>, secretOverride?: string) {
    const rawText = JSON.stringify(payload);
    const sig = createHmac('sha256', secretOverride ?? webhookSecret)
      .update(Buffer.from(rawText, 'utf8'))
      .digest('hex');
    return { rawText, sig };
  }

  it('0. Async confirmIntent returning PENDING keeps Payment & Booking PENDING without falling through to FAILED, then settles PAID via later webhook', async () => {
    const customer = await seedUserAndLogin({
      phone: '01030000001',
      email: 'async.pending@fleet.test',
      fullName: 'عميل التأكيد المؤجل',
      primaryRole: 'CUSTOMER',
    });

    const { tripId } = seedFixedRouteAndTrip({ seatPrice: '200.00' });

    const bookingRes = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'async-pending-bk-1')
      .send({ tripId, bookingType: 'SEAT', seatCount: 1, paymentMethod: 'ONLINE' });
    expect(bookingRes.status).toBe(201);
    const bookingId = bookingRes.body.id as string;
    const bookingCode = bookingRes.body.bookingCode as string;

    const initRes = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${bookingId}/payments`)
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'async-pending-pay-1')
      .send({ method: 'ONLINE', preferredMethod: 'wallet', walletPhone: '01012345678' });
    expect(initRes.status).toBe(201);
    const paymentId = initRes.body.paymentId as string;
    const merchantOrderId = initRes.body.merchantOrderId as string;

    // Provider confirmIntent returns async PENDING (e.g., carrier USSD pending)
    sandboxAdapter.setNextConfirmStatus('PENDING');

    const confirmRes = await request(app!.getHttpServer())
      .post(`/api/v1/payments/${paymentId}/confirm`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({});

    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.payment.status).toBe(PaymentStatus.PENDING);
    expect(confirmRes.body.bookingStatus).toBe(BookingStatus.PENDING);
    expect(confirmRes.body.bookingPaymentStatus).toBe(PaymentStatus.PENDING);

    // Ensure no FAILED PaymentTransaction, AuditLog, or notification was written
    const pendingConfirmTx = prismaMock._state.paymentTransactions.find(
      (tx) => tx.paymentId === paymentId && tx.eventType === 'DIRECT_WALLET_CONFIRM',
    );
    expect(pendingConfirmTx).toBeDefined();
    expect(pendingConfirmTx?.status).toBe(PaymentStatus.PENDING);
    expect(pendingConfirmTx?.rawProviderStatus).toBe('PENDING');

    expect(
      prismaMock._state.auditLogs.some(
        (a) => a.entityId === paymentId && a.action === 'PAYMENT_CONFIRMATION_PENDING',
      ),
    ).toBe(true);
    expect(
      prismaMock._state.auditLogs.some(
        (a) => a.entityId === paymentId && a.action === 'PAYMENT_FAILED',
      ),
    ).toBe(false);
    expect(
      prismaMock._state.notifications.some(
        (n) => n.userId === customer.userId && n.type === NotificationType.PAYMENT_FAILED,
      ),
    ).toBe(false);

    // Subsequent authoritative PAYMENT_SUCCEEDED webhook cleanly settles to PAID + CONFIRMED
    const signed = signWebhookPayload({
      deliveryId: 'deliv-async-pending-settled-1',
      eventType: 'PAYMENT_SUCCEEDED',
      timestamp: new Date().toISOString(),
      merchantOrderId,
      providerTransactionId: 'GW-TX-ASYNC-SETTLED-1',
      amount: '200.00',
      currency: 'EGP',
    });

    const webhookRes = await request(app!.getHttpServer())
      .post('/api/v1/webhooks/payments/sandbox_gw')
      .set('Content-Type', 'application/json')
      .set('x-payment-signature', signed.sig)
      .send(signed.rawText);

    expect(webhookRes.status).toBe(200);
    expect(webhookRes.body.status).toBe('processed');

    const settledBooking = prismaMock._state.bookings.find((b) => b.id === bookingId);
    const settledPayment = prismaMock._state.payments.find((p) => p.id === paymentId);
    expect(settledPayment?.status).toBe(PaymentStatus.PAID);
    expect(settledBooking?.paymentStatus).toBe(PaymentStatus.PAID);
    expect(settledBooking?.status).toBe(BookingStatus.CONFIRMED);
    expect(settledBooking?.bookingCode).toBe(bookingCode);
    expect(
      prismaMock._state.notifications.some(
        (n) => n.userId === customer.userId && n.type === NotificationType.PAYMENT_SUCCEEDED,
      ),
    ).toBe(true);
  });

  it('1. Simultaneous Last-Seat Contention (Promise.all): strictly 1 wins (201), others 409, zero oversell or negative seats', async () => {
    const { tripId } = seedFixedRouteAndTrip({
      capacity: 14,
      bookedSeatsCount: 13,
      seatPrice: '120.00',
    });

    const customers = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        seedUserAndLogin({
          phone: `0103100000${i}`,
          email: `lastseat${i}@fleet.test`,
          fullName: `راكب ${i}`,
          primaryRole: 'CUSTOMER',
        }),
      ),
    );

    const responses = await Promise.all(
      customers.map((cust, i) =>
        request(app!.getHttpServer())
          .post('/api/v1/bookings')
          .set('Authorization', `Bearer ${cust.token}`)
          .set('Idempotency-Key', `last-seat-race-${i}`)
          .send({ tripId, bookingType: 'SEAT', seatCount: 1, paymentMethod: 'CASH' }),
      ),
    );

    const winners = responses.filter((r) => r.status === 201);
    const conflicts = responses.filter((r) => r.status === 409);

    expect(winners).toHaveLength(1);
    expect(conflicts).toHaveLength(5);
    expect(winners[0]!.body.seatNumbers).toEqual([14]);
    for (const loser of conflicts) {
      expect(loser.body.errorCode).toBe('INSUFFICIENT_SEAT_CAPACITY');
    }

    const trip = prismaMock._state.trips.find((t) => t.id === tripId)!;
    const activeSeats = prismaMock._state.bookingSeats.filter(
      (s) => s.tripId === tripId && s.isActive,
    );
    expect(trip.bookedSeatsCount).toBe(14);
    expect(trip.totalSeatCapacity - trip.bookedSeatsCount).toBe(0);
    expect(activeSeats).toHaveLength(14);
    expect(new Set(activeSeats.map((s) => s.seatNumber)).size).toBe(14);
    expect(
      prismaMock._state.lockAcquisitionLog.filter((l) => l.table === 'trips' && l.id === tripId)
        .length,
    ).toBeGreaterThanOrEqual(6);
  });

  it('2. SEAT vs FULL_VEHICLE Simultaneous Conflict (Promise.all) & sequential mutual-exclusion rejections', async () => {
    const custA = await seedUserAndLogin({
      phone: '01032000001',
      email: 'seat.race@fleet.test',
      fullName: 'عميل مقعد',
      primaryRole: 'CUSTOMER',
    });
    const custB = await seedUserAndLogin({
      phone: '01032000002',
      email: 'full.race@fleet.test',
      fullName: 'عميل مركبة',
      primaryRole: 'CUSTOMER',
    });

    // Part A: Simultaneous SEAT vs FULL_VEHICLE on empty trip
    const { tripId: raceTripId } = seedFixedRouteAndTrip({ capacity: 14, bookedSeatsCount: 0 });
    const [seatRaceRes, fullRaceRes] = await Promise.all([
      request(app!.getHttpServer())
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${custA.token}`)
        .set('Idempotency-Key', 'race-seat-vs-full-1')
        .send({ tripId: raceTripId, bookingType: 'SEAT', seatCount: 2, paymentMethod: 'CASH' }),
      request(app!.getHttpServer())
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${custB.token}`)
        .set('Idempotency-Key', 'race-full-vs-seat-1')
        .send({ tripId: raceTripId, bookingType: 'FULL_VEHICLE', paymentMethod: 'CASH' }),
    ]);

    const raceStatuses = [seatRaceRes.status, fullRaceRes.status].sort();
    expect(raceStatuses).toEqual([201, 409]);

    const raceTrip = prismaMock._state.trips.find((t) => t.id === raceTripId)!;
    const activeBvCount = prismaMock._state.bookingVehicles.filter(
      (bv) => bv.tripId === raceTripId && bv.isActive,
    ).length;
    const activeSeatCount = prismaMock._state.bookingSeats.filter(
      (s) => s.tripId === raceTripId && s.isActive,
    ).length;

    if (fullRaceRes.status === 201) {
      expect(activeBvCount).toBe(1);
      expect(activeSeatCount).toBe(0);
      expect(raceTrip.bookedSeatsCount).toBe(14);
    } else {
      expect(activeBvCount).toBe(0);
      expect(activeSeatCount).toBe(2);
      expect(raceTrip.bookedSeatsCount).toBe(2);
    }

    // Part B: Subsequent SEAT after FULL_VEHICLE win -> 409 VEHICLE_FULL_BOOKED
    const { tripId: fullFirstTripId } = seedFixedRouteAndTrip({ capacity: 14, bookedSeatsCount: 0 });
    const fullWin = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${custB.token}`)
      .set('Idempotency-Key', 'seq-full-win-1')
      .send({ tripId: fullFirstTripId, bookingType: 'FULL_VEHICLE', paymentMethod: 'CASH' });
    expect(fullWin.status).toBe(201);

    const seatAfterFull = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${custA.token}`)
      .set('Idempotency-Key', 'seq-seat-after-full-1')
      .send({ tripId: fullFirstTripId, bookingType: 'SEAT', seatCount: 1, paymentMethod: 'CASH' });
    expect(seatAfterFull.status).toBe(409);
    expect(seatAfterFull.body.errorCode).toBe('VEHICLE_FULL_BOOKED');

    // Part C: Subsequent FULL_VEHICLE after SEAT win -> 409 TRIP_HAS_EXISTING_BOOKINGS
    const { tripId: seatFirstTripId } = seedFixedRouteAndTrip({ capacity: 14, bookedSeatsCount: 0 });
    const seatWin = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${custA.token}`)
      .set('Idempotency-Key', 'seq-seat-win-1')
      .send({ tripId: seatFirstTripId, bookingType: 'SEAT', seatCount: 1, paymentMethod: 'CASH' });
    expect(seatWin.status).toBe(201);

    const fullAfterSeat = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${custB.token}`)
      .set('Idempotency-Key', 'seq-full-after-seat-1')
      .send({ tripId: seatFirstTripId, bookingType: 'FULL_VEHICLE', paymentMethod: 'CASH' });
    expect(fullAfterSeat.status).toBe(409);
    expect(fullAfterSeat.body.errorCode).toBe('TRIP_HAS_EXISTING_BOOKINGS');
  });

  it('3. Dual/Multi-Driver Simultaneous TripRequest Acceptance (Promise.all): strictly 1 wins, zero orphan Trips or duplicate Bookings', async () => {
    const customer = await seedUserAndLogin({
      phone: '01033000001',
      email: 'flex.race.cust@fleet.test',
      fullName: 'عميل الرحلة المرنة',
      primaryRole: 'CUSTOMER',
    });

    const drivers = await Promise.all([
      seedEligibleDriverWithVehicle(1, 14),
      seedEligibleDriverWithVehicle(2, 14),
      seedEligibleDriverWithVehicle(3, 14),
      seedEligibleDriverWithVehicle(4, 14),
    ]);

    const createReqRes = await request(app!.getHttpServer())
      .post('/api/v1/trip-requests')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        pickup: { latitude: 30.0444, longitude: 31.2357 },
        pickupAddress: 'ميدان التحرير، القاهرة',
        destination: { latitude: 30.0875, longitude: 31.3249 },
        destinationAddress: 'مدينة نصر، القاهرة',
        bookingType: 'SEAT',
        seatCount: 2,
        preferredPaymentMethod: 'CASH',
        scheduledAt: new Date(Date.now() + 8 * 3_600_000).toISOString(),
      });
    expect(createReqRes.status).toBe(201);
    const requestId = createReqRes.body.id as string;

    const acceptResponses = await Promise.all(
      drivers.map((d) =>
        request(app!.getHttpServer())
          .post(`/api/v1/driver/trip-requests/${requestId}/accept`)
          .set('Authorization', `Bearer ${d.token}`)
          .send({}),
      ),
    );

    const winners = acceptResponses.filter((r) => r.status === 200);
    const losers = acceptResponses.filter((r) => r.status === 409);

    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(3);
    for (const loser of losers) {
      expect(loser.body.errorCode).toBe('TRIP_REQUEST_ALREADY_CLAIMED');
    }

    const flexTrips = prismaMock._state.trips.filter((t) => t.tripKind === TripKind.FLEXIBLE_TRIP);
    const requestBookings = prismaMock._state.bookings.filter((b) => b.tripRequestId === requestId);
    const reqRow = prismaMock._state.tripRequests.find((r) => r.id === requestId)!;

    expect(flexTrips).toHaveLength(1);
    expect(requestBookings).toHaveLength(1);
    expect(reqRow.status).toBe('ACCEPTED');
    expect(reqRow.version).toBe(2);
    expect(reqRow.tripId).toBe(flexTrips[0]!.id);
    expect(winners[0]!.body.trip.id).toBe(flexTrips[0]!.id);
    expect(winners[0]!.body.booking.id).toBe(requestBookings[0]!.id);
  });

  it('4. Concurrent Idempotency-Key Replay & Mismatch Attacks + Webhook Deduplication', async () => {
    const customer = await seedUserAndLogin({
      phone: '01034000001',
      email: 'idem.race@fleet.test',
      fullName: 'عميل عدم التكرار',
      primaryRole: 'CUSTOMER',
    });

    const { tripId } = seedFixedRouteAndTrip({ capacity: 14, bookedSeatsCount: 0, seatPrice: '150.00' });

    // Part A: 5 concurrent identical POST /bookings with identical Idempotency-Key
    const replayResponses = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app!.getHttpServer())
          .post('/api/v1/bookings')
          .set('Authorization', `Bearer ${customer.token}`)
          .set('Idempotency-Key', 'concurrent-idem-replay-1')
          .send({ tripId, bookingType: 'SEAT', seatCount: 2, paymentMethod: 'ONLINE' }),
      ),
    );

    for (const r of replayResponses) {
      expect(r.status).toBe(201);
      expect(r.body.id).toBe(replayResponses[0]!.body.id);
      expect(r.body.bookingCode).toBe(replayResponses[0]!.body.bookingCode);
      expect(r.body.seatNumbers).toEqual([1, 2]);
    }
    expect(prismaMock._state.bookings.filter((b) => b.tripId === tripId)).toHaveLength(1);
    expect(prismaMock._state.trips.find((t) => t.id === tripId)?.bookedSeatsCount).toBe(2);
    expect(
      prismaMock._state.bookingSeats.filter((s) => s.tripId === tripId && s.isActive),
    ).toHaveLength(2);

    // Part B1: Sequential mismatch on same Idempotency-Key -> 409
    const seqMismatchRes = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'concurrent-idem-replay-1')
      .send({ tripId, bookingType: 'SEAT', seatCount: 3, paymentMethod: 'ONLINE' });
    expect(seqMismatchRes.status).toBe(409);
    expect(seqMismatchRes.body.errorCode).toBe('IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD');

    // Part B2: Concurrent mismatch on a fresh Idempotency-Key -> one 201, one 409
    const [raceOkOrConflict1, raceOkOrConflict2] = await Promise.all([
      request(app!.getHttpServer())
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${customer.token}`)
        .set('Idempotency-Key', 'concurrent-idem-mismatch-2')
        .send({ tripId, bookingType: 'SEAT', seatCount: 1, paymentMethod: 'ONLINE' }),
      request(app!.getHttpServer())
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${customer.token}`)
        .set('Idempotency-Key', 'concurrent-idem-mismatch-2')
        .send({ tripId, bookingType: 'SEAT', seatCount: 4, paymentMethod: 'ONLINE' }),
    ]);
    expect([raceOkOrConflict1.status, raceOkOrConflict2.status].sort()).toEqual([201, 409]);
    const mismatchLoser =
      raceOkOrConflict1.status === 409 ? raceOkOrConflict1 : raceOkOrConflict2;
    expect(mismatchLoser.body.errorCode).toBe('IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD');

    // Part C: Concurrent & sequential webhook deduplication (deliveryId & providerTransactionId)
    const bookingId = replayResponses[0]!.body.id as string;
    const initPay = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${bookingId}/payments`)
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'idem-pay-init-1')
      .send({ method: 'ONLINE', preferredMethod: 'hosted' });
    expect(initPay.status).toBe(201);
    const merchantOrderId = initPay.body.merchantOrderId as string;
    const paymentId = initPay.body.paymentId as string;

    const webhookSigned = signWebhookPayload({
      deliveryId: 'deliv-idem-race-1',
      eventType: 'PAYMENT_SUCCEEDED',
      timestamp: new Date().toISOString(),
      merchantOrderId,
      providerTransactionId: 'GW-TX-IDEM-RACE-1',
      amount: '300.00',
      currency: 'EGP',
    });

    const concurrentWebhooks = await Promise.all(
      Array.from({ length: 3 }, () =>
        request(app!.getHttpServer())
          .post('/api/v1/webhooks/payments/sandbox_gw')
          .set('Content-Type', 'application/json')
          .set('x-payment-signature', webhookSigned.sig)
          .send(webhookSigned.rawText),
      ),
    );
    for (const w of concurrentWebhooks) {
      expect(w.status).toBe(200);
    }
    expect(concurrentWebhooks.filter((w) => w.body.status === 'processed')).toHaveLength(1);
    expect(concurrentWebhooks.filter((w) => w.body.status === 'duplicate_ignored')).toHaveLength(2);

    // Different deliveryId with same providerTransactionId -> 200 duplicate_ignored
    const dupProviderTxSigned = signWebhookPayload({
      deliveryId: 'deliv-idem-race-2-new-delivery',
      eventType: 'PAYMENT_SUCCEEDED',
      timestamp: new Date().toISOString(),
      merchantOrderId,
      providerTransactionId: 'GW-TX-IDEM-RACE-1',
      amount: '300.00',
      currency: 'EGP',
    });
    const dupTxRes = await request(app!.getHttpServer())
      .post('/api/v1/webhooks/payments/sandbox_gw')
      .set('Content-Type', 'application/json')
      .set('x-payment-signature', dupProviderTxSigned.sig)
      .send(dupProviderTxSigned.rawText);
    expect(dupTxRes.status).toBe(200);
    expect(dupTxRes.body.status).toBe('duplicate_ignored');

    expect(
      prismaMock._state.paymentTransactions.filter(
        (tx) => tx.paymentId === paymentId && tx.status === PaymentStatus.PAID,
      ),
    ).toHaveLength(1);
  });

  it('5. Payment Security & Webhook Integrity (HMAC tampering, amount/currency tampering, cash spoofing, refund boundaries)', async () => {
    const customer = await seedUserAndLogin({
      phone: '01035000001',
      email: 'sec.cust@fleet.test',
      fullName: 'عميل الأمان',
      primaryRole: 'CUSTOMER',
    });
    const admin = await seedUserAndLogin({
      phone: '01035000002',
      email: 'sec.admin@fleet.test',
      fullName: 'أدمن الأمان',
      primaryRole: 'ADMIN',
    });
    const assignedDriver = await seedEligibleDriverWithVehicle(5, 14);
    const unassignedDriver = await seedEligibleDriverWithVehicle(6, 14);

    // Online payment setup
    const { tripId: onlineTripId } = seedFixedRouteAndTrip({
      seatPrice: '300.00',
      driverId: assignedDriver.driverId,
      vehicleId: assignedDriver.vehicleId,
    });
    const onlineBk = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'sec-online-bk-1')
      .send({ tripId: onlineTripId, bookingType: 'SEAT', seatCount: 1, paymentMethod: 'ONLINE' });
    expect(onlineBk.status).toBe(201);
    const onlineBkId = onlineBk.body.id as string;

    const onlinePay = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${onlineBkId}/payments`)
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'sec-online-pay-1')
      .send({ method: 'ONLINE', preferredMethod: 'hosted' });
    expect(onlinePay.status).toBe(201);
    const onlinePayId = onlinePay.body.paymentId as string;
    const merchantOrderId = onlinePay.body.merchantOrderId as string;

    // 5a. HMAC tampering -> 401 + AuditLog(PAYMENT_WEBHOOK_INVALID)
    const tamperedSigBody = JSON.stringify({
      deliveryId: 'deliv-bad-sig-1',
      eventType: 'PAYMENT_SUCCEEDED',
      timestamp: new Date().toISOString(),
      merchantOrderId,
      providerTransactionId: 'GW-BAD-SIG-1',
      amount: '300.00',
      currency: 'EGP',
    });
    const badSigRes = await request(app!.getHttpServer())
      .post('/api/v1/webhooks/payments/sandbox_gw')
      .set('Content-Type', 'application/json')
      .set('x-payment-signature', '0'.repeat(64))
      .send(tamperedSigBody);
    expect(badSigRes.status).toBe(401);
    expect(badSigRes.body.errorCode).toBe('PAYMENT_WEBHOOK_INVALID');
    expect(
      prismaMock._state.auditLogs.some((a) => a.action === 'PAYMENT_WEBHOOK_INVALID'),
    ).toBe(true);
    expect(prismaMock._state.payments.find((p) => p.id === onlinePayId)?.status).toBe('PENDING');
    expect(prismaMock._state.bookings.find((b) => b.id === onlineBkId)?.status).toBe('PENDING');

    // 5b. Amount tampering (1.00 != 300.00) -> 409 + AuditLog(PAYMENT_AMOUNT_MISMATCH)
    const badAmountSigned = signWebhookPayload({
      deliveryId: 'deliv-bad-amt-1',
      eventType: 'PAYMENT_SUCCEEDED',
      timestamp: new Date().toISOString(),
      merchantOrderId,
      providerTransactionId: 'GW-BAD-AMT-1',
      amount: '1.00',
      currency: 'EGP',
    });
    const badAmtRes = await request(app!.getHttpServer())
      .post('/api/v1/webhooks/payments/sandbox_gw')
      .set('Content-Type', 'application/json')
      .set('x-payment-signature', badAmountSigned.sig)
      .send(badAmountSigned.rawText);
    expect([400, 409]).toContain(badAmtRes.status);
    expect(badAmtRes.body.errorCode).toBe('PAYMENT_AMOUNT_MISMATCH');
    expect(
      prismaMock._state.auditLogs.some(
        (a) => a.entityId === onlinePayId && a.action === 'PAYMENT_AMOUNT_MISMATCH',
      ),
    ).toBe(true);
    expect(prismaMock._state.payments.find((p) => p.id === onlinePayId)?.status).toBe('PENDING');
    expect(prismaMock._state.bookings.find((b) => b.id === onlineBkId)?.status).toBe('PENDING');

    // 5c. Currency mismatch (USD != EGP) -> rejected, zero confirmation
    const badCurrencySigned = signWebhookPayload({
      deliveryId: 'deliv-bad-curr-1',
      eventType: 'PAYMENT_SUCCEEDED',
      timestamp: new Date().toISOString(),
      merchantOrderId,
      providerTransactionId: 'GW-BAD-CURR-1',
      amount: '300.00',
      currency: 'USD',
    });
    const badCurrRes = await request(app!.getHttpServer())
      .post('/api/v1/webhooks/payments/sandbox_gw')
      .set('Content-Type', 'application/json')
      .set('x-payment-signature', badCurrencySigned.sig)
      .send(badCurrencySigned.rawText);
    expect([400, 409]).toContain(badCurrRes.status);
    expect(badCurrRes.body.errorCode).toBe('PAYMENT_AMOUNT_MISMATCH');
    expect(prismaMock._state.bookings.find((b) => b.id === onlineBkId)?.status).toBe('PENDING');

    // 5d. Cash collection spoofing (unassigned driver & customer -> 403)
    const cashBk = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'sec-cash-bk-1')
      .send({ tripId: onlineTripId, bookingType: 'SEAT', seatCount: 1, paymentMethod: 'CASH' });
    expect(cashBk.status).toBe(201);
    const cashBkId = cashBk.body.id as string;

    const custCollect = await request(app!.getHttpServer())
      .post(`/api/v1/driver/payments/${cashBkId}/collect-cash`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ collectedAmount: '300.00' });
    expect(custCollect.status).toBe(403);

    const unassignedCollect = await request(app!.getHttpServer())
      .post(`/api/v1/driver/payments/${cashBkId}/collect-cash`)
      .set('Authorization', `Bearer ${unassignedDriver.token}`)
      .send({ collectedAmount: '300.00' });
    expect(unassignedCollect.status).toBe(403);
    expect(prismaMock._state.bookings.find((b) => b.id === cashBkId)?.paymentStatus).toBe('UNPAID');

    // Assigned driver collects cash cleanly
    const assignedCollect = await request(app!.getHttpServer())
      .post(`/api/v1/driver/payments/${cashBkId}/collect-cash`)
      .set('Authorization', `Bearer ${assignedDriver.token}`)
      .send({ collectedAmount: '300.00', receiptReference: 'RCP-SEC-1' });
    expect(assignedCollect.status).toBe(200);
    const cashPayId = assignedCollect.body.payment.id as string;

    // 5e. Refund boundaries: negative, zero, over-limit, partial, remaining, extra after REFUNDED
    const negRefund = await request(app!.getHttpServer())
      .post(`/api/v1/admin/payments/${cashPayId}/refund`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ amount: '-10.00', reason: 'محاولة سالبة' });
    expect(negRefund.status).toBe(400);
    expect(negRefund.body.errorCode).toBe('PAYMENT_VALIDATION_ERROR');

    const zeroRefund = await request(app!.getHttpServer())
      .post(`/api/v1/admin/payments/${cashPayId}/refund`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ amount: '0.00', reason: 'محاولة صفرية' });
    expect(zeroRefund.status).toBe(400);
    expect(zeroRefund.body.errorCode).toBe('PAYMENT_VALIDATION_ERROR');

    const overRefund = await request(app!.getHttpServer())
      .post(`/api/v1/admin/payments/${cashPayId}/refund`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ amount: '300.01', reason: 'محاولة تتجاوز المدفوع' });
    expect(overRefund.status).toBe(409);
    expect(overRefund.body.errorCode).toBe('REFUND_EXCEEDS_PAID_AMOUNT');

    const partialRefund = await request(app!.getHttpServer())
      .post(`/api/v1/admin/payments/${cashPayId}/refund`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ amount: '120.00', reason: 'استرداد جزئي' });
    expect(partialRefund.status).toBe(200);
    expect(partialRefund.body.payment.status).toBe(PaymentStatus.PARTIALLY_REFUNDED);

    const remainderRefund = await request(app!.getHttpServer())
      .post(`/api/v1/admin/payments/${cashPayId}/refund`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ amount: '180.00', reason: 'استكمال الاسترداد' });
    expect(remainderRefund.status).toBe(200);
    expect(remainderRefund.body.payment.status).toBe(PaymentStatus.REFUNDED);

    const extraAfterFull = await request(app!.getHttpServer())
      .post(`/api/v1/admin/payments/${cashPayId}/refund`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ amount: '1.00', reason: 'استرداد إضافي بعد الاكتمال' });
    expect(extraAfterFull.status).toBe(409);
    expect(extraAfterFull.body.errorCode).toBe('INVALID_STATE_TRANSITION');
  });

  it('6. Frontend Confirmation / Price Spoofing Block & Unauthorized Booking Mutations', async () => {
    const customer = await seedUserAndLogin({
      phone: '01036000001',
      email: 'spoof.cust@fleet.test',
      fullName: 'عميل التلاعب',
      primaryRole: 'CUSTOMER',
    });
    const otherCustomer = await seedUserAndLogin({
      phone: '01036000002',
      email: 'spoof.other@fleet.test',
      fullName: 'عميل آخر',
      primaryRole: 'CUSTOMER',
    });
    const unassignedDriver = await seedEligibleDriverWithVehicle(7, 14);

    const { tripId } = seedFixedRouteAndTrip({ seatPrice: '175.00' });

    // Price & status spoofing on POST /bookings -> 400 strict Zod rejection
    const spoofBookingRes = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'spoof-booking-1')
      .send({
        tripId,
        bookingType: 'SEAT',
        seatCount: 2,
        unitPrice: '1.00',
        totalAmount: '1.00',
        status: 'CONFIRMED',
        paymentStatus: 'PAID',
      });
    expect(spoofBookingRes.status).toBe(400);
    expect(spoofBookingRes.body.errorCode).toBe('VALIDATION_ERROR');
    expect(prismaMock._state.bookings.filter((b) => b.tripId === tripId)).toHaveLength(0);

    // Price & status spoofing on POST /trip-requests -> 400
    const spoofRequestRes = await request(app!.getHttpServer())
      .post('/api/v1/trip-requests')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        pickup: { latitude: 30.0444, longitude: 31.2357 },
        pickupAddress: 'التحرير',
        destination: { latitude: 30.0875, longitude: 31.3249 },
        destinationAddress: 'مدينة نصر',
        bookingType: 'SEAT',
        seatCount: 1,
        quotedPrice: '1.00',
        status: 'ACCEPTED',
      });
    expect(spoofRequestRes.status).toBe(400);
    expect(spoofRequestRes.body.errorCode).toBe('VALIDATION_ERROR');

    // Create legitimate ONLINE booking
    const validBk = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'valid-spoof-check-1')
      .send({ tripId, bookingType: 'SEAT', seatCount: 1, paymentMethod: 'ONLINE' });
    expect(validBk.status).toBe(201);
    const bookingId = validBk.body.id as string;

    // Non-existent direct booking confirmation routes -> 404
    const confirmRouteRes = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${bookingId}/confirm`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({});
    expect(confirmRouteRes.status).toBe(404);

    // Driver attempting customer booking cancellation or admin booking cancellation -> 403
    const driverCustCancelRes = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${bookingId}/cancel`)
      .set('Authorization', `Bearer ${unassignedDriver.token}`)
      .send({ reason: 'محاولة سائق غير مصرح' });
    expect(driverCustCancelRes.status).toBe(403);

    const driverAdminCancelRes = await request(app!.getHttpServer())
      .post(`/api/v1/admin/bookings/${bookingId}/cancel`)
      .set('Authorization', `Bearer ${unassignedDriver.token}`)
      .send({ reason: 'محاولة إدارية من سائق' });
    expect(driverAdminCancelRes.status).toBe(403);

    // Other customer attempting cancel -> 403
    const otherCustCancelRes = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${bookingId}/cancel`)
      .set('Authorization', `Bearer ${otherCustomer.token}`)
      .send({ reason: 'محاولة عميل آخر' });
    expect(otherCustCancelRes.status).toBe(403);

    expect(prismaMock._state.bookings.find((b) => b.id === bookingId)?.status).toBe('PENDING');
  });

  it('7. State Separation Verification: independent BookingStatus, PaymentStatus, and TripStatus evolution without collapsing enums', async () => {
    const customer = await seedUserAndLogin({
      phone: '01037000001',
      email: 'states.cust@fleet.test',
      fullName: 'عميل الحالات',
      primaryRole: 'CUSTOMER',
    });
    const admin = await seedUserAndLogin({
      phone: '01037000002',
      email: 'states.admin@fleet.test',
      fullName: 'أدمن الحالات',
      primaryRole: 'ADMIN',
    });
    const driver = await seedEligibleDriverWithVehicle(8, 14);

    // Part A: CASH booking stays CONFIRMED + UNPAID while Trip evolves SCHEDULED -> DRIVER_ASSIGNED -> READY -> IN_PROGRESS -> COMPLETED,
    // and Payment independently evolves UNPAID -> PAID -> PARTIALLY_REFUNDED -> REFUNDED
    const { tripId: cashTripId } = seedFixedRouteAndTrip({
      seatPrice: '200.00',
      driverId: driver.driverId,
      vehicleId: driver.vehicleId,
      status: 'SCHEDULED',
    });

    const cashBkRes = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'state-sep-cash-1')
      .send({ tripId: cashTripId, bookingType: 'SEAT', seatCount: 1, paymentMethod: 'CASH' });
    expect(cashBkRes.status).toBe(201);
    const cashBkId = cashBkRes.body.id as string;
    expect(cashBkRes.body.status).toBe(BookingStatus.CONFIRMED);
    expect(cashBkRes.body.paymentStatus).toBe(PaymentStatus.UNPAID);

    // Trip transitions to DRIVER_ASSIGNED -> READY -> IN_PROGRESS while booking remains CONFIRMED + UNPAID
    const toAssigned = await request(app!.getHttpServer())
      .post(`/api/v1/admin/trips/${cashTripId}/status`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ status: TripStatus.DRIVER_ASSIGNED });
    expect(toAssigned.status).toBe(200);
    expect(toAssigned.body.status).toBe(TripStatus.DRIVER_ASSIGNED);

    const toReady = await request(app!.getHttpServer())
      .post(`/api/v1/driver/trips/${cashTripId}/status`)
      .set('Authorization', `Bearer ${driver.token}`)
      .send({ status: TripStatus.READY });
    expect(toReady.status).toBe(200);

    const toInProgress = await request(app!.getHttpServer())
      .post(`/api/v1/driver/trips/${cashTripId}/status`)
      .set('Authorization', `Bearer ${driver.token}`)
      .send({ status: TripStatus.IN_PROGRESS });
    expect(toInProgress.status).toBe(200);

    let cashBkRow = prismaMock._state.bookings.find((b) => b.id === cashBkId)!;
    expect(cashBkRow.status).toBe(BookingStatus.CONFIRMED);
    expect(cashBkRow.paymentStatus).toBe(PaymentStatus.UNPAID);

    // Driver collects cash during trip -> PaymentStatus = PAID while BookingStatus = CONFIRMED & TripStatus = IN_PROGRESS
    const cashCollect = await request(app!.getHttpServer())
      .post(`/api/v1/driver/payments/${cashBkId}/collect-cash`)
      .set('Authorization', `Bearer ${driver.token}`)
      .send({ collectedAmount: '200.00' });
    expect(cashCollect.status).toBe(200);
    const cashPaymentId = cashCollect.body.payment.id as string;

    // Driver completes trip -> TripStatus = COMPLETED
    const toCompleted = await request(app!.getHttpServer())
      .post(`/api/v1/driver/trips/${cashTripId}/status`)
      .set('Authorization', `Bearer ${driver.token}`)
      .send({ status: TripStatus.COMPLETED });
    expect(toCompleted.status).toBe(200);

    // Admin refunds partial then full after trip COMPLETED -> PaymentStatus = PARTIALLY_REFUNDED -> REFUNDED
    const partRef = await request(app!.getHttpServer())
      .post(`/api/v1/admin/payments/${cashPaymentId}/refund`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ amount: '50.00', reason: 'خصم تشغيلي' });
    expect(partRef.status).toBe(200);
    expect(partRef.body.payment.status).toBe(PaymentStatus.PARTIALLY_REFUNDED);

    const fullRef = await request(app!.getHttpServer())
      .post(`/api/v1/admin/payments/${cashPaymentId}/refund`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ amount: '150.00', reason: 'استكمال التسوية' });
    expect(fullRef.status).toBe(200);
    expect(fullRef.body.payment.status).toBe(PaymentStatus.REFUNDED);

    cashBkRow = prismaMock._state.bookings.find((b) => b.id === cashBkId)!;
    const cashTripRow = prismaMock._state.trips.find((t) => t.id === cashTripId)!;
    expect(cashTripRow.status).toBe(TripStatus.COMPLETED);
    expect(cashBkRow.status).toBe(BookingStatus.CONFIRMED);
    expect(cashBkRow.paymentStatus).toBe(PaymentStatus.REFUNDED);

    // Part B: Trip cancellation cascade preserves independent PaymentStatus across PAID and UNPAID bookings
    const { tripId: cancelTripId } = seedFixedRouteAndTrip({
      seatPrice: '100.00',
      driverId: driver.driverId,
      vehicleId: driver.vehicleId,
      status: 'DRIVER_ASSIGNED',
    });

    const paidBk = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'state-sep-cascade-paid')
      .send({ tripId: cancelTripId, bookingType: 'SEAT', seatCount: 1, paymentMethod: 'ONLINE' });
    expect(paidBk.status).toBe(201);
    const paidBkId = paidBk.body.id as string;

    const initOnline = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${paidBkId}/payments`)
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'state-sep-cascade-pay-init')
      .send({ method: 'ONLINE', preferredMethod: 'hosted' });
    expect(initOnline.status).toBe(201);

    const paidWebhook = signWebhookPayload({
      deliveryId: 'deliv-state-sep-1',
      eventType: 'PAYMENT_SUCCEEDED',
      timestamp: new Date().toISOString(),
      merchantOrderId: initOnline.body.merchantOrderId as string,
      providerTransactionId: 'GW-STATE-SEP-1',
      amount: '100.00',
      currency: 'EGP',
    });
    const whRes = await request(app!.getHttpServer())
      .post('/api/v1/webhooks/payments/sandbox_gw')
      .set('Content-Type', 'application/json')
      .set('x-payment-signature', paidWebhook.sig)
      .send(paidWebhook.rawText);
    expect(whRes.status).toBe(200);

    const unpaidBk = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'state-sep-cascade-unpaid')
      .send({ tripId: cancelTripId, bookingType: 'SEAT', seatCount: 1, paymentMethod: 'ONLINE' });
    expect(unpaidBk.status).toBe(201);
    const unpaidBkId = unpaidBk.body.id as string;

    // Admin cancels trip -> TripStatus = CANCELLED, both bookings CANCELLED, PaymentStatus preserved independently
    const cancelTripRes = await request(app!.getHttpServer())
      .post(`/api/v1/admin/trips/${cancelTripId}/status`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ status: TripStatus.CANCELLED, reason: 'عطل فني بالمركبة' });
    expect(cancelTripRes.status).toBe(200);
    expect(cancelTripRes.body.status).toBe(TripStatus.CANCELLED);
    expect(cancelTripRes.body.bookedSeatsCount).toBe(0);

    const paidAfterCascade = prismaMock._state.bookings.find((b) => b.id === paidBkId)!;
    const unpaidAfterCascade = prismaMock._state.bookings.find((b) => b.id === unpaidBkId)!;
    expect(paidAfterCascade.status).toBe(BookingStatus.CANCELLED);
    expect(paidAfterCascade.paymentStatus).toBe(PaymentStatus.PAID);
    expect(unpaidAfterCascade.status).toBe(BookingStatus.CANCELLED);
    expect(unpaidAfterCascade.paymentStatus).toBe(PaymentStatus.UNPAID);

    // Part C: Independent state machine guards reject invalid cross/terminal transitions
    expect(() => assertBookingTransition(BookingStatus.CONFIRMED, BookingStatus.PENDING)).toThrow(
      InvalidStateTransitionError,
    );
    expect(() => assertPaymentTransition(PaymentStatus.REFUNDED, PaymentStatus.PAID)).toThrow(
      InvalidStateTransitionError,
    );
    expect(() => assertTripTransition(TripStatus.CANCELLED, TripStatus.SCHEDULED)).toThrow(
      InvalidStateTransitionError,
    );
    expect(() => assertTripRequestTransition('ACCEPTED', 'OPEN')).toThrow(
      InvalidStateTransitionError,
    );
  });
});
