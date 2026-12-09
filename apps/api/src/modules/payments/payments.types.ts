import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  GoneException,
  HttpException,
  ServiceUnavailableException,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { PaymentErrorCode as SharedPaymentErrorCode } from '@smart-fleet/shared/contracts/payment';
import type { UserRole } from '@smart-fleet/shared/enums';

export {
  PAYMENT_ERROR_CODES,
  PaymentErrorCode,
  mapProviderStatusToDomain,
  type CashPaymentRecord,
  type CreateOnlinePaymentInput,
  type NormalizedPaymentIntent,
  type OnlinePaymentProvider,
  type PaymentChannel,
  type PaymentIntentRequest,
  type PaymentNextAction,
  type PaymentProvider,
  type ProviderPaymentStatusResult,
  type ProviderRawPaymentStatus,
  type RefundRequest,
  type RefundResult,
  type VerifiedWebhookEvent,
  type VerifiedWebhookResult,
  type WalletNetwork,
} from '@smart-fleet/shared/contracts/payment';

export const ONLINE_PAYMENT_PROVIDERS = Symbol('ONLINE_PAYMENT_PROVIDERS');

export type ExtendedPaymentErrorCode =
  | SharedPaymentErrorCode
  | 'PAYMENT_PROVIDER_UNCONFIGURED';

export class PaymentDomainError extends Error {
  constructor(
    public readonly errorCode: ExtendedPaymentErrorCode,
    public readonly httpStatus: number,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'PaymentDomainError';
  }
}

export function toHttpExceptionFromPaymentError(error: unknown): HttpException | null {
  if (error instanceof HttpException) {
    return error;
  }
  if (!(error instanceof PaymentDomainError)) {
    return null;
  }

  const payload = {
    errorCode: error.errorCode,
    message: error.message,
    ...(error.details !== undefined ? { details: error.details } : {}),
  };

  switch (error.errorCode) {
    case 'PAYMENT_PROVIDER_UNCONFIGURED':
    case 'PAYMENT_PROVIDER_UNAVAILABLE':
      return new ServiceUnavailableException(payload);
    case 'PAYMENT_AUTH_FAILED':
      return new BadGatewayException(payload);
    case 'PAYMENT_VALIDATION_ERROR':
      return new BadRequestException(payload);
    case 'PAYMENT_INVALID_WALLET_NUMBER':
    case 'PAYMENT_AMOUNT_OUT_OF_RANGE':
    case 'PAYMENT_DECLINED':
      return new UnprocessableEntityException(payload);
    case 'PAYMENT_DUPLICATE_ORDER':
    case 'PAYMENT_CANCELLED':
      return new ConflictException(payload);
    case 'PAYMENT_EXPIRED':
      return new GoneException(payload);
    case 'PAYMENT_WEBHOOK_INVALID':
      return new UnauthorizedException(payload);
  }
}

export interface PaymentsActorContext {
  userId?: string | null;
  actorRole?: UserRole | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  traceId?: string | null;
}
