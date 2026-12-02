import { createParamDecorator, ExecutionContext } from '@nestjs/common';

export interface AuthenticatedPrincipal {
  userId: string;
  username: string;
  fullName: string;
  roleCode: string;
  permissions: string[];
  authType: 'jwt' | 'api_token';
  apiTokenId?: string;
}

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedPrincipal => {
    const request = ctx.switchToHttp().getRequest();
    return request.user;
  },
);
