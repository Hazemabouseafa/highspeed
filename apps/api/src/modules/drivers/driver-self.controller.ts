import { Body, Controller, Get, Inject, Patch } from '@nestjs/common';
import { UserRole } from '@smart-fleet/shared/enums';
import {
  DriverManualCheckInSchema,
  type DriverManualCheckInInput,
} from '@smart-fleet/shared/schemas/gps';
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
import type { VehicleWithCurrentAssignmentDto } from '../vehicles/vehicles.schemas';
import type { DriverDto, DriverSelfVehicleDto } from './drivers.schemas';
import { DriversService } from './drivers.service';

@Controller('driver')
@Roles(UserRole.DRIVER)
export class DriverSelfController {
  constructor(@Inject(DriversService) private readonly driversService: DriversService) {}

  @Get('me')
  @RequirePermissions(PERMISSIONS.DRIVER_SELF_READ)
  getMyDriverProfile(@CurrentUser() user: AuthenticatedUser): Promise<DriverDto> {
    return this.driversService.getDriverSelfProfile(user);
  }

  @Get('me/vehicle')
  @RequirePermissions(PERMISSIONS.DRIVER_SELF_VEHICLE_READ)
  getMyAssignedVehicle(@CurrentUser() user: AuthenticatedUser): Promise<DriverSelfVehicleDto> {
    return this.driversService.getDriverSelfVehicle(user);
  }

  @Patch('me/vehicle/location')
  @RequirePermissions(PERMISSIONS.DRIVER_SELF_VEHICLE_UPDATE)
  checkInMyVehicleLocation(
    @Body(new ZodValidationPipe(DriverManualCheckInSchema)) body: DriverManualCheckInInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<VehicleWithCurrentAssignmentDto> {
    return this.driversService.checkInDriverVehicleLocation(user, body, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }
}
