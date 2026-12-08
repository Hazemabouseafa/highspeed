import { Controller, Get, Inject } from '@nestjs/common';
import { SettingsService, type CompanyBrandAndPolicySettings } from './settings.service';

@Controller('settings')
export class SettingsController {
  constructor(
    @Inject(SettingsService) private readonly settingsService: SettingsService,
  ) {}

  @Get('public')
  getPublicSettings(): Promise<CompanyBrandAndPolicySettings> {
    return this.settingsService.getPublicSettings();
  }
}
