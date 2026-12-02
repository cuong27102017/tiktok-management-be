export const PERMISSIONS = {
  SETTINGS_READ: 'settings:read',
  SETTINGS_WRITE: 'settings:write',
  SYNC_WRITE: 'sync:write',
  CATALOG_READ: 'catalog:read',
  CATALOG_WRITE: 'catalog:write',
  COGS_READ: 'cogs:read',
  COGS_WRITE: 'cogs:write',
  ORDERS_READ: 'orders:read',
  ORDERS_OVERRIDE: 'orders:override',
  REPORTS_READ: 'reports:read',
} as const;

export type PermissionCode = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];
