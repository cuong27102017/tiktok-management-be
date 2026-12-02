import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { CreateApiTokenDto, LoginDto } from './dto/auth.dto';
import { Public, RequirePermissions } from '../../common/decorators/auth.decorators';
import {
  AuthenticatedPrincipal,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { PERMISSIONS } from '../../common/constants/permissions';

const REFRESH_COOKIE_NAME = 'refresh_token';

@ApiTags('Auth')
@Controller('api/v1/auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly configService: ConfigService,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Login with username/password (returns JWT + sets HttpOnly refresh cookie)' })
  async login(@Body() dto: LoginDto, @Res({ passthrough: true }) res: Response) {
    const result = await this.authService.login(dto);
    this.setRefreshCookie(res, result.refreshToken);
    return {
      access_token: result.access_token,
      token_type: result.token_type,
      expires_in: result.expires_in,
      user: result.user,
    };
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Refresh access token using HttpOnly refresh cookie' })
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
    const result = await this.authService.refresh(rawRefreshToken);
    this.setRefreshCookie(res, result.refreshToken);
    return {
      access_token: result.access_token,
      token_type: result.token_type,
      expires_in: result.expires_in,
    };
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('jwt')
  @ApiOperation({ summary: 'Logout and clear refresh cookie' })
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
    const result = await this.authService.logout(rawRefreshToken);
    res.clearCookie(REFRESH_COOKIE_NAME, {
      httpOnly: true,
      secure: this.configService.get<string>('COOKIE_SECURE') === 'true',
      sameSite: (this.configService.get<string>('COOKIE_SAME_SITE', 'lax') as any),
      path: '/api/v1/auth',
    });
    return result;
  }

  @Get('me')
  @ApiBearerAuth('jwt')
  @ApiOperation({ summary: 'Get current authenticated user profile and permissions' })
  me(@CurrentUser() user: AuthenticatedPrincipal) {
    return {
      id: user.userId,
      username: user.username,
      full_name: user.fullName,
      role: user.roleCode,
      permissions: user.permissions,
    };
  }

  private setRefreshCookie(res: Response, token: string) {
    const secure = this.configService.get<string>('COOKIE_SECURE') === 'true';
    const sameSite = this.configService.get<string>('COOKIE_SAME_SITE', 'lax') as
      | 'lax'
      | 'strict'
      | 'none';
    res.cookie(REFRESH_COOKIE_NAME, token, {
      httpOnly: true,
      secure,
      sameSite,
      path: '/api/v1/auth',
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    });
  }
}

@ApiTags('API Tokens')
@ApiBearerAuth('jwt')
@Controller('api/v1/settings/api-tokens')
export class ApiTokensController {
  constructor(private readonly authService: AuthService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.SETTINGS_READ)
  @ApiOperation({ summary: 'List extension API tokens (prefix only)' })
  list() {
    return this.authService.listApiTokens();
  }

  @Post()
  @RequirePermissions(PERMISSIONS.SETTINGS_WRITE)
  @ApiOperation({ summary: 'Create new extension API token (plain token shown once)' })
  create(
    @CurrentUser() user: AuthenticatedPrincipal,
    @Body() dto: CreateApiTokenDto,
  ) {
    return this.authService.createApiToken(user.userId, dto);
  }

  @Delete(':id')
  @RequirePermissions(PERMISSIONS.SETTINGS_WRITE)
  @ApiOperation({ summary: 'Revoke an extension API token immediately' })
  revoke(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.authService.revokeApiToken(id);
  }
}
