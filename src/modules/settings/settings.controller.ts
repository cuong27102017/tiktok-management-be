import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SettingsService } from './settings.service';
import { CreateFeeConfigDto } from './dto/fee-settings.dto';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import { PERMISSIONS } from '../../common/constants/permissions';
import {
  AuthenticatedPrincipal,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';

@ApiTags('Settings')
@ApiBearerAuth('jwt')
@Controller('api/v1/settings/fees')
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.SETTINGS_READ)
  @ApiOperation({ summary: 'Get active fee configuration and full version history' })
  getFeeSettings() {
    return this.settingsService.getFeeSettings();
  }

  @Post()
  @RequirePermissions(PERMISSIONS.SETTINGS_WRITE)
  @ApiOperation({ summary: 'Create a new active fee configuration version (applies to future orders only)' })
  createFeeConfig(
    @Body() dto: CreateFeeConfigDto,
    @CurrentUser() user: AuthenticatedPrincipal,
  ) {
    return this.settingsService.createFeeConfig(dto, user.userId);
  }
}
