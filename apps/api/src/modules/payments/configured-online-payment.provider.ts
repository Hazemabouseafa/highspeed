import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppEnv } from '../../config/env';
import { HmacWebhookVerifier } from './hmac-webhook.verifier';
import {
  PaymentDomainError,
  type CreateOnlinePaymentInput,
  type NormalizedPaymentIntent,
  type OnlinePaymentProvider,
  type ProviderPaymentStatusResult,
  type VerifiedWebhookResult,
} from './payments.types';

/**
 * Vendor-neutral configurable online payment adapter shell.
 * Remains inactive unless `ONLINE_PAYMENT_PROVIDER` (not `none`) and credentials are configured.
 */
@Injectable()
export class ConfiguredOnlinePaymentProvider implements OnlinePaymentProvider {
  readonly supportedIntentTypes: OnlinePaymentProvider['supportedIntentTypes'] = ['HOSTED_LINK'];

  constructor(
    @Inject(HmacWebhookVerifier) private readonly webhookVerifier: HmacWebhookVerifier,
    @Optional()
    @Inject(ConfigService)
    private readonly configService?: ConfigService<AppEnv>,
  ) {}

  get providerKey(): string {
    const raw =
      this.configService?.get('onlinePaymentProvider', { infer: true }) ??
      process.env.ONLINE_PAYMENT_PROVIDER ??
      'none';
    return raw.trim().toLowerCase() || 'none';
  }

  private getWebhookSecret(): string | undefined {
    const fromCfg = this.configService?.get('paymentWebhookSecret', { infer: true });
    if (typeof fromCfg === 'string' && fromCfg.trim().length > 0) {
      return fromCfg.trim();
    }
    const fromEnv = process.env.PAYMENT_WEBHOOK_SECRET;
    return typeof fromEnv === 'string' && fromEnv.trim().length > 0 ? fromEnv.trim() : undefined;
  }

  isConfigured(): boolean {
    return this.providerKey !== 'none' && Boolean(this.getWebhookSecret());
  }

  async createIntent(_input: CreateOnlinePaymentInput): Promise<NormalizedPaymentIntent> {
    throw new PaymentDomainError(
      'PAYMENT_PROVIDER_UNCONFIGURED',
      503,
      'مزود الدفع الإلكتروني غير مفعّل بعد؛ يرجى استخدام الدفع نقداً أو استكمال ربط البوابة',
    );
  }

  async fetchPaymentStatus(_input: {
    merchantOrderId: string;
    providerReference?: string;
  }): Promise<ProviderPaymentStatusResult> {
    throw new PaymentDomainError(
      'PAYMENT_PROVIDER_UNCONFIGURED',
      503,
      'مزود الدفع الإلكتروني غير مفعّل بعد للاستعلام المباشر',
    );
  }

  async verifyAndParseWebhook(input: {
    headers: Record<string, string | string[] | undefined>;
    rawBody: Buffer;
  }): Promise<VerifiedWebhookResult> {
    const secret = this.getWebhookSecret();
    if (!secret || !this.isConfigured()) {
      throw new PaymentDomainError(
        'PAYMENT_PROVIDER_UNCONFIGURED',
        503,
        'مزود الدفع الإلكتروني غير مفعّل لاستقبال إشعارات الدفع',
      );
    }

    const signature = this.webhookVerifier.extractHeader(input.headers, [
      'x-payment-signature',
      'x-signature-256',
      'x-webhook-signature',
    ]);

    if (
      !this.webhookVerifier.verifySignature({
        rawBody: input.rawBody,
        signatureHeader: signature,
        secret,
      })
    ) {
      throw new PaymentDomainError(
        'PAYMENT_WEBHOOK_INVALID',
        401,
        'توقيع Webhook غير صالح',
      );
    }

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(input.rawBody.toString('utf8')) as Record<string, unknown>;
    } catch {
      throw new PaymentDomainError(
        'PAYMENT_WEBHOOK_INVALID',
        401,
        'محتوى Webhook غير صالح',
      );
    }

    const eventTimestampUtc = this.webhookVerifier.validateEventTimestamp(
      String(parsed.timestamp ?? ''),
    );

    const deliveryId = typeof parsed.deliveryId === 'string' ? parsed.deliveryId.trim() : '';
    const merchantOrderId =
      typeof parsed.merchantOrderId === 'string' ? parsed.merchantOrderId.trim() : '';
    const amount =
      typeof parsed.amount === 'string' || typeof parsed.amount === 'number'
        ? String(parsed.amount)
        : '';
    const currency = typeof parsed.currency === 'string' ? parsed.currency.trim() : '';

    if (!deliveryId || !merchantOrderId || !amount || !currency) {
      throw new PaymentDomainError(
        'PAYMENT_WEBHOOK_INVALID',
        401,
        'بيانات إشعار Webhook غير مكتملة',
      );
    }

    const rawEventType = typeof parsed.eventType === 'string' ? parsed.eventType : 'IGNORED';
    const allowedEvents = new Set<VerifiedWebhookResult['eventType']>([
      'PAYMENT_SUCCEEDED',
      'PAYMENT_FAILED',
      'PAYMENT_CANCELLED',
      'REFUND_SUCCEEDED',
      'IGNORED',
    ]);
    const eventType = allowedEvents.has(rawEventType as VerifiedWebhookResult['eventType'])
      ? (rawEventType as VerifiedWebhookResult['eventType'])
      : 'IGNORED';

    const providerReference =
      typeof parsed.providerReference === 'string'
        ? parsed.providerReference.trim() || null
        : null;
    const providerTransactionId =
      typeof parsed.providerTransactionId === 'string'
        ? parsed.providerTransactionId.trim() || null
        : null;

    return {
      deliveryId,
      eventType,
      eventTimestampUtc,
      merchantOrderId,
      providerReference,
      providerTransactionId,
      amount,
      currency,
      rawStatus: typeof parsed.rawStatus === 'string' ? parsed.rawStatus : rawEventType,
    };
  }
}
