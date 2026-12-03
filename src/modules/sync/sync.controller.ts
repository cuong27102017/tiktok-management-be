import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { SyncService } from './sync.service';
import {
  SyncBatchResponseDto,
  SyncOrdersRequestDto,
  SyncProductsRequestDto,
} from './dto/sync.dto';
import {
  AllowApiToken,
  RequirePermissions,
} from '../../common/decorators/auth.decorators';
import { PERMISSIONS } from '../../common/constants/permissions';
import {
  AuthenticatedPrincipal,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';

@ApiTags('Sync')
@Controller('api/v1/sync')
export class SyncController {
  constructor(private readonly syncService: SyncService) {}

  @Post('products')
  @HttpCode(HttpStatus.OK)
  @AllowApiToken()
  @RequirePermissions(PERMISSIONS.SYNC_WRITE)
  @ApiBearerAuth('api-token')
  @ApiHeader({ name: 'X-Extension-Version', required: false, example: '1.0.0' })
  @ApiOperation({ summary: 'Batch upsert products & SKUs from Chrome Extension (max 100/req, partial success)' })
  @ApiResponse({ status: 200, type: SyncBatchResponseDto })
  @ApiResponse({ status: 400, description: 'Invalid payload or > 100 products' })
  syncProducts(
    @Body() dto: SyncProductsRequestDto,
    @CurrentUser() user: AuthenticatedPrincipal,
    @Headers('x-extension-version') extVersion?: string,
  ) {
    return this.syncService.syncProducts(dto, user, extVersion);
  }

  @Post('orders')
  @HttpCode(HttpStatus.OK)
  @AllowApiToken()
  @RequirePermissions(PERMISSIONS.SYNC_WRITE)
  @ApiBearerAuth('api-token')
  @ApiHeader({ name: 'X-Extension-Version', required: false, example: '1.0.0' })
  @ApiOperation({ summary: 'Batch upsert orders, compute COGS, and sync inline settlement revenue/fees/profit (max 100/req, partial success)' })
  @ApiResponse({ status: 200, type: SyncBatchResponseDto })
  @ApiResponse({ status: 400, description: 'Invalid payload or > 100 orders' })
  syncOrders(
    @Body() dto: SyncOrdersRequestDto,
    @CurrentUser() user: AuthenticatedPrincipal,
    @Headers('x-extension-version') extVersion?: string,
  ) {
    return this.syncService.syncOrders(dto, user, extVersion);
  }
}
