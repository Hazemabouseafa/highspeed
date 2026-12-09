import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { GpsModule } from '../gps/gps.module';
import { PrismaModule } from '../prisma/prisma.module';
import { RbacModule } from '../rbac/rbac.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { AdminNotificationsController } from './admin-notifications.controller';
import {
  EmailNotificationAdapter,
  InAppNotificationAdapter,
  NotificationDispatcherService,
  PushNotificationAdapter,
  WhatsappNotificationAdapter,
} from './notifications.channels';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { NOTIFICATION_CHANNEL_ADAPTERS } from './notifications.types';

@Module({
  imports: [PrismaModule, AuditModule, RbacModule, RealtimeModule, GpsModule],
  controllers: [NotificationsController, AdminNotificationsController],
  providers: [
    {
      provide: NOTIFICATION_CHANNEL_ADAPTERS,
      useValue: [],
    },
    InAppNotificationAdapter,
    EmailNotificationAdapter,
    WhatsappNotificationAdapter,
    PushNotificationAdapter,
    NotificationDispatcherService,
    NotificationsService,
  ],
  exports: [NotificationDispatcherService, NotificationsService],
})
export class NotificationsModule {}
