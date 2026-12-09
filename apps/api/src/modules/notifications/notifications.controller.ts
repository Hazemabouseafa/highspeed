import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { UserRole } from '@smart-fleet/shared/enums';
import {
  RequestContext,
  type RequestContextData,
} from '../../common/decorators/request-context.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { PERMISSIONS } from '../rbac/rbac.constants';
import {
  CurrentUser,
  RequirePermissions,
  Roles,
  type AuthenticatedUser,
} from '../rbac/rbac.decorators';
import {
  listMyNotificationsQuerySchema,
  notificationIdParamSchema,
  type ListMyNotificationsQuery,
  type MarkAllReadResponse,
  type PaginatedMyNotificationsResponse,
} from './notifications.schemas';
import { NotificationsService } from './notifications.service';
import type { NotificationDto } from './notifications.types';

@Controller('notifications')
@Roles(UserRole.CUSTOMER, UserRole.DRIVER, UserRole.ADMIN)
export class NotificationsController {
  constructor(
    @Inject(NotificationsService) private readonly notificationsService: NotificationsService,
  ) {}

  @Get('me')
  @RequirePermissions(PERMISSIONS.NOTIFICATIONS_READ_OWN)
  listMyNotifications(
    @Query(new ZodValidationPipe(listMyNotificationsQuerySchema)) query: ListMyNotificationsQuery,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<PaginatedMyNotificationsResponse> {
    return this.notificationsService.listMyNotifications(user, query);
  }

  @Patch(':id/read')
  @RequirePermissions(PERMISSIONS.NOTIFICATIONS_READ_OWN)
  markNotificationRead(
    @Param('id', new ZodValidationPipe(notificationIdParamSchema)) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<NotificationDto> {
    return this.notificationsService.markRead(user, id, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }

  @Post('read-all')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.NOTIFICATIONS_READ_OWN)
  markAllNotificationsRead(@CurrentUser() user: AuthenticatedUser): Promise<MarkAllReadResponse> {
    return this.notificationsService.markAllRead(user);
  }
}
