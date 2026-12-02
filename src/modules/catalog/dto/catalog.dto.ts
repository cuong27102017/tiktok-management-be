import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsDateString,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateCategoryDto {
  @ApiProperty({ example: 'DAY_CHUYEN_TITAN' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  code: string;

  @ApiProperty({ example: 'Dây chuyền Titan' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  @ApiPropertyOptional({ example: 'Dây chuyền chất liệu titan cao cấp' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({
    example: 0.05,
    description: 'Default commission rate as decimal (e.g. 0.0500 = 5%)',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(1)
  default_commission_rate?: number;
}

export class UpdateCategoryDto {
  @ApiPropertyOptional({ example: 'Dây chuyền Inox 316L' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  @ApiPropertyOptional({
    example: 0.06,
    description: 'Default commission rate as decimal (e.g. 0.0600 = 6%)',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(1)
  default_commission_rate?: number;
}

export class AssignSkuCategoryDto {
  @ApiProperty({ example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890' })
  @IsUUID()
  category_id: string;

  @ApiPropertyOptional({
    default: false,
    description: 'If true, also assigns this category to the parent product and all its sibling SKUs',
  })
  @IsOptional()
  @IsBoolean()
  apply_to_product?: boolean;
}

export class UpdateSkuCogsDto {
  @ApiPropertyOptional({ example: 25000, description: 'New COGS in VNĐ (integer >= 0)' })
  @IsOptional()
  @IsInt()
  @Min(0)
  cogs?: number;

  @ApiPropertyOptional({ example: 25000, description: 'Alias for cogs in VNĐ (integer >= 0)' })
  @IsOptional()
  @IsInt()
  @Min(0)
  cogs_amount?: number;

  @ApiPropertyOptional({ example: '2026-12-01T00:00:00+07:00' })
  @IsOptional()
  @IsDateString()
  effective_from?: string;

  @ApiPropertyOptional({ example: 'Lô nhập mới tháng 12' })
  @IsOptional()
  @IsString()
  note?: string;
}

export class QuerySkusDto {
  @ApiPropertyOptional({ description: 'Search by seller_sku, platform_sku_id, variant_name, or product name' })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ description: 'Filter by category UUID' })
  @IsOptional()
  @IsUUID()
  category_id?: string;

  @ApiPropertyOptional({ description: 'If "true", return only SKUs missing a category' })
  @IsOptional()
  @IsString()
  missing_category?: string;

  @ApiPropertyOptional({ description: 'If "true", return only SKUs with current_cogs = 0' })
  @IsOptional()
  @IsString()
  zero_cogs?: string;
}
