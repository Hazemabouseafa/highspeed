import { Body, Controller, Get, Inject, Param, Patch, Post, Query } from '@nestjs/common';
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
  createDriverSchema,
  driverIdParamSchema,
  listDriversQuerySchema,
  updateDriverSchema,
  type CreateDriverInput,
  type DriverDto,
  type ListDriversQuery,
  type PaginatedDriversResponse,
  type UpdateDriverInput,
} from './drivers.schemas';
import { DriversService } from './drivers.service';

@Controller('admin/drivers')
@Roles(UserRole.ADMIN)
export class AdminDriversController {
  constructor(@Inject(DriversService) private readonly driversService: DriversService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.DRIVERS_READ)
  listDrivers(
    @Query(new ZodValidationPipe(listDriversQuerySchema)) query: ListDriversQuery,
  ): Promise<PaginatedDriversResponse> {
    return this.driversService.listDrivers(query);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.DRIVERS_MANAGE)
  createDriver(
    @Body(new ZodValidationPipe(createDriverSchema)) body: CreateDriverInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<DriverDto> {
    return this.driversService.createDriver(body, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.DRIVERS_READ)
  getDriver(
    @Param('id', new ZodValidationPipe(driverIdParamSchema)) id: string,
  ): Promise<DriverDto> {
    return this.driversService.getDriverById(id);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.DRIVERS_MANAGE)
  updateDriver(
    @Param('id', new ZodValidationPipe(driverIdParamSchema)) id: string,
    @Body(new ZodValidationPipe(updateDriverSchema)) body: UpdateDriverInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<DriverDto> {
    return this.driversService.updateDriver(id, body, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }
}
