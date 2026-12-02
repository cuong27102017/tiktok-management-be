import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import {
  ALLOW_API_TOKEN_KEY,
  IS_PUBLIC_KEY,
} from '../../../common/decorators/auth.decorators';
import { AuthService, JwtPayload } from '../auth.service';

@Injectable()
export class UnifiedAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly authService: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const authHeader: string | undefined = request.headers['authorization'];
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing or malformed Authorization header');
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      throw new UnauthorizedException('Bearer token is empty');
    }

    const allowApiToken = this.reflector.getAllAndOverride<boolean>(
      ALLOW_API_TOKEN_KEY,
      [context.getHandler(), context.getClass()],
    );

    // Extension API Token path (tks_...)
    if (token.startsWith('tks_')) {
      if (!allowApiToken) {
        throw new UnauthorizedException('API tokens are not permitted on this endpoint');
      }
      const principal = await this.authService.validateApiToken(token);
      if (!principal) {
        throw new UnauthorizedException('Invalid, expired, or revoked API token');
      }
      request.user = principal;
      return true;
    }

    // Web App JWT path
    try {
      const secret = this.configService.get<string>('JWT_ACCESS_SECRET', 'dev-access-secret');
      const payload = await this.jwtService.verifyAsync<JwtPayload>(token, { secret });
      const principal = await this.authService.validateJwtUser(payload.sub);
      if (!principal) {
        throw new UnauthorizedException('User account is inactive or not found');
      }
      request.user = principal;
      return true;
    } catch (err) {
      if (err instanceof UnauthorizedException) throw err;
      throw new UnauthorizedException('Invalid or expired access token');
    }
  }
}
