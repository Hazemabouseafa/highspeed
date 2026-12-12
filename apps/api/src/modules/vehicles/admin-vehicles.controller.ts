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
  VehicleManualLocationSchema,
  assignDriverSchema,
  createVehicleSchema,
  listVehicleAssignmentsQuerySchema,
  listVehiclesQuerySchema,
  unassignDriverSchema,
  updateVehicleSchema,
  vehicleIdParamSchema,
  type AssignDriverInput,
  type CreateVehicleInput,
  type ListVehicleAssignmentsQuery,
  type ListVehiclesQuery,
  type PaginatedVehicleAssignmentsResponse,
  type PaginatedVehiclesResponse,
  type UnassignDriverInput,
  type UpdateVehicleInput,
  type VehicleAssignmentDto,
  type VehicleManualLocationInput,
  type VehicleWithCurrentAssignmentDto,
} from './vehicles.schemas';
import { VehiclesService } from './vehicles.service';

@Controller('admin/vehicles')
@Roles(UserRole.ADMIN)
export class AdminVehiclesController {
  constructor(@Inject(VehiclesService) private readonly vehiclesService: VehiclesService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.VEHICLES_READ)
  listVehicles(
    @Query(new ZodValidationPipe(listVehiclesQuerySchema)) query: ListVehiclesQuery,
  ): Promise<PaginatedVehiclesResponse> {
    return this.vehiclesService.listVehicles(query);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.VEHICLES_MANAGE)
  createVehicle(
    @Body(new ZodValidationPipe(createVehicleSchema)) body: CreateVehicleInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<VehicleWithCurrentAssignmentDto> {
    return this.vehiclesService.createVehicle(body, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.VEHICLES_READ)
  getVehicle(
    @Param('id', new ZodValidationPipe(vehicleIdParamSchema)) id: string,
  ): Promise<VehicleWithCurrentAssignmentDto> {
    return this.vehiclesService.getVehicleById(id);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.VEHICLES_MANAGE)
  updateVehicle(
    @Param('id', new ZodValidationPipe(vehicleIdParamSchema)) id: string,
    @Body(new ZodValidationPipe(updateVehicleSchema)) body: UpdateVehicleInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<VehicleWithCurrentAssignmentDto> {
    return this.vehiclesService.updateVehicle(id, body, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }

  @Patch(':id/manual-location')
  @RequirePermissions(PERMISSIONS.VEHICLES_MANAGE)
  updateVehicleManualLocation(
    @Param('id', new ZodValidationPipe(vehicleIdParamSchema)) id: string,
    @Body(new ZodValidationPipe(VehicleManualLocationSchema)) body: VehicleManualLocationInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<VehicleWithCurrentAssignmentDto> {
    return this.vehiclesService.updateManualLocation(id, body, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }

  @Post(':id/assign-driver')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.VEHICLES_MANAGE)
  assignDriver(
    @Param('id', new ZodValidationPipe(vehicleIdParamSchema)) id: string,
    @Body(new ZodValidationPipe(assignDriverSchema)) body: AssignDriverInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<VehicleAssignmentDto> {
    return this.vehiclesService.assignDriverToVehicle(
      id,
      body.driverId,
      {
        userId: user.id,
        actorRole: user.primaryRole,
        ipAddress: reqCtx.ipAddress,
        userAgent: reqCtx.userAgent,
        traceId: reqCtx.traceId,
      },
      body.notes,
    );
  }

  @Post(':id/unassign-driver')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.VEHICLES_MANAGE)
  unassignDriver(
    @Param('id', new ZodValidationPipe(vehicleIdParamSchema)) id: string,
    @Body(new ZodValidationPipe(unassignDriverSchema)) body: UnassignDriverInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<VehicleAssignmentDto> {
    return this.vehiclesService.unassignVehicle(
      id,
      {
        userId: user.id,
        actorRole: user.primaryRole,
        ipAddress: reqCtx.ipAddress,
        userAgent: reqCtx.userAgent,
        traceId: reqCtx.traceId,
      },
      body.reason,
    );
  }

  @Get(':id/assignments')
  @RequirePermissions(PERMISSIONS.VEHICLES_READ)
  listVehicleAssignments(
    @Param('id', new ZodValidationPipe(vehicleIdParamSchema)) id: string,
    @Query(new ZodValidationPipe(listVehicleAssignmentsQuerySchema))
    query: ListVehicleAssignmentsQuery,
  ): Promise<PaginatedVehicleAssignmentsResponse> {
    return this.vehiclesService.listVehicleAssignments(id, query);
  }
}
