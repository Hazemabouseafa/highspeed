import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { UserRole } from '@smart-fleet/shared/enums';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { PERMISSIONS } from '../rbac/rbac.constants';
import { RequirePermissions, Roles } from '../rbac/rbac.decorators';
import {
  listAdminNotificationsQuerySchema,
  notificationIdParamSchema,
  type ListAdminNotificationsQuery,
  type PaginatedAdminNotificationsResponse,
} from './notifications.schemas';
import { NotificationsService } from './notifications.service';
import type { NotificationDto } from './notifications.types';

@Controller('admin/notifications')
@Roles(UserRole.ADMIN)
export class AdminNotificationsController {
  constructor(
    @Inject(NotificationsService) private readonly notificationsService: NotificationsService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.NOTIFICATIONS_MANAGE)
  listNotifications(
    @Query(new ZodValidationPipe(listAdminNotificationsQuerySchema))
    query: ListAdminNotificationsQuery,
  ): Promise<PaginatedAdminNotificationsResponse> {
    return this.notificationsService.listAdminNotifications(query);
  }

  @Post(':id/retry')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.NOTIFICATIONS_MANAGE)
  retryNotification(
    @Param('id', new ZodValidationPipe(notificationIdParamSchema)) id: string,
  ): Promise<NotificationDto> {
    return this.notificationsService.retryNotification(id);
  }
}
