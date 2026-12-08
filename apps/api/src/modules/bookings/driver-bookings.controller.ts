import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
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
import { tripIdParamSchema } from '../trips/trips.schemas';
import {
  listDriverTripBookingsQuerySchema,
  type ListDriverTripBookingsQuery,
  type PaginatedDriverManifestResponse,
} from './bookings.schemas';
import { BookingsService } from './bookings.service';

@Controller('driver/trips')
@Roles(UserRole.DRIVER)
export class DriverBookingsController {
  constructor(@Inject(BookingsService) private readonly bookingsService: BookingsService) {}

  @Get(':tripId/bookings')
  @RequirePermissions(PERMISSIONS.BOOKINGS_READ_ASSIGNED)
  listTripBookings(
    @Param('tripId', new ZodValidationPipe(tripIdParamSchema)) tripId: string,
    @Query(new ZodValidationPipe(listDriverTripBookingsQuerySchema))
    query: ListDriverTripBookingsQuery,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<PaginatedDriverManifestResponse> {
    return this.bookingsService.listDriverTripBookings(user, tripId, query, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }

  @Get(':tripId/passengers')
  @RequirePermissions(PERMISSIONS.BOOKINGS_READ_ASSIGNED)
  listTripPassengers(
    @Param('tripId', new ZodValidationPipe(tripIdParamSchema)) tripId: string,
    @Query(new ZodValidationPipe(listDriverTripBookingsQuerySchema))
    query: ListDriverTripBookingsQuery,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<PaginatedDriverManifestResponse> {
    return this.bookingsService.listDriverTripBookings(user, tripId, query, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }
}
