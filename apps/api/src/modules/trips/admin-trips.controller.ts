import {
  Body,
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
import { routeIdParamSchema } from '../routes/routes.schemas';
import {
  TripGeneratorService,
  type GenerateTripsResult,
} from './trip-generator.service';
import {
  adminTransitionTripStatusSchema,
  generateTripsBodySchema,
  listAdminTripsQuerySchema,
  tripIdParamSchema,
  updateTripSchema,
  type AdminTransitionTripStatusInput,
  type AdminTripDto,
  type GenerateTripsBodyInput,
  type ListAdminTripsQuery,
  type PaginatedAdminTripsResponse,
  type UpdateTripInput,
} from './trips.schemas';
import { TripsService } from './trips.service';

@Controller('admin')
@Roles(UserRole.ADMIN)
export class AdminTripsController {
  constructor(
    @Inject(TripsService) private readonly tripsService: TripsService,
    @Inject(TripGeneratorService) private readonly tripGeneratorService: TripGeneratorService,
  ) {}

  @Post('routes/:id/generate-trips')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.TRIPS_MANAGE)
  generateTripsForRoute(
    @Param('id', new ZodValidationPipe(routeIdParamSchema)) routeId: string,
    @Body(new ZodValidationPipe(generateTripsBodySchema)) body: GenerateTripsBodyInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<GenerateTripsResult> {
    return this.tripGeneratorService.generateTripsForRoute({
      routeId,
      fromDate: body.fromDate,
      days: body.days,
      actor: {
        userId: user.id,
        actorRole: user.primaryRole,
        ipAddress: reqCtx.ipAddress,
        userAgent: reqCtx.userAgent,
        traceId: reqCtx.traceId,
      },
    });
  }

  @Get('trips')
  @RequirePermissions(PERMISSIONS.TRIPS_READ)
  listTrips(
    @Query(new ZodValidationPipe(listAdminTripsQuerySchema)) query: ListAdminTripsQuery,
  ): Promise<PaginatedAdminTripsResponse> {
    return this.tripsService.listAdminTrips(query);
  }

  @Get('trips/:id')
  @RequirePermissions(PERMISSIONS.TRIPS_READ)
  getTrip(
    @Param('id', new ZodValidationPipe(tripIdParamSchema)) id: string,
  ): Promise<AdminTripDto> {
    return this.tripsService.getAdminTripById(id);
  }

  @Patch('trips/:id')
  @RequirePermissions(PERMISSIONS.TRIPS_MANAGE)
  updateTrip(
    @Param('id', new ZodValidationPipe(tripIdParamSchema)) id: string,
    @Body(new ZodValidationPipe(updateTripSchema)) body: UpdateTripInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<AdminTripDto> {
    return this.tripsService.updateAdminTrip(id, body, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }

  @Post('trips/:id/status')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.TRIPS_MANAGE)
  transitionTripStatus(
    @Param('id', new ZodValidationPipe(tripIdParamSchema)) id: string,
    @Body(new ZodValidationPipe(adminTransitionTripStatusSchema))
    body: AdminTransitionTripStatusInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<AdminTripDto> {
    return this.tripsService.transitionAdminTripStatus(id, body, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }
}
