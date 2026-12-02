import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CatalogService } from './catalog.service';
import {
  AssignSkuCategoryDto,
  CreateCategoryDto,
  QuerySkusDto,
  UpdateCategoryDto,
  UpdateSkuCogsDto,
} from './dto/catalog.dto';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import { PERMISSIONS } from '../../common/constants/permissions';
import {
  AuthenticatedPrincipal,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';

@ApiTags('Catalog')
@ApiBearerAuth('jwt')
@Controller('api/v1')
export class CatalogController {
  constructor(private readonly catalogService: CatalogService) {}

  @Get('categories')
  @RequirePermissions(PERMISSIONS.CATALOG_READ)
  @ApiOperation({ summary: 'List all product categories' })
  listCategories() {
    return this.catalogService.listCategories();
  }

  @Post('categories')
  @RequirePermissions(PERMISSIONS.CATALOG_WRITE)
  @ApiOperation({ summary: 'Create a new product category' })
  createCategory(@Body() dto: CreateCategoryDto) {
    return this.catalogService.createCategory(dto);
  }

  @Patch('categories/:id')
  @RequirePermissions(PERMISSIONS.CATALOG_WRITE)
  @ApiOperation({ summary: 'Update a product category' })
  updateCategory(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateCategoryDto,
  ) {
    return this.catalogService.updateCategory(id, dto);
  }

  @Get('products')
  @RequirePermissions(PERMISSIONS.CATALOG_READ)
  @ApiQuery({ name: 'search', required: false })
  @ApiOperation({ summary: 'List synced products' })
  listProducts(@Query('search') search?: string) {
    return this.catalogService.listProducts(search);
  }

  @Get('skus')
  @RequirePermissions(PERMISSIONS.CATALOG_READ)
  @ApiOperation({ summary: 'List SKUs with category, listed price, variant attributes, and current COGS' })
  listSkus(@Query() query: QuerySkusDto) {
    return this.catalogService.listSkus(query);
  }

  @Patch('skus/:id/category')
  @RequirePermissions(PERMISSIONS.CATALOG_WRITE)
  @ApiOperation({ summary: 'Assign category_id to a SKU (and optionally its parent product)' })
  assignSkuCategory(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: AssignSkuCategoryDto,
  ) {
    return this.catalogService.assignSkuCategory(id, dto);
  }

  @Post('skus/:id/cogs')
  @RequirePermissions(PERMISSIONS.COGS_WRITE)
  @ApiOperation({ summary: 'Update SKU COGS and record cogs_history (does not modify past orders)' })
  updateSkuCogs(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateSkuCogsDto,
    @CurrentUser() user: AuthenticatedPrincipal,
  ) {
    return this.catalogService.updateSkuCogs(id, dto, user.userId);
  }

  @Get('skus/:id/cogs-history')
  @RequirePermissions(PERMISSIONS.COGS_READ)
  @ApiOperation({ summary: 'Get COGS change history for a SKU' })
  getSkuCogsHistory(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.catalogService.getSkuCogsHistory(id);
  }
}
