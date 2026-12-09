import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { BookingsModule } from '../bookings/bookings.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PrismaModule } from '../prisma/prisma.module';
import { RbacModule } from '../rbac/rbac.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { SettingsModule } from '../settings/settings.module';
import { AdminPaymentsController } from './admin-payments.controller';
import { CashPaymentProvider } from './cash-payment.provider';
import { ConfiguredOnlinePaymentProvider } from './configured-online-payment.provider';
import { CustomerPaymentsController } from './customer-payments.controller';
import { DriverPaymentsController } from './driver-payments.controller';
import { HmacWebhookVerifier } from './hmac-webhook.verifier';
import { OnlinePaymentProviderRegistry } from './online-payment-provider.registry';
import { PaymentWebhooksController } from './payment-webhooks.controller';
import { PaymentsService } from './payments.service';
import { ONLINE_PAYMENT_PROVIDERS } from './payments.types';

@Module({
  imports: [
    PrismaModule,
    AuditModule,
    RbacModule,
    SettingsModule,
    BookingsModule,
    RealtimeModule,
    NotificationsModule,
  ],
  controllers: [
    CustomerPaymentsController,
    PaymentWebhooksController,
    DriverPaymentsController,
    AdminPaymentsController,
  ],
  providers: [
    {
      provide: ONLINE_PAYMENT_PROVIDERS,
      useValue: [],
    },
    CashPaymentProvider,
    HmacWebhookVerifier,
    ConfiguredOnlinePaymentProvider,
    OnlinePaymentProviderRegistry,
    PaymentsService,
  ],
  exports: [
    CashPaymentProvider,
    HmacWebhookVerifier,
    ConfiguredOnlinePaymentProvider,
    OnlinePaymentProviderRegistry,
    PaymentsService,
  ],
})
export class PaymentsModule {}
