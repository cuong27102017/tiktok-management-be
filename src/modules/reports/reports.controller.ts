import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ReportsService } from './reports.service';
import { DashboardReportQueryDto } from './dto/reports.dto';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import { PERMISSIONS } from '../../common/constants/permissions';

@ApiTags('Reports')
@ApiBearerAuth('jwt')
@Controller('api/v1/reports')
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get('dashboard')
  @RequirePermissions(PERMISSIONS.REPORTS_READ)
  @ApiOperation({
    summary:
      'Financial dashboard report returning parallel EXPECTED & ACTUAL series from financial_ledger_entries (UTC+7)',
  })
  getDashboard(@Query() query: DashboardReportQueryDto) {
    return this.reportsService.getDashboardReport(query);
  }
}
