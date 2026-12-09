import type {
  BookingStatus,
  PaymentMethod,
  PaymentStatus,
  Prisma,
  RefundStatus,
} from '@prisma/client';
import {
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  PaymentMethod as SharedPaymentMethod,
} from '@smart-fleet/shared/enums';
import { formatPiastersToDecimal, parseDecimalToPiasters } from '@smart-fleet/shared/utils';
import { z } from 'zod';
import { redactSensitiveData } from '../../common/utils/redact';
import { serializeDecimalMoney } from '../routes/routes.schemas';
import { resolveTripDateFilterRange } from '../trips/trips.schemas';

const CAIRO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function isValidDateOrIsoString(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (CAIRO_DATE_PATTERN.test(trimmed)) {
    const [y, m, d] = trimmed.split('-').map(Number);
    const check = new Date(Date.UTC(y!, m! - 1, d!));
    return (
      check.getUTCFullYear() === y &&
      check.getUTCMonth() === m! - 1 &&
      check.getUTCDate() === d
    );
  }
  const parsed = new Date(trimmed);
  return !Number.isNaN(parsed.getTime());
}

const dateOrIsoQuerySchema = z
  .string()
  .trim()
  .min(1)
  .refine(isValidDateOrIsoString, {
    message: 'صيغة التاريخ غير صالحة (استخدم YYYY-MM-DD أو ISO-8601)',
  });

const booleanQuerySchema = z.preprocess(
  (val) => (val === 'true' ? true : val === 'false' ? false : val),
  z.boolean().optional(),
);

export const bookingIdParamSchema = z.string().uuid('معرف الحجز غير صالح');
export const paymentIdParamSchema = z.string().uuid('معرف عملية الدفع غير صالح');
export const webhookProviderParamSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9_-]{1,40}$/, 'معرف مزود الدفع غير صالح');

export const initiatePaymentBodySchema = z.preprocess(
  (val) => (val === undefined || val === null ? {} : val),
  z
    .object({
      method: z.enum([SharedPaymentMethod.CASH, SharedPaymentMethod.ONLINE]).optional(),
      preferredMethod: z.string().trim().min(1).max(40).optional(),
      walletPhone: z.string().trim().min(1).max(32).optional(),
    })
    .strict(),
);

export type InitiatePaymentBodyInput = z.infer<typeof initiatePaymentBodySchema>;

export const paymentStatusQuerySchema = z.object({
  refresh: booleanQuerySchema.default(false),
});

export type PaymentStatusQuery = z.infer<typeof paymentStatusQuerySchema>;

export const confirmPaymentBodySchema = z.preprocess(
  (val) => (val === undefined || val === null ? {} : val),
  z
    .object({
      providerReference: z.string().trim().min(1).max(128).optional(),
    })
    .strict(),
);

export type ConfirmPaymentBodyInput = z.infer<typeof confirmPaymentBodySchema>;

export const collectCashBodySchema = z
  .object({
    collectedAmount: z.union([z.string(), z.number()]),
    receiptReference: z.string().trim().min(1).max(120).optional(),
    notes: z.string().trim().max(500).optional(),
  })
  .strict();

export type CollectCashBodyInput = z.infer<typeof collectCashBodySchema>;

export const refundPaymentBodySchema = z
  .object({
    amount: z.union([z.string(), z.number()]),
    reason: z.string().trim().min(2, 'سبب الاسترداد مطلوب').max(500),
  })
  .strict();

export type RefundPaymentBodyInput = z.infer<typeof refundPaymentBodySchema>;

export const listAdminPaymentsQuerySchema = z
  .object({
    status: z.enum(PAYMENT_STATUSES).optional(),
    method: z.enum(PAYMENT_METHODS).optional(),
    providerKey: z.string().trim().min(1).max(40).optional(),
    bookingId: z.string().uuid('معرف الحجز غير صالح').optional(),
    search: z.string().trim().max(80).optional(),
    from: dateOrIsoQuerySchema.optional(),
    to: dateOrIsoQuerySchema.optional(),
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .superRefine((query, ctx) => {
    if (query.from && query.to) {
      const range = resolveTripDateFilterRange(query.from, query.to);
      if (range?.gte && range?.lte && range.gte.getTime() > range.lte.getTime()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['from'],
          message: 'تاريخ البداية يجب أن يسبق تاريخ النهاية',
        });
      }
    }
  });

export type ListAdminPaymentsQuery = z.infer<typeof listAdminPaymentsQuerySchema>;

export interface PaymentTransactionDto {
  id: string;
  paymentId: string;
  providerKey: string;
  eventType: string;
  providerTransactionId: string | null;
  deliveryId: string | null;
  status: PaymentStatus;
  rawProviderStatus: string | null;
  amount: string;
  currency: string;
  signatureVerified: boolean;
  eventTimestamp: string | null;
  createdAt: string;
}

export interface RefundDto {
  id: string;
  paymentId: string;
  requestedByUserId: string | null;
  refundReference: string | null;
  amount: string;
  currency: string;
  status: RefundStatus;
  reason: string;
  failureReason: string | null;
  processedAt: string | null;
  createdAt: string;
}

export interface PaymentDto {
  id: string;
  bookingId: string;
  merchantOrderId: string;
  method: PaymentMethod;
  providerKey: string;
  providerReference: string | null;
  status: PaymentStatus;
  amount: string;
  refundedAmount: string;
  currency: string;
  collectedByUserId: string | null;
  collectedAt: string | null;
  receiptReference: string | null;
  expiresAt: string | null;
  paidAt: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminPaymentDetailDto extends PaymentDto {
  booking: {
    id: string;
    bookingCode: string;
    customerId: string;
    tripId: string;
    status: BookingStatus;
    paymentStatus: PaymentStatus;
    totalAmount: string;
    currency: string;
    customer: {
      id: string;
      fullName: string;
      phone: string;
      email: string | null;
    } | null;
  } | null;
  collectedByUser: {
    id: string;
    fullName: string;
    phone: string;
  } | null;
  transactions: PaymentTransactionDto[];
  refunds: RefundDto[];
}

export interface BookingPaymentStatusDto {
  bookingId: string;
  bookingCode: string;
  bookingStatus: BookingStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  totalAmount: string;
  currency: string;
  holdExpiresAt: string | null;
  confirmedAt: string | null;
  latestPayment: PaymentDto | null;
  payments: PaymentDto[];
}

export interface ConfirmPaymentResponseDto {
  payment: PaymentDto;
  bookingStatus: BookingStatus;
  bookingPaymentStatus: PaymentStatus;
}

export interface CashCollectionOutcomeDto {
  payment: PaymentDto;
  bookingId: string;
  bookingCode: string;
  bookingStatus: BookingStatus;
  bookingPaymentStatus: PaymentStatus;
}

export interface RefundPaymentOutcomeDto {
  payment: PaymentDto;
  refund: RefundDto;
  bookingPaymentStatus: PaymentStatus;
}

export interface PaginatedAdminPaymentsResponse {
  items: AdminPaymentDetailDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface WebhookProcessResponseDto {
  status: 'processed' | 'ignored' | 'duplicate_ignored' | 'reconciliation_required';
  paymentId?: string;
  deliveryId?: string;
  merchantOrderId?: string;
}

export interface PaymentRowForDto {
  id: string;
  bookingId: string;
  merchantOrderId: string;
  method: PaymentMethod;
  providerKey: string;
  providerReference: string | null;
  status: PaymentStatus;
  amount: Prisma.Decimal | string | number;
  refundedAmount: Prisma.Decimal | string | number;
  currency: string;
  collectedByUserId: string | null;
  collectedAt: Date | null;
  receiptReference: string | null;
  expiresAt: Date | null;
  paidAt: Date | null;
  metadata: unknown;
  createdAt: Date;
  updatedAt: Date;
  booking?: {
    id: string;
    bookingCode: string;
    customerId: string;
    tripId: string;
    status: BookingStatus;
    paymentStatus: PaymentStatus;
    totalAmount: Prisma.Decimal | string | number;
    currency: string;
    customer?: {
      id: string;
      fullName: string;
      phone: string;
      email: string | null;
    } | null;
  } | null;
  collectedByUser?: {
    id: string;
    fullName: string;
    phone: string;
  } | null;
  transactions?: Array<{
    id: string;
    paymentId: string;
    providerKey: string;
    eventType: string;
    providerTransactionId: string | null;
    deliveryId: string | null;
    status: PaymentStatus;
    rawProviderStatus: string | null;
    amount: Prisma.Decimal | string | number;
    currency: string;
    signatureVerified: boolean;
    eventTimestamp: Date | null;
    createdAt: Date;
  }>;
  refunds?: Array<{
    id: string;
    paymentId: string;
    requestedByUserId: string | null;
    refundReference: string | null;
    amount: Prisma.Decimal | string | number;
    currency: string;
    status: RefundStatus;
    reason: string;
    failureReason: string | null;
    processedAt: Date | null;
    createdAt: Date;
  }>;
}

export function tryParsePiasters(value: Prisma.Decimal | string | number): number | null {
  try {
    const serialized =
      typeof value === 'string' || typeof value === 'number'
        ? value
        : serializeDecimalMoney(value);
    return parseDecimalToPiasters(serialized);
  } catch {
    return null;
  }
}

export function formatAmountStrict(value: Prisma.Decimal | string | number): string {
  const piasters = parseDecimalToPiasters(
    typeof value === 'string' || typeof value === 'number' ? value : serializeDecimalMoney(value),
  );
  return formatPiastersToDecimal(piasters);
}

function toIsoOrNull(d: Date | null | undefined): string | null {
  return d ? d.toISOString() : null;
}

function safeMetadata(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  return redactSensitiveData(value) as Record<string, unknown>;
}

export function toPaymentDto(row: PaymentRowForDto): PaymentDto {
  return {
    id: row.id,
    bookingId: row.bookingId,
    merchantOrderId: row.merchantOrderId,
    method: row.method,
    providerKey: row.providerKey,
    providerReference: row.providerReference ?? null,
    status: row.status,
    amount: serializeDecimalMoney(row.amount),
    refundedAmount: serializeDecimalMoney(row.refundedAmount),
    currency: row.currency.trim(),
    collectedByUserId: row.collectedByUserId ?? null,
    collectedAt: toIsoOrNull(row.collectedAt),
    receiptReference: row.receiptReference ?? null,
    expiresAt: toIsoOrNull(row.expiresAt),
    paidAt: toIsoOrNull(row.paidAt),
    metadata: safeMetadata(row.metadata),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toAdminPaymentDetailDto(row: PaymentRowForDto): AdminPaymentDetailDto {
  return {
    ...toPaymentDto(row),
    booking: row.booking
      ? {
          id: row.booking.id,
          bookingCode: row.booking.bookingCode,
          customerId: row.booking.customerId,
          tripId: row.booking.tripId,
          status: row.booking.status,
          paymentStatus: row.booking.paymentStatus,
          totalAmount: serializeDecimalMoney(row.booking.totalAmount),
          currency: row.booking.currency.trim(),
          customer: row.booking.customer
            ? {
                id: row.booking.customer.id,
                fullName: row.booking.customer.fullName,
                phone: row.booking.customer.phone,
                email: row.booking.customer.email ?? null,
              }
            : null,
        }
      : null,
    collectedByUser: row.collectedByUser
      ? {
          id: row.collectedByUser.id,
          fullName: row.collectedByUser.fullName,
          phone: row.collectedByUser.phone,
        }
      : null,
    transactions: (row.transactions ?? []).map((tx) => ({
      id: tx.id,
      paymentId: tx.paymentId,
      providerKey: tx.providerKey,
      eventType: tx.eventType,
      providerTransactionId: tx.providerTransactionId ?? null,
      deliveryId: tx.deliveryId ?? null,
      status: tx.status,
      rawProviderStatus: tx.rawProviderStatus ?? null,
      amount: serializeDecimalMoney(tx.amount),
      currency: tx.currency.trim(),
      signatureVerified: tx.signatureVerified,
      eventTimestamp: toIsoOrNull(tx.eventTimestamp),
      createdAt: tx.createdAt.toISOString(),
    })),
    refunds: (row.refunds ?? []).map((ref) => ({
      id: ref.id,
      paymentId: ref.paymentId,
      requestedByUserId: ref.requestedByUserId ?? null,
      refundReference: ref.refundReference ?? null,
      amount: serializeDecimalMoney(ref.amount),
      currency: ref.currency.trim(),
      status: ref.status,
      reason: ref.reason,
      failureReason: ref.failureReason ?? null,
      processedAt: toIsoOrNull(ref.processedAt),
      createdAt: ref.createdAt.toISOString(),
    })),
  };
}
