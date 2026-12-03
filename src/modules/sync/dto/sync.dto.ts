import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { OrderStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';

// ============================================================================
// 1. SYNC PRODUCTS DTO
// ============================================================================

export class SyncSkuInputDto {
  @ApiPropertyOptional({ example: '1729384756102938', nullable: true })
  @IsOptional()
  @IsString()
  platform_sku_id?: string | null;

  @ApiPropertyOptional({ example: 'DC-INOX-45-1LI', nullable: true })
  @IsOptional()
  @IsString()
  seller_sku?: string | null;

  @ApiPropertyOptional({ example: '45cm - 1li', default: 'Mặc định' })
  @IsOptional()
  @IsString()
  variant_name?: string | null;

  @ApiPropertyOptional({ example: { length: '45cm', width: '1li' } })
  @IsOptional()
  @IsObject()
  variant_attributes?: Record<string, any> | null;

  @ApiProperty({ example: 120000 })
  @IsInt()
  @Min(0)
  listed_price: number;
}

export class SyncProductInputDto {
  @ApiProperty({ example: '1729384756000001' })
  @IsString()
  @IsNotEmpty()
  platform_product_id: string;

  @ApiProperty({ example: 'Dây chuyền inox trơn không gỉ' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: true })
  @IsBoolean()
  is_active: boolean;

  @ApiPropertyOptional({
    example: 120000,
    description: 'Product-level listed price in VNĐ (used when skus array is omitted/empty)',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  listed_price?: number;

  @ApiPropertyOptional({ type: [SyncSkuInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SyncSkuInputDto)
  skus?: SyncSkuInputDto[];
}

export class SyncProductsRequestDto {
  @ApiProperty({ example: '1.0.0' })
  @IsString()
  @IsNotEmpty()
  extension_version: string;

  @ApiProperty({ type: [SyncProductInputDto], maxItems: 100 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => SyncProductInputDto)
  products: SyncProductInputDto[];
}

// ============================================================================
// 2. SYNC ORDERS DTO
// ============================================================================

export class SyncOrderItemInputDto {
  @ApiPropertyOptional({ example: '1729384756000001', nullable: true })
  @IsOptional()
  @IsString()
  platform_product_id?: string | null;

  @ApiPropertyOptional({ example: '1729384756000001', nullable: true, description: 'Alias for platform_product_id' })
  @IsOptional()
  @IsString()
  product_id?: string | null;

  @ApiPropertyOptional({ example: '1729384756102938', nullable: true })
  @IsOptional()
  @IsString()
  platform_sku_id?: string | null;

  @ApiPropertyOptional({ example: 'DC-INOX-45-1LI', nullable: true })
  @IsOptional()
  @IsString()
  seller_sku?: string | null;

  @ApiPropertyOptional({ example: 'Dây chuyền inox trơn không gỉ', nullable: true })
  @IsOptional()
  @IsString()
  product_name?: string | null;

  @ApiPropertyOptional({ example: 'Dây chuyền inox trơn 45cm 1li' })
  @IsOptional()
  @IsString()
  raw_sku_name?: string | null;

  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  quantity: number;

  @ApiPropertyOptional({ example: 89000, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  actual_unit_price?: number | null;
}

export class SyncOrderInputDto {
  @ApiProperty({ example: '577123456789012345' })
  @IsString()
  @IsNotEmpty()
  platform_order_id: string;

  @ApiProperty({ enum: OrderStatus, example: OrderStatus.COMPLETED })
  @IsEnum(OrderStatus)
  status: OrderStatus;

  @ApiPropertyOptional({ example: '2026-11-28T14:20:00+07:00', nullable: true })
  @IsOptional()
  @IsDateString()
  ordered_at?: string | null;

  @ApiPropertyOptional({ example: '2026-11-29T10:05:00+07:00', nullable: true })
  @IsOptional()
  @IsDateString()
  completed_at?: string | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  @IsOptional()
  @IsDateString()
  refunded_at?: string | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  @IsOptional()
  @IsString()
  return_reason?: string | null;

  @ApiPropertyOptional({
    example: 88015,
    nullable: true,
    description: 'Actual settlement revenue from TikTok (signed integer VND); null if not yet settled',
  })
  @IsOptional()
  @IsInt()
  revenue?: number | null;

  @ApiPropertyOptional({
    example: 20985,
    nullable: true,
    description: 'Total TikTok platform fees (non-negative integer VND)',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  total_fees?: number | null;

  @ApiPropertyOptional({
    example: 109000,
    nullable: true,
    description: 'Gross earning amount before fees (VND)',
  })
  @IsOptional()
  @IsInt()
  gross_amount?: number | null;

  @ApiPropertyOptional({
    example: 1,
    nullable: true,
    description: 'TikTok settlement status (1: Pending, 2: Settled)',
  })
  @IsOptional()
  @IsInt()
  settlement_status?: number | null;

  @ApiProperty({ type: [SyncOrderItemInputDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => SyncOrderItemInputDto)
  items: SyncOrderItemInputDto[];
}

export class SyncOrdersRequestDto {
  @ApiProperty({ example: '1.0.0' })
  @IsString()
  @IsNotEmpty()
  extension_version: string;

  @ApiProperty({ type: [SyncOrderInputDto], maxItems: 100 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => SyncOrderInputDto)
  orders: SyncOrderInputDto[];
}

// ============================================================================
// SYNC RESPONSE DTO (Swagger documentation)
// ============================================================================

export class SyncErrorItemDto {
  @ApiProperty({ example: '577123456789012999' })
  reference_id: string;

  @ApiProperty({ example: 'SKU_NOT_FOUND' })
  error_code: string;

  @ApiProperty({ example: "SKU 'DC-INOX-50-2LI' chưa tồn tại. Vui lòng sync màn hình Sản phẩm trước." })
  message: string;
}

export class SyncBatchResponseDto {
  @ApiProperty({ example: 10 })
  total: number;

  @ApiProperty({ example: 8 })
  success_count: number;

  @ApiProperty({ example: 2 })
  failed_count: number;

  @ApiProperty({ example: 5 })
  inserted: number;

  @ApiProperty({ example: 3 })
  updated: number;

  @ApiProperty({ type: [SyncErrorItemDto] })
  errors: SyncErrorItemDto[];
}
