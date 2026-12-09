import { createHmac, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import type {
  OnlinePaymentProvider,
  NormalizedPaymentIntent,
  VerifiedWebhookResult,
} from '@smart-fleet/shared/contracts/payment';
import {
  BookingStatus,
  BookingType,
  NotificationType,
  PaymentStatus,
  TripKind,
  TripStatus,
} from '@smart-fleet/shared/enums';
import { normalizeEgyptPhone } from '@smart-fleet/shared/schemas/booking';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { validateEnv } from '../src/config/env';
import { PasswordService } from '../src/modules/auth/password.service';
import { GpsEventsService } from '../src/modules/gps/gps.events';
import {
  NOTIFICATION_CHANNEL_ADAPTERS,
  type NotificationChannelAdapter,
} from '../src/modules/notifications/notifications.types';
import { NotificationsService } from '../src/modules/notifications/notifications.service';
import { CashPaymentProvider } from '../src/modules/payments/cash-payment.provider';
import { ConfiguredOnlinePaymentProvider } from '../src/modules/payments/configured-online-payment.provider';
import { HmacWebhookVerifier } from '../src/modules/payments/hmac-webhook.verifier';
import { OnlinePaymentProviderRegistry } from '../src/modules/payments/online-payment-provider.registry';
import { ONLINE_PAYMENT_PROVIDERS, PaymentDomainError } from '../src/modules/payments/payments.types';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_CATALOG,
  SYSTEM_ROLE_DEFINITIONS,
} from '../src/modules/rbac/rbac.constants';
import { RealtimePublisherService } from '../src/modules/realtime/realtime-publisher.service';
import { RedisService } from '../src/modules/redis/redis.service';
import { TripsService } from '../src/modules/trips/trips.service';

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
  status: 'UNPAID' | 'PENDING' | 'PAID' | 'FAILED' | 'PARTIALLY_REFUNDED' | 'REFUNDED';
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
  status: 'PENDING' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED';
  reason: string;
  failureReason: string | null;
  processedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface MockNotificationRow {
  id: string;
  userId: string;
  type: MockNotificationType;
  channel: 'IN_APP' | 'EMAIL' | 'WHATSAPP' | 'PUSH';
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

type MockNotificationType =
  | 'BOOKING_REQUESTED'
  | 'BOOKING_CONFIRMED'
  | 'BOOKING_REJECTED'
  | 'DRIVER_ACCEPTED'
  | 'TRIP_RESCHEDULED'
  | 'TRIP_STARTED'
  | 'TRIP_APPROACHING'
  | 'BOOKING_CANCELLED'
  | 'PAYMENT_SUCCEEDED'
  | 'PAYMENT_FAILED'
  | 'PAYMENT_EXPIRED';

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

function cloneDecimal(val: Prisma.Decimal): Prisma.Decimal {
  return new Prisma.Decimal(val.toString());
}

function createInMemoryPaymentsPrisma() {
  const users: MockUserRow[] = [];
  const drivers: MockDriverRow[] = [];
  const vehicles: MockVehicleRow[] = [];
  const vehicleAssignments: MockVehicleAssignmentRow[] = [];
  const routes: MockRouteRow[] = [];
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
  const sessions: Array<{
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
  }> = [];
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

  let txQueue = Promise.resolve();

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
      const list = vehicleAssignments
        .filter((va) => va.driverId === driver.id && va.isCurrent)
        .map((va) => {
          const v = vehicles.find((item) => item.id === va.vehicleId) ?? null;
          return {
            ...va,
            vehicle: v ? { ...v } : null,
          };
        });
      out.vehicleAssignments = list;
    }
    if (!select) return out;
    const picked = applySelect(out, select);
    if (select.user && out.user !== undefined) picked.user = out.user;
    if (select.vehicleAssignments && out.vehicleAssignments !== undefined) {
      picked.vehicleAssignments = out.vehicleAssignments;
    }
    return picked;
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

    const seatsCfg = include?.seatAllocations ?? select?.seatAllocations;
    if (seatsCfg) {
      const cfg =
        typeof seatsCfg === 'object' ? (seatsCfg as { select?: Record<string, unknown> }) : undefined;
      out.seatAllocations = bookingSeats
        .filter((s) => s.bookingId === booking.id)
        .map((s) => (cfg?.select ? applySelect({ ...s }, cfg.select) : { ...s }));
    }

    const bvCfg = include?.vehicleAllocation ?? select?.vehicleAllocation;
    if (bvCfg) {
      const bv = bookingVehicles.find((item) => item.bookingId === booking.id) ?? null;
      const cfg =
        typeof bvCfg === 'object' ? (bvCfg as { select?: Record<string, unknown> }) : undefined;
      out.vehicleAllocation = bv ? (cfg?.select ? applySelect({ ...bv }, cfg.select) : { ...bv }) : null;
    }

    const histCfg = include?.statusHistory ?? select?.statusHistory;
    if (histCfg) {
      const cfg =
        typeof histCfg === 'object' ? (histCfg as { select?: Record<string, unknown> }) : undefined;
      out.statusHistory = bookingStatusHistory
        .filter((h) => h.bookingId === booking.id)
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .map((h) => (cfg?.select ? applySelect({ ...h }, cfg.select) : { ...h }));
    }

    if (!select) return out;
    const picked = applySelect(out, select);
    if (select.customer && out.customer !== undefined) picked.customer = out.customer;
    if (select.trip && out.trip !== undefined) picked.trip = out.trip;
    if (select.seatAllocations && out.seatAllocations !== undefined) {
      picked.seatAllocations = out.seatAllocations;
    }
    if (select.vehicleAllocation && out.vehicleAllocation !== undefined) {
      picked.vehicleAllocation = out.vehicleAllocation;
    }
    if (select.statusHistory && out.statusHistory !== undefined) {
      picked.statusHistory = out.statusHistory;
    }
    return picked;
  }

  function hydratePayment(
    payment: MockPaymentRow,
    include?: Record<string, unknown>,
    select?: Record<string, unknown>,
  ): Record<string, unknown> {
    const out: Record<string, unknown> = { ...payment };

    const bkCfg = include?.booking ?? select?.booking;
    if (bkCfg) {
      const b = bookings.find((item) => item.id === payment.bookingId) ?? null;
      const cfg =
        typeof bkCfg === 'object'
          ? (bkCfg as { select?: Record<string, unknown>; include?: Record<string, unknown> })
          : undefined;
      out.booking = b ? hydrateBooking(b, cfg?.include, cfg?.select) : null;
    }

    const colCfg = include?.collectedByUser ?? select?.collectedByUser;
    if (colCfg) {
      const u = payment.collectedByUserId
        ? users.find((item) => item.id === payment.collectedByUserId) ?? null
        : null;
      const cfg =
        typeof colCfg === 'object' ? (colCfg as { select?: Record<string, unknown> }) : undefined;
      out.collectedByUser = u ? (cfg?.select ? applySelect({ ...u }, cfg.select) : { ...u }) : null;
    }

    const txCfg = include?.transactions ?? select?.transactions;
    if (txCfg) {
      const cfg =
        typeof txCfg === 'object' ? (txCfg as { select?: Record<string, unknown> }) : undefined;
      out.transactions = paymentTransactions
        .filter((t) => t.paymentId === payment.id)
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .map((t) => (cfg?.select ? applySelect({ ...t }, cfg.select) : { ...t }));
    }

    const refCfg = include?.refunds ?? select?.refunds;
    if (refCfg) {
      const cfg =
        typeof refCfg === 'object' ? (refCfg as { select?: Record<string, unknown> }) : undefined;
      out.refunds = refunds
        .filter((r) => r.paymentId === payment.id)
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .map((r) => (cfg?.select ? applySelect({ ...r }, cfg.select) : { ...r }));
    }

    if (!select) return out;
    const picked = applySelect(out, select);
    if (select.booking && out.booking !== undefined) picked.booking = out.booking;
    if (select.collectedByUser && out.collectedByUser !== undefined) {
      picked.collectedByUser = out.collectedByUser;
    }
    if (select.transactions && out.transactions !== undefined) picked.transactions = out.transactions;
    if (select.refunds && out.refunds !== undefined) picked.refunds = out.refunds;
    return picked;
  }

  function hydrateNotification(
    n: MockNotificationRow,
    include?: Record<string, unknown>,
    select?: Record<string, unknown>,
  ): Record<string, unknown> {
    const out: Record<string, unknown> = { ...n };
    const userCfg = include?.user ?? select?.user;
    if (userCfg) {
      const u = users.find((item) => item.id === n.userId) ?? null;
      const cfg =
        typeof userCfg === 'object' ? (userCfg as { select?: Record<string, unknown> }) : undefined;
      out.user = u ? (cfg?.select ? applySelect({ ...u }, cfg.select) : { ...u }) : null;
    }
    if (!select) return out;
    const picked = applySelect(out, select);
    if (select.user && out.user !== undefined) picked.user = out.user;
    return picked;
  }

  function hydrateTripRequest(
    tr: MockTripRequestRow,
    include?: Record<string, unknown>,
    select?: Record<string, unknown>,
  ): Record<string, unknown> {
    const out: Record<string, unknown> = { ...tr };
    const custCfg = include?.customer ?? select?.customer;
    if (custCfg) {
      const u = users.find((item) => item.id === tr.customerId) ?? null;
      const cfg =
        typeof custCfg === 'object' ? (custCfg as { select?: Record<string, unknown> }) : undefined;
      out.customer = u ? (cfg?.select ? applySelect({ ...u }, cfg.select) : { ...u }) : null;
    }
    if (!select) return out;
    const picked = applySelect(out, select);
    if (select.customer && out.customer !== undefined) picked.customer = out.customer;
    return picked;
  }

  function filterPayments(where?: Record<string, unknown>): MockPaymentRow[] {
    if (!where) return [...payments];
    return payments.filter((p) => {
      if (where.id && p.id !== where.id) return false;
      if (where.bookingId && p.bookingId !== where.bookingId) return false;
      if (where.merchantOrderId && p.merchantOrderId !== where.merchantOrderId) return false;
      if (where.status && p.status !== where.status) return false;
      if (where.method && p.method !== where.method) return false;
      if (where.providerKey && p.providerKey !== where.providerKey) return false;
      if (where.createdAt && typeof where.createdAt === 'object') {
        const range = where.createdAt as { gte?: Date; lte?: Date };
        if (range.gte && p.createdAt.getTime() < range.gte.getTime()) return false;
        if (range.lte && p.createdAt.getTime() > range.lte.getTime()) return false;
      }
      if (Array.isArray(where.OR)) {
        const matched = where.OR.some((clause: Record<string, unknown>) => {
          for (const key of ['merchantOrderId', 'receiptReference', 'providerReference'] as const) {
            const cond = clause[key] as { contains?: string } | undefined;
            const val = p[key];
            if (cond?.contains && typeof val === 'string') {
              if (val.toLowerCase().includes(cond.contains.toLowerCase())) return true;
            }
          }
          return false;
        });
        if (!matched) return false;
      }
      return true;
    });
  }

  function filterNotifications(where?: Record<string, unknown>): MockNotificationRow[] {
    if (!where) return [...notifications];
    return notifications.filter((n) => {
      if (where.id && n.id !== where.id) return false;
      if (where.userId && n.userId !== where.userId) return false;
      if (where.channel && n.channel !== where.channel) return false;
      if (where.deliveryStatus && n.deliveryStatus !== where.deliveryStatus) return false;
      if (where.type && n.type !== where.type) return false;
      if (where.entityType && n.entityType !== where.entityType) return false;
      if (where.entityId && n.entityId !== where.entityId) return false;
      if (where.readAt === null && n.readAt !== null) return false;
      return true;
    });
  }

  const prismaCore = {
    _state: {
      users,
      drivers,
      vehicles,
      vehicleAssignments,
      routes,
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
      sessions,
      auditLogs,
      rowLocks,
    },
    $queryRaw: vi.fn().mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join(' ').replace(/\s+/g, ' ').trim();
      const lockMatch = /SELECT id FROM (\w+) WHERE id = .* FOR UPDATE/i.exec(sql);
      if (lockMatch && lockMatch[1] && typeof values[0] === 'string') {
        rowLocks.push({ table: lockMatch[1], id: values[0] });
        return [{ id: values[0] }];
      }
      if (/INSERT INTO "?trips"? /i.test(sql)) {
        const now = new Date();
        const created: MockTripRow = {
          id: randomUUID(),
          tripKind: String(values[0]) as MockTripRow['tripKind'],
          status: String(values[1]) as MockTripRow['status'],
          routeId: (values[2] as string | null) ?? null,
          vehicleId: (values[3] as string | null) ?? null,
          driverId: (values[4] as string | null) ?? null,
          originNameAr: String(values[5]),
          originLat: Number(values[6]),
          originLng: Number(values[7]),
          originPoint: { lng: Number(values[8]), lat: Number(values[9]) },
          destinationNameAr: String(values[10]),
          destinationLat: Number(values[11]),
          destinationLng: Number(values[12]),
          destinationPoint: { lng: Number(values[13]), lat: Number(values[14]) },
          scheduledDepartureAt: values[15] as Date,
          scheduledArrivalAt: (values[16] as Date | null) ?? null,
          actualDepartureAt: null,
          actualArrivalAt: null,
          totalSeatCapacity: Number(values[17]),
          bookedSeatsCount: Number(values[18]),
          seatPrice: new Prisma.Decimal(String(values[19])),
          fullVehiclePrice: new Prisma.Decimal(String(values[20])),
          allowSeatBooking: Boolean(values[21]),
          allowFullVehicleBooking: Boolean(values[22]),
          cancellationReason: null,
          createdAt: now,
          updatedAt: now,
        };
        trips.push(created);
        return [{ id: created.id }];
      }
      if (/INSERT INTO "?trip_requests"? /i.test(sql)) {
        const now = new Date();
        const created: MockTripRequestRow = {
          id: randomUUID(),
          customerId: String(values[0]),
          bookingType: String(values[1]) as MockTripRequestRow['bookingType'],
          seatCount: Number(values[2]),
          status: 'OPEN',
          pickupAddress: String(values[3]),
          pickupLat: Number(values[4]),
          pickupLng: Number(values[5]),
          pickupPoint: { lng: Number(values[6]), lat: Number(values[7]) },
          destinationAddress: String(values[8]),
          destinationLat: Number(values[9]),
          destinationLng: Number(values[10]),
          destinationPoint: { lng: Number(values[11]), lat: Number(values[12]) },
          requestedPickupAt: values[13] as Date,
          preferredPaymentMethod: String(values[14]) as 'CASH' | 'ONLINE',
          quotedPrice: new Prisma.Decimal(String(values[15])),
          notes: (values[16] as string | null) ?? null,
          expiresAt: values[17] as Date,
          acceptedByDriverId: null,
          reviewedByUserId: null,
          acceptedAt: null,
          rejectionReason: null,
          tripId: null,
          version: 1,
          createdAt: now,
          updatedAt: now,
        };
        tripRequests.push(created);
        return [{ id: created.id }];
      }
      return [{ ok: 1 }];
    }),
    $executeRaw: vi.fn().mockResolvedValue(1),
    user: {
      findUnique: vi.fn().mockImplementation(async ({ where, include, select }) => {
        const u = users.find(
          (item) =>
            (where.id && item.id === where.id) ||
            (where.email && item.email === where.email) ||
            (where.phone && item.phone === where.phone),
        );
        if (!u) return null;
        const out: Record<string, unknown> = { ...u };
        if (include?.driverProfile || select?.driverProfile) {
          const drv = drivers.find((d) => d.userId === u.id) ?? null;
          out.driverProfile = drv ? { id: drv.id, status: drv.status } : null;
        }
        return select ? applySelect(out, select) : out;
      }),
      findMany: vi.fn().mockImplementation(async ({ where, select } = {}) => {
        return users
          .filter((u) => {
            if (where?.primaryRole && u.primaryRole !== where.primaryRole) return false;
            if (where?.status && u.status !== where.status) return false;
            if (where?.archivedAt === null && u.archivedAt !== null) return false;
            return true;
          })
          .map((u) => (select ? applySelect({ ...u }, select) : { ...u }));
      }),
      update: vi.fn().mockImplementation(async ({ where, data }) => {
        const u = users.find((item) => item.id === where.id);
        if (!u) throw new Error('User not found');
        Object.assign(u, data, { updatedAt: new Date() });
        return { ...u };
      }),
    },
    driver: {
      findUnique: vi.fn().mockImplementation(async ({ where, include, select }) => {
        const d = drivers.find(
          (item) =>
            (where.id && item.id === where.id) || (where.userId && item.userId === where.userId),
        );
        return d ? hydrateDriver(d, include, select) : null;
      }),
      findMany: vi.fn().mockImplementation(async ({ where, select } = {}) => {
        return drivers
          .filter((d) => {
            if (where?.status && d.status !== where.status) return false;
            if (where?.archivedAt === null && d.archivedAt !== null) return false;
            if (where?.isAvailableForFlexible !== undefined && d.isAvailableForFlexible !== where.isAvailableForFlexible) {
              return false;
            }
            return true;
          })
          .map((d) => (select ? applySelect({ ...d }, select) : { ...d }));
      }),
    },
    vehicle: {
      findUnique: vi.fn().mockImplementation(async ({ where, select }) => {
        const v = vehicles.find((item) => item.id === where.id);
        return v ? (select ? applySelect({ ...v }, select) : { ...v }) : null;
      }),
    },
    routeStop: {
      findUnique: vi.fn().mockResolvedValue(null),
    },
    trip: {
      findUnique: vi.fn().mockImplementation(async ({ where, include, select }) => {
        const t = trips.find((item) => item.id === where.id);
        return t ? hydrateTrip(t, include, select) : null;
      }),
      findMany: vi.fn().mockImplementation(async ({ where, include, select } = {}) => {
        return trips
          .filter((t) => {
            if (where?.id && t.id !== where.id) return false;
            if (where?.driverId && t.driverId !== where.driverId) return false;
            if (where?.vehicleId && t.vehicleId !== where.vehicleId) return false;
            if (where?.status?.in && !where.status.in.includes(t.status)) return false;
            return true;
          })
          .map((t) => hydrateTrip(t, include, select));
      }),
      update: vi.fn().mockImplementation(async ({ where, data, include, select }) => {
        const t = trips.find((item) => item.id === where.id);
        if (!t) throw new Error('Trip not found');
        Object.assign(t, data, { updatedAt: new Date() });
        return hydrateTrip(t, include, select);
      }),
    },
    tripRequest: {
      findUnique: vi.fn().mockImplementation(async ({ where, include, select }) => {
        const tr = tripRequests.find((item) => item.id === where.id);
        return tr ? hydrateTripRequest(tr, include, select) : null;
      }),
      updateMany: vi.fn().mockImplementation(async ({ where, data }) => {
        let count = 0;
        for (const tr of tripRequests) {
          if (where.id && tr.id !== where.id) continue;
          if (where.status && tr.status !== where.status) continue;
          if (where.version !== undefined && tr.version !== where.version) continue;
          if (where.expiresAt?.gt && !(tr.expiresAt.getTime() > where.expiresAt.gt.getTime())) continue;
          const nextData = { ...data } as Record<string, unknown>;
          if (nextData.version && typeof nextData.version === 'object' && 'increment' in nextData.version) {
            nextData.version = tr.version + Number((nextData.version as { increment: number }).increment);
          }
          Object.assign(tr, nextData, { updatedAt: new Date() });
          count += 1;
        }
        return { count };
      }),
    },
    booking: {
      findUnique: vi.fn().mockImplementation(async ({ where, include, select }) => {
        const b = bookings.find((item) => item.id === where.id);
        return b ? hydrateBooking(b, include, select) : null;
      }),
      findMany: vi.fn().mockImplementation(async ({ where, include, select } = {}) => {
        return bookings
          .filter((b) => {
            if (where?.tripId && b.tripId !== where.tripId) return false;
            if (where?.customerId && b.customerId !== where.customerId) return false;
            if (typeof where?.status === 'string' && b.status !== where.status) return false;
            if (where?.status?.in && !where.status.in.includes(b.status)) return false;
            return true;
          })
          .map((b) => hydrateBooking(b, include, select));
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
          cancelledAt: null,
          cancelledByUserId: null,
          cancellationReason: null,
          createdAt: data.createdAt ?? now,
          updatedAt: data.updatedAt ?? now,
        };
        bookings.push(created);
        return hydrateBooking(created, include, select);
      }),
      update: vi.fn().mockImplementation(async ({ where, data, include, select }) => {
        const b = bookings.find((item) => item.id === where.id);
        if (!b) throw new Error('Booking not found');
        Object.assign(b, data, { updatedAt: new Date() });
        return hydrateBooking(b, include, select);
      }),
      updateMany: vi.fn().mockImplementation(async ({ where, data }) => {
        let count = 0;
        for (const b of bookings) {
          if (where.id?.in && !where.id.in.includes(b.id)) continue;
          if (where.status?.in && !where.status.in.includes(b.status)) continue;
          Object.assign(b, data, { updatedAt: new Date() });
          count += 1;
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
      findMany: vi.fn().mockImplementation(async ({ where, select } = {}) => {
        return bookingSeats
          .filter((s) => {
            if (where?.tripId && s.tripId !== where.tripId) return false;
            if (where?.isActive !== undefined && s.isActive !== where.isActive) return false;
            return true;
          })
          .map((s) => (select ? applySelect({ ...s }, select) : { ...s }));
      }),
      createMany: vi.fn().mockImplementation(async ({ data }) => {
        const items = Array.isArray(data) ? data : [data];
        for (const item of items) {
          bookingSeats.push({
            id: randomUUID(),
            bookingId: item.bookingId,
            tripId: item.tripId,
            seatNumber: item.seatNumber,
            isActive: item.isActive ?? true,
            releasedAt: null,
            createdAt: new Date(),
          });
        }
        return { count: items.length };
      }),
      updateMany: vi.fn().mockImplementation(async ({ where, data }) => {
        let count = 0;
        for (const s of bookingSeats) {
          if (where.bookingId && s.bookingId !== where.bookingId) continue;
          if (where.bookingId?.in && !where.bookingId.in.includes(s.bookingId)) continue;
          if (where.isActive !== undefined && s.isActive !== where.isActive) continue;
          Object.assign(s, data);
          count += 1;
        }
        return { count };
      }),
    },
    bookingVehicle: {
      findFirst: vi.fn().mockImplementation(async ({ where } = {}) => {
        return (
          bookingVehicles.find((bv) => {
            if (where?.tripId && bv.tripId !== where.tripId) return false;
            if (where?.vehicleId && bv.vehicleId !== where.vehicleId) return false;
            if (where?.isActive !== undefined && bv.isActive !== where.isActive) return false;
            return true;
          }) ?? null
        );
      }),
      create: vi.fn().mockImplementation(async ({ data }) => {
        const row: MockBookingVehicleRow = {
          id: randomUUID(),
          bookingId: data.bookingId,
          tripId: data.tripId,
          vehicleId: data.vehicleId ?? null,
          reservedFrom: data.reservedFrom,
          reservedTo: data.reservedTo,
          isActive: data.isActive ?? true,
          releasedAt: null,
          createdAt: new Date(),
        };
        bookingVehicles.push(row);
        return { ...row };
      }),
      updateMany: vi.fn().mockImplementation(async ({ where, data }) => {
        let count = 0;
        for (const bv of bookingVehicles) {
          if (where.bookingId && bv.bookingId !== where.bookingId) continue;
          if (where.bookingId?.in && !where.bookingId.in.includes(bv.bookingId)) continue;
          if (where.isActive !== undefined && bv.isActive !== where.isActive) continue;
          Object.assign(bv, data);
          count += 1;
        }
        return { count };
      }),
    },
    payment: {
      count: vi.fn().mockImplementation(async ({ where } = {}) => filterPayments(where).length),
      findUnique: vi.fn().mockImplementation(async ({ where, include, select }) => {
        const p = payments.find(
          (item) =>
            (where.id && item.id === where.id) ||
            (where.merchantOrderId && item.merchantOrderId === where.merchantOrderId),
        );
        return p ? hydratePayment(p, include, select) : null;
      }),
      findFirst: vi.fn().mockImplementation(async ({ where, include, select, orderBy } = {}) => {
        const matched = filterPayments(where).sort((a, b) => {
          if (orderBy?.createdAt === 'desc') {
            return b.createdAt.getTime() - a.createdAt.getTime();
          }
          return a.createdAt.getTime() - b.createdAt.getTime();
        });
        const first = matched[0] ?? null;
        return first ? hydratePayment(first, include, select) : null;
      }),
      findMany: vi.fn().mockImplementation(async ({ where, include, select, orderBy, skip = 0, take } = {}) => {
        const list = filterPayments(where).sort((a, b) => {
          const dir = Array.isArray(orderBy) && orderBy[0]?.createdAt === 'asc' ? 1 : -1;
          return dir * (a.createdAt.getTime() - b.createdAt.getTime());
        });
        const sliced = take !== undefined ? list.slice(skip, skip + take) : list.slice(skip);
        return sliced.map((p) => hydratePayment(p, include, select));
      }),
      create: vi.fn().mockImplementation(async ({ data, include, select }) => {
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
        return hydratePayment(row, include, select);
      }),
      update: vi.fn().mockImplementation(async ({ where, data, include, select }) => {
        const p = payments.find((item) => item.id === where.id);
        if (!p) throw new Error('Payment not found');
        Object.assign(p, data, { updatedAt: new Date() });
        return hydratePayment(p, include, select);
      }),
    },
    paymentTransaction: {
      findFirst: vi.fn().mockImplementation(async ({ where, select } = {}) => {
        const found = paymentTransactions.find((tx) => {
          if (where?.providerKey && tx.providerKey !== where.providerKey) return false;
          if (where?.paymentId && tx.paymentId !== where.paymentId) return false;
          if (Array.isArray(where?.OR)) {
            return where.OR.some((clause: Record<string, unknown>) => {
              if (clause.deliveryId !== undefined && tx.deliveryId === clause.deliveryId) return true;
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
        return select ? applySelect({ ...row }, select) : { ...row };
      }),
    },
    refund: {
      create: vi.fn().mockImplementation(async ({ data, select }) => {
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
        return select ? applySelect({ ...row }, select) : { ...row };
      }),
    },
    notification: {
      count: vi.fn().mockImplementation(async ({ where } = {}) => filterNotifications(where).length),
      findUnique: vi.fn().mockImplementation(async ({ where, include, select }) => {
        const n = notifications.find((item) => item.id === where.id);
        return n ? hydrateNotification(n, include, select) : null;
      }),
      findMany: vi.fn().mockImplementation(async ({ where, include, select, skip = 0, take } = {}) => {
        const list = filterNotifications(where).sort(
          (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
        );
        const sliced = take !== undefined ? list.slice(skip, skip + take) : list.slice(skip);
        return sliced.map((n) => hydrateNotification(n, include, select));
      }),
      create: vi.fn().mockImplementation(async ({ data, include, select }) => {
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
        return hydrateNotification(row, include, select);
      }),
      update: vi.fn().mockImplementation(async ({ where, data, include, select }) => {
        const n = notifications.find((item) => item.id === where.id);
        if (!n) throw new Error('Notification not found');
        const nextData = { ...data } as Record<string, unknown>;
        if (
          nextData.retryCount &&
          typeof nextData.retryCount === 'object' &&
          'increment' in nextData.retryCount
        ) {
          nextData.retryCount =
            n.retryCount + Number((nextData.retryCount as { increment: number }).increment);
        }
        Object.assign(n, nextData, { updatedAt: new Date() });
        return hydrateNotification(n, include, select);
      }),
      updateMany: vi.fn().mockImplementation(async ({ where, data }) => {
        let count = 0;
        for (const n of notifications) {
          if (where?.userId && n.userId !== where.userId) continue;
          if (where?.readAt === null && n.readAt !== null) continue;
          Object.assign(n, data, { updatedAt: new Date() });
          count += 1;
        }
        return { count };
      }),
    },
    idempotencyRecord: {
      findUnique: vi.fn().mockImplementation(async ({ where }) => {
        const keyObj = where.userId_endpoint_idempotencyKey;
        const found = idempotencyRecords.find(
          (r) =>
            r.userId === keyObj.userId &&
            r.endpoint === keyObj.endpoint &&
            r.idempotencyKey === keyObj.idempotencyKey,
        );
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
          throw makeUniqueError('idempotency_records_user_endpoint_key_uniq');
        }
        const now = new Date();
        const row: MockIdempotencyRow = {
          id: randomUUID(),
          userId: data.userId,
          endpoint: data.endpoint,
          idempotencyKey: data.idempotencyKey,
          requestHash: data.requestHash,
          responseStatus: data.responseStatus ?? null,
          responseBody: data.responseBody === Prisma.DbNull ? null : (data.responseBody ?? null),
          expiresAt: data.expiresAt,
          createdAt: now,
          updatedAt: now,
        };
        idempotencyRecords.push(row);
        return { ...row };
      }),
      update: vi.fn().mockImplementation(async ({ where, data }) => {
        const row = idempotencyRecords.find((r) => r.id === where.id);
        if (!row) throw new Error('IdempotencyRecord not found');
        Object.assign(row, data, { updatedAt: new Date() });
        return { ...row };
      }),
      updateMany: vi.fn().mockImplementation(async ({ where, data }) => {
        let count = 0;
        for (const row of idempotencyRecords) {
          if (where.id && row.id !== where.id) continue;
          if (where.expiresAt?.lte && !(row.expiresAt.getTime() <= where.expiresAt.lte.getTime())) {
            continue;
          }
          Object.assign(row, data, {
            responseBody: data.responseBody === Prisma.JsonNull ? null : data.responseBody,
            updatedAt: new Date(),
          });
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
        const created = {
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
        const paymentsSnap = payments.map((x) => ({
          ...x,
          amount: cloneDecimal(x.amount),
          refundedAmount: cloneDecimal(x.refundedAmount),
        }));
        const paymentTxSnap = paymentTransactions.map((x) => ({
          ...x,
          amount: cloneDecimal(x.amount),
        }));
        const refundsSnap = refunds.map((x) => ({
          ...x,
          amount: cloneDecimal(x.amount),
        }));
        const idempSnap = idempotencyRecords.map((x) => ({ ...x }));
        const auditSnap = auditLogs.map((x) => ({ ...x }));

        try {
          return await fn(prismaApi);
        } catch (err) {
          trips.splice(0, trips.length, ...tripsSnap);
          bookings.splice(0, bookings.length, ...bookingsSnap);
          bookingStatusHistory.splice(0, bookingStatusHistory.length, ...histSnap);
          payments.splice(0, payments.length, ...paymentsSnap);
          paymentTransactions.splice(0, paymentTransactions.length, ...paymentTxSnap);
          refunds.splice(0, refunds.length, ...refundsSnap);
          idempotencyRecords.splice(0, idempotencyRecords.length, ...idempSnap);
          auditLogs.splice(0, auditLogs.length, ...auditSnap);
          throw err;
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

function createSandboxOnlineProvider(options: {
  providerKey: string;
  webhookSecret: string;
  verifier: HmacWebhookVerifier;
}) {
  const { providerKey, webhookSecret, verifier } = options;
  const statusMap = new Map<
    string,
    {
      providerStatus: 'PENDING' | 'PAID' | 'FAILED' | 'CANCELLED';
      amount: string;
      currency: string;
      providerTransactionId: string | null;
      providerReference: string | null;
    }
  >();

  const createIntentMock = vi.fn(async (input) => {
    const ref = `REF-${input.merchantOrderId}`;
    statusMap.set(input.merchantOrderId, {
      providerStatus: 'PENDING',
      amount: input.amount,
      currency: input.currency,
      providerTransactionId: null,
      providerReference: ref,
    });

    if (input.preferredMethod === 'wallet' && input.walletPhone) {
      const masked = `${input.walletPhone.slice(0, 6)}****${input.walletPhone.slice(-4)}`;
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
          walletMsisdnMasked: masked,
          walletNetwork: 'VODAFONE_CASH',
          requiresExplicitConfirm: true,
          confirmMethod: 'SERVER_CONFIRM_CALL',
          instructionsAr: 'يرجى تأكيد الدفع من تطبيق المحفظة ثم الضغط على تأكيد',
          instructionsEn: 'Please approve the wallet request then confirm.',
          ttlSeconds: 300,
          expiresAtUtc: input.expiresAtUtc.toISOString(),
        },
      };
      return intent;
    }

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
        type: 'HOSTED_LINK',
        paymentUrl: `https://checkout.sandbox.local/pay/${encodeURIComponent(ref)}`,
        providerToken: ref,
        expiresAtUtc: input.expiresAtUtc.toISOString(),
        allowedMethods: ['card', 'wallet'],
        supportsCancel: true,
      },
    };
    return intent;
  });

  const confirmIntentMock = vi.fn(async ({ merchantOrderId, providerReference }) => {
    const existing = statusMap.get(merchantOrderId);
    const amount = existing?.amount ?? '0.00';
    statusMap.set(merchantOrderId, {
      providerStatus: 'PAID',
      amount,
      currency: 'EGP',
      providerTransactionId: `TX-CONF-${merchantOrderId}`,
      providerReference,
    });
    const intent: NormalizedPaymentIntent = {
      paymentId: merchantOrderId,
      bookingId: '',
      merchantOrderId,
      providerKey,
      providerReference,
      amount,
      currency: 'EGP',
      status: 'PAID',
      nextAction: {
        type: 'DIRECT_WALLET_CONFIRM',
        providerReference,
        walletMsisdnMasked: '010****5678',
        walletNetwork: 'VODAFONE_CASH',
        requiresExplicitConfirm: false,
        confirmMethod: 'SERVER_CONFIRM_CALL',
        instructionsAr: 'تم تأكيد الدفع بنجاح',
        instructionsEn: 'Payment confirmed',
        ttlSeconds: 0,
        expiresAtUtc: new Date().toISOString(),
      },
    };
    return intent;
  });

  const fetchStatusMock = vi.fn(async ({ merchantOrderId }) => {
    return (
      statusMap.get(merchantOrderId) ?? {
        providerStatus: 'PENDING' as const,
        amount: '0.00',
        currency: 'EGP',
        providerTransactionId: null,
        providerReference: null,
      }
    );
  });

  const refundPaymentMock = vi.fn(async (req) => ({
    refundReference: `GW-REF-${req.merchantOrderId}-${Date.now()}`,
    status: 'SUCCEEDED' as const,
  }));

  const adapter: OnlinePaymentProvider & {
    setMockStatus: (
      merchantOrderId: string,
      status: {
        providerStatus: 'PENDING' | 'PAID' | 'FAILED' | 'CANCELLED';
        amount: string;
        currency: string;
        providerTransactionId?: string | null;
      },
    ) => void;
    spies: {
      createIntent: typeof createIntentMock;
      confirmIntent: typeof confirmIntentMock;
      fetchPaymentStatus: typeof fetchStatusMock;
      refundPayment: typeof refundPaymentMock;
    };
  } = {
    providerKey,
    supportedIntentTypes: ['HOSTED_LINK', 'DIRECT_WALLET_CONFIRM'],
    createIntent: createIntentMock,
    confirmIntent: confirmIntentMock,
    fetchPaymentStatus: fetchStatusMock,
    refundPayment: refundPaymentMock,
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
    setMockStatus: (merchantOrderId, status) => {
      const prev = statusMap.get(merchantOrderId);
      statusMap.set(merchantOrderId, {
        providerStatus: status.providerStatus,
        amount: status.amount,
        currency: status.currency,
        providerTransactionId: status.providerTransactionId ?? prev?.providerTransactionId ?? null,
        providerReference: prev?.providerReference ?? null,
      });
    },
    spies: {
      createIntent: createIntentMock,
      confirmIntent: confirmIntentMock,
      fetchPaymentStatus: fetchStatusMock,
      refundPayment: refundPaymentMock,
    },
  };

  return adapter;
}

describe('Task 4.3 — PaymentsModule & NotificationsModule (TDD)', () => {
  let app: INestApplication | undefined;
  let prismaMock: ReturnType<typeof createInMemoryPaymentsPrisma>;
  let passwordService: PasswordService;
  let registry: OnlinePaymentProviderRegistry;
  let cashProvider: CashPaymentProvider;
  let verifier: HmacWebhookVerifier;
  let realtimePublisher: RealtimePublisherService;
  let notificationsService: NotificationsService;
  let tripsService: TripsService;
  let gpsEvents: GpsEventsService;
  let sandboxAdapter: ReturnType<typeof createSandboxOnlineProvider>;
  let publishBookingSpy: ReturnType<typeof vi.spyOn>;
  let publishNotificationSpy: ReturnType<typeof vi.spyOn>;
  let emailFailToggle: boolean;
  const webhookSecret = 'test_webhook_hmac_secret_value_for_signing';

  beforeEach(async () => {
    prismaMock = createInMemoryPaymentsPrisma();
    passwordService = new PasswordService();
    verifier = new HmacWebhookVerifier();
    emailFailToggle = false;

    sandboxAdapter = createSandboxOnlineProvider({
      providerKey: 'sandbox_gw',
      webhookSecret,
      verifier,
    });

    const failingCapableEmailAdapter: NotificationChannelAdapter = {
      channel: 'EMAIL',
      send: async () => {
        if (emailFailToggle) {
          throw new Error('SMTP connection refused password=secret_leak_999');
        }
        return { delivered: true };
      },
    };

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
                ONLINE_PAYMENT_PROVIDER: 'none',
                PAYMENT_SUCCESS_URL: 'http://localhost:3000/bookings/payment-return?status=success',
                PAYMENT_FAIL_URL: 'http://localhost:3000/bookings/payment-return?status=failed',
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
      .overrideProvider(ONLINE_PAYMENT_PROVIDERS)
      .useValue([sandboxAdapter])
      .overrideProvider(NOTIFICATION_CHANNEL_ADAPTERS)
      .useValue([failingCapableEmailAdapter])
      .compile();

    app = moduleRef.createNestApplication();
    configureApp(app, { corsOrigins: ['http://localhost:3000', 'http://127.0.0.1:3000'] });
    await app.init();

    registry = moduleRef.get(OnlinePaymentProviderRegistry);
    cashProvider = moduleRef.get(CashPaymentProvider);
    realtimePublisher = moduleRef.get(RealtimePublisherService);
    notificationsService = moduleRef.get(NotificationsService);
    tripsService = moduleRef.get(TripsService);
    gpsEvents = moduleRef.get(GpsEventsService);

    publishBookingSpy = vi.spyOn(realtimePublisher, 'publishBookingUpdated');
    publishNotificationSpy = vi.spyOn(realtimePublisher, 'publishNotificationCreated');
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

    const loginRes = await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: opts.email, password });
    expect(loginRes.status).toBe(200);

    return {
      userId,
      token: loginRes.body.accessToken as string,
    };
  }

  async function seedDriverWithVehicle(opts: {
    phone: string;
    email: string;
    fullName: string;
    driverStatus?: 'ACTIVE' | 'OFF_DUTY' | 'SUSPENDED' | 'ARCHIVED';
    userStatus?: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
  }) {
    const userId = randomUUID();
    const driverId = randomUUID();
    const vehicleId = randomUUID();
    const password = 'Password123!';
    const passwordHash = await passwordService.hashPassword(password);

    prismaMock._state.users.push({
      id: userId,
      email: opts.email,
      phone: normalizeEgyptPhone(opts.phone),
      passwordHash,
      fullName: opts.fullName,
      primaryRole: 'DRIVER',
      status: opts.userStatus ?? 'ACTIVE',
      preferredLocale: 'ar',
      emailVerifiedAt: null,
      phoneVerifiedAt: null,
      lastLoginAt: null,
      archivedAt: opts.userStatus === 'ARCHIVED' ? new Date() : null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const loginRes = await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: opts.email, password });

    prismaMock._state.drivers.push({
      id: driverId,
      userId,
      licenseNumber: `LIC-${driverId.slice(0, 6)}`,
      licenseExpiryAt: new Date(Date.now() + 86_400_000 * 365),
      nationalIdLast4: '1234',
      status: opts.driverStatus ?? 'ACTIVE',
      isAvailableForFlexible: true,
      notes: null,
      archivedAt: opts.driverStatus === 'ARCHIVED' ? new Date() : null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    prismaMock._state.vehicles.push({
      id: vehicleId,
      plateNumber: `أ ب ج ${vehicleId.slice(0, 3)}`,
      fleetCode: `FLT-${vehicleId.slice(0, 4)}`,
      make: 'Toyota',
      model: 'HiAce',
      modelYear: 2024,
      color: 'White',
      vehicleType: 'VAN',
      seatCapacity: 14,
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
      driverId,
      assignedByUserId: null,
      assignedAt: new Date(),
      unassignedAt: null,
      isCurrent: true,
      notes: null,
      createdAt: new Date(),
    });

    return {
      userId,
      driverId,
      vehicleId,
      token: (loginRes.body?.accessToken as string) ?? '',
    };
  }

  function seedFixedTripAndBooking(opts: {
    customerId: string;
    driverId: string | null;
    vehicleId: string | null;
    paymentMethod: 'CASH' | 'ONLINE';
    bookingStatus?: MockBookingRow['status'];
    paymentStatus?: MockBookingRow['paymentStatus'];
    totalAmount?: string;
    holdExpiresAt?: Date | null;
  }) {
    const routeId = randomUUID();
    const tripId = randomUUID();
    const bookingId = randomUUID();
    const now = new Date();
    const departure = new Date(now.getTime() + 4 * 3_600_000);

    prismaMock._state.routes.push({
      id: routeId,
      code: `RT-${routeId.slice(0, 6)}`,
      nameAr: 'القاهرة - الإسكندرية',
      nameEn: 'Cairo - Alexandria',
      originNameAr: 'القاهرة',
      originLat: 30.0444,
      originLng: 31.2357,
      destinationNameAr: 'الإسكندرية',
      destinationLat: 31.2001,
      destinationLng: 29.9187,
      seatPrice: new Prisma.Decimal('150.00'),
      fullVehiclePrice: new Prisma.Decimal('1800.00'),
      defaultSeatCapacity: 14,
      scheduleDays: [0, 1, 2, 3, 4, 5, 6],
      departureTimes: ['09:00'],
      estimatedDurationMinutes: 180,
      isActive: true,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    });

    prismaMock._state.trips.push({
      id: tripId,
      tripKind: TripKind.FIXED_ROUTE,
      status: opts.driverId ? TripStatus.DRIVER_ASSIGNED : TripStatus.SCHEDULED,
      routeId,
      vehicleId: opts.vehicleId,
      driverId: opts.driverId,
      originNameAr: 'القاهرة',
      originLat: 30.0444,
      originLng: 31.2357,
      originPoint: { lng: 31.2357, lat: 30.0444 },
      destinationNameAr: 'الإسكندرية',
      destinationLat: 31.2001,
      destinationLng: 29.9187,
      destinationPoint: { lng: 29.9187, lat: 31.2001 },
      scheduledDepartureAt: departure,
      scheduledArrivalAt: new Date(departure.getTime() + 3 * 3_600_000),
      actualDepartureAt: null,
      actualArrivalAt: null,
      totalSeatCapacity: 14,
      bookedSeatsCount: 2,
      seatPrice: new Prisma.Decimal('150.00'),
      fullVehiclePrice: new Prisma.Decimal('1800.00'),
      allowSeatBooking: true,
      allowFullVehicleBooking: true,
      cancellationReason: null,
      createdAt: now,
      updatedAt: now,
    });

    const totalAmount = opts.totalAmount ?? '300.00';
    const bookingCode = `SF-${bookingId.slice(0, 8).toUpperCase()}`;
    prismaMock._state.bookings.push({
      id: bookingId,
      bookingCode,
      customerId: opts.customerId,
      tripId,
      tripRequestId: null,
      bookingType: BookingType.SEAT,
      status:
        opts.bookingStatus ??
        (opts.paymentMethod === 'CASH' ? BookingStatus.CONFIRMED : BookingStatus.PENDING),
      paymentMethod: opts.paymentMethod,
      paymentStatus: opts.paymentStatus ?? PaymentStatus.UNPAID,
      seatCount: 2,
      unitPrice: new Prisma.Decimal('150.00'),
      totalAmount: new Prisma.Decimal(totalAmount),
      currency: 'EGP',
      pickupStopId: null,
      dropoffStopId: null,
      pickupAddress: 'القاهرة',
      dropoffAddress: 'الإسكندرية',
      notes: null,
      holdExpiresAt:
        opts.holdExpiresAt !== undefined
          ? opts.holdExpiresAt
          : opts.paymentMethod === 'ONLINE'
            ? new Date(now.getTime() + 600_000)
            : null,
      confirmedAt: opts.paymentMethod === 'CASH' ? now : null,
      cancelledAt: null,
      cancelledByUserId: null,
      cancellationReason: null,
      createdAt: now,
      updatedAt: now,
    });

    return { routeId, tripId, bookingId, bookingCode };
  }

  function signWebhookPayload(payload: Record<string, unknown>, secret = webhookSecret) {
    // Non-compact JSON formatting proves HMAC runs on exact wire bytes (req.rawBody), not JSON.stringify(req.body)
    const rawText = JSON.stringify(payload, null, 2);
    const raw = Buffer.from(rawText, 'utf8');
    const sig = createHmac('sha256', secret).update(raw).digest('hex');
    return { rawText, raw, sig };
  }

  it('verifies CashPaymentProvider, ConfiguredOnlinePaymentProvider, HmacWebhookVerifier timing-safe checks, env default none, and zero vendor lock-in', async () => {
    const defaultEnv = validateEnv({
      NODE_ENV: 'production',
      PORT: '4000',
      DATABASE_URL: 'postgresql://fleet_prod:StrongRandomPass_98765@postgres:5432/smart_fleet_prod',
      REDIS_URL: 'redis://:StrongRandomRedisPass_98765@redis:6379',
      CORS_ORIGINS: 'https://fleet.example.com',
      GPS_PROVIDER: 'itrack',
      JWT_ACCESS_SECRET: 'prod_access_secret_at_least_32_characters_long_001',
      JWT_REFRESH_SECRET: 'prod_refresh_secret_at_least_32_characters_long_002',
    });
    expect(defaultEnv.onlinePaymentProvider).toBe('none');

    // ConfiguredOnlinePaymentProvider stays unconfigured by default and parses HMAC webhooks cleanly when configured
    const unconfiguredShell = new ConfiguredOnlinePaymentProvider(verifier);
    expect(unconfiguredShell.isConfigured()).toBe(false);

    const mockConfig = {
      get: (key: string) =>
        key === 'onlinePaymentProvider'
          ? 'generic_gateway'
          : key === 'paymentWebhookSecret'
            ? webhookSecret
            : undefined,
    };
    const configuredShell = new ConfiguredOnlinePaymentProvider(verifier, mockConfig as never);
    expect(configuredShell.isConfigured()).toBe(true);
    expect(configuredShell.providerKey).toBe('generic_gateway');
    const signedShell = signWebhookPayload({
      deliveryId: 'shell-deliv-1',
      eventType: 'PAYMENT_SUCCEEDED',
      timestamp: new Date().toISOString(),
      merchantOrderId: 'SFP-SHELL-1',
      providerTransactionId: 'TX-SHELL-1',
      amount: '120.00',
      currency: 'EGP',
    });
    const parsedShell = await configuredShell.verifyAndParseWebhook({
      headers: { 'x-payment-signature': signedShell.sig },
      rawBody: signedShell.raw,
    });
    expect(parsedShell.merchantOrderId).toBe('SFP-SHELL-1');
    expect(parsedShell.amount).toBe('120.00');

    const cashIntent = cashProvider.createIntent({
      paymentId: randomUUID(),
      bookingId: randomUUID(),
      merchantOrderId: 'SFP-TEST-1',
      expectedAmount: '250.00',
    });
    expect(cashIntent.providerKey).toBe('cash');
    expect(cashIntent.currency).toBe('EGP');
    expect(cashIntent.nextAction).toEqual({
      type: 'CASH_COLLECTION_PENDING',
      expectedAmount: '250.00',
      currency: 'EGP',
      collectorRoles: ['DRIVER', 'ADMIN'],
    });

    const raw = Buffer.from(JSON.stringify({ ok: true, amount: '150.00' }), 'utf8');
    const hexSig = createHmac('sha256', webhookSecret).update(raw).digest('hex');
    expect(
      verifier.verifySignature({
        rawBody: raw,
        signatureHeader: hexSig,
        secret: webhookSecret,
      }),
    ).toBe(true);
    expect(
      verifier.verifySignature({
        rawBody: raw,
        signatureHeader: `sha256=${hexSig}`,
        secret: webhookSecret,
      }),
    ).toBe(true);
    expect(
      verifier.verifySignature({
        rawBody: Buffer.from(JSON.stringify({ ok: true, amount: '1.00' }), 'utf8'),
        signatureHeader: hexSig,
        secret: webhookSecret,
      }),
    ).toBe(false);
    expect(
      verifier.verifySignature({
        rawBody: raw,
        signatureHeader: 'short_bad_sig',
        secret: webhookSecret,
      }),
    ).toBe(false);
    expect(
      verifier.verifySignature({
        rawBody: raw,
        signatureHeader: undefined,
        secret: webhookSecret,
      }),
    ).toBe(false);

    // Timestamp skew check rejects stale (>300s) and future (>120s) events
    const staleDate = new Date(Date.now() - 400_000).toISOString();
    expect(() => verifier.validateEventTimestamp(staleDate)).toThrow();
    const futureDate = new Date(Date.now() + 300_000).toISOString();
    expect(() => verifier.validateEventTimestamp(futureDate)).toThrow();

    // Zero vendor lock-in & zero raw unsafe SQL across payment/notification modules & shared contracts
    const forbiddenVendors = [
      'sha7' + 'nawy',
      'pay' + 'mob',
      'faw' + 'ry',
      'x-sha7' + 'nawy',
      'sh-40',
    ];
    const dirsToScan = [
      path.resolve(__dirname, '../src/modules/payments'),
      path.resolve(__dirname, '../src/modules/notifications'),
      path.resolve(__dirname, '../../../packages/shared/src'),
    ];
    for (const dir of dirsToScan) {
      if (!fs.existsSync(dir)) continue;
      for (const entry of fs.readdirSync(dir, { recursive: true })) {
        const rel = String(entry);
        if (!rel.endsWith('.ts')) continue;
        const content = fs.readFileSync(path.join(dir, rel), 'utf8');
        const lower = content.toLowerCase();
        for (const vendor of forbiddenVendors) {
          expect(lower, `Vendor string ${vendor} forbidden in ${rel}`).not.toContain(vendor);
        }
        expect(content, `Unsafe raw SQL forbidden in ${rel}`).not.toContain('$executeRawUnsafe');
        expect(content, `Unsafe raw SQL forbidden in ${rel}`).not.toContain('$queryRawUnsafe');
      }
    }
  });

  it('defaults online payments to unconfigured (503 PAYMENT_PROVIDER_UNCONFIGURED) while supporting Cash initiation, Idempotency-Key replay/conflict, strict body validation, and ownership', async () => {
    const customer = await seedUserAndLogin({
      phone: '01010001001',
      email: 'cust1@pay.test',
      fullName: 'عميل أول',
      primaryRole: 'CUSTOMER',
    });
    const otherCustomer = await seedUserAndLogin({
      phone: '01010001002',
      email: 'cust2@pay.test',
      fullName: 'عميل ثاني',
      primaryRole: 'CUSTOMER',
    });

    const { bookingId: onlineBookingId } = seedFixedTripAndBooking({
      customerId: customer.userId,
      driverId: null,
      vehicleId: null,
      paymentMethod: 'ONLINE',
      totalAmount: '300.00',
    });
    const { bookingId: cashBookingId } = seedFixedTripAndBooking({
      customerId: customer.userId,
      driverId: null,
      vehicleId: null,
      paymentMethod: 'CASH',
      totalAmount: '150.00',
    });

    // Missing Idempotency-Key -> 400
    const missingKeyRes = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${onlineBookingId}/payments`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({});
    expect(missingKeyRes.status).toBe(400);
    expect(missingKeyRes.body.errorCode).toBe('IDEMPOTENCY_KEY_REQUIRED');

    // Client-tampered amount/currency rejected by .strict()
    const tamperedRes = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${cashBookingId}/payments`)
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'pay-tamper-1')
      .send({ amount: '1.00', currency: 'USD' });
    expect(tamperedRes.status).toBe(400);

    // Other customer forbidden -> 403 + AUTH_FORBIDDEN
    const forbiddenRes = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${cashBookingId}/payments`)
      .set('Authorization', `Bearer ${otherCustomer.token}`)
      .set('Idempotency-Key', 'pay-other-1')
      .send({});
    expect(forbiddenRes.status).toBe(403);
    expect(prismaMock._state.auditLogs.some((a) => a.action === 'AUTH_FORBIDDEN')).toBe(true);

    // Online payment initiation when ONLINE_PAYMENT_PROVIDER=none -> 503 PAYMENT_PROVIDER_UNCONFIGURED
    const unconfiguredRes = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${onlineBookingId}/payments`)
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'pay-online-unconf-1')
      .send({ method: 'ONLINE' });
    expect(unconfiguredRes.status).toBe(503);
    expect(unconfiguredRes.body.errorCode).toBe('PAYMENT_PROVIDER_UNCONFIGURED');
    expect(prismaMock._state.payments).toHaveLength(0);

    // Cash payment initiation succeeds on day 1 with zero gateway keys
    const cashRes = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${cashBookingId}/payments`)
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'pay-cash-1')
      .send({ method: 'CASH' });
    expect(cashRes.status).toBe(201);
    expect(cashRes.body.providerKey).toBe('cash');
    expect(cashRes.body.amount).toBe('150.00');
    expect(cashRes.body.currency).toBe('EGP');
    expect(cashRes.body.nextAction.type).toBe('CASH_COLLECTION_PENDING');
    expect(prismaMock._state.payments[0]?.status).toBe('UNPAID');

    // Replay same Idempotency-Key + same payload -> identical cached response, no 2nd Payment row
    const cashReplay = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${cashBookingId}/payments`)
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'pay-cash-1')
      .send({ method: 'CASH' });
    expect(cashReplay.status).toBe(201);
    expect(cashReplay.body.paymentId).toBe(cashRes.body.paymentId);
    expect(prismaMock._state.payments).toHaveLength(1);

    // Reuse same Idempotency-Key with different payload -> 409
    const conflictReplay = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${cashBookingId}/payments`)
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'pay-cash-1')
      .send({ method: 'ONLINE' });
    expect(conflictReplay.status).toBe(409);
    expect(conflictReplay.body.errorCode).toBe('IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD');
  });

  it('executes hosted-link initiation, raw-body HMAC webhook verification, amount/currency tampering rejection, replay suppression (deliveryId & providerTransactionId), and never confirms via URL query params', async () => {
    registry.setActiveProviderKey('sandbox_gw');

    const customer = await seedUserAndLogin({
      phone: '01010002001',
      email: 'cust.webhook@pay.test',
      fullName: 'عميل الدفع الإلكتروني',
      primaryRole: 'CUSTOMER',
    });
    const admin = await seedUserAndLogin({
      phone: '01010002002',
      email: 'admin.webhook@pay.test',
      fullName: 'مدير النظام',
      primaryRole: 'ADMIN',
    });
    const driver = await seedDriverWithVehicle({
      phone: '01010002003',
      email: 'drv.webhook@pay.test',
      fullName: 'سائق الرحلة',
    });

    const { bookingId, bookingCode } = seedFixedTripAndBooking({
      customerId: customer.userId,
      driverId: driver.driverId,
      vehicleId: driver.vehicleId,
      paymentMethod: 'ONLINE',
      totalAmount: '300.00',
    });

    // 1. Initiate HOSTED_LINK intent
    const initRes = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${bookingId}/payments`)
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'hosted-init-1')
      .send({ method: 'ONLINE', preferredMethod: 'hosted' });
    expect(initRes.status).toBe(201);
    expect(initRes.body.providerKey).toBe('sandbox_gw');
    expect(initRes.body.merchantOrderId).toBe(`SFP-${bookingCode}-1`);
    expect(initRes.body.amount).toBe('300.00');
    expect(initRes.body.currency).toBe('EGP');
    expect(initRes.body.nextAction.type).toBe('HOSTED_LINK');
    expect(sandboxAdapter.spies.createIntent).toHaveBeenCalledTimes(1);

    // Idempotent replay does NOT invoke provider.createIntent again
    const initReplay = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${bookingId}/payments`)
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'hosted-init-1')
      .send({ method: 'ONLINE', preferredMethod: 'hosted' });
    expect(initReplay.status).toBe(201);
    expect(sandboxAdapter.spies.createIntent).toHaveBeenCalledTimes(1);

    // 2. Frontend URL query param tamper check -> NEVER confirms payment!
    const spoofedStatusRes = await request(app!.getHttpServer())
      .get(`/api/v1/bookings/${bookingId}/payment-status?status=PAID&paid=true&amount=1.00`)
      .set('Authorization', `Bearer ${customer.token}`);
    expect(spoofedStatusRes.status).toBe(200);
    expect(spoofedStatusRes.body.paymentStatus).toBe('PENDING');
    expect(spoofedStatusRes.body.bookingStatus).toBe('PENDING');

    // 3. Webhook on unknown provider -> 404
    const unknownProv = await request(app!.getHttpServer())
      .post('/api/v1/webhooks/payments/unknown_provider')
      .set('Content-Type', 'application/json')
      .send({ ok: true });
    expect(unknownProv.status).toBe(404);

    // 4. Webhook missing/empty rawBody -> 400
    const emptyRawRes = await request(app!.getHttpServer())
      .post('/api/v1/webhooks/payments/sandbox_gw')
      .set('Content-Type', 'application/json')
      .send('');
    expect(emptyRawRes.status).toBe(400);
    expect(emptyRawRes.body.errorCode).toBe('PAYMENT_WEBHOOK_INVALID');

    // 5. Invalid HMAC signature -> 401 + AuditLog PAYMENT_WEBHOOK_INVALID, zero mutation
    const badSigPayload = {
      deliveryId: 'deliv-bad-sig-1',
      eventType: 'PAYMENT_SUCCEEDED',
      timestamp: new Date().toISOString(),
      merchantOrderId: `SFP-${bookingCode}-1`,
      providerTransactionId: 'GW-TX-100',
      amount: '300.00',
      currency: 'EGP',
    };
    const badSigRes = await request(app!.getHttpServer())
      .post('/api/v1/webhooks/payments/sandbox_gw')
      .set('Content-Type', 'application/json')
      .set('x-payment-signature', '0'.repeat(64))
      .send(JSON.stringify(badSigPayload));
    expect(badSigRes.status).toBe(401);
    expect(prismaMock._state.auditLogs.some((a) => a.action === 'PAYMENT_WEBHOOK_INVALID')).toBe(
      true,
    );
    expect(prismaMock._state.payments[0]?.status).toBe('PENDING');

    // 6. Amount mismatch signed webhook -> 409 + AuditLog PAYMENT_AMOUNT_MISMATCH, zero PAID mutation
    const mismatchPayload = {
      deliveryId: 'deliv-mismatch-1',
      eventType: 'PAYMENT_SUCCEEDED',
      timestamp: new Date().toISOString(),
      merchantOrderId: `SFP-${bookingCode}-1`,
      providerTransactionId: 'GW-TX-MISMATCH',
      amount: '10.00',
      currency: 'EGP',
    };
    const mismatchSigned = signWebhookPayload(mismatchPayload);
    const mismatchRes = await request(app!.getHttpServer())
      .post('/api/v1/webhooks/payments/sandbox_gw')
      .set('Content-Type', 'application/json')
      .set('x-payment-signature', mismatchSigned.sig)
      .send(mismatchSigned.rawText);
    expect(mismatchRes.status).toBe(409);
    expect(mismatchRes.body.errorCode).toBe('PAYMENT_AMOUNT_MISMATCH');
    expect(prismaMock._state.auditLogs.some((a) => a.action === 'PAYMENT_AMOUNT_MISMATCH')).toBe(
      true,
    );
    expect(prismaMock._state.payments[0]?.status).toBe('PENDING');

    // 7. Non-EGP currency signed webhook -> 409 + AuditLog PAYMENT_AMOUNT_MISMATCH
    const usdPayload = {
      ...mismatchPayload,
      deliveryId: 'deliv-usd-1',
      providerTransactionId: 'GW-TX-USD',
      amount: '300.00',
      currency: 'USD',
    };
    const usdSigned = signWebhookPayload(usdPayload);
    const usdRes = await request(app!.getHttpServer())
      .post('/api/v1/webhooks/payments/sandbox_gw')
      .set('Content-Type', 'application/json')
      .set('x-payment-signature', usdSigned.sig)
      .send(usdSigned.rawText);
    expect(usdRes.status).toBe(409);
    expect(prismaMock._state.payments[0]?.status).toBe('PENDING');

    // 8. Valid signed webhook -> 200, settles PAID, confirms PENDING -> CONFIRMED, logs lock order bookings -> payments, emits realtime & notifications!
    prismaMock._state.rowLocks.length = 0;
    publishBookingSpy.mockClear();
    publishNotificationSpy.mockClear();

    const validPayload = {
      deliveryId: 'deliv-valid-1',
      eventType: 'PAYMENT_SUCCEEDED',
      timestamp: new Date().toISOString(),
      merchantOrderId: `SFP-${bookingCode}-1`,
      providerTransactionId: 'GW-TX-VALID-1',
      providerReference: `REF-SFP-${bookingCode}-1`,
      amount: '300.00',
      currency: 'EGP',
    };
    const validSigned = signWebhookPayload(validPayload);
    const validRes = await request(app!.getHttpServer())
      .post('/api/v1/webhooks/payments/sandbox_gw')
      .set('Content-Type', 'application/json')
      .set('x-payment-signature', validSigned.sig)
      .send(validSigned.rawText);
    expect(validRes.status).toBe(200);
    expect(validRes.body.status).toBe('processed');
    expect(prismaMock._state.payments[0]?.status).toBe('PAID');
    expect(prismaMock._state.bookings[0]?.paymentStatus).toBe('PAID');
    expect(prismaMock._state.bookings[0]?.status).toBe('CONFIRMED');
    expect(prismaMock._state.bookings[0]?.holdExpiresAt).toBeNull();
    expect(prismaMock._state.rowLocks.map((l) => l.table)).toEqual(['bookings', 'payments']);
    expect(publishBookingSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        bookingId,
        status: 'CONFIRMED',
        paymentStatus: 'PAID',
      }),
    );
    expect(
      prismaMock._state.notifications.some(
        (n) => n.userId === customer.userId && n.type === NotificationType.PAYMENT_SUCCEEDED,
      ),
    ).toBe(true);
    expect(
      prismaMock._state.notifications.some(
        (n) => n.userId === customer.userId && n.type === NotificationType.BOOKING_CONFIRMED,
      ),
    ).toBe(true);

    // 9. Replay with same deliveryId -> 200 duplicate_ignored, zero duplicate transactions
    const txCountBeforeReplay = prismaMock._state.paymentTransactions.length;
    const dupDeliveryRes = await request(app!.getHttpServer())
      .post('/api/v1/webhooks/payments/sandbox_gw')
      .set('Content-Type', 'application/json')
      .set('x-payment-signature', validSigned.sig)
      .send(validSigned.rawText);
    expect(dupDeliveryRes.status).toBe(200);
    expect(dupDeliveryRes.body.status).toBe('duplicate_ignored');
    expect(prismaMock._state.paymentTransactions).toHaveLength(txCountBeforeReplay);

    // 10. Replay with new deliveryId but SAME providerTransactionId -> 200 duplicate_ignored
    const dupTxPayload = { ...validPayload, deliveryId: 'deliv-valid-2' };
    const dupTxSigned = signWebhookPayload(dupTxPayload);
    const dupTxRes = await request(app!.getHttpServer())
      .post('/api/v1/webhooks/payments/sandbox_gw')
      .set('Content-Type', 'application/json')
      .set('x-payment-signature', dupTxSigned.sig)
      .send(dupTxSigned.rawText);
    expect(dupTxRes.status).toBe(200);
    expect(dupTxRes.body.status).toBe('duplicate_ignored');
    expect(prismaMock._state.paymentTransactions).toHaveLength(txCountBeforeReplay);

    // Admin payment listing & detail check (no passwordHash or secret leakage)
    const adminListRes = await request(app!.getHttpServer())
      .get('/api/v1/admin/payments')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(adminListRes.status).toBe(200);
    expect(adminListRes.body.total).toBe(1);

    const paymentId = prismaMock._state.payments[0]!.id;
    const adminDetailRes = await request(app!.getHttpServer())
      .get(`/api/v1/admin/payments/${paymentId}`)
      .set('Authorization', `Bearer ${admin.token}`);
    expect(adminDetailRes.status).toBe(200);
    expect(adminDetailRes.body.id).toBe(paymentId);
    expect(adminDetailRes.body.transactions.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(adminDetailRes.body)).not.toContain('passwordHash');
    expect(JSON.stringify(adminDetailRes.body)).not.toContain(webhookSecret);

    // Simulated P2002 race on paymentTransaction.create returns 200 duplicate_ignored without double confirmation
    const { bookingId: raceBookingId, bookingCode: raceBookingCode } = seedFixedTripAndBooking({
      customerId: customer.userId,
      driverId: driver.driverId,
      vehicleId: driver.vehicleId,
      paymentMethod: 'ONLINE',
      totalAmount: '150.00',
    });
    const raceInit = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${raceBookingId}/payments`)
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'race-init-1')
      .send({ method: 'ONLINE', preferredMethod: 'hosted' });
    expect(raceInit.status).toBe(201);

    const origCreate = prismaMock.paymentTransaction.create;
    prismaMock.paymentTransaction.create = vi
      .fn()
      .mockRejectedValueOnce(makeUniqueError('payment_transactions_provider_delivery_uniq'));
    const raceWebhookSigned = signWebhookPayload({
      deliveryId: 'deliv-race-p2002',
      eventType: 'PAYMENT_SUCCEEDED',
      timestamp: new Date().toISOString(),
      merchantOrderId: `SFP-${raceBookingCode}-1`,
      providerTransactionId: 'GW-TX-RACE-1',
      amount: '150.00',
      currency: 'EGP',
    });
    const p2002Res = await request(app!.getHttpServer())
      .post('/api/v1/webhooks/payments/sandbox_gw')
      .set('Content-Type', 'application/json')
      .set('x-payment-signature', raceWebhookSigned.sig)
      .send(raceWebhookSigned.rawText);
    expect(p2002Res.status).toBe(200);
    expect(p2002Res.body.status).toBe('duplicate_ignored');
    expect(prismaMock._state.bookings.find((b) => b.id === raceBookingId)?.status).toBe('PENDING');
    prismaMock.paymentTransaction.create = origCreate;

    // Valid PAYMENT_FAILED webhook transitions payment & booking paymentStatus to FAILED and notifies customer
    const failSigned = signWebhookPayload({
      deliveryId: 'deliv-fail-1',
      eventType: 'PAYMENT_FAILED',
      timestamp: new Date().toISOString(),
      merchantOrderId: `SFP-${raceBookingCode}-1`,
      providerTransactionId: 'GW-TX-FAIL-1',
      amount: '150.00',
      currency: 'EGP',
      rawStatus: 'DECLINED',
    });
    const failRes = await request(app!.getHttpServer())
      .post('/api/v1/webhooks/payments/sandbox_gw')
      .set('Content-Type', 'application/json')
      .set('x-payment-signature', failSigned.sig)
      .send(failSigned.rawText);
    expect(failRes.status).toBe(200);
    expect(failRes.body.status).toBe('processed');
    const failedPayment = prismaMock._state.payments.find(
      (p) => p.merchantOrderId === `SFP-${raceBookingCode}-1`,
    );
    expect(failedPayment?.status).toBe('FAILED');
    expect(
      prismaMock._state.notifications.some(
        (n) =>
          n.userId === customer.userId &&
          n.entityId === failedPayment?.id &&
          n.type === NotificationType.PAYMENT_FAILED,
      ),
    ).toBe(true);

    const customerListAdminDenied = await request(app!.getHttpServer())
      .get('/api/v1/admin/payments')
      .set('Authorization', `Bearer ${customer.token}`);
    expect(customerListAdminDenied.status).toBe(403);
  });

  it('supports DIRECT_WALLET_CONFIRM (valid/invalid wallet MSISDN + explicit confirm) and server polling fallback reconciliation', async () => {
    registry.setActiveProviderKey('sandbox_gw');

    const customer = await seedUserAndLogin({
      phone: '01010003001',
      email: 'cust.wallet@pay.test',
      fullName: 'عميل المحفظة',
      primaryRole: 'CUSTOMER',
    });

    const { bookingId: walletBookingId } = seedFixedTripAndBooking({
      customerId: customer.userId,
      driverId: null,
      vehicleId: null,
      paymentMethod: 'ONLINE',
      totalAmount: '150.00',
    });

    // Invalid wallet phone -> 422 PAYMENT_INVALID_WALLET_NUMBER
    const badWalletRes = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${walletBookingId}/payments`)
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'wallet-bad-1')
      .send({ method: 'ONLINE', preferredMethod: 'wallet', walletPhone: '09912345' });
    expect(badWalletRes.status).toBe(422);
    expect(badWalletRes.body.errorCode).toBe('PAYMENT_INVALID_WALLET_NUMBER');

    // Valid wallet phone -> DIRECT_WALLET_CONFIRM
    const walletInitRes = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${walletBookingId}/payments`)
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'wallet-ok-1')
      .send({ method: 'ONLINE', preferredMethod: 'wallet', walletPhone: '01012345678' });
    expect(walletInitRes.status).toBe(201);
    expect(walletInitRes.body.nextAction.type).toBe('DIRECT_WALLET_CONFIRM');
    expect(walletInitRes.body.nextAction.walletMsisdnMasked).toContain('****');

    const paymentId = walletInitRes.body.paymentId as string;

    // Explicit confirm -> PAID + CONFIRMED
    const confirmRes = await request(app!.getHttpServer())
      .post(`/api/v1/payments/${paymentId}/confirm`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({});
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.payment.status).toBe('PAID');
    expect(confirmRes.body.bookingStatus).toBe('CONFIRMED');

    // Second booking settled via GET /payment-status?refresh=true fallback inquiry
    const { bookingId: pollBookingId, bookingCode: pollBookingCode } = seedFixedTripAndBooking({
      customerId: customer.userId,
      driverId: null,
      vehicleId: null,
      paymentMethod: 'ONLINE',
      totalAmount: '300.00',
    });

    const pollInitRes = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${pollBookingId}/payments`)
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'poll-init-1')
      .send({ method: 'ONLINE', preferredMethod: 'hosted' });
    expect(pollInitRes.status).toBe(201);

    sandboxAdapter.setMockStatus(`SFP-${pollBookingCode}-1`, {
      providerStatus: 'PAID',
      amount: '300.00',
      currency: 'EGP',
      providerTransactionId: 'TX-POLL-RECONCILE-1',
    });

    const pollRes = await request(app!.getHttpServer())
      .get(`/api/v1/bookings/${pollBookingId}/payment-status?refresh=true`)
      .set('Authorization', `Bearer ${customer.token}`);
    expect(pollRes.status).toBe(200);
    expect(pollRes.body.paymentStatus).toBe('PAID');
    expect(pollRes.body.bookingStatus).toBe('CONFIRMED');
  });

  it('enforces Driver & Admin cash collection security (ownership, active driver status, exact integer piasters) and Admin refunds (partial & full bounds)', async () => {
    const customer = await seedUserAndLogin({
      phone: '01010004001',
      email: 'cust.cash@pay.test',
      fullName: 'عميل النقدي',
      primaryRole: 'CUSTOMER',
    });
    const admin = await seedUserAndLogin({
      phone: '01010004002',
      email: 'admin.cash@pay.test',
      fullName: 'مدير العمليات',
      primaryRole: 'ADMIN',
    });
    const assignedDriver = await seedDriverWithVehicle({
      phone: '01010004003',
      email: 'drv.assigned@pay.test',
      fullName: 'السائق المعين',
    });
    const otherDriver = await seedDriverWithVehicle({
      phone: '01010004004',
      email: 'drv.other@pay.test',
      fullName: 'سائق آخر',
    });
    const suspendedDriver = await seedDriverWithVehicle({
      phone: '01010004005',
      email: 'drv.suspended@pay.test',
      fullName: 'سائق موقوف',
      driverStatus: 'ACTIVE',
    });

    const { bookingId } = seedFixedTripAndBooking({
      customerId: customer.userId,
      driverId: assignedDriver.driverId,
      vehicleId: assignedDriver.vehicleId,
      paymentMethod: 'CASH',
      bookingStatus: BookingStatus.PENDING,
      totalAmount: '245.50',
    });

    // Customer cannot collect cash -> 403
    const custDenied = await request(app!.getHttpServer())
      .post(`/api/v1/driver/payments/${bookingId}/collect-cash`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ collectedAmount: '245.50' });
    expect(custDenied.status).toBe(403);

    // Other driver denied -> 403 AUTH_FORBIDDEN
    const wrongDriverDenied = await request(app!.getHttpServer())
      .post(`/api/v1/driver/payments/${bookingId}/collect-cash`)
      .set('Authorization', `Bearer ${otherDriver.token}`)
      .send({ collectedAmount: '245.50' });
    expect(wrongDriverDenied.status).toBe(403);

    // Suspended driver on trip denied -> 403 DRIVER_ACCOUNT_NOT_ACTIVE
    const { bookingId: suspendedTripBookingId } = seedFixedTripAndBooking({
      customerId: customer.userId,
      driverId: suspendedDriver.driverId,
      vehicleId: suspendedDriver.vehicleId,
      paymentMethod: 'CASH',
      totalAmount: '100.00',
    });
    prismaMock._state.drivers.find((d) => d.id === suspendedDriver.driverId)!.status = 'SUSPENDED';
    const suspendedDenied = await request(app!.getHttpServer())
      .post(`/api/v1/driver/payments/${suspendedTripBookingId}/collect-cash`)
      .set('Authorization', `Bearer ${suspendedDriver.token}`)
      .send({ collectedAmount: '100.00' });
    expect(suspendedDenied.status).toBe(403);
    expect(suspendedDenied.body.errorCode).toBe('DRIVER_ACCOUNT_NOT_ACTIVE');

    // Exact piaster mismatch -> 400 PAYMENT_AMOUNT_MISMATCH
    const badAmount = await request(app!.getHttpServer())
      .post(`/api/v1/driver/payments/${bookingId}/collect-cash`)
      .set('Authorization', `Bearer ${assignedDriver.token}`)
      .send({ collectedAmount: '245.49' });
    expect(badAmount.status).toBe(400);
    expect(badAmount.body.errorCode).toBe('PAYMENT_AMOUNT_MISMATCH');

    // Assigned driver collects exact cash amount -> 200 PAID + booking CONFIRMED
    const collectRes = await request(app!.getHttpServer())
      .post(`/api/v1/driver/payments/${bookingId}/collect-cash`)
      .set('Authorization', `Bearer ${assignedDriver.token}`)
      .send({ collectedAmount: '245.50', receiptReference: 'RCP-DRV-100' });
    expect(collectRes.status).toBe(200);
    expect(collectRes.body.payment.status).toBe('PAID');
    expect(collectRes.body.payment.collectedByUserId).toBe(assignedDriver.userId);
    expect(collectRes.body.payment.receiptReference).toBe('RCP-DRV-100');
    expect(collectRes.body.bookingStatus).toBe('CONFIRMED');
    expect(collectRes.body.bookingPaymentStatus).toBe('PAID');

    const paymentId = collectRes.body.payment.id as string;

    // Double cash collection -> 409 PAYMENT_ALREADY_SETTLED
    const doubleCollect = await request(app!.getHttpServer())
      .post(`/api/v1/driver/payments/${bookingId}/collect-cash`)
      .set('Authorization', `Bearer ${assignedDriver.token}`)
      .send({ collectedAmount: '245.50' });
    expect(doubleCollect.status).toBe(409);

    // Admin cash collection on another cash booking works
    const { bookingId: adminCashBookingId } = seedFixedTripAndBooking({
      customerId: customer.userId,
      driverId: assignedDriver.driverId,
      vehicleId: assignedDriver.vehicleId,
      paymentMethod: 'CASH',
      totalAmount: '150.00',
    });
    const adminCollectRes = await request(app!.getHttpServer())
      .post(`/api/v1/admin/payments/${adminCashBookingId}/collect-cash`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ collectedAmount: '150.00' });
    expect(adminCollectRes.status).toBe(200);
    expect(adminCollectRes.body.payment.collectedByUserId).toBe(admin.userId);

    // Non-admin refund attempt -> 403
    const driverRefundDenied = await request(app!.getHttpServer())
      .post(`/api/v1/admin/payments/${paymentId}/refund`)
      .set('Authorization', `Bearer ${assignedDriver.token}`)
      .send({ amount: '50.00', reason: 'تجربة غير مصرح بها' });
    expect(driverRefundDenied.status).toBe(403);

    // Exceeding paid amount -> 409 REFUND_EXCEEDS_PAID_AMOUNT
    const overRefund = await request(app!.getHttpServer())
      .post(`/api/v1/admin/payments/${paymentId}/refund`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ amount: '245.51', reason: 'مبلغ زائد عن المدفوع' });
    expect(overRefund.status).toBe(409);
    expect(overRefund.body.errorCode).toBe('REFUND_EXCEEDS_PAID_AMOUNT');

    // Partial refund -> PARTIALLY_REFUNDED
    const partialRefund = await request(app!.getHttpServer())
      .post(`/api/v1/admin/payments/${paymentId}/refund`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ amount: '100.00', reason: 'استرداد جزئي للعميل' });
    expect(partialRefund.status).toBe(200);
    expect(partialRefund.body.payment.status).toBe('PARTIALLY_REFUNDED');
    expect(partialRefund.body.payment.refundedAmount).toBe('100.00');
    expect(partialRefund.body.bookingPaymentStatus).toBe('PARTIALLY_REFUNDED');

    // Remaining partial refund -> REFUNDED
    const finalRefund = await request(app!.getHttpServer())
      .post(`/api/v1/admin/payments/${paymentId}/refund`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ amount: '145.50', reason: 'استكمال الاسترداد الكامل' });
    expect(finalRefund.status).toBe(200);
    expect(finalRefund.body.payment.status).toBe('REFUNDED');
    expect(finalRefund.body.payment.refundedAmount).toBe('245.50');
    expect(finalRefund.body.bookingPaymentStatus).toBe('REFUNDED');

    // Further refund after REFUNDED -> 409
    const afterFullRefund = await request(app!.getHttpServer())
      .post(`/api/v1/admin/payments/${paymentId}/refund`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ amount: '1.00', reason: 'محاولة بعد الاسترداد الكامل' });
    expect(afterFullRefund.status).toBe(409);
  });

  it('handles late webhook on CANCELLED booking safely (LATE_PAYMENT_NEEDS_RECONCILIATION) and failed webhook notifications', async () => {
    registry.setActiveProviderKey('sandbox_gw');

    const customer = await seedUserAndLogin({
      phone: '01010005001',
      email: 'cust.late@pay.test',
      fullName: 'عميل متأخر',
      primaryRole: 'CUSTOMER',
    });
    const admin = await seedUserAndLogin({
      phone: '01010005002',
      email: 'admin.late@pay.test',
      fullName: 'مشرف النظام',
      primaryRole: 'ADMIN',
    });

    const { bookingId, bookingCode } = seedFixedTripAndBooking({
      customerId: customer.userId,
      driverId: null,
      vehicleId: null,
      paymentMethod: 'ONLINE',
      totalAmount: '200.00',
    });

    const initRes = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${bookingId}/payments`)
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'late-init-1')
      .send({ method: 'ONLINE', preferredMethod: 'hosted' });
    expect(initRes.status).toBe(201);

    // Cancel booking before late webhook arrives
    const cancelRes = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${bookingId}/cancel`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ reason: 'إلغاء قبل الدفع' });
    expect(cancelRes.status).toBe(200);

    const latePayload = {
      deliveryId: 'deliv-late-1',
      eventType: 'PAYMENT_SUCCEEDED',
      timestamp: new Date().toISOString(),
      merchantOrderId: `SFP-${bookingCode}-1`,
      providerTransactionId: 'GW-TX-LATE-1',
      amount: '200.00',
      currency: 'EGP',
    };
    const lateSigned = signWebhookPayload(latePayload);
    const lateWebhookRes = await request(app!.getHttpServer())
      .post('/api/v1/webhooks/payments/sandbox_gw')
      .set('Content-Type', 'application/json')
      .set('x-payment-signature', lateSigned.sig)
      .send(lateSigned.rawText);

    expect(lateWebhookRes.status).toBe(200);
    expect(lateWebhookRes.body.status).toBe('reconciliation_required');
    expect(prismaMock._state.bookings[0]?.status).toBe('CANCELLED');
    expect(
      prismaMock._state.auditLogs.some((a) => a.action === 'LATE_PAYMENT_NEEDS_RECONCILIATION'),
    ).toBe(true);
    expect(
      prismaMock._state.notifications.some(
        (n) =>
          n.userId === admin.userId &&
          (n.payload as Record<string, unknown> | null)?.eventKind ===
            'LATE_PAYMENT_NEEDS_RECONCILIATION',
      ),
    ).toBe(true);
  });

  it('persists notifications, enforces strict own userId read/mark-read ownership, isolates failing channel adapters, and fires booking/trip/trip-request/GPS-outage lifecycle hooks', async () => {
    const customer = await seedUserAndLogin({
      phone: '01010006001',
      email: 'cust.notif@pay.test',
      fullName: 'عميل الإشعارات',
      primaryRole: 'CUSTOMER',
    });
    const otherCustomer = await seedUserAndLogin({
      phone: '01010006002',
      email: 'other.notif@pay.test',
      fullName: 'عميل آخر',
      primaryRole: 'CUSTOMER',
    });
    const admin = await seedUserAndLogin({
      phone: '01010006003',
      email: 'admin.notif@pay.test',
      fullName: 'مدير الإشعارات',
      primaryRole: 'ADMIN',
    });
    const driver = await seedDriverWithVehicle({
      phone: '01010006004',
      email: 'drv.notif@pay.test',
      fullName: 'سائق الإشعارات',
    });

    // 1. Failing EMAIL channel adapter does NOT throw or leak raw secret; tracks retryCount = 1 and FAILED status
    emailFailToggle = true;
    const failedEmailResult = await notificationsService.dispatchSafe({
      userId: customer.userId,
      type: NotificationType.BOOKING_CONFIRMED,
      titleAr: 'إشعار بريدي',
      bodyAr: 'تم تأكيد الحجز',
      channels: ['IN_APP', 'EMAIL'],
    });
    expect(failedEmailResult).toHaveLength(2);
    const failedEmailRow = prismaMock._state.notifications.find(
      (n) => n.userId === customer.userId && n.channel === 'EMAIL',
    );
    expect(failedEmailRow?.deliveryStatus).toBe('FAILED');
    expect(failedEmailRow?.retryCount).toBe(1);
    expect(failedEmailRow?.failureReason).not.toContain('secret_leak_999');

    // Recover EMAIL adapter and retry failed notification -> SENT
    emailFailToggle = false;
    const retryRes = await request(app!.getHttpServer())
      .post(`/api/v1/admin/notifications/${failedEmailRow!.id}/retry`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({});
    expect(retryRes.status).toBe(200);
    expect(retryRes.body.deliveryStatus).toBe('SENT');

    // 2. Booking creation + cancellation + Trip status transitions fire notifications
    const { tripId, bookingId } = seedFixedTripAndBooking({
      customerId: customer.userId,
      driverId: driver.driverId,
      vehicleId: driver.vehicleId,
      paymentMethod: 'CASH',
      bookingStatus: BookingStatus.CONFIRMED,
    });

    await tripsService.transitionDriverTripStatus(
      {
        id: driver.userId,
        email: 'drv.notif@pay.test',
        phone: '+201010006004',
        fullName: 'سائق الإشعارات',
        primaryRole: 'DRIVER',
        status: 'ACTIVE',
        preferredLocale: 'ar',
        driverId: driver.driverId,
        roleKeys: ['DRIVER'],
        permissions: [...DEFAULT_ROLE_PERMISSIONS.DRIVER],
      },
      tripId,
      { status: 'READY' },
      { userId: driver.userId, actorRole: 'DRIVER' },
    );

    expect(
      prismaMock._state.notifications.some(
        (n) => n.userId === customer.userId && n.type === NotificationType.TRIP_APPROACHING,
      ),
    ).toBe(true);

    // 3. TripRequest lifecycle hooks (create -> accept -> notify customer)
    const createReqRes = await request(app!.getHttpServer())
      .post('/api/v1/trip-requests')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        pickup: { latitude: 30.0444, longitude: 31.2357 },
        pickupAddress: 'التحرير، القاهرة',
        destination: { latitude: 30.0875, longitude: 31.3249 },
        destinationAddress: 'مدينة نصر، القاهرة',
        bookingType: 'SEAT',
        seatCount: 2,
        scheduledAt: new Date(Date.now() + 10 * 3_600_000).toISOString(),
      });
    expect(createReqRes.status).toBe(201);
    expect(
      prismaMock._state.notifications.some(
        (n) =>
          n.userId === customer.userId &&
          n.entityId === createReqRes.body.id &&
          n.type === NotificationType.BOOKING_REQUESTED,
      ),
    ).toBe(true);

    const acceptReqRes = await request(app!.getHttpServer())
      .post(`/api/v1/driver/trip-requests/${createReqRes.body.id}/accept`)
      .set('Authorization', `Bearer ${driver.token}`)
      .send({});
    expect(acceptReqRes.status).toBe(200);
    expect(
      prismaMock._state.notifications.some(
        (n) =>
          n.userId === customer.userId &&
          n.entityId === createReqRes.body.id &&
          n.type === NotificationType.DRIVER_ACCEPTED,
      ),
    ).toBe(true);

    // 4. GPS Outage opened & resolved hooks dispatch Admin notifications
    const outageId = randomUUID();
    gpsEvents.emitOutageEvent({
      type: 'gps.outage.opened',
      providerKey: 'mock',
      outageId,
      errorCode: 'GPS_PROVIDER_TIMEOUT',
      circuitState: 'CLOSED',
      consecutiveFailures: 1,
      message: 'Provider timeout',
      timestampUtc: new Date(),
    });
    gpsEvents.emitOutageEvent({
      type: 'gps.outage.resolved',
      providerKey: 'mock',
      outageId,
      errorCode: 'GPS_PROVIDER_TIMEOUT',
      circuitState: 'CLOSED',
      consecutiveFailures: 0,
      message: 'GPS provider outage resolved',
      timestampUtc: new Date(),
    });
    await new Promise((r) => setTimeout(r, 30));
    expect(
      prismaMock._state.notifications.some(
        (n) =>
          n.userId === admin.userId &&
          n.entityType === 'GpsProviderOutage' &&
          n.entityId === outageId &&
          (n.payload as Record<string, unknown> | null)?.eventKind === 'GPS_OUTAGE_OPENED',
      ),
    ).toBe(true);
    expect(
      prismaMock._state.notifications.some(
        (n) =>
          n.userId === admin.userId &&
          n.entityType === 'GpsProviderOutage' &&
          n.entityId === outageId &&
          (n.payload as Record<string, unknown> | null)?.eventKind === 'GPS_OUTAGE_RESOLVED',
      ),
    ).toBe(true);

    // Additional TripRequests cancel/reject & Trip IN_PROGRESS/CANCELLED lifecycle notification checks
    const reqToReject = await request(app!.getHttpServer())
      .post('/api/v1/trip-requests')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        pickup: { latitude: 30.0444, longitude: 31.2357 },
        pickupAddress: 'الدقي، الجيزة',
        destination: { latitude: 30.0875, longitude: 31.3249 },
        destinationAddress: 'مصر الجديدة، القاهرة',
        bookingType: 'SEAT',
        seatCount: 1,
        scheduledAt: new Date(Date.now() + 14 * 3_600_000).toISOString(),
      });
    expect(reqToReject.status).toBe(201);
    const adminRejectRes = await request(app!.getHttpServer())
      .post(`/api/v1/admin/trip-requests/${reqToReject.body.id}/reject`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ reason: 'خارج النطاق' });
    expect(adminRejectRes.status).toBe(200);
    expect(
      prismaMock._state.notifications.some(
        (n) =>
          n.userId === customer.userId &&
          n.entityId === reqToReject.body.id &&
          n.type === NotificationType.BOOKING_REJECTED,
      ),
    ).toBe(true);

    const reqToCancel = await request(app!.getHttpServer())
      .post('/api/v1/trip-requests')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        pickup: { latitude: 30.0444, longitude: 31.2357 },
        pickupAddress: 'المهندسين، الجيزة',
        destination: { latitude: 30.0875, longitude: 31.3249 },
        destinationAddress: 'المعادي، القاهرة',
        bookingType: 'SEAT',
        seatCount: 1,
        scheduledAt: new Date(Date.now() + 18 * 3_600_000).toISOString(),
      });
    expect(reqToCancel.status).toBe(201);
    const cancelTripReqRes = await request(app!.getHttpServer())
      .post(`/api/v1/trip-requests/${reqToCancel.body.id}/cancel`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({});
    expect(cancelTripReqRes.status).toBe(200);
    expect(
      prismaMock._state.notifications.some(
        (n) =>
          n.userId === customer.userId &&
          n.entityId === reqToCancel.body.id &&
          n.type === NotificationType.BOOKING_CANCELLED,
      ),
    ).toBe(true);

    // 5. Notifications REST endpoints + strict own userId enforcement (allowAdmin: false on markRead!)
    const myNotifsRes = await request(app!.getHttpServer())
      .get('/api/v1/notifications/me?unreadOnly=true')
      .set('Authorization', `Bearer ${customer.token}`);
    expect(myNotifsRes.status).toBe(200);
    expect(myNotifsRes.body.unreadCount).toBeGreaterThanOrEqual(3);

    const firstCustNotifId = myNotifsRes.body.items[0].id as string;

    // Other customer cannot mark read -> 403
    const otherMarkRead = await request(app!.getHttpServer())
      .patch(`/api/v1/notifications/${firstCustNotifId}/read`)
      .set('Authorization', `Bearer ${otherCustomer.token}`)
      .send({});
    expect(otherMarkRead.status).toBe(403);

    // Even Admin cannot mark another user's personal notification read -> 403!
    const adminMarkOtherRead = await request(app!.getHttpServer())
      .patch(`/api/v1/notifications/${firstCustNotifId}/read`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({});
    expect(adminMarkOtherRead.status).toBe(403);

    // Owner marks read -> 200
    const ownMarkRead = await request(app!.getHttpServer())
      .patch(`/api/v1/notifications/${firstCustNotifId}/read`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({});
    expect(ownMarkRead.status).toBe(200);
    expect(ownMarkRead.body.readAt).toBeTruthy();

    // Mark all read -> 200 unreadCount = 0
    const markAllRes = await request(app!.getHttpServer())
      .post('/api/v1/notifications/read-all')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({});
    expect(markAllRes.status).toBe(200);
    expect(markAllRes.body.unreadCount).toBe(0);

    // Admin notifications listing works for Admin, 403 for Customer
    const adminNotifsRes = await request(app!.getHttpServer())
      .get('/api/v1/admin/notifications')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(adminNotifsRes.status).toBe(200);
    expect(adminNotifsRes.body.total).toBeGreaterThanOrEqual(4);
    expect(JSON.stringify(adminNotifsRes.body)).not.toContain('passwordHash');

    const custAdminNotifsDenied = await request(app!.getHttpServer())
      .get('/api/v1/admin/notifications')
      .set('Authorization', `Bearer ${customer.token}`);
    expect(custAdminNotifsDenied.status).toBe(403);

    // Keep bookingId referenced cleanly for cancel notification check
    const cancelRes = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${bookingId}/cancel`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ reason: 'تغيير الموعد' });
    expect(cancelRes.status).toBe(200);
    expect(
      prismaMock._state.notifications.some(
        (n) =>
          n.userId === customer.userId &&
          n.entityId === bookingId &&
          n.type === NotificationType.BOOKING_CANCELLED,
      ),
    ).toBe(true);
  });

  it('confirmOnlinePayment fails fast (409, 0 confirmIntent calls) on CANCELLED, EXPIRED, already-PAID, and hold-expired bookings, and returns 409 PAYMENT_RECONCILIATION_REQUIRED if booking cancels/expires during confirmIntent', async () => {
    registry.setActiveProviderKey('sandbox_gw');

    const customer = await seedUserAndLogin({
      phone: '01010007001',
      email: 'cust.confirm.guard@pay.test',
      fullName: 'عميل تأكيد الدفع',
      primaryRole: 'CUSTOMER',
    });
    const admin = await seedUserAndLogin({
      phone: '01010007002',
      email: 'admin.confirm.guard@pay.test',
      fullName: 'مشرف تأكيد الدفع',
      primaryRole: 'ADMIN',
    });

    // 1. CANCELLED booking -> 409 BOOKING_NOT_PAYABLE, 0 confirmIntent calls
    const { bookingId: cancelledBookingId } = seedFixedTripAndBooking({
      customerId: customer.userId,
      driverId: null,
      vehicleId: null,
      paymentMethod: 'ONLINE',
      totalAmount: '150.00',
    });
    const cancelledInit = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${cancelledBookingId}/payments`)
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'confirm-guard-cancel-1')
      .send({ method: 'ONLINE', preferredMethod: 'wallet', walletPhone: '01012345678' });
    expect(cancelledInit.status).toBe(201);

    const cancelRes = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${cancelledBookingId}/cancel`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ reason: 'إلغاء قبل التأكيد' });
    expect(cancelRes.status).toBe(200);

    sandboxAdapter.spies.confirmIntent.mockClear();
    const confirmCancelledRes = await request(app!.getHttpServer())
      .post(`/api/v1/payments/${cancelledInit.body.paymentId}/confirm`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({});
    expect(confirmCancelledRes.status).toBe(409);
    expect(confirmCancelledRes.body.errorCode).toBe('BOOKING_NOT_PAYABLE');
    expect(sandboxAdapter.spies.confirmIntent).toHaveBeenCalledTimes(0);

    // 2. Hold-expired PENDING booking -> 409 BOOKING_HOLD_EXPIRED, 0 confirmIntent calls
    const { bookingId: holdExpiredBookingId } = seedFixedTripAndBooking({
      customerId: customer.userId,
      driverId: null,
      vehicleId: null,
      paymentMethod: 'ONLINE',
      totalAmount: '150.00',
      holdExpiresAt: new Date(Date.now() + 600_000),
    });
    const holdExpiredInit = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${holdExpiredBookingId}/payments`)
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'confirm-guard-hold-1')
      .send({ method: 'ONLINE', preferredMethod: 'wallet', walletPhone: '01012345678' });
    expect(holdExpiredInit.status).toBe(201);

    const holdBookingRow = prismaMock._state.bookings.find((b) => b.id === holdExpiredBookingId)!;
    holdBookingRow.holdExpiresAt = new Date(Date.now() - 10_000);

    sandboxAdapter.spies.confirmIntent.mockClear();
    const confirmHoldExpiredRes = await request(app!.getHttpServer())
      .post(`/api/v1/payments/${holdExpiredInit.body.paymentId}/confirm`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({});
    expect(confirmHoldExpiredRes.status).toBe(409);
    expect(confirmHoldExpiredRes.body.errorCode).toBe('BOOKING_HOLD_EXPIRED');
    expect(sandboxAdapter.spies.confirmIntent).toHaveBeenCalledTimes(0);

    // 3. EXPIRED booking status -> 409 BOOKING_NOT_PAYABLE, 0 confirmIntent calls
    holdBookingRow.status = 'EXPIRED';
    const confirmExpiredStatusRes = await request(app!.getHttpServer())
      .post(`/api/v1/payments/${holdExpiredInit.body.paymentId}/confirm`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({});
    expect(confirmExpiredStatusRes.status).toBe(409);
    expect(confirmExpiredStatusRes.body.errorCode).toBe('BOOKING_NOT_PAYABLE');
    expect(sandboxAdapter.spies.confirmIntent).toHaveBeenCalledTimes(0);

    // 4. Already-PAID booking -> 409 PAYMENT_ALREADY_SETTLED, 0 confirmIntent calls
    const { bookingId: alreadyPaidBookingId } = seedFixedTripAndBooking({
      customerId: customer.userId,
      driverId: null,
      vehicleId: null,
      paymentMethod: 'ONLINE',
      totalAmount: '150.00',
    });
    const alreadyPaidInit = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${alreadyPaidBookingId}/payments`)
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'confirm-guard-paid-1')
      .send({ method: 'ONLINE', preferredMethod: 'wallet', walletPhone: '01012345678' });
    expect(alreadyPaidInit.status).toBe(201);
    prismaMock._state.bookings.find((b) => b.id === alreadyPaidBookingId)!.paymentStatus = 'PAID';

    const confirmAlreadyPaidRes = await request(app!.getHttpServer())
      .post(`/api/v1/payments/${alreadyPaidInit.body.paymentId}/confirm`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({});
    expect(confirmAlreadyPaidRes.status).toBe(409);
    expect(confirmAlreadyPaidRes.body.errorCode).toBe('PAYMENT_ALREADY_SETTLED');
    expect(sandboxAdapter.spies.confirmIntent).toHaveBeenCalledTimes(0);

    // 5. Booking cancels DURING confirmIntent -> 409 PAYMENT_RECONCILIATION_REQUIRED + AuditLog + tx + admin alert
    const { bookingId: raceCancelBookingId } = seedFixedTripAndBooking({
      customerId: customer.userId,
      driverId: null,
      vehicleId: null,
      paymentMethod: 'ONLINE',
      totalAmount: '200.00',
    });
    const raceCancelInit = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${raceCancelBookingId}/payments`)
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'confirm-race-cancel-1')
      .send({ method: 'ONLINE', preferredMethod: 'wallet', walletPhone: '01012345678' });
    expect(raceCancelInit.status).toBe(201);
    const raceCancelPaymentId = raceCancelInit.body.paymentId as string;

    const origConfirmImpl = sandboxAdapter.spies.confirmIntent.getMockImplementation()!;
    sandboxAdapter.spies.confirmIntent.mockImplementationOnce(async (args) => {
      prismaMock._state.bookings.find((b) => b.id === raceCancelBookingId)!.status = 'CANCELLED';
      return origConfirmImpl(args);
    });

    const raceCancelConfirmRes = await request(app!.getHttpServer())
      .post(`/api/v1/payments/${raceCancelPaymentId}/confirm`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({});
    expect(raceCancelConfirmRes.status).toBe(409);
    expect(raceCancelConfirmRes.body.errorCode).toBe('PAYMENT_RECONCILIATION_REQUIRED');
    expect(sandboxAdapter.spies.confirmIntent).toHaveBeenCalledTimes(1);
    expect(
      prismaMock._state.paymentTransactions.some(
        (t) => t.paymentId === raceCancelPaymentId && t.eventType === 'LATE_PAYMENT_NEEDS_RECONCILIATION',
      ),
    ).toBe(true);
    expect(
      prismaMock._state.auditLogs.some(
        (a) => a.entityId === raceCancelPaymentId && a.action === 'LATE_PAYMENT_NEEDS_RECONCILIATION',
      ),
    ).toBe(true);
    expect(
      prismaMock._state.notifications.some(
        (n) =>
          n.userId === admin.userId &&
          n.entityId === raceCancelPaymentId &&
          (n.payload as Record<string, unknown> | null)?.eventKind ===
            'LATE_PAYMENT_NEEDS_RECONCILIATION',
      ),
    ).toBe(true);
    expect(prismaMock._state.payments.find((p) => p.id === raceCancelPaymentId)?.status).toBe(
      'PENDING',
    );
    expect(prismaMock._state.bookings.find((b) => b.id === raceCancelBookingId)?.status).toBe(
      'CANCELLED',
    );

    // 6. Booking expires DURING confirmIntent -> 409 PAYMENT_RECONCILIATION_REQUIRED
    const { bookingId: raceExpireBookingId } = seedFixedTripAndBooking({
      customerId: customer.userId,
      driverId: null,
      vehicleId: null,
      paymentMethod: 'ONLINE',
      totalAmount: '200.00',
    });
    const raceExpireInit = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${raceExpireBookingId}/payments`)
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'confirm-race-expire-1')
      .send({ method: 'ONLINE', preferredMethod: 'wallet', walletPhone: '01012345678' });
    expect(raceExpireInit.status).toBe(201);
    const raceExpirePaymentId = raceExpireInit.body.paymentId as string;

    sandboxAdapter.spies.confirmIntent.mockImplementationOnce(async (args) => {
      prismaMock._state.bookings.find((b) => b.id === raceExpireBookingId)!.status = 'EXPIRED';
      return origConfirmImpl(args);
    });

    const raceExpireConfirmRes = await request(app!.getHttpServer())
      .post(`/api/v1/payments/${raceExpirePaymentId}/confirm`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({});
    expect(raceExpireConfirmRes.status).toBe(409);
    expect(raceExpireConfirmRes.body.errorCode).toBe('PAYMENT_RECONCILIATION_REQUIRED');
    expect(
      prismaMock._state.auditLogs.some(
        (a) => a.entityId === raceExpirePaymentId && a.action === 'LATE_PAYMENT_NEEDS_RECONCILIATION',
      ),
    ).toBe(true);
  });

  it('routes late PAYMENT_SUCCEEDED webhooks after FAILED payment or already-settled booking to LATE_PAYMENT_NEEDS_RECONCILIATION without InvalidStateTransitionError or double-marking PAID', async () => {
    registry.setActiveProviderKey('sandbox_gw');

    const customer = await seedUserAndLogin({
      phone: '01010008001',
      email: 'cust.reconcile@pay.test',
      fullName: 'عميل التسوية',
      primaryRole: 'CUSTOMER',
    });
    const admin = await seedUserAndLogin({
      phone: '01010008002',
      email: 'admin.reconcile@pay.test',
      fullName: 'مشرف التسوية',
      primaryRole: 'ADMIN',
    });

    // (a) Late PAYMENT_SUCCEEDED webhook after payment.status === 'FAILED'
    const { bookingId: failedBookingId, bookingCode: failedBookingCode } = seedFixedTripAndBooking({
      customerId: customer.userId,
      driverId: null,
      vehicleId: null,
      paymentMethod: 'ONLINE',
      totalAmount: '300.00',
    });
    const failedInit = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${failedBookingId}/payments`)
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'reconcile-fail-init-1')
      .send({ method: 'ONLINE', preferredMethod: 'hosted' });
    expect(failedInit.status).toBe(201);
    const failedPaymentId = failedInit.body.paymentId as string;

    const failWebhook = signWebhookPayload({
      deliveryId: 'reconcile-fail-deliv-1',
      eventType: 'PAYMENT_FAILED',
      timestamp: new Date().toISOString(),
      merchantOrderId: `SFP-${failedBookingCode}-1`,
      providerTransactionId: 'GW-TX-REC-FAIL-1',
      amount: '300.00',
      currency: 'EGP',
      rawStatus: 'DECLINED',
    });
    const failRes = await request(app!.getHttpServer())
      .post('/api/v1/webhooks/payments/sandbox_gw')
      .set('Content-Type', 'application/json')
      .set('x-payment-signature', failWebhook.sig)
      .send(failWebhook.rawText);
    expect(failRes.status).toBe(200);
    expect(prismaMock._state.payments.find((p) => p.id === failedPaymentId)?.status).toBe('FAILED');

    const lateSuccessAfterFail = signWebhookPayload({
      deliveryId: 'reconcile-late-success-after-fail-1',
      eventType: 'PAYMENT_SUCCEEDED',
      timestamp: new Date().toISOString(),
      merchantOrderId: `SFP-${failedBookingCode}-1`,
      providerTransactionId: 'GW-TX-REC-LATE-1',
      amount: '300.00',
      currency: 'EGP',
    });
    const lateAfterFailRes = await request(app!.getHttpServer())
      .post('/api/v1/webhooks/payments/sandbox_gw')
      .set('Content-Type', 'application/json')
      .set('x-payment-signature', lateSuccessAfterFail.sig)
      .send(lateSuccessAfterFail.rawText);
    expect(lateAfterFailRes.status).toBe(200);
    expect(lateAfterFailRes.body.status).toBe('reconciliation_required');
    expect(prismaMock._state.payments.find((p) => p.id === failedPaymentId)?.status).toBe('FAILED');
    expect(prismaMock._state.bookings.find((b) => b.id === failedBookingId)?.status).toBe('PENDING');
    expect(prismaMock._state.bookings.find((b) => b.id === failedBookingId)?.paymentStatus).toBe(
      'FAILED',
    );
    expect(
      prismaMock._state.paymentTransactions.some(
        (t) =>
          t.paymentId === failedPaymentId &&
          t.eventType === 'LATE_PAYMENT_NEEDS_RECONCILIATION' &&
          t.providerTransactionId === 'GW-TX-REC-LATE-1',
      ),
    ).toBe(true);
    expect(
      prismaMock._state.auditLogs.some(
        (a) => a.entityId === failedPaymentId && a.action === 'LATE_PAYMENT_NEEDS_RECONCILIATION',
      ),
    ).toBe(true);
    expect(
      prismaMock._state.notifications.some(
        (n) =>
          n.userId === admin.userId &&
          n.entityId === failedPaymentId &&
          (n.payload as Record<string, unknown> | null)?.eventKind ===
            'LATE_PAYMENT_NEEDS_RECONCILIATION',
      ),
    ).toBe(true);
    expect(
      prismaMock._state.notifications.some(
        (n) =>
          n.userId === customer.userId &&
          n.entityId === failedPaymentId &&
          n.type === NotificationType.PAYMENT_SUCCEEDED,
      ),
    ).toBe(false);

    // (b) Two PENDING attempts on same booking: attempt1 PAID, then attempt2 PAYMENT_SUCCEEDED -> reconciliation_required
    const { bookingId: multiBookingId, bookingCode: multiBookingCode } = seedFixedTripAndBooking({
      customerId: customer.userId,
      driverId: null,
      vehicleId: null,
      paymentMethod: 'ONLINE',
      totalAmount: '250.00',
    });
    const att1Init = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${multiBookingId}/payments`)
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'multi-attempt-1')
      .send({ method: 'ONLINE', preferredMethod: 'hosted' });
    expect(att1Init.status).toBe(201);
    const att1Id = att1Init.body.paymentId as string;

    const att2Init = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${multiBookingId}/payments`)
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'multi-attempt-2')
      .send({ method: 'ONLINE', preferredMethod: 'hosted' });
    expect(att2Init.status).toBe(201);
    const att2Id = att2Init.body.paymentId as string;

    const att1Success = signWebhookPayload({
      deliveryId: 'multi-att1-deliv-1',
      eventType: 'PAYMENT_SUCCEEDED',
      timestamp: new Date().toISOString(),
      merchantOrderId: `SFP-${multiBookingCode}-1`,
      providerTransactionId: 'GW-TX-MULTI-1',
      amount: '250.00',
      currency: 'EGP',
    });
    const att1Res = await request(app!.getHttpServer())
      .post('/api/v1/webhooks/payments/sandbox_gw')
      .set('Content-Type', 'application/json')
      .set('x-payment-signature', att1Success.sig)
      .send(att1Success.rawText);
    expect(att1Res.status).toBe(200);
    expect(att1Res.body.status).toBe('processed');
    expect(prismaMock._state.payments.find((p) => p.id === att1Id)?.status).toBe('PAID');
    expect(prismaMock._state.bookings.find((b) => b.id === multiBookingId)?.paymentStatus).toBe(
      'PAID',
    );

    const custSuccessCountBeforeAtt2 = prismaMock._state.notifications.filter(
      (n) =>
        n.userId === customer.userId &&
        n.type === NotificationType.PAYMENT_SUCCEEDED &&
        (n.payload as Record<string, unknown> | null)?.bookingId === multiBookingId,
    ).length;
    expect(custSuccessCountBeforeAtt2).toBe(1);

    const att2Success = signWebhookPayload({
      deliveryId: 'multi-att2-deliv-1',
      eventType: 'PAYMENT_SUCCEEDED',
      timestamp: new Date().toISOString(),
      merchantOrderId: `SFP-${multiBookingCode}-2`,
      providerTransactionId: 'GW-TX-MULTI-2',
      amount: '250.00',
      currency: 'EGP',
    });
    const att2Res = await request(app!.getHttpServer())
      .post('/api/v1/webhooks/payments/sandbox_gw')
      .set('Content-Type', 'application/json')
      .set('x-payment-signature', att2Success.sig)
      .send(att2Success.rawText);
    expect(att2Res.status).toBe(200);
    expect(att2Res.body.status).toBe('reconciliation_required');
    expect(prismaMock._state.payments.find((p) => p.id === att2Id)?.status).toBe('PENDING');
    expect(
      prismaMock._state.notifications.filter(
        (n) =>
          n.userId === customer.userId &&
          n.type === NotificationType.PAYMENT_SUCCEEDED &&
          (n.payload as Record<string, unknown> | null)?.bookingId === multiBookingId,
      ).length,
    ).toBe(1);
    expect(
      prismaMock._state.auditLogs.some(
        (a) => a.entityId === att2Id && a.action === 'LATE_PAYMENT_NEEDS_RECONCILIATION',
      ),
    ).toBe(true);
    expect(
      prismaMock._state.notifications.some(
        (n) =>
          n.userId === admin.userId &&
          n.entityId === att2Id &&
          (n.payload as Record<string, unknown> | null)?.eventKind ===
            'LATE_PAYMENT_NEEDS_RECONCILIATION',
      ),
    ).toBe(true);
  });

  it('maps PaymentDomainError from provider.refundPayment cleanly (503/502/422) and normalizes empty/whitespace providerTransactionId and providerReference to null', async () => {
    registry.setActiveProviderKey('sandbox_gw');

    const customer = await seedUserAndLogin({
      phone: '01010009001',
      email: 'cust.minor@pay.test',
      fullName: 'عميل تنظيفات',
      primaryRole: 'CUSTOMER',
    });
    const admin = await seedUserAndLogin({
      phone: '01010009002',
      email: 'admin.minor@pay.test',
      fullName: 'مشرف تنظيفات',
      primaryRole: 'ADMIN',
    });

    // 1. refundPayment error mapping (503 / 502 / 422)
    const { bookingId: refBookingId, bookingCode: refBookingCode } = seedFixedTripAndBooking({
      customerId: customer.userId,
      driverId: null,
      vehicleId: null,
      paymentMethod: 'ONLINE',
      totalAmount: '200.00',
    });
    const refInit = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${refBookingId}/payments`)
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'refund-err-init-1')
      .send({ method: 'ONLINE', preferredMethod: 'hosted' });
    expect(refInit.status).toBe(201);
    const refPaymentId = refInit.body.paymentId as string;

    const refSuccess = signWebhookPayload({
      deliveryId: 'refund-err-deliv-1',
      eventType: 'PAYMENT_SUCCEEDED',
      timestamp: new Date().toISOString(),
      merchantOrderId: `SFP-${refBookingCode}-1`,
      providerTransactionId: 'GW-TX-REFERR-1',
      amount: '200.00',
      currency: 'EGP',
    });
    const refSettleRes = await request(app!.getHttpServer())
      .post('/api/v1/webhooks/payments/sandbox_gw')
      .set('Content-Type', 'application/json')
      .set('x-payment-signature', refSuccess.sig)
      .send(refSuccess.rawText);
    expect(refSettleRes.status).toBe(200);

    for (const errCase of [
      { code: 'PAYMENT_PROVIDER_UNAVAILABLE' as const, httpStatus: 503 },
      { code: 'PAYMENT_AUTH_FAILED' as const, httpStatus: 502 },
      { code: 'PAYMENT_DECLINED' as const, httpStatus: 422 },
    ]) {
      sandboxAdapter.spies.refundPayment.mockRejectedValueOnce(
        new PaymentDomainError(errCase.code, errCase.httpStatus, `Gateway error: ${errCase.code}`),
      );
      const res = await request(app!.getHttpServer())
        .post(`/api/v1/admin/payments/${refPaymentId}/refund`)
        .set('Authorization', `Bearer ${admin.token}`)
        .send({ amount: '50.00', reason: 'فشل الاسترداد لدى المزود' });
      expect(res.status).toBe(errCase.httpStatus);
      expect(res.body.errorCode).toBe(errCase.code);
      expect(prismaMock._state.refunds).toHaveLength(0);
      expect(prismaMock._state.payments.find((p) => p.id === refPaymentId)?.status).toBe('PAID');
    }

    sandboxAdapter.spies.refundPayment.mockRejectedValueOnce(new Error('ECONNRESET socket hangup'));
    const unexpectedErrRefundRes = await request(app!.getHttpServer())
      .post(`/api/v1/admin/payments/${refPaymentId}/refund`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ amount: '50.00', reason: 'فشل شبكة أثناء الاسترداد' });
    expect(unexpectedErrRefundRes.status).toBe(503);
    expect(unexpectedErrRefundRes.body.errorCode).toBe('PAYMENT_PROVIDER_UNAVAILABLE');
    expect(prismaMock._state.refunds).toHaveLength(0);

    // 2. Empty/whitespace providerTransactionId & providerReference normalized to null
    const configuredShell = new ConfiguredOnlinePaymentProvider(verifier, {
      get: (key: string) =>
        key === 'onlinePaymentProvider'
          ? 'generic_gateway'
          : key === 'paymentWebhookSecret'
            ? webhookSecret
            : undefined,
    } as never);
    const blankShellPayload = signWebhookPayload({
      deliveryId: 'shell-blank-1',
      eventType: 'PAYMENT_SUCCEEDED',
      timestamp: new Date().toISOString(),
      merchantOrderId: 'SFP-BLANK-1',
      providerTransactionId: '   ',
      providerReference: '',
      amount: '100.00',
      currency: 'EGP',
    });
    const parsedBlankShell = await configuredShell.verifyAndParseWebhook({
      headers: { 'x-payment-signature': blankShellPayload.sig },
      rawBody: blankShellPayload.raw,
    });
    expect(parsedBlankShell.providerTransactionId).toBeNull();
    expect(parsedBlankShell.providerReference).toBeNull();

    // Two distinct bookings receiving webhooks with empty/whitespace providerTransactionId must NOT collide on unique index
    const { bookingId: bkA, bookingCode: codeA } = seedFixedTripAndBooking({
      customerId: customer.userId,
      driverId: null,
      vehicleId: null,
      paymentMethod: 'ONLINE',
      totalAmount: '120.00',
    });
    const { bookingId: bkB, bookingCode: codeB } = seedFixedTripAndBooking({
      customerId: customer.userId,
      driverId: null,
      vehicleId: null,
      paymentMethod: 'ONLINE',
      totalAmount: '120.00',
    });
    const initA = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${bkA}/payments`)
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'blank-tx-a')
      .send({ method: 'ONLINE', preferredMethod: 'hosted' });
    const initB = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${bkB}/payments`)
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'blank-tx-b')
      .send({ method: 'ONLINE', preferredMethod: 'hosted' });
    expect(initA.status).toBe(201);
    expect(initB.status).toBe(201);

    const hookA = signWebhookPayload({
      deliveryId: 'blank-deliv-a',
      eventType: 'PAYMENT_SUCCEEDED',
      timestamp: new Date().toISOString(),
      merchantOrderId: `SFP-${codeA}-1`,
      providerTransactionId: '',
      providerReference: '   ',
      amount: '120.00',
      currency: 'EGP',
    });
    const hookB = signWebhookPayload({
      deliveryId: 'blank-deliv-b',
      eventType: 'PAYMENT_SUCCEEDED',
      timestamp: new Date().toISOString(),
      merchantOrderId: `SFP-${codeB}-1`,
      providerTransactionId: '   ',
      providerReference: '',
      amount: '120.00',
      currency: 'EGP',
    });

    const hookARes = await request(app!.getHttpServer())
      .post('/api/v1/webhooks/payments/sandbox_gw')
      .set('Content-Type', 'application/json')
      .set('x-payment-signature', hookA.sig)
      .send(hookA.rawText);
    const hookBRes = await request(app!.getHttpServer())
      .post('/api/v1/webhooks/payments/sandbox_gw')
      .set('Content-Type', 'application/json')
      .set('x-payment-signature', hookB.sig)
      .send(hookB.rawText);

    expect(hookARes.status).toBe(200);
    expect(hookARes.body.status).toBe('processed');
    expect(hookBRes.status).toBe(200);
    expect(hookBRes.body.status).toBe('processed');
    expect(
      prismaMock._state.paymentTransactions.find((t) => t.deliveryId === 'blank-deliv-a')
        ?.providerTransactionId,
    ).toBeNull();
    expect(
      prismaMock._state.paymentTransactions.find((t) => t.deliveryId === 'blank-deliv-b')
        ?.providerTransactionId,
    ).toBeNull();
  });

  it('awaits post-commit notifications deterministically before returning across BookingsService, TripsService, and TripRequestsService while keeping failures non-fatal', async () => {
    const customer = await seedUserAndLogin({
      phone: '01010010001',
      email: 'cust.await.notif@pay.test',
      fullName: 'عميل الإشعارات المتزامنة',
      primaryRole: 'CUSTOMER',
    });
    const admin = await seedUserAndLogin({
      phone: '01010010003',
      email: 'admin.await.notif@pay.test',
      fullName: 'مشرف الإشعارات المتزامنة',
      primaryRole: 'ADMIN',
    });
    const driver = await seedDriverWithVehicle({
      phone: '01010010002',
      email: 'drv.await.notif@pay.test',
      fullName: 'سائق الإشعارات المتزامنة',
    });

    const routeId = randomUUID();
    const tripId = randomUUID();
    const now = new Date();
    const departure = new Date(now.getTime() + 5 * 3_600_000);
    prismaMock._state.routes.push({
      id: routeId,
      code: `RT-AWAIT-${routeId.slice(0, 4)}`,
      nameAr: 'القاهرة - المنصورة',
      nameEn: 'Cairo - Mansoura',
      originNameAr: 'القاهرة',
      originLat: 30.0444,
      originLng: 31.2357,
      destinationNameAr: 'المنصورة',
      destinationLat: 31.0409,
      destinationLng: 31.3785,
      seatPrice: new Prisma.Decimal('100.00'),
      fullVehiclePrice: new Prisma.Decimal('1200.00'),
      defaultSeatCapacity: 14,
      scheduleDays: [0, 1, 2, 3, 4, 5, 6],
      departureTimes: ['10:00'],
      estimatedDurationMinutes: 150,
      isActive: true,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    });
    prismaMock._state.trips.push({
      id: tripId,
      tripKind: TripKind.FIXED_ROUTE,
      status: TripStatus.DRIVER_ASSIGNED,
      routeId,
      vehicleId: driver.vehicleId,
      driverId: driver.driverId,
      originNameAr: 'القاهرة',
      originLat: 30.0444,
      originLng: 31.2357,
      originPoint: { lng: 31.2357, lat: 30.0444 },
      destinationNameAr: 'المنصورة',
      destinationLat: 31.0409,
      destinationLng: 31.3785,
      destinationPoint: { lng: 31.3785, lat: 31.0409 },
      scheduledDepartureAt: departure,
      scheduledArrivalAt: new Date(departure.getTime() + 2.5 * 3_600_000),
      actualDepartureAt: null,
      actualArrivalAt: null,
      totalSeatCapacity: 14,
      bookedSeatsCount: 0,
      seatPrice: new Prisma.Decimal('100.00'),
      fullVehiclePrice: new Prisma.Decimal('1200.00'),
      allowSeatBooking: true,
      allowFullVehicleBooking: true,
      cancellationReason: null,
      createdAt: now,
      updatedAt: now,
    });

    // Inject async delay into notification persistence so fire-and-forget `void` calls cannot finish before HTTP returns
    const origNotifCreate = prismaMock.notification.create;
    prismaMock.notification.create = vi.fn(async (args) => {
      await new Promise((resolve) => setTimeout(resolve, 25));
      return origNotifCreate(args);
    });

    // 1. BookingsService.createBooking
    const createBkRes = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'await-bk-create-1')
      .send({ tripId, bookingType: 'SEAT', seatCount: 1, paymentMethod: 'CASH' });
    expect(createBkRes.status).toBe(201);
    const createdBkId = createBkRes.body.id as string;
    expect(
      prismaMock._state.notifications.some(
        (n) =>
          n.userId === customer.userId &&
          n.entityId === createdBkId &&
          n.type === NotificationType.BOOKING_CONFIRMED &&
          n.deliveryStatus === 'SENT',
      ),
    ).toBe(true);

    // 2. TripsService.transitionDriverTripStatus
    await tripsService.transitionDriverTripStatus(
      {
        id: driver.userId,
        email: 'drv.await.notif@pay.test',
        phone: '+201010010002',
        fullName: 'سائق الإشعارات المتزامنة',
        primaryRole: 'DRIVER',
        status: 'ACTIVE',
        preferredLocale: 'ar',
        driverId: driver.driverId,
        roleKeys: ['DRIVER'],
        permissions: [...DEFAULT_ROLE_PERMISSIONS.DRIVER],
      },
      tripId,
      { status: 'READY' },
      { userId: driver.userId, actorRole: 'DRIVER' },
    );
    expect(
      prismaMock._state.notifications.some(
        (n) =>
          n.userId === customer.userId &&
          n.entityId === tripId &&
          n.type === NotificationType.TRIP_APPROACHING &&
          n.deliveryStatus === 'SENT',
      ),
    ).toBe(true);

    // 3. BookingsService.cancelBooking
    const cancelBkRes = await request(app!.getHttpServer())
      .post(`/api/v1/bookings/${createdBkId}/cancel`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ reason: 'تأكيد انتظار الإشعار' });
    expect(cancelBkRes.status).toBe(200);
    expect(
      prismaMock._state.notifications.some(
        (n) =>
          n.userId === customer.userId &&
          n.entityId === createdBkId &&
          n.type === NotificationType.BOOKING_CANCELLED &&
          n.deliveryStatus === 'SENT',
      ),
    ).toBe(true);

    // 4. TripRequestsService create + driver accept
    const trCreateRes = await request(app!.getHttpServer())
      .post('/api/v1/trip-requests')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        pickup: { latitude: 30.0444, longitude: 31.2357 },
        pickupAddress: 'الزمالك، القاهرة',
        destination: { latitude: 30.0875, longitude: 31.3249 },
        destinationAddress: 'مصر الجديدة، القاهرة',
        bookingType: 'SEAT',
        seatCount: 1,
        scheduledAt: new Date(Date.now() + 8 * 3_600_000).toISOString(),
      });
    expect(trCreateRes.status).toBe(201);
    const trId = trCreateRes.body.id as string;
    expect(
      prismaMock._state.notifications.some(
        (n) =>
          n.userId === customer.userId &&
          n.entityId === trId &&
          n.type === NotificationType.BOOKING_REQUESTED &&
          n.deliveryStatus === 'SENT',
      ),
    ).toBe(true);

    const trAcceptRes = await request(app!.getHttpServer())
      .post(`/api/v1/driver/trip-requests/${trId}/accept`)
      .set('Authorization', `Bearer ${driver.token}`)
      .send({});
    expect(trAcceptRes.status).toBe(200);
    expect(
      prismaMock._state.notifications.some(
        (n) =>
          n.userId === customer.userId &&
          n.entityId === trId &&
          n.type === NotificationType.DRIVER_ACCEPTED &&
          n.deliveryStatus === 'SENT',
      ),
    ).toBe(true);

    // 5. TripsService.transitionAdminTripStatus cancel cascades awaited BOOKING_CANCELLED notification
    const cascadeBkRes = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'await-bk-create-cascade')
      .send({ tripId, bookingType: 'SEAT', seatCount: 1, paymentMethod: 'CASH' });
    expect(cascadeBkRes.status).toBe(201);
    const cascadeBkId = cascadeBkRes.body.id as string;

    await tripsService.transitionAdminTripStatus(
      tripId,
      { status: 'CANCELLED', reason: 'إلغاء إداري' },
      { userId: admin.userId, actorRole: 'ADMIN' },
    );
    expect(
      prismaMock._state.notifications.some(
        (n) =>
          n.userId === customer.userId &&
          n.entityId === cascadeBkId &&
          n.type === NotificationType.BOOKING_CANCELLED &&
          n.deliveryStatus === 'SENT',
      ),
    ).toBe(true);

    // 6. TripRequestsService cancel & reject await notifications deterministically
    const trCancelCreate = await request(app!.getHttpServer())
      .post('/api/v1/trip-requests')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        pickup: { latitude: 30.0444, longitude: 31.2357 },
        pickupAddress: 'الزمالك، القاهرة',
        destination: { latitude: 30.0875, longitude: 31.3249 },
        destinationAddress: 'المعادي، القاهرة',
        bookingType: 'SEAT',
        seatCount: 1,
        scheduledAt: new Date(Date.now() + 9 * 3_600_000).toISOString(),
      });
    expect(trCancelCreate.status).toBe(201);
    const trCancelRes = await request(app!.getHttpServer())
      .post(`/api/v1/trip-requests/${trCancelCreate.body.id}/cancel`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({});
    expect(trCancelRes.status).toBe(200);
    expect(
      prismaMock._state.notifications.some(
        (n) =>
          n.userId === customer.userId &&
          n.entityId === trCancelCreate.body.id &&
          n.type === NotificationType.BOOKING_CANCELLED &&
          n.deliveryStatus === 'SENT',
      ),
    ).toBe(true);

    const trRejectCreate = await request(app!.getHttpServer())
      .post('/api/v1/trip-requests')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        pickup: { latitude: 30.0444, longitude: 31.2357 },
        pickupAddress: 'الزمالك، القاهرة',
        destination: { latitude: 30.0875, longitude: 31.3249 },
        destinationAddress: 'حلوان، القاهرة',
        bookingType: 'SEAT',
        seatCount: 1,
        scheduledAt: new Date(Date.now() + 11 * 3_600_000).toISOString(),
      });
    expect(trRejectCreate.status).toBe(201);
    const trRejectRes = await request(app!.getHttpServer())
      .post(`/api/v1/admin/trip-requests/${trRejectCreate.body.id}/reject`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ reason: 'غير متاح' });
    expect(trRejectRes.status).toBe(200);
    expect(
      prismaMock._state.notifications.some(
        (n) =>
          n.userId === customer.userId &&
          n.entityId === trRejectCreate.body.id &&
          n.type === NotificationType.BOOKING_REJECTED &&
          n.deliveryStatus === 'SENT',
      ),
    ).toBe(true);

    // 7. Notification failure remains isolated even when awaited
    const trip2Id = randomUUID();
    prismaMock._state.trips.push({
      ...prismaMock._state.trips.find((t) => t.id === tripId)!,
      id: trip2Id,
      status: TripStatus.DRIVER_ASSIGNED,
      bookedSeatsCount: 0,
    });
    prismaMock.notification.create = vi
      .fn()
      .mockRejectedValueOnce(new Error('Notification write unavailable'));
    const isolatedBkRes = await request(app!.getHttpServer())
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', 'await-bk-create-isolated-err')
      .send({ tripId: trip2Id, bookingType: 'SEAT', seatCount: 1, paymentMethod: 'CASH' });
    expect(isolatedBkRes.status).toBe(201);
  });
});
