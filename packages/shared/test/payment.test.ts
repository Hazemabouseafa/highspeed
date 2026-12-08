import { describe, expect, it } from 'vitest';
import {
  PaymentErrorCode,
  mapProviderStatusToDomain,
  type CashPaymentRecord,
  type NormalizedPaymentIntent,
  type OnlinePaymentProvider,
  type PaymentIntentRequest,
  type ProviderPaymentStatusResult,
  type RefundRequest,
  type RefundResult,
  type VerifiedWebhookEvent,
} from '../src/contracts/payment';
import { PaymentStatus } from '../src/enums';

describe('Payment abstraction contracts & provider status mapping', () => {
  it('maps external provider statuses to canonical PaymentStatus without introducing CANCELLED', () => {
    expect(mapProviderStatusToDomain('PENDING')).toBe(PaymentStatus.PENDING);
    expect(mapProviderStatusToDomain('PAID')).toBe(PaymentStatus.PAID);
    expect(mapProviderStatusToDomain('FAILED')).toBe(PaymentStatus.FAILED);
    expect(mapProviderStatusToDomain('CANCELLED')).toBe(PaymentStatus.FAILED);
  });

  it('defines all 10 normalized PaymentErrorCode values', () => {
    const expectedCodes = [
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

    for (const code of expectedCodes) {
      expect(PaymentErrorCode[code]).toBe(code);
    }
    expect(Object.keys(PaymentErrorCode)).toHaveLength(10);
  });

  it('supports CashPaymentRecord, NormalizedPaymentIntent, and OnlinePaymentProvider contracts cleanly', async () => {
    const cashRecord: CashPaymentRecord = {
      paymentId: 'pay-1',
      bookingId: 'bk-1',
      tripId: 'tr-1',
      expectedAmount: '150.00',
      collectedAmount: '150.00',
      currency: 'EGP',
      collectorUserId: 'drv-user-1',
      collectorRole: 'DRIVER',
      collectedAtUtc: new Date('2026-12-08T10:00:00Z'),
      receiptReference: 'CASH-001',
    };
    expect(cashRecord.currency).toBe('EGP');

    const intentRequest: PaymentIntentRequest = {
      paymentId: 'pay-2',
      bookingId: 'bk-2',
      merchantOrderId: 'SFP-BK1042-1',
      amount: '250.00',
      currency: 'EGP',
      customerName: 'أحمد محمود',
      descriptionAr: 'حجز رحلة القاهرة - الإسكندرية',
      successReturnUrl: 'https://fleet.example.com/bookings/bk-2/payment-return',
      failReturnUrl: 'https://fleet.example.com/bookings/bk-2/payment-return?result=fail',
      webhookCallbackUrl: 'https://api.fleet.example.com/api/v1/webhooks/payments/mock_online',
      expiresAtUtc: new Date('2026-12-08T10:10:00Z'),
    };

    const sampleProvider: OnlinePaymentProvider = {
      providerKey: 'mock_online',
      supportedIntentTypes: ['HOSTED_LINK', 'DIRECT_WALLET_CONFIRM'],
      async createIntent(input): Promise<NormalizedPaymentIntent> {
        return {
          paymentId: input.paymentId,
          bookingId: input.bookingId,
          merchantOrderId: input.merchantOrderId,
          providerKey: 'mock_online',
          providerReference: 'REF-100',
          amount: input.amount,
          currency: input.currency,
          status: 'PENDING',
          nextAction: {
            type: 'HOSTED_LINK',
            paymentUrl: 'https://checkout.example.com/pay/REF-100',
            providerToken: 'tok_100',
            expiresAtUtc: input.expiresAtUtc.toISOString(),
            allowedMethods: ['card', 'wallet'],
            supportsCancel: true,
          },
        };
      },
      async fetchPaymentStatus(): Promise<ProviderPaymentStatusResult> {
        return {
          providerStatus: 'CANCELLED',
          amount: '250.00',
          currency: 'EGP',
          providerTransactionId: null,
          providerReference: 'REF-100',
        };
      },
      async verifyAndParseWebhook(): Promise<VerifiedWebhookEvent> {
        return {
          deliveryId: 'deliv-1',
          eventType: 'PAYMENT_SUCCEEDED',
          eventTimestampUtc: new Date('2026-12-08T10:01:00Z'),
          merchantOrderId: 'SFP-BK1042-1',
          providerTransactionId: 'tx-1',
          amount: '250.00',
          currency: 'EGP',
          rawStatus: 'PAID',
        };
      },
      async refundPayment(input: RefundRequest): Promise<RefundResult> {
        return {
          refundReference: `REFUND-${input.merchantOrderId}`,
          status: 'SUCCEEDED',
        };
      },
    };

    const intent = await sampleProvider.createIntent(intentRequest);
    expect(intent.nextAction.type).toBe('HOSTED_LINK');

    const inquiry = await sampleProvider.fetchPaymentStatus({ merchantOrderId: 'SFP-BK1042-1' });
    expect(mapProviderStatusToDomain(inquiry.providerStatus)).toBe(PaymentStatus.FAILED);
  });
});
