import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { LedgerScope, OrderStatus } from '@prisma/client';
import { SyncService } from './sync.service';
import {
  SyncOrdersRequestDto,
  SyncProductsRequestDto,
} from './dto/sync.dto';

describe('SyncService & v2 Payloads (Product-Level & Order Settlements)', () => {
  describe('DTO Validation & Batch Size Limit (max 100 items -> 400 Bad Request)', () => {
    it('rejects > 100 orders in POST /api/v1/sync/orders payload', async () => {
      const orders = Array.from({ length: 101 }, (_, idx) => ({
        platform_order_id: `ORD-${idx}`,
        status: OrderStatus.COMPLETED,
        ordered_at: '2026-11-28T14:20:00+07:00',
        items: [
          {
            platform_product_id: 'PROD-1',
            product_name: 'Dây chuyền',
            quantity: 1,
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
          listed_price: 100000,
          is_active: true,
        })),
      });

      expect((await validate(prodDto)).length).toBeGreaterThan(0);
    });

    it('accepts v2 product-level syncProducts and syncOrders with inline settlement (including signed negative revenue)', async () => {
      const prodDto = plainToInstance(SyncProductsRequestDto, {
        extension_version: '1.0.0',
        products: [
          {
            platform_product_id: '1737877608066746144',
            name: 'Dây Vuông Trơn 3Li - INOX',
            listed_price: 129000,
            is_active: true,
          },
        ],
      });
      expect(await validate(prodDto)).toHaveLength(0);

      const orderDto = plainToInstance(SyncOrdersRequestDto, {
        extension_version: '1.0.0',
        orders: [
          {
            platform_order_id: '587522102194767573',
            status: OrderStatus.SHIPPING,
            ordered_at: '2026-12-02T14:22:04+07:00',
            completed_at: null,
            refunded_at: null,
            return_reason: null,
            revenue: -15000,
            total_fees: 20985,
            gross_amount: 109000,
            settlement_status: 1,
            items: [
              {
                platform_product_id: '1738311579597047584',
                product_name: 'Lắc Chân Nữ - INOX',
                quantity: 2,
              },
            ],
          },
        ],
      });
      expect(await validate(orderDto)).toHaveLength(0);
    });
  });

  describe('Partial Success, v2 Order COGS, is_manual_override & Order Settlements', () => {
    const principal = {
      userId: 'user-1',
      username: 'admin',
      fullName: 'Admin',
      roleCode: 'ADMIN',
      permissions: ['sync:write'],
      authType: 'api_token' as const,
      apiTokenId: 'token-1',
    };

    it('syncOrders v2 computes total_cogs from products, allows zero COGS / missing category, and returns PRODUCT_NOT_FOUND for unknown products', async () => {
      const mockTx = {
        order: {
          findUnique: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockImplementation(({ data }) =>
            Promise.resolve({ id: 'order-created-1', ...data }),
          ),
        },
        sku: {
          findUnique: jest.fn().mockResolvedValue(null),
        },
        product: {
          findUnique: jest.fn().mockImplementation(({ where }) => {
            if (where.platformProductId === 'PROD-OK') {
              return Promise.resolve({
                id: 'prod-1',
                platformProductId: 'PROD-OK',
                categoryId: null,
                isActive: true,
                skus: [
                  {
                    id: 'sku-1',
                    sellerSku: 'PROD-OK',
                    platformSkuId: 'PROD-OK',
                    variantName: 'Mặc định',
                    categoryId: null,
                    currentCogs: 25000n,
                  },
                ],
              });
            }
            if (where.platformProductId === 'PROD-ZERO') {
              return Promise.resolve({
                id: 'prod-2',
                platformProductId: 'PROD-ZERO',
                categoryId: 'cat-1',
                isActive: true,
                skus: [
                  {
                    id: 'sku-2',
                    sellerSku: 'PROD-ZERO',
                    platformSkuId: 'PROD-ZERO',
                    variantName: 'Mặc định',
                    categoryId: 'cat-1',
                    currentCogs: 0n,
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
      };
      const mockLedger: any = {
        applyStatusTransition: jest.fn().mockResolvedValue(undefined),
      };

      const service = new SyncService(mockPrisma, mockLedger);

      const res = await service.syncOrders(
        {
          extension_version: '1.0.0',
          orders: [
            {
              platform_order_id: 'ORD-V2-OK',
              status: OrderStatus.SHIPPING,
              ordered_at: '2026-12-02T14:22:04+07:00',
              items: [
                { platform_product_id: 'PROD-OK', product_name: 'Lắc chân', quantity: 2 },
              ],
            },
            {
              platform_order_id: 'ORD-V2-ZERO-COGS',
              status: OrderStatus.COMPLETED,
              ordered_at: '2026-12-02T14:22:04+07:00',
              items: [
                { platform_product_id: 'PROD-ZERO', product_name: 'Nhẫn', quantity: 1 },
              ],
            },
            {
              platform_order_id: 'ORD-V2-MISSING',
              status: OrderStatus.SHIPPING,
              ordered_at: '2026-12-02T14:22:04+07:00',
              items: [
                { platform_product_id: 'PROD-UNKNOWN', product_name: 'Unknown', quantity: 1 },
              ],
            },
          ],
        },
        principal,
      );

      expect(res.total).toBe(3);
      expect(res.success_count).toBe(2);
      expect(res.failed_count).toBe(1);
      expect(res.inserted).toBe(2);
      expect(res.errors).toEqual([
        expect.objectContaining({
          reference_id: 'ORD-V2-MISSING',
          error_code: 'PRODUCT_NOT_FOUND',
        }),
      ]);
      // Verify total_cogs = 25000 * 2 = 50000 and settlementSyncedAt = null
      expect(mockTx.order.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            platformOrderId: 'ORD-V2-OK',
            cogsTotal: 50000n,
            revenueTotal: 0n,
            netProfit: 0n,
            settlementSyncedAt: null,
            hasZeroCogsWarning: false,
          }),
        }),
      );
      expect(mockTx.order.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            platformOrderId: 'ORD-V2-ZERO-COGS',
            cogsTotal: 0n,
            hasZeroCogsWarning: true,
          }),
        }),
      );
    });

    it('preserves overridden/settled financials when re-syncing an order with is_manual_override = true and only updates status', async () => {
      const existingOrder = {
        id: 'ord-override-1',
        platformOrderId: 'ORD-OVERRIDDEN',
        status: OrderStatus.COMPLETED,
        orderedAt: new Date('2026-11-28T14:00:00+07:00'),
        completedAt: new Date('2026-11-29T10:00:00+07:00'),
        refundedAt: null,
        returnReason: null,
        revenueTotal: 95000n,
        cogsTotal: 25000n,
        commissionFeeTotal: 0n,
        transactionFeeTotal: 0n,
        fixedFeeTotal: 14000n,
        returnShippingCost: 0n,
        netProfit: 70000n,
        settlementSyncedAt: new Date('2026-11-29T11:00:00+07:00'),
        isManualOverride: true,
        hasZeroCogsWarning: false,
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
      };
      const mockLedger: any = {
        applyStatusTransition: jest.fn().mockResolvedValue(undefined),
      };

      const service = new SyncService(mockPrisma, mockLedger);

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
                  platform_product_id: 'PROD-1',
                  product_name: 'Test',
                  quantity: 1,
                },
              ],
            },
          ],
        },
        principal,
      );

      expect(res.success_count).toBe(1);
      expect(res.updated).toBe(1);
      expect(mockLedger.applyStatusTransition).toHaveBeenCalledWith(
        mockTx,
        'ord-override-1',
        OrderStatus.COMPLETED,
        OrderStatus.RETURNED,
        expect.objectContaining({
          revenueTotal: 95000n,
          netProfit: 70000n,
        }),
      );
    });

    it('syncOrders calculates profit immediately and posts ledger when inline revenue/total_fees are provided', async () => {
      const mockTx = {
        order: {
          findUnique: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockImplementation(({ data }) =>
            Promise.resolve({ id: 'order-inline-1', ...data }),
          ),
        },
        sku: {
          findUnique: jest.fn().mockResolvedValue(null),
        },
        product: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'prod-1',
            platformProductId: '1738311579597047584',
            categoryId: null,
            isActive: true,
            skus: [
              {
                id: 'sku-1',
                sellerSku: '1738311579597047584',
                platformSkuId: '1738311579597047584',
                variantName: 'Mặc định',
                categoryId: null,
                currentCogs: 25000n,
              },
            ],
          }),
        },
        financialLedgerEntry: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({ id: 'ledger-inline-1' }),
          update: jest.fn(),
        },
      };

      const mockPrisma: any = {
        $transaction: jest.fn((cb) => cb(mockTx)),
      };
      const service = new SyncService(mockPrisma, {} as any);

      const res = await service.syncOrders(
        {
          extension_version: '1.0.0',
          orders: [
            {
              platform_order_id: '587522102194767573',
              status: OrderStatus.SHIPPING,
              ordered_at: '2026-12-02T14:22:04+07:00',
              revenue: 88015,
              total_fees: 20985,
              gross_amount: 109000,
              settlement_status: 1,
              items: [
                {
                  platform_product_id: '1738311579597047584',
                  product_name: 'Lắc Chân Nữ',
                  quantity: 2,
                },
              ],
            },
          ],
        },
        principal,
      );

      expect(res.success_count).toBe(1);
      expect(res.inserted).toBe(1);
      // total_cogs = 25000 * 2 = 50000; profit = 88015 - 50000 = 38015
      expect(mockTx.order.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            platformOrderId: '587522102194767573',
            revenueTotal: 88015n,
            fixedFeeTotal: 20985n,
            grossAmount: 109000n,
            cogsTotal: 50000n,
            netProfit: 38015n,
            settlementStatus: 1,
          }),
        }),
      );
      expect(mockTx.financialLedgerEntry.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            orderId: 'order-inline-1',
            scope: LedgerScope.EXPECTED,
            revenueDelta: 88015n,
            cogsDelta: 50000n,
            fixedFeeDelta: 20985n,
            profitDelta: 38015n,
          }),
        }),
      );
    });
  });
});
