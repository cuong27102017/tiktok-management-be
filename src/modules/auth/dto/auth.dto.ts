import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsNotEmpty, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class LoginDto {
  @ApiProperty({ example: 'admin' })
  @IsString()
  @IsNotEmpty()
  username: string;

  @ApiProperty({ example: 'ChangeMe@2026!' })
  @IsString()
  @IsNotEmpty()
  password: string;
}

export class CreateApiTokenDto {
  @ApiProperty({ example: 'Chrome Extension - Shop Inox PC 1' })
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(120)
  name: string;

  @ApiPropertyOptional({
    example: '2027-12-01T23:59:59+07:00',
    description: 'Optional expiration timestamp in ISO 8601',
  })
  @IsOptional()
  @IsDateString()
  expires_at?: string;
}
