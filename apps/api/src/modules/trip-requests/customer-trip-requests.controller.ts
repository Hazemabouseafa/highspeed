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
  cancelTripRequestBodySchema,
  createTripRequestBodySchema,
  listCustomerTripRequestsQuerySchema,
  tripRequestIdParamSchema,
  type CancelTripRequestBodyInput,
  type CreateTripRequestBodyInput,
  type CustomerTripRequestDto,
  type ListCustomerTripRequestsQuery,
  type PaginatedCustomerTripRequestsResponse,
} from './trip-requests.schemas';
import { TripRequestsService } from './trip-requests.service';

@Controller('trip-requests')
@Roles(UserRole.CUSTOMER, UserRole.ADMIN)
export class CustomerTripRequestsController {
  constructor(
    @Inject(TripRequestsService) private readonly tripRequestsService: TripRequestsService,
  ) {}

  @Get('me')
  @RequirePermissions(PERMISSIONS.TRIP_REQUESTS_READ_OWN)
  listMyTripRequests(
    @Query(new ZodValidationPipe(listCustomerTripRequestsQuerySchema))
    query: ListCustomerTripRequestsQuery,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<PaginatedCustomerTripRequestsResponse> {
    return this.tripRequestsService.listCustomerTripRequests(user, query);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.TRIP_REQUESTS_CREATE)
  createTripRequest(
    @Body(new ZodValidationPipe(createTripRequestBodySchema)) body: CreateTripRequestBodyInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<CustomerTripRequestDto> {
    return this.tripRequestsService.createTripRequest(user, body, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.TRIP_REQUESTS_READ_OWN)
  getMyTripRequest(
    @Param('id', new ZodValidationPipe(tripRequestIdParamSchema)) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<CustomerTripRequestDto> {
    return this.tripRequestsService.getCustomerTripRequestById(user, id, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.TRIP_REQUESTS_CREATE)
  cancelMyTripRequest(
    @Param('id', new ZodValidationPipe(tripRequestIdParamSchema)) id: string,
    @Body(new ZodValidationPipe(cancelTripRequestBodySchema)) body: CancelTripRequestBodyInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<CustomerTripRequestDto> {
    return this.tripRequestsService.cancelCustomerTripRequest(user, id, body, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }
}
