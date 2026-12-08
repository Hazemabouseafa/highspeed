import { Controller, Get, Inject } from '@nestjs/common';
import { Public } from '../rbac/rbac.decorators';
import { SettingsService, type CompanyBrandAndPolicySettings } from './settings.service';

@Controller('settings')
export class SettingsController {
  constructor(
    @Inject(SettingsService) private readonly settingsService: SettingsService,
  ) {}

  @Public()
  @Get('public')
  getPublicSettings(): Promise<CompanyBrandAndPolicySettings> {
    return this.settingsService.getPublicSettings();
  }
}
