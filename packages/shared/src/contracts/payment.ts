import { PaymentStatus } from '../enums.js';

export type PaymentChannel = 'CASH' | 'ONLINE';

export type WalletNetwork =
  | 'VODAFONE_CASH'
  | 'ORANGE_CASH'
  | 'ETISALAT_CASH'
  | 'INSTAPAY'
  | 'OTHER';

export type PaymentNextAction =
  | {
      type: 'CASH_COLLECTION_PENDING';
      expectedAmount: string;
      currency: 'EGP';
      collectorRoles: Array<'DRIVER' | 'ADMIN'>;
    }
  | {
      type: 'HOSTED_LINK';
      paymentUrl: string;
      providerToken: string;
      expiresAtUtc: string;
      allowedMethods: string[];
      supportsCancel: boolean;
    }
  | {
      type: 'DIRECT_WALLET_CONFIRM';
      providerReference: string;
      walletMsisdnMasked: string;
      walletNetwork: WalletNetwork;
      requiresExplicitConfirm: boolean;
      confirmMethod: 'SERVER_CONFIRM_CALL' | 'WEBHOOK_ASYNC';
      instructionsAr: string;
      instructionsEn: string;
      ttlSeconds: number;
      expiresAtUtc: string;
    }
  | {
      type: 'REDIRECT';
      redirectUrl: string;
      httpMethod: 'GET' | 'POST';
      formFields?: Record<string, string>;
      expiresAtUtc: string;
    };

export interface NormalizedPaymentIntent {
  paymentId: string;
  bookingId: string;
  merchantOrderId: string;
  providerKey: string;
  providerReference?: string | null;
  amount: string;
  currency: 'EGP';
  status: 'PENDING' | 'PAID' | 'FAILED';
  nextAction: PaymentNextAction;
}

export interface CreateOnlinePaymentInput {
  paymentId: string;
  bookingId: string;
  merchantOrderId: string;
  amount: string;
  currency: 'EGP';
  preferredMethod?: string;
  walletPhone?: string;
  customerName: string;
  customerEmail?: string | null;
  customerPhone?: string | null;
  descriptionAr: string;
  successReturnUrl: string;
  failReturnUrl: string;
  webhookCallbackUrl: string;
  expiresAtUtc: Date;
  metadata?: Record<string, string>;
}

export type PaymentIntentRequest = CreateOnlinePaymentInput;

export interface VerifiedWebhookResult {
  deliveryId: string;
  eventType:
    | 'PAYMENT_SUCCEEDED'
    | 'PAYMENT_FAILED'
    | 'PAYMENT_CANCELLED'
    | 'REFUND_SUCCEEDED'
    | 'IGNORED';
  eventTimestampUtc: Date;
  merchantOrderId: string;
  providerReference?: string | null;
  providerTransactionId?: string | null;
  amount: string;
  currency: string;
  rawStatus: string;
}

export type VerifiedWebhookEvent = VerifiedWebhookResult;

export type ProviderRawPaymentStatus = 'PENDING' | 'PAID' | 'FAILED' | 'CANCELLED';

export interface ProviderPaymentStatusResult {
  providerStatus: ProviderRawPaymentStatus;
  amount: string;
  currency: string;
  providerTransactionId?: string | null;
  providerReference?: string | null;
}

export interface RefundRequest {
  providerTransactionId: string;
  merchantOrderId: string;
  amount: string;
  currency: 'EGP';
  reason: string;
}

export interface RefundResult {
  refundReference: string;
  status: 'PENDING' | 'SUCCEEDED' | 'FAILED';
}

export interface CashPaymentRecord {
  paymentId: string;
  bookingId: string;
  tripId: string;
  expectedAmount: string;
  collectedAmount: string;
  currency: 'EGP';
  collectorUserId: string;
  collectorRole: 'DRIVER' | 'ADMIN';
  collectedAtUtc: Date;
  receiptReference?: string | null;
  notes?: string | null;
}

export interface PaymentProvider {
  readonly providerKey: string;
  readonly channel: PaymentChannel;
}

export interface OnlinePaymentProvider {
  readonly providerKey: string;
  readonly supportedIntentTypes: Array<
    Exclude<PaymentNextAction['type'], 'CASH_COLLECTION_PENDING'>
  >;
  createIntent(input: CreateOnlinePaymentInput): Promise<NormalizedPaymentIntent>;
  confirmIntent?(input: {
    merchantOrderId: string;
    providerReference: string;
  }): Promise<NormalizedPaymentIntent>;
  cancelIntent?(input: {
    merchantOrderId: string;
    providerReference?: string;
  }): Promise<{ cancelled: boolean }>;
  fetchPaymentStatus(input: {
    merchantOrderId: string;
    providerReference?: string;
  }): Promise<ProviderPaymentStatusResult>;
  verifyAndParseWebhook(input: {
    headers: Record<string, string | string[] | undefined>;
    rawBody: Buffer;
  }): Promise<VerifiedWebhookResult>;
  refundPayment?(input: RefundRequest): Promise<RefundResult>;
}

export const PAYMENT_ERROR_CODES = [
  'PAYMENT_AUTH_FAILED',
  'PAYMENT_VALIDATION_ERROR',
  'PAYMENT_INVALID_WALLET_NUMBER',
  'PAYMENT_AMOUNT_OUT_OF_RANGE',
  'PAYMENT_DUPLICATE_ORDER',
  'PAYMENT_DECLINED',
  'PAYMENT_EXPIRED',
  'PAYMENT_CANCELLED',
  'PAYMENT_WEBHOOK_INVALID',
  'PAYMENT_PROVIDER_UNAVAILABLE',
] as const;

export const PaymentErrorCode = {
  PAYMENT_AUTH_FAILED: 'PAYMENT_AUTH_FAILED',
  PAYMENT_VALIDATION_ERROR: 'PAYMENT_VALIDATION_ERROR',
  PAYMENT_INVALID_WALLET_NUMBER: 'PAYMENT_INVALID_WALLET_NUMBER',
  PAYMENT_AMOUNT_OUT_OF_RANGE: 'PAYMENT_AMOUNT_OUT_OF_RANGE',
  PAYMENT_DUPLICATE_ORDER: 'PAYMENT_DUPLICATE_ORDER',
  PAYMENT_DECLINED: 'PAYMENT_DECLINED',
  PAYMENT_EXPIRED: 'PAYMENT_EXPIRED',
  PAYMENT_CANCELLED: 'PAYMENT_CANCELLED',
  PAYMENT_WEBHOOK_INVALID: 'PAYMENT_WEBHOOK_INVALID',
  PAYMENT_PROVIDER_UNAVAILABLE: 'PAYMENT_PROVIDER_UNAVAILABLE',
} as const;
export type PaymentErrorCode = (typeof PAYMENT_ERROR_CODES)[number];

export function mapProviderStatusToDomain(
  providerStatus: ProviderRawPaymentStatus,
): PaymentStatus {
  switch (providerStatus) {
    case 'PAID':
      return PaymentStatus.PAID;
    case 'PENDING':
      return PaymentStatus.PENDING;
    case 'FAILED':
    case 'CANCELLED':
      return PaymentStatus.FAILED;
  }
}
