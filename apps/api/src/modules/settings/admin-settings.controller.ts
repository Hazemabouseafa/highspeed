import { Body, Controller, Get, Inject, Patch } from '@nestjs/common';
import { UserRole } from '@smart-fleet/shared/enums';
import {
  systemSettingsPatchSchema,
  type SystemSettingsPatchInput,
} from '@smart-fleet/shared/schemas/booking';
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
  SettingsService,
  type CompanyBrandAndPolicySettings,
} from './settings.service';

@Controller('admin/settings')
@Roles(UserRole.ADMIN)
@RequirePermissions(PERMISSIONS.SETTINGS_MANAGE)
export class AdminSettingsController {
  constructor(
    @Inject(SettingsService) private readonly settingsService: SettingsService,
  ) {}

  @Get()
  getAdminSettings(): Promise<CompanyBrandAndPolicySettings> {
    return this.settingsService.getCompanySettings();
  }

  @Patch()
  updateAdminSettings(
    @Body(new ZodValidationPipe(systemSettingsPatchSchema)) body: SystemSettingsPatchInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<CompanyBrandAndPolicySettings> {
    return this.settingsService.upsertCompanySettings(body, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }
}
