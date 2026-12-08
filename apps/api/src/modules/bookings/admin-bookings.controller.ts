import {
  Body,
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
  adminCancelBookingBodySchema,
  bookingIdParamSchema,
  listAdminBookingsQuerySchema,
  type AdminBookingDetailDto,
  type AdminCancelBookingBodyInput,
  type ListAdminBookingsQuery,
  type PaginatedAdminBookingsResponse,
} from './bookings.schemas';
import { BookingsService, type CancelBookingOutcome } from './bookings.service';

@Controller('admin/bookings')
@Roles(UserRole.ADMIN)
export class AdminBookingsController {
  constructor(@Inject(BookingsService) private readonly bookingsService: BookingsService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.BOOKINGS_MANAGE)
  listBookings(
    @Query(new ZodValidationPipe(listAdminBookingsQuerySchema)) query: ListAdminBookingsQuery,
  ): Promise<PaginatedAdminBookingsResponse> {
    return this.bookingsService.listAdminBookings(query);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.BOOKINGS_MANAGE)
  getBooking(
    @Param('id', new ZodValidationPipe(bookingIdParamSchema)) id: string,
  ): Promise<AdminBookingDetailDto> {
    return this.bookingsService.getAdminBookingById(id);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.BOOKINGS_MANAGE)
  cancelBooking(
    @Param('id', new ZodValidationPipe(bookingIdParamSchema)) id: string,
    @Body(new ZodValidationPipe(adminCancelBookingBodySchema)) body: AdminCancelBookingBodyInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<CancelBookingOutcome> {
    return this.bookingsService.cancelAdminBooking(user, id, body, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }
}
