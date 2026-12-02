import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsDateString,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export class CategoryCommissionRateInputDto {
  @ApiProperty({ example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890' })
  @IsUUID()
  category_id: string;

  @ApiProperty({ example: 0.05, description: 'Commission rate as decimal (e.g. 0.0500 = 5%)' })
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(1)
  commission_rate: number;
}

export class CreateFeeConfigDto {
  @ApiProperty({ example: 0.05, description: 'Transaction fee rate as decimal (NUMERIC(5,4))' })
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(1)
  transaction_fee_rate: number;

  @ApiProperty({ example: 3000, description: 'Order processing fee in VNĐ (integer)' })
  @IsInt()
  @Min(0)
  processing_fee: number;

  @ApiProperty({ example: 2000, description: 'Packaging fee in VNĐ (integer)' })
  @IsInt()
  @Min(0)
  packaging_fee: number;

  @ApiPropertyOptional({ example: 0.02, default: 0, description: 'Other program % fee (e.g. Freeship Xtra)' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(1)
  other_program_rate?: number;

  @ApiPropertyOptional({ example: 0, default: 0, description: 'Other program fixed fee in VNĐ' })
  @IsOptional()
  @IsInt()
  @Min(0)
  other_program_fixed?: number;

  @ApiPropertyOptional({ example: '2026-12-01T00:00:00+07:00' })
  @IsOptional()
  @IsDateString()
  effective_from?: string;

  @ApiPropertyOptional({ example: 'Cập nhật biểu phí TikTok Shop tháng 12/2026' })
  @IsOptional()
  @IsString()
  note?: string;

  @ApiProperty({ type: [CategoryCommissionRateInputDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CategoryCommissionRateInputDto)
  commission_rates: CategoryCommissionRateInputDto[];
}
