import { PrismaClient, Prisma } from '@prisma/client';
import * as argon2 from 'argon2';

const prisma = new PrismaClient();

const PERMISSIONS: Array<{ code: string; description: string }> = [
  { code: 'settings:read', description: 'View fee configurations and API tokens' },
  { code: 'settings:write', description: 'Create/update fee configurations and API tokens' },
  { code: 'sync:write', description: 'Push product and order sync batches' },
  { code: 'catalog:read', description: 'View categories, products, and SKUs' },
  { code: 'catalog:write', description: 'Create/update categories and assign SKU categories' },
  { code: 'cogs:read', description: 'View SKU COGS history' },
  { code: 'cogs:write', description: 'Update SKU COGS' },
  { code: 'orders:read', description: 'View orders, breakdown, and ledger history' },
  { code: 'orders:override', description: 'Manually override order financials' },
  { code: 'reports:read', description: 'View financial dashboard reports' },
];

const ROLES: Array<{ code: string; name: string; description: string; permissions: string[] }> = [
  {
    code: 'ADMIN',
    name: 'Administrator',
    description: 'Full access to all modules including fee settings, API tokens, and order overrides',
    permissions: PERMISSIONS.map((p) => p.code),
  },
  {
    code: 'STAFF',
    name: 'Operations Staff',
    description: 'Can manage catalog, COGS, sync data, and view orders/reports',
    permissions: [
      'sync:write',
      'catalog:read',
      'catalog:write',
      'cogs:read',
      'cogs:write',
      'orders:read',
      'reports:read',
      'settings:read',
    ],
  },
  {
    code: 'VIEWER',
    name: 'Read-Only Viewer',
    description: 'Read-only access to catalog, orders, and reports',
    permissions: [
      'catalog:read',
      'cogs:read',
      'orders:read',
      'reports:read',
      'settings:read',
    ],
  },
];

const DEFAULT_CATEGORIES: Array<{ code: string; name: string; description: string; defaultCommission: string }> = [
  {
    code: 'DAY_CHUYEN',
    name: 'Dây chuyền',
    description: 'Dây chuyền inox, mặt dây chuyền',
    defaultCommission: '0.0500',
  },
  {
    code: 'NHAN',
    name: 'Nhẫn',
    description: 'Nhẫn inox nam/nữ, nhẫn cặp',
    defaultCommission: '0.0500',
  },
  {
    code: 'LAC_TAY',
    name: 'Lắc tay',
    description: 'Lắc tay, vòng tay inox',
    defaultCommission: '0.0500',
  },
  {
    code: 'BONG_TAI',
    name: 'Bông tai',
    description: 'Bông tai, khuyên tai inox',
    defaultCommission: '0.0500',
  },
  {
    code: 'KHAC',
    name: 'Khác',
    description: 'Phụ kiện trang sức inox khác, hộp quà',
    defaultCommission: '0.0400',
  },
];

async function main() {
  console.log('Seeding database...');

  // 1. Seed Permissions
  const permissionMap = new Map<string, string>();
  for (const perm of PERMISSIONS) {
    const record = await prisma.permission.upsert({
      where: { code: perm.code },
      update: { description: perm.description },
      create: perm,
    });
    permissionMap.set(record.code, record.id);
  }

  // 2. Seed Roles & RolePermissions
  const roleMap = new Map<string, string>();
  for (const roleDef of ROLES) {
    const role = await prisma.role.upsert({
      where: { code: roleDef.code },
      update: { name: roleDef.name, description: roleDef.description },
      create: {
        code: roleDef.code,
        name: roleDef.name,
        description: roleDef.description,
      },
    });
    roleMap.set(role.code, role.id);

    for (const permCode of roleDef.permissions) {
      const permissionId = permissionMap.get(permCode);
      if (!permissionId) continue;
      await prisma.rolePermission.upsert({
        where: {
          roleId_permissionId: {
            roleId: role.id,
            permissionId,
          },
        },
        update: {},
        create: {
          roleId: role.id,
          permissionId,
        },
      });
    }
  }

  // 3. Seed Admin User (Argon2id)
  const adminUsername = process.env.SEED_ADMIN_USERNAME || 'admin';
  const adminPassword = process.env.SEED_ADMIN_PASSWORD || 'ChangeMe@2026!';
  const adminFullName = process.env.SEED_ADMIN_FULL_NAME || 'System Administrator';
  const adminRoleId = roleMap.get('ADMIN')!;

  const existingAdmin = await prisma.user.findUnique({
    where: { username: adminUsername },
  });

  let adminUserId: string;
  if (!existingAdmin) {
    const passwordHash = await argon2.hash(adminPassword, {
      type: argon2.argon2id,
    });
    const createdAdmin = await prisma.user.create({
      data: {
        username: adminUsername,
        passwordHash,
        fullName: adminFullName,
        roleId: adminRoleId,
        isActive: true,
      },
    });
    adminUserId = createdAdmin.id;
    console.log(`Created ADMIN user: ${adminUsername}`);
  } else {
    adminUserId = existingAdmin.id;
    console.log(`ADMIN user already exists: ${adminUsername}`);
  }

  // 4. Seed 5 Default Product Categories
  const categoryRecords: Array<{ id: string; code: string; defaultCommission: string }> = [];
  for (const cat of DEFAULT_CATEGORIES) {
    const record = await prisma.productCategory.upsert({
      where: { code: cat.code },
      update: { name: cat.name, description: cat.description },
      create: {
        code: cat.code,
        name: cat.name,
        description: cat.description,
      },
    });
    categoryRecords.push({
      id: record.id,
      code: record.code,
      defaultCommission: cat.defaultCommission,
    });
  }

  // 5. Seed initial active FeeConfig (version 1) if none exists
  const existingFeeConfig = await prisma.feeConfig.findFirst({
    where: { isActive: true },
  });

  if (!existingFeeConfig) {
    await prisma.feeConfig.create({
      data: {
        version: 1,
        isActive: true,
        transactionFeeRate: new Prisma.Decimal('0.0500'), // 5.00%
        processingFee: BigInt(3000), // 3,000 VND
        packagingFee: BigInt(2000), // 2,000 VND
        otherProgramRate: new Prisma.Decimal('0.0000'),
        otherProgramFixed: BigInt(0),
        note: 'Initial default TikTok Shop fee configuration (v1)',
        createdById: adminUserId,
        commissionRates: {
          create: categoryRecords.map((cat) => ({
            categoryId: cat.id,
            commissionRate: new Prisma.Decimal(cat.defaultCommission),
          })),
        },
      },
    });
    console.log('Created initial active FeeConfig v1');
  }

  console.log('Database seeding completed successfully.');
}

main()
  .catch((e) => {
    console.error('Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
