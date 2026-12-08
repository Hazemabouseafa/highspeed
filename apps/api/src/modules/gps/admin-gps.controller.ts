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
import {
  createGpsDeviceSchema,
  gpsDeviceIdParamSchema,
  gpsVehicleIdParamSchema,
  listGpsDevicesQuerySchema,
  listLivePositionsQuerySchema,
  pollNowBodySchema,
  updateGpsDeviceSchema,
  vehicleGpsHistoryQuerySchema,
  type CreateGpsDeviceInput,
  type GpsDeviceDto,
  type ListGpsDevicesQuery,
  type ListLivePositionsQuery,
  type LivePositionsResponse,
  type PaginatedGpsDevicesResponse,
  type PaginatedGpsHistoryResponse,
  type PollNowBodyInput,
  type UpdateGpsDeviceInput,
  type VehicleGpsHistoryQuery,
} from './gps.schemas';
import {
  GpsService,
  type AdminGpsHealthResponse,
  type PollNowResponse,
} from './gps.service';

@Controller('admin/gps')
@Roles(UserRole.ADMIN)
export class AdminGpsController {
  constructor(@Inject(GpsService) private readonly gpsService: GpsService) {}

  @Get('health')
  @RequirePermissions(PERMISSIONS.GPS_READ)
  getHealth(): Promise<AdminGpsHealthResponse> {
    return this.gpsService.getAdminGpsHealth();
  }

  @Get('devices')
  @RequirePermissions(PERMISSIONS.GPS_READ)
  listDevices(
    @Query(new ZodValidationPipe(listGpsDevicesQuerySchema)) query: ListGpsDevicesQuery,
  ): Promise<PaginatedGpsDevicesResponse> {
    return this.gpsService.listDevices(query);
  }

  @Post('devices')
  @RequirePermissions(PERMISSIONS.GPS_MANAGE)
  createDevice(
    @Body(new ZodValidationPipe(createGpsDeviceSchema)) body: CreateGpsDeviceInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<GpsDeviceDto> {
    return this.gpsService.createDevice(body, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }

  @Patch('devices/:id')
  @RequirePermissions(PERMISSIONS.GPS_MANAGE)
  updateDevice(
    @Param('id', new ZodValidationPipe(gpsDeviceIdParamSchema)) id: string,
    @Body(new ZodValidationPipe(updateGpsDeviceSchema)) body: UpdateGpsDeviceInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<GpsDeviceDto> {
    return this.gpsService.updateDevice(id, body, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }

  @Get('positions/live')
  @RequirePermissions(PERMISSIONS.GPS_READ)
  listLivePositions(
    @Query(new ZodValidationPipe(listLivePositionsQuerySchema)) query: ListLivePositionsQuery,
  ): Promise<LivePositionsResponse> {
    return this.gpsService.listLivePositions(query);
  }

  @Get('vehicles/:vehicleId/history')
  @RequirePermissions(PERMISSIONS.GPS_READ)
  getVehicleHistory(
    @Param('vehicleId', new ZodValidationPipe(gpsVehicleIdParamSchema)) vehicleId: string,
    @Query(new ZodValidationPipe(vehicleGpsHistoryQuerySchema)) query: VehicleGpsHistoryQuery,
  ): Promise<PaginatedGpsHistoryResponse> {
    return this.gpsService.getVehicleHistory(vehicleId, query);
  }

  @Post('poll-now')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.GPS_MANAGE)
  pollNow(
    @Body(new ZodValidationPipe(pollNowBodySchema)) body: PollNowBodyInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<PollNowResponse> {
    return this.gpsService.pollNow(
      {
        userId: user.id,
        actorRole: user.primaryRole,
        ipAddress: reqCtx.ipAddress,
        userAgent: reqCtx.userAgent,
        traceId: reqCtx.traceId,
      },
      body,
    );
  }
}
