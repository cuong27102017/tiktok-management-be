import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { OrdersService } from './orders.service';
import { OverrideOrderDto, QueryOrdersDto } from './dto/orders.dto';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import { PERMISSIONS } from '../../common/constants/permissions';
import {
  AuthenticatedPrincipal,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';

@ApiTags('Orders')
@ApiBearerAuth('jwt')
@Controller('api/v1/orders')
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.ORDERS_READ)
  @ApiOperation({ summary: 'List orders with filters (status, start_date, end_date, sku_id, zero_cogs_only)' })
  listOrders(@Query() query: QueryOrdersDto) {
    return this.ordersService.listOrders(query);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.ORDERS_READ)
  @ApiOperation({ summary: 'Get order detail with formula breakdown, ledger entries, and audit logs' })
  getOrderDetail(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.ordersService.getOrderDetail(id);
  }

  @Patch(':id/override')
  @RequirePermissions(PERMISSIONS.ORDERS_OVERRIDE)
  @ApiOperation({ summary: 'Admin manual override of order financials (creates audit log + MANUAL_ADJUSTMENT ledger entry)' })
  overrideOrder(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: OverrideOrderDto,
    @CurrentUser() user: AuthenticatedPrincipal,
  ) {
    return this.ordersService.overrideOrder(id, dto, user.userId);
  }
}
