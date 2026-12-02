import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { OrderStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export class QueryOrdersDto {
  @ApiPropertyOptional({ enum: OrderStatus })
  @IsOptional()
  @IsEnum(OrderStatus)
  status?: OrderStatus;

  @ApiPropertyOptional({ example: '2026-11-01', description: 'Start date (YYYY-MM-DD in UTC+7)' })
  @IsOptional()
  @IsString()
  start_date?: string;

  @ApiPropertyOptional({ example: '2026-12-01', description: 'End date (YYYY-MM-DD in UTC+7)' })
  @IsOptional()
  @IsString()
  end_date?: string;

  @ApiPropertyOptional({ description: 'Filter orders containing a specific SKU UUID' })
  @IsOptional()
  @IsUUID()
  sku_id?: string;

  @ApiPropertyOptional({ description: 'Search by platform_order_id' })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ description: 'If "true", filter orders with zero COGS warning' })
  @IsOptional()
  @IsString()
  zero_cogs_only?: string;

  @ApiPropertyOptional({ example: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ example: 20, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class OverrideOrderItemDto {
  @ApiProperty({ description: 'OrderItem UUID' })
  @IsUUID()
  order_item_id: string;

  @ApiPropertyOptional({ example: 85000 })
  @IsOptional()
  @IsInt()
  @Min(0)
  actual_unit_price?: number;

  @ApiPropertyOptional({ example: 22000 })
  @IsOptional()
  @IsInt()
  @Min(0)
  unit_cogs_snapshot?: number;

  @ApiPropertyOptional({ example: 0.05 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(1)
  commission_rate_snapshot?: number;
}

export class OverrideOrderDto {
  @ApiProperty({ example: 'Cập nhật phí hoàn hàng thực tế từ đơn vị vận chuyển' })
  @IsString()
  @IsNotEmpty()
  reason: string;

  @ApiPropertyOptional({ example: 15000 })
  @IsOptional()
  @IsInt()
  @Min(0)
  return_shipping_cost?: number;

  @ApiPropertyOptional({ example: 3000 })
  @IsOptional()
  @IsInt()
  @Min(0)
  processing_fee_snap?: number;

  @ApiPropertyOptional({ example: 2000 })
  @IsOptional()
  @IsInt()
  @Min(0)
  packaging_fee_snap?: number;

  @ApiPropertyOptional({ example: 1500 })
  @IsOptional()
  @IsInt()
  @Min(0)
  other_program_fee_snap?: number;

  @ApiPropertyOptional({ example: 0.05 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(1)
  transaction_fee_rate_snap?: number;

  @ApiPropertyOptional({ type: [OverrideOrderItemDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OverrideOrderItemDto)
  items?: OverrideOrderItemDto[];
}
