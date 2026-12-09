import { Injectable } from '@nestjs/common';
import type {
  NormalizedPaymentIntent,
  PaymentChannel,
  PaymentProvider,
} from './payments.types';

export interface CreateCashIntentInput {
  paymentId: string;
  bookingId: string;
  merchantOrderId: string;
  expectedAmount: string;
}

/**
 * Day-1 cash payment provider requiring zero external gateway credentials.
 */
@Injectable()
export class CashPaymentProvider implements PaymentProvider {
  readonly providerKey = 'cash';
  readonly channel: PaymentChannel = 'CASH';

  createIntent(input: CreateCashIntentInput): NormalizedPaymentIntent {
    return {
      paymentId: input.paymentId,
      bookingId: input.bookingId,
      merchantOrderId: input.merchantOrderId,
      providerKey: this.providerKey,
      providerReference: null,
      amount: input.expectedAmount,
      currency: 'EGP',
      status: 'PENDING',
      nextAction: {
        type: 'CASH_COLLECTION_PENDING',
        expectedAmount: input.expectedAmount,
        currency: 'EGP',
        collectorRoles: ['DRIVER', 'ADMIN'],
      },
    };
  }
}
