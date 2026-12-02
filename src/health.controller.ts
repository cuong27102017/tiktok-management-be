import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from './common/decorators/auth.decorators';
import { formatIsoVn } from './common/utils/timezone.util';

@ApiTags('Health')
@Controller('api/v1/health')
export class HealthController {
  @Public()
  @Get()
  @ApiOperation({ summary: 'Health check endpoint' })
  check() {
    return {
      status: 'ok',
      timestamp: formatIsoVn(new Date()),
      timezone: 'Asia/Ho_Chi_Minh',
    };
  }
}
