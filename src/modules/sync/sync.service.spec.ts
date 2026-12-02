import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { OrderStatus, Prisma } from '@prisma/client';
import { SyncService } from './sync.service';
import {
  SyncOrdersRequestDto,
  SyncProductsRequestDto,
} from './dto/sync.dto';

describe('SyncService & Batch Validation (BE-06, BE-07, BE-10)', () => {
  describe('Batch Size Limit (max 100 items -> 400 Bad Request)', () => {
    it('rejects > 100 orders in POST /api/v1/sync/orders payload', async () => {
      const orders = Array.from({ length: 101 }, (_, idx) => ({
        platform_order_id: `ORD-${idx}`,
        status: OrderStatus.COMPLETED,
        ordered_at: '2026-11-28T14:20:00+07:00',
        items: [
          {
            platform_sku_id: 'SKU-1',
            seller_sku: 'DC-01',
            raw_sku_name: 'Dây chuyền',
            quantity: 1,
            actual_unit_price: 89000,
          },
        ],
      }));

      const dto = plainToInstance(SyncOrdersRequestDto, {
        extension_version: '1.0.0',
        orders,
      });

      const errors = await validate(dto);
      expect(errors.length).toBeGreaterThan(0);
      expect(errors.some((e) => e.property === 'orders')).toBe(true);
    });

    it('rejects > 100 products', async () => {
      const prodDto = plainToInstance(SyncProductsRequestDto, {
        extension_version: '1.0.0',
        products: Array.from({ length: 101 }, (_, i) => ({
          platform_product_id: `P-${i}`,
          name: 'Test',
          is_active: true,
          skus: [
            {
              seller_sku: `S-${i}`,
              variant_name: 'Default',
              listed_price: 100000,
            },
          ],
        })),
      });

      expect((await validate(prodDto)).length).toBeGreaterThan(0);
    });

    it('accepts seller_sku: null in syncProducts payload when platform_sku_id is present', async () => {
      const prodDto = plainToInstance(SyncProductsRequestDto, {
        extension_version: '1.0.0',
        products: [
          {
            platform_product_id: '1729384756000001',
            name: 'Dây chuyền inox trơn',
            is_active: true,
            skus: [
              {
                platform_sku_id: '1729384756102938',
                seller_sku: null,
                variant_name: 'Mặc định',
                variant_attributes: {},
                listed_price: 120000,
              },
            ],
          },
        ],
      });

      const errors = await validate(prodDto);
      expect(errors).toHaveLength(0);
    });

    it('accepts product-level syncProducts without skus array and order item with platform_product_id', async () => {
      const prodDto = plainToInstance(SyncProductsRequestDto, {
        extension_version: '1.0.0',
        products: [
          {
            platform_product_id: '1729384756000001',
            name: 'Dây chuyền inox trơn',
            is_active: true,
            listed_price: 120000,
          },
        ],
      });
      expect(await validate(prodDto)).toHaveLength(0);

      const orderDto = plainToInstance(SyncOrdersRequestDto, {
        extension_version: '1.0.0',
        orders: [
          {
            platform_order_id: 'ORD-PROD-LEVEL',
            status: OrderStatus.COMPLETED,
            ordered_at: '2026-12-01T10:00:00+07:00',
            items: [
              {
                platform_product_id: '1729384756000001',
                raw_sku_name: 'Dây chuyền inox - 50cm',
                quantity: 1,
                actual_unit_price: 89000,
              },
            ],
          },
        ],
      });
      expect(await validate(orderDto)).toHaveLength(0);
    });
  });

  describe('Partial Success, SKU validation & is_manual_override protection', () => {
    const principal = {
      userId: 'user-1',
      username: 'admin',
      fullName: 'Admin',
      roleCode: 'ADMIN',
      permissions: ['sync:write'],
      authType: 'api_token' as const,
      apiTokenId: 'token-1',
    };

    it('returns partial success with SKU_NOT_FOUND and SKU_MISSING_CATEGORY on syncOrders', async () => {
      const mockTx = {
        order: {
          findUnique: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockImplementation(({ data }) =>
            Promise.resolve({ id: 'order-created-1', ...data }),
          ),
        },
        sku: {
          findUnique: jest.fn().mockImplementation(({ where }) => {
            if (where.platformSkuId === 'SKU_OK' || where.sellerSku === 'SKU_OK') {
              return Promise.resolve({
                id: 'sku-uuid-1',
                sellerSku: 'SKU_OK',
                categoryId: 'cat-1',
                currentCogs: 0n, // zero COGS allowed!
              });
            }
            if (where.sellerSku === 'SKU_NO_CAT') {
              return Promise.resolve({
                id: 'sku-uuid-2',
                sellerSku: 'SKU_NO_CAT',
                categoryId: null,
                currentCogs: 20000n,
              });
            }
            return Promise.resolve(null);
          }),
        },
      };

      const mockPrisma: any = {
        $transaction: jest.fn((cb) => cb(mockTx)),
        syncLog: { create: jest.fn().mockResolvedValue({ id: 'log-1' }) },
      };

      const mockLedger: any = {
        applyStatusTransition: jest.fn().mockResolvedValue(undefined),
      };

      const mockSettings: any = {
        getActiveFeeConfigRaw: jest.fn().mockResolvedValue({
          id: 'fee-1',
          version: 1,
          transactionFeeRate: new Prisma.Decimal('0.0500'),
          processingFee: 3000n,
          packagingFee: 2000n,
          otherProgramRate: new Prisma.Decimal('0.0000'),
          otherProgramFixed: 0n,
          commissionRates: [
            { categoryId: 'cat-1', commissionRate: new Prisma.Decimal('0.0500') },
          ],
        }),
      };

      const service = new SyncService(mockPrisma, mockLedger, mockSettings);

      const res = await service.syncOrders(
        {
          extension_version: '1.0.0',
          orders: [
            {
              platform_order_id: 'ORD-OK-ZERO-COGS',
              status: OrderStatus.COMPLETED,
              ordered_at: '2026-11-28T23:30:00+07:00',
              items: [
                {
                  platform_sku_id: 'SKU_OK',
                  seller_sku: 'SKU_OK',
                  raw_sku_name: 'Test SKU',
                  quantity: 1,
                  actual_unit_price: 89000,
                },
              ],
            },
            {
              platform_order_id: 'ORD-MISSING-SKU',
              status: OrderStatus.COMPLETED,
              ordered_at: '2026-11-28T14:20:00+07:00',
              items: [
                {
                  seller_sku: 'UNKNOWN_SKU',
                  raw_sku_name: 'Missing',
                  quantity: 1,
                  actual_unit_price: 50000,
                },
              ],
            },
            {
              platform_order_id: 'ORD-MISSING-CAT',
              status: OrderStatus.COMPLETED,
              ordered_at: '2026-11-28T14:20:00+07:00',
              items: [
                {
                  seller_sku: 'SKU_NO_CAT',
                  raw_sku_name: 'No Cat',
                  quantity: 1,
                  actual_unit_price: 50000,
                },
              ],
            },
          ],
        },
        principal,
      );

      expect(res.total).toBe(3);
      expect(res.success_count).toBe(1);
      expect(res.failed_count).toBe(2);
      expect(res.inserted).toBe(1);
      expect(res.updated).toBe(0);
      expect(res.errors).toEqual([
        expect.objectContaining({
          reference_id: 'ORD-MISSING-SKU',
          error_code: 'SKU_NOT_FOUND',
        }),
        expect.objectContaining({
          reference_id: 'ORD-MISSING-CAT',
          error_code: 'SKU_MISSING_CATEGORY',
        }),
      ]);
      // Verify zero COGS order was still saved with hasZeroCogsWarning = true
      expect(mockTx.order.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            platformOrderId: 'ORD-OK-ZERO-COGS',
            cogsTotal: 0n,
            hasZeroCogsWarning: true,
          }),
        }),
      );
    });

    it('preserves overridden prices/fees when re-syncing an order with is_manual_override = true and only updates status', async () => {
      const existingOrder = {
        id: 'ord-override-1',
        platformOrderId: 'ORD-OVERRIDDEN',
        status: OrderStatus.COMPLETED,
        orderedAt: new Date('2026-11-28T14:00:00+07:00'),
        completedAt: new Date('2026-11-29T10:00:00+07:00'),
        refundedAt: null,
        returnReason: null,
        revenueTotal: 95000n, // manually overridden value
        cogsTotal: 25000n,
        commissionFeeTotal: 4750n,
        transactionFeeTotal: 4750n,
        fixedFeeTotal: 5000n,
        returnShippingCost: 0n,
        netProfit: 55500n,
        isManualOverride: true,
      };

      const mockTx = {
        order: {
          findUnique: jest.fn().mockResolvedValue(existingOrder),
          update: jest.fn().mockImplementation(({ data }) =>
            Promise.resolve({ ...existingOrder, ...data }),
          ),
        },
      };

      const mockPrisma: any = {
        $transaction: jest.fn((cb) => cb(mockTx)),
        syncLog: { create: jest.fn().mockResolvedValue({ id: 'log-2' }) },
      };

      const mockLedger: any = {
        applyStatusTransition: jest.fn().mockResolvedValue(undefined),
      };

      const mockSettings: any = {
        getActiveFeeConfigRaw: jest.fn().mockResolvedValue({ commissionRates: [] }),
      };

      const service = new SyncService(mockPrisma, mockLedger, mockSettings);

      const res = await service.syncOrders(
        {
          extension_version: '1.0.0',
          orders: [
            {
              platform_order_id: 'ORD-OVERRIDDEN',
              status: OrderStatus.RETURNED,
              ordered_at: '2026-11-28T14:00:00+07:00',
              refunded_at: '2026-12-01T15:00:00+07:00',
              return_reason: 'Khách không nhận hàng',
              items: [
                {
                  seller_sku: 'DC-01',
                  raw_sku_name: 'Changed price ignored',
                  quantity: 1,
                  actual_unit_price: 50000, // should NOT overwrite 95,000
                },
              ],
            },
          ],
        },
        principal,
      );

      expect(res.success_count).toBe(1);
      expect(res.updated).toBe(1);
      // Verify update only touched status/timestamps/returnReason, NOT revenueTotal/fees
      expect(mockTx.order.update).toHaveBeenCalledWith({
        where: { id: 'ord-override-1' },
        data: {
          status: OrderStatus.RETURNED,
          completedAt: existingOrder.completedAt,
          refundedAt: new Date('2026-12-01T15:00:00+07:00'),
          returnReason: 'Khách không nhận hàng',
        },
      });
      // Verify COMPLETED -> RETURNED transition fired using overridden revenueTotal (95000n)
      expect(mockLedger.applyStatusTransition).toHaveBeenCalledWith(
        mockTx,
        'ord-override-1',
        OrderStatus.COMPLETED,
        OrderStatus.RETURNED,
        expect.objectContaining({
          revenueTotal: 95000n,
          netProfit: 55500n,
        }),
      );
    });

    it('resolves order items via Tier-3 platform_product_id when variant SKU is not individually synced', async () => {
      const mockTx = {
        order: {
          findUnique: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockImplementation(({ data }) =>
            Promise.resolve({ id: 'order-prod-tier3', ...data }),
          ),
        },
        sku: {
          findUnique: jest.fn().mockResolvedValue(null), // Variant SKU not in skus table
        },
        product: {
          findUnique: jest.fn().mockImplementation(({ where }) => {
            if (where.platformProductId === 'PROD-123') {
              return Promise.resolve({
                id: 'prod-uuid-123',
                platformProductId: 'PROD-123',
                categoryId: 'cat-1',
                isActive: true,
                skus: [
                  {
                    id: 'rep-sku-uuid',
                    sellerSku: 'PROD-123',
                    platformSkuId: 'PROD-123',
                    variantName: 'Mặc định',
                    categoryId: 'cat-1',
                    currentCogs: 20000n,
                  },
                ],
              });
            }
            return Promise.resolve(null);
          }),
        },
      };

      const mockPrisma: any = {
        $transaction: jest.fn((cb) => cb(mockTx)),
        syncLog: { create: jest.fn().mockResolvedValue({ id: 'log-3' }) },
      };
      const mockLedger: any = {
        applyStatusTransition: jest.fn().mockResolvedValue(undefined),
      };
      const mockSettings: any = {
        getActiveFeeConfigRaw: jest.fn().mockResolvedValue({
          id: 'fee-1',
          version: 1,
          transactionFeeRate: new Prisma.Decimal('0.0500'),
          processingFee: 3000n,
          packagingFee: 2000n,
          otherProgramRate: new Prisma.Decimal('0.0000'),
          otherProgramFixed: 0n,
          commissionRates: [
            { categoryId: 'cat-1', commissionRate: new Prisma.Decimal('0.0500') },
          ],
        }),
      };

      const service = new SyncService(mockPrisma, mockLedger, mockSettings);
      const res = await service.syncOrders(
        {
          extension_version: '1.0.0',
          orders: [
            {
              platform_order_id: 'ORD-TIER3-001',
              status: OrderStatus.COMPLETED,
              ordered_at: '2026-12-01T14:00:00+07:00',
              items: [
                {
                  platform_product_id: 'PROD-123',
                  platform_sku_id: 'UNSEEN-VARIANT-SKU-999',
                  seller_sku: null,
                  raw_sku_name: 'Dây chuyền - 50cm',
                  quantity: 1,
                  actual_unit_price: 100000,
                },
              ],
            },
          ],
        },
        principal,
      );

      expect(res.success_count).toBe(1);
      expect(res.failed_count).toBe(0);
      expect(mockTx.order.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            platformOrderId: 'ORD-TIER3-001',
            revenueTotal: 100000n,
            cogsTotal: 20000n,
          }),
        }),
      );
    });
  });
});
