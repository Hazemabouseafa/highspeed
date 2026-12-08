import { Controller, Get, Inject } from '@nestjs/common';
import { UserRole } from '@smart-fleet/shared/enums';
import { PERMISSIONS } from '../rbac/rbac.constants';
import {
  CurrentUser,
  RequirePermissions,
  Roles,
  type AuthenticatedUser,
} from '../rbac/rbac.decorators';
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
}
