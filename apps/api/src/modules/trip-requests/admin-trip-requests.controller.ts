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
  adminAssignTripRequestBodySchema,
  adminRejectTripRequestBodySchema,
  listAdminTripRequestsQuerySchema,
  tripRequestIdParamSchema,
  type AdminAssignTripRequestBodyInput,
  type AdminRejectTripRequestBodyInput,
  type AdminTripRequestDto,
  type ListAdminTripRequestsQuery,
  type PaginatedAdminTripRequestsResponse,
} from './trip-requests.schemas';
import {
  TripRequestsService,
  type AdminAssignTripRequestOutcome,
} from './trip-requests.service';

@Controller('admin/trip-requests')
@Roles(UserRole.ADMIN)
export class AdminTripRequestsController {
  constructor(
    @Inject(TripRequestsService) private readonly tripRequestsService: TripRequestsService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.TRIP_REQUESTS_MANAGE)
  listTripRequests(
    @Query(new ZodValidationPipe(listAdminTripRequestsQuerySchema))
    query: ListAdminTripRequestsQuery,
  ): Promise<PaginatedAdminTripRequestsResponse> {
    return this.tripRequestsService.listAdminTripRequests(query);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.TRIP_REQUESTS_MANAGE)
  getTripRequest(
    @Param('id', new ZodValidationPipe(tripRequestIdParamSchema)) id: string,
  ): Promise<AdminTripRequestDto> {
    return this.tripRequestsService.getAdminTripRequestById(id);
  }

  @Post(':id/assign')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.TRIP_REQUESTS_MANAGE)
  assignTripRequest(
    @Param('id', new ZodValidationPipe(tripRequestIdParamSchema)) id: string,
    @Body(new ZodValidationPipe(adminAssignTripRequestBodySchema))
    body: AdminAssignTripRequestBodyInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<AdminAssignTripRequestOutcome> {
    return this.tripRequestsService.adminAssignTripRequest(user, id, body, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.TRIP_REQUESTS_MANAGE)
  rejectTripRequest(
    @Param('id', new ZodValidationPipe(tripRequestIdParamSchema)) id: string,
    @Body(new ZodValidationPipe(adminRejectTripRequestBodySchema))
    body: AdminRejectTripRequestBodyInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<AdminTripRequestDto> {
    return this.tripRequestsService.adminRejectTripRequest(user, id, body, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }
}
