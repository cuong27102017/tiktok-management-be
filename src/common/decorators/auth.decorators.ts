import { SetMetadata } from '@nestjs/common';

export const PERMISSIONS_KEY = 'required_permissions';
export const RequirePermissions = (...permissions: string[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);

export const IS_PUBLIC_KEY = 'is_public';
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

export const ALLOW_API_TOKEN_KEY = 'allow_api_token';
export const AllowApiToken = () => SetMetadata(ALLOW_API_TOKEN_KEY, true);
