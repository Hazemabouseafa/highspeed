import { Controller, Get, Inject } from '@nestjs/common';
import { UserRole } from '@smart-fleet/shared/enums';
import { PERMISSIONS } from '../rbac/rbac.constants';
import {
  CurrentUser,
  RequirePermissions,
  Roles,
  type AuthenticatedUser,
} from '../rbac/rbac.decorators';
import type { RealtimeSnapshotDto } from './realtime.types';
import { RealtimeSnapshotService } from './realtime-snapshot.service';

@Controller('realtime')
@Roles(UserRole.CUSTOMER, UserRole.DRIVER, UserRole.ADMIN)
export class RealtimeController {
  constructor(
    @Inject(RealtimeSnapshotService)
    private readonly snapshotService: RealtimeSnapshotService,
  ) {}

  @Get('snapshot')
  @RequirePermissions(PERMISSIONS.PROFILE_READ)
  getSnapshot(@CurrentUser() user: AuthenticatedUser): Promise<RealtimeSnapshotDto> {
    return this.snapshotService.getSnapshotForUser(user);
  }
}
