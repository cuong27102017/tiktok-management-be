import {
  Injectable,
  UnauthorizedException,
  NotFoundException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as argon2 from 'argon2';
import * as crypto from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedPrincipal } from '../../common/decorators/current-user.decorator';
import { formatIsoVn } from '../../common/utils/timezone.util';
import { CreateApiTokenDto, LoginDto } from './dto/auth.dto';

export interface JwtPayload {
  sub: string;
  username: string;
  role: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  hashToken(rawToken: string): string {
    return crypto.createHash('sha256').update(rawToken).digest('hex');
  }

  async login(dto: LoginDto) {
    const user = await this.prisma.user.findUnique({
      where: { username: dto.username },
      include: {
        role: {
          include: {
            permissions: {
              include: { permission: true },
            },
          },
        },
      },
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedException('Invalid username or password');
    }

    const validPassword = await argon2.verify(user.passwordHash, dto.password);
    if (!validPassword) {
      throw new UnauthorizedException('Invalid username or password');
    }

    const accessToken = await this.signAccessToken({
      sub: user.id,
      username: user.username,
      role: user.role.code,
    });

    const refreshToken = await this.issueRefreshToken(user.id);
    const permissions = user.role.permissions.map((rp) => rp.permission.code);

    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: 900,
      refreshToken,
      user: {
        id: user.id,
        username: user.username,
        full_name: user.fullName,
        role: user.role.code,
        permissions,
      },
    };
  }

  async refresh(rawRefreshToken: string | undefined) {
    if (!rawRefreshToken) {
      throw new UnauthorizedException('Refresh token is missing');
    }

    const tokenHash = this.hashToken(rawRefreshToken);
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: {
        user: {
          include: {
            role: {
              include: {
                permissions: { include: { permission: true } },
              },
            },
          },
        },
      },
    });

    if (!stored || stored.revokedAt || stored.expiresAt <= new Date() || !stored.user.isActive) {
      throw new UnauthorizedException('Refresh token is invalid or expired');
    }

    // Rotate refresh token
    await this.prisma.refreshToken.update({
      where: { id: stored.id },
      data: { revokedAt: new Date() },
    });

    const newRefreshToken = await this.issueRefreshToken(stored.user.id);
    const accessToken = await this.signAccessToken({
      sub: stored.user.id,
      username: stored.user.username,
      role: stored.user.role.code,
    });

    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: 900,
      refreshToken: newRefreshToken,
    };
  }

  async logout(rawRefreshToken: string | undefined) {
    if (rawRefreshToken) {
      const tokenHash = this.hashToken(rawRefreshToken);
      await this.prisma.refreshToken.updateMany({
        where: { tokenHash, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    return { message: 'Logged out successfully' };
  }

  async validateJwtUser(userId: string): Promise<AuthenticatedPrincipal | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        role: {
          include: {
            permissions: { include: { permission: true } },
          },
        },
      },
    });

    if (!user || !user.isActive) {
      return null;
    }

    return {
      userId: user.id,
      username: user.username,
      fullName: user.fullName,
      roleCode: user.role.code,
      permissions: user.role.permissions.map((rp) => rp.permission.code),
      authType: 'jwt',
    };
  }

  async validateApiToken(rawToken: string): Promise<AuthenticatedPrincipal | null> {
    const tokenHash = this.hashToken(rawToken);
    const apiToken = await this.prisma.apiToken.findUnique({
      where: { tokenHash },
      include: {
        user: {
          include: {
            role: {
              include: {
                permissions: { include: { permission: true } },
              },
            },
          },
        },
      },
    });

    if (!apiToken || apiToken.revokedAt) {
      return null;
    }
    if (apiToken.expiresAt && apiToken.expiresAt <= new Date()) {
      return null;
    }
    if (!apiToken.user || !apiToken.user.isActive) {
      return null;
    }

    // Update lastUsedAt asynchronously (non-blocking)
    await this.prisma.apiToken.update({
      where: { id: apiToken.id },
      data: { lastUsedAt: new Date() },
    });

    return {
      userId: apiToken.user.id,
      username: apiToken.user.username,
      fullName: apiToken.user.fullName,
      roleCode: apiToken.user.role.code,
      permissions: apiToken.user.role.permissions.map((rp) => rp.permission.code),
      authType: 'api_token',
      apiTokenId: apiToken.id,
    };
  }

  async listApiTokens() {
    const tokens = await this.prisma.apiToken.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        user: { select: { id: true, username: true, fullName: true } },
      },
    });

    return tokens.map((t) => ({
      id: t.id,
      name: t.name,
      token_prefix: t.tokenPrefix,
      created_by: {
        id: t.user.id,
        username: t.user.username,
        full_name: t.user.fullName,
      },
      last_used_at: formatIsoVn(t.lastUsedAt),
      expires_at: formatIsoVn(t.expiresAt),
      revoked_at: formatIsoVn(t.revokedAt),
      is_active: !t.revokedAt && (!t.expiresAt || t.expiresAt > new Date()),
      created_at: formatIsoVn(t.createdAt),
    }));
  }

  async createApiToken(userId: string, dto: CreateApiTokenDto) {
    const rawSecret = crypto.randomBytes(24).toString('hex');
    const plainToken = `tks_${rawSecret}`;
    const tokenPrefix = plainToken.slice(0, 12);
    const tokenHash = this.hashToken(plainToken);

    const created = await this.prisma.apiToken.create({
      data: {
        userId,
        name: dto.name,
        tokenPrefix,
        tokenHash,
        expiresAt: dto.expires_at ? new Date(dto.expires_at) : null,
      },
    });

    return {
      id: created.id,
      name: created.name,
      token_prefix: created.tokenPrefix,
      plain_token: plainToken,
      expires_at: formatIsoVn(created.expiresAt),
      created_at: formatIsoVn(created.createdAt),
    };
  }

  async revokeApiToken(id: string) {
    const existing = await this.prisma.apiToken.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException(`API token ${id} not found`);
    }

    const updated = await this.prisma.apiToken.update({
      where: { id },
      data: { revokedAt: new Date() },
    });

    return {
      id: updated.id,
      token_prefix: updated.tokenPrefix,
      revoked_at: formatIsoVn(updated.revokedAt),
    };
  }

  private async signAccessToken(payload: JwtPayload): Promise<string> {
    const secret = this.configService.get<string>('JWT_ACCESS_SECRET', 'dev-access-secret');
    const expiresIn = this.configService.get<string>('JWT_ACCESS_EXPIRES_IN', '15m');
    return this.jwtService.signAsync(payload, {
      secret,
      expiresIn: expiresIn as any,
    });
  }

  private async issueRefreshToken(userId: string): Promise<string> {
    const rawToken = crypto.randomBytes(40).toString('hex');
    const tokenHash = this.hashToken(rawToken);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

    await this.prisma.refreshToken.create({
      data: {
        userId,
        tokenHash,
        expiresAt,
      },
    });

    return rawToken;
  }
}
