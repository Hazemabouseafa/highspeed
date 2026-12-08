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
  driverTransitionTripStatusSchema,
  listDriverTripsQuerySchema,
  tripIdParamSchema,
  type DriverTransitionTripStatusInput,
  type DriverTripDto,
  type ListDriverTripsQuery,
  type PaginatedDriverTripsResponse,
} from './trips.schemas';
import { TripsService } from './trips.service';

@Controller('driver/trips')
@Roles(UserRole.DRIVER)
export class DriverTripsController {
  constructor(@Inject(TripsService) private readonly tripsService: TripsService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.TRIPS_READ)
  listMyTrips(
    @Query(new ZodValidationPipe(listDriverTripsQuerySchema)) query: ListDriverTripsQuery,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<PaginatedDriverTripsResponse> {
    return this.tripsService.listDriverTrips(user, query, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.TRIPS_READ)
  getMyTrip(
    @Param('id', new ZodValidationPipe(tripIdParamSchema)) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<DriverTripDto> {
    return this.tripsService.getDriverTripById(user, id, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }

  @Post(':id/status')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.TRIPS_EXECUTE)
  transitionMyTripStatus(
    @Param('id', new ZodValidationPipe(tripIdParamSchema)) id: string,
    @Body(new ZodValidationPipe(driverTransitionTripStatusSchema))
    body: DriverTransitionTripStatusInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<DriverTripDto> {
    return this.tripsService.transitionDriverTripStatus(user, id, body, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }
}
