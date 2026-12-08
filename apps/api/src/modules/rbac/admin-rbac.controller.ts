import { Body, Controller, Get, Inject, Param, Put } from '@nestjs/common';
import { UserRole } from '@smart-fleet/shared/enums';
import { z } from 'zod';
import {
  RequestContext,
  type RequestContextData,
} from '../../common/decorators/request-context.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { PERMISSIONS } from './rbac.constants';
import {
  CurrentUser,
  RequirePermissions,
  Roles,
  type AuthenticatedUser,
} from './rbac.decorators';
import { RbacService, type PermissionDto, type RoleSummaryDto } from './rbac.service';

const roleIdParamSchema = z.string().uuid();
const updateRolePermissionsSchema = z.object({
  permissions: z.array(z.string().trim().min(1)).max(200),
});

@Controller('admin')
@Roles(UserRole.ADMIN)
@RequirePermissions(PERMISSIONS.ROLES_MANAGE)
export class AdminRbacController {
  constructor(@Inject(RbacService) private readonly rbacService: RbacService) {}

  @Get('roles')
  listRoles(): Promise<RoleSummaryDto[]> {
    return this.rbacService.listRoles();
  }

  @Get('permissions')
  listPermissions(): Promise<PermissionDto[]> {
    return this.rbacService.listPermissions();
  }

  @Put('roles/:roleId/permissions')
  updateRolePermissions(
    @Param('roleId', new ZodValidationPipe(roleIdParamSchema)) roleId: string,
    @Body(new ZodValidationPipe(updateRolePermissionsSchema))
    body: z.infer<typeof updateRolePermissionsSchema>,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<RoleSummaryDto> {
    return this.rbacService.updateRolePermissions(roleId, body.permissions, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }
}
