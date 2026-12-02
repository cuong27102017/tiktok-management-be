import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, IsUUID } from 'class-validator';

export class DashboardReportQueryDto {
  @ApiPropertyOptional({
    example: '2026-11-01',
    description: 'Start date (YYYY-MM-DD in Asia/Ho_Chi_Minh UTC+7)',
  })
  @IsOptional()
  @IsString()
  start_date?: string;

  @ApiPropertyOptional({
    example: '2026-12-01',
    description: 'End date (YYYY-MM-DD in Asia/Ho_Chi_Minh UTC+7)',
  })
  @IsOptional()
  @IsString()
  end_date?: string;

  @ApiPropertyOptional({ enum: ['day', 'month'], default: 'day' })
  @IsOptional()
  @IsIn(['day', 'month'])
  group_by?: 'day' | 'month';

  @ApiPropertyOptional({ description: 'Optional category UUID filter (pro-rated across multi-category orders)' })
  @IsOptional()
  @IsUUID()
  category_id?: string;
}
