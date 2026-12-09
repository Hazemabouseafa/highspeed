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
import type { TripRequestStatus } from '@prisma/client';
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
  driverAcceptTripRequestBodySchema,
  driverRejectTripRequestBodySchema,
  listDriverOpenTripRequestsQuerySchema,
  tripRequestIdParamSchema,
  type DriverAcceptTripRequestBodyInput,
  type DriverOpenTripRequestsResponse,
  type DriverRejectTripRequestBodyInput,
  type ListDriverOpenTripRequestsQuery,
} from './trip-requests.schemas';
import {
  TripRequestsService,
  type DriverAcceptTripRequestOutcome,
} from './trip-requests.service';

@Controller('driver/trip-requests')
@Roles(UserRole.DRIVER)
export class DriverTripRequestsController {
  constructor(
    @Inject(TripRequestsService) private readonly tripRequestsService: TripRequestsService,
  ) {}

  @Get('open')
  @RequirePermissions(PERMISSIONS.TRIP_REQUESTS_READ_OPEN)
  listOpenTripRequests(
    @Query(new ZodValidationPipe(listDriverOpenTripRequestsQuerySchema))
    query: ListDriverOpenTripRequestsQuery,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<DriverOpenTripRequestsResponse> {
    return this.tripRequestsService.listDriverOpenTripRequests(user, query, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }

  @Post(':id/accept')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.TRIP_REQUESTS_ACCEPT)
  acceptTripRequest(
    @Param('id', new ZodValidationPipe(tripRequestIdParamSchema)) id: string,
    @Body(new ZodValidationPipe(driverAcceptTripRequestBodySchema))
    _body: DriverAcceptTripRequestBodyInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<DriverAcceptTripRequestOutcome> {
    return this.tripRequestsService.acceptDriverTripRequest(user, id, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.TRIP_REQUESTS_ACCEPT)
  rejectTripRequest(
    @Param('id', new ZodValidationPipe(tripRequestIdParamSchema)) id: string,
    @Body(new ZodValidationPipe(driverRejectTripRequestBodySchema))
    body: DriverRejectTripRequestBodyInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<{ id: string; status: TripRequestStatus; declined: true }> {
    return this.tripRequestsService.rejectDriverTripRequest(user, id, body, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }
}
