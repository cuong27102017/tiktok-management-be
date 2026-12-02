import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedPrincipal } from '../../common/decorators/current-user.decorator';
import { LedgerService } from '../ledger/ledger.service';
import { calculateOrderFinancials, OrderItemCalcInput } from '../ledger/financial-engine';
import { SettingsService } from '../settings/settings.service';
import {
  SyncBatchResponseDto,
  SyncErrorItemDto,
  SyncOrdersRequestDto,
  SyncProductsRequestDto,
} from './dto/sync.dto';

class SyncDomainError extends Error {
  constructor(
    public readonly errorCode: string,
    message: string,
  ) {
    super(message);
  }
}

@Injectable()
export class SyncService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledgerService: LedgerService,
    private readonly settingsService: SettingsService,
  ) {}

  /**
   * 3-Tier SKU / Product Resolution:
   * Tier 1: skus.platform_sku_id
   * Tier 2: skus.seller_sku
   * Tier 3: products.platform_product_id (product-level sync fallback)
   */
  private async resolveSku(
    tx: Prisma.TransactionClient,
    params: {
      platformSkuId?: string | null;
      sellerSku?: string | null;
      platformProductId?: string | null;
    },
  ) {
    const platformSkuId = params.platformSkuId?.trim() || null;
    const sellerSku = params.sellerSku?.trim() || null;
    const platformProductId = params.platformProductId?.trim() || null;

    // Tier 1: platform_sku_id
    if (platformSkuId) {
      const byPlatform = await tx.sku.findUnique({
        where: { platformSkuId },
        include: { product: { select: { categoryId: true } } },
      });
      if (byPlatform) {
        return {
          ...byPlatform,
          categoryId: byPlatform.categoryId ?? byPlatform.product?.categoryId ?? null,
        };
      }
    }

    // Tier 2: seller_sku
    if (sellerSku) {
      const bySeller = await tx.sku.findUnique({
        where: { sellerSku },
        include: { product: { select: { categoryId: true } } },
      });
      if (bySeller) {
        return {
          ...bySeller,
          categoryId: bySeller.categoryId ?? bySeller.product?.categoryId ?? null,
        };
      }
    }

    // Tier 3: Product-level lookup via platform_product_id (or fallback matching platformSkuId/sellerSku against products)
    const candidateProductIds = [
      platformProductId,
      platformSkuId,
      sellerSku,
    ].filter((v): v is string => Boolean(v));

    for (const candidateProdId of candidateProductIds) {
      const product = await tx.product?.findUnique({
        where: { platformProductId: candidateProdId },
        include: {
          skus: {
            orderBy: { createdAt: 'asc' },
          },
        },
      });

      if (product) {
        // Prefer a SKU that already has a category assigned or matches platformProductId
        const chosenSku =
          product.skus.find((s) => s.categoryId !== null) ??
          product.skus.find((s) => s.platformSkuId === product.platformProductId) ??
          product.skus[0];

        if (chosenSku) {
          const effectiveCategoryId = chosenSku.categoryId ?? product.categoryId ?? null;
          return {
            ...chosenSku,
            categoryId: effectiveCategoryId,
          };
        }

        // Product exists with 0 SKUs -> create a default product-level SKU on the fly
        const createdDefaultSku = await tx.sku.create({
          data: {
            productId: product.id,
            categoryId: product.categoryId,
            platformSkuId: product.platformProductId,
            sellerSku: product.platformProductId,
            variantName: 'Mặc định',
            variantAttributes: Prisma.JsonNull,
            listedPrice: BigInt(0),
            currentCogs: BigInt(0),
            isActive: product.isActive,
          },
        });
        return createdDefaultSku;
      }
    }

    const label = platformProductId || sellerSku || platformSkuId || 'UNKNOWN';
    throw new SyncDomainError(
      'SKU_NOT_FOUND',
      `Sản phẩm / SKU '${label}' chưa tồn tại. Vui lòng sync màn hình Sản phẩm trước.`,
    );
  }

  // ==========================================================================
  // 1. POST /api/v1/sync/products
  // ==========================================================================

  async syncProducts(
    dto: SyncProductsRequestDto,
    principal: AuthenticatedPrincipal,
    headerExtVersion?: string,
  ): Promise<SyncBatchResponseDto> {
    const extensionVersion = headerExtVersion || dto.extension_version;
    const errors: SyncErrorItemDto[] = [];
    let inserted = 0;
    let updated = 0;

    for (const prod of dto.products) {
      try {
        const outcome = await this.prisma.$transaction(async (tx) => {
          const existingProduct = await tx.product.findUnique({
            where: { platformProductId: prod.platform_product_id },
          });

          const savedProduct = existingProduct
            ? await tx.product.update({
                where: { id: existingProduct.id },
                data: {
                  name: prod.name,
                  isActive: prod.is_active,
                },
              })
            : await tx.product.create({
                data: {
                  platformProductId: prod.platform_product_id,
                  name: prod.name,
                  isActive: prod.is_active,
                },
              });

          const skusToProcess =
            Array.isArray(prod.skus) && prod.skus.length > 0
              ? prod.skus
              : [
                  {
                    platform_sku_id: prod.platform_product_id,
                    seller_sku: prod.platform_product_id,
                    variant_name: 'Mặc định',
                    variant_attributes: {},
                    listed_price: prod.listed_price ?? 0,
                  },
                ];

          for (const skuInput of skusToProcess) {
            const platformSkuId = skuInput.platform_sku_id?.trim() || null;
            const rawSellerSku = skuInput.seller_sku?.trim() || null;

            if (!platformSkuId && !rawSellerSku) {
              throw new SyncDomainError(
                'INVALID_SKU_IDENTIFIER',
                `Sản phẩm '${prod.platform_product_id}' có SKU thiếu cả platform_sku_id và seller_sku.`,
              );
            }

            const effectiveSellerSku = rawSellerSku || platformSkuId!;
            const variantName = skuInput.variant_name?.trim() || 'Mặc định';

            const existingSku =
              (platformSkuId
                ? await tx.sku.findUnique({
                    where: { platformSkuId },
                  })
                : null) ??
              (await tx.sku.findUnique({
                where: { sellerSku: effectiveSellerSku },
              }));

            if (existingSku) {
              await tx.sku.update({
                where: { id: existingSku.id },
                data: {
                  productId: savedProduct.id,
                  platformSkuId: platformSkuId ?? existingSku.platformSkuId,
                  sellerSku: rawSellerSku ?? existingSku.sellerSku,
                  variantName,
                  variantAttributes:
                    skuInput.variant_attributes !== undefined
                      ? (skuInput.variant_attributes as Prisma.InputJsonValue)
                      : undefined,
                  listedPrice: BigInt(skuInput.listed_price),
                  isActive: prod.is_active,
                },
              });
            } else {
              await tx.sku.create({
                data: {
                  productId: savedProduct.id,
                  categoryId: savedProduct.categoryId,
                  platformSkuId,
                  sellerSku: effectiveSellerSku,
                  variantName,
                  variantAttributes: skuInput.variant_attributes
                    ? (skuInput.variant_attributes as Prisma.InputJsonValue)
                    : Prisma.JsonNull,
                  listedPrice: BigInt(skuInput.listed_price),
                  currentCogs: BigInt(0),
                  isActive: prod.is_active,
                },
              });
            }
          }

          return existingProduct ? 'updated' : 'inserted';
        });

        if (outcome === 'inserted') inserted++;
        else updated++;
      } catch (err: any) {
        errors.push({
          reference_id: prod.platform_product_id,
          error_code: err instanceof SyncDomainError ? err.errorCode : 'SYNC_ERROR',
          message: err?.message || 'Unexpected error syncing product',
        });
      }
    }

    return this.buildSyncResponse({
      total: dto.products.length,
      inserted,
      updated,
      errors,
    });
  }

  // ==========================================================================
  // 2. POST /api/v1/sync/orders
  // ==========================================================================

  async syncOrders(
    dto: SyncOrdersRequestDto,
    principal: AuthenticatedPrincipal,
    headerExtVersion?: string,
  ): Promise<SyncBatchResponseDto> {
    const extensionVersion = headerExtVersion || dto.extension_version;
    const errors: SyncErrorItemDto[] = [];
    let inserted = 0;
    let updated = 0;

    // Fetch active fee config once for the batch (used for newly inserted orders)
    let activeFeeConfig: Awaited<ReturnType<SettingsService['getActiveFeeConfigRaw']>> | null =
      null;
    try {
      activeFeeConfig = await this.settingsService.getActiveFeeConfigRaw();
    } catch {
      activeFeeConfig = null;
    }

    const commissionRateByCategory = new Map<string, Prisma.Decimal>();
    if (activeFeeConfig) {
      for (const cr of activeFeeConfig.commissionRates) {
        commissionRateByCategory.set(cr.categoryId, cr.commissionRate);
      }
    }

    for (const orderInput of dto.orders) {
      try {
        const outcome = await this.prisma.$transaction(async (tx) => {
          const existingOrder = await tx.order.findUnique({
            where: { platformOrderId: orderInput.platform_order_id },
          });

          if (!orderInput.ordered_at) {
            throw new SyncDomainError(
              'MISSING_ORDERED_AT',
              `Đơn hàng '${orderInput.platform_order_id}' thiếu thời gian đặt hàng (ordered_at).`,
            );
          }

          const orderedAt = new Date(orderInput.ordered_at);
          const completedAt = orderInput.completed_at
            ? new Date(orderInput.completed_at)
            : null;
          const refundedAt = orderInput.refunded_at
            ? new Date(orderInput.refunded_at)
            : null;

          // ---- EXISTING ORDER UPDATE ----
          if (existingOrder) {
            // Whether isManualOverride is true or false, never retroactively mutate snapshotted prices/fees/COGS.
            // Update lifecycle status & timestamps and trigger state machine ledger transition.
            const updatedOrder = await tx.order.update({
              where: { id: existingOrder.id },
              data: {
                status: orderInput.status,
                completedAt: completedAt ?? existingOrder.completedAt,
                refundedAt: refundedAt ?? existingOrder.refundedAt,
                returnReason: orderInput.return_reason ?? existingOrder.returnReason,
              },
            });

            if (existingOrder.status !== orderInput.status) {
              await this.ledgerService.applyStatusTransition(
                tx,
                updatedOrder.id,
                existingOrder.status,
                orderInput.status,
                {
                  orderedAt: updatedOrder.orderedAt,
                  refundedAt: updatedOrder.refundedAt,
                  revenueTotal: updatedOrder.revenueTotal,
                  cogsTotal: updatedOrder.cogsTotal,
                  commissionFeeTotal: updatedOrder.commissionFeeTotal,
                  transactionFeeTotal: updatedOrder.transactionFeeTotal,
                  fixedFeeTotal: updatedOrder.fixedFeeTotal,
                  returnShippingCost: updatedOrder.returnShippingCost,
                  netProfit: updatedOrder.netProfit,
                },
              );
            }

            return 'updated';
          }

          // ---- NEW ORDER CREATION ----
          if (!activeFeeConfig) {
            throw new SyncDomainError(
              'FEE_CONFIG_NOT_FOUND',
              'Chưa có cấu hình biểu phí active. Vui lòng thiết lập biểu phí trước khi sync đơn hàng.',
            );
          }

          const itemCalcInputs: OrderItemCalcInput[] = [];
          for (const item of orderInput.items) {
            const sku = await this.resolveSku(tx, {
              platformSkuId: item.platform_sku_id,
              sellerSku: item.seller_sku,
              platformProductId: item.platform_product_id ?? item.product_id,
            });
            if (!sku.categoryId) {
              throw new SyncDomainError(
                'SKU_MISSING_CATEGORY',
                `SKU '${sku.sellerSku}' chưa được gán nhóm ngành hàng trên Web App.`,
              );
            }

            const commissionRate =
              commissionRateByCategory.get(sku.categoryId) ?? new Prisma.Decimal('0.0000');

            itemCalcInputs.push({
              skuId: sku.id,
              categoryId: sku.categoryId,
              rawSkuName:
                item.raw_sku_name?.trim() ||
                item.product_name?.trim() ||
                sku.variantName ||
                sku.sellerSku,
              quantity: item.quantity,
              actualUnitPrice: BigInt(item.actual_unit_price),
              unitCogsSnapshot: sku.currentCogs, // 0 is allowed -> sets hasZeroCogsWarning
              commissionRateSnapshot: commissionRate,
            });
          }

          const financials = calculateOrderFinancials(itemCalcInputs, {
            transactionFeeRateSnap: activeFeeConfig.transactionFeeRate,
            processingFeeSnap: activeFeeConfig.processingFee,
            packagingFeeSnap: activeFeeConfig.packagingFee,
            otherProgramRateSnap: activeFeeConfig.otherProgramRate,
            otherProgramFixedSnap: activeFeeConfig.otherProgramFixed,
            returnShippingCost: 0n,
          });

          const createdOrder = await tx.order.create({
            data: {
              platformOrderId: orderInput.platform_order_id,
              status: orderInput.status,
              orderedAt,
              completedAt,
              refundedAt,
              returnReason: orderInput.return_reason ?? null,
              feeConfigId: activeFeeConfig.id,
              transactionFeeRateSnap: activeFeeConfig.transactionFeeRate,
              processingFeeSnap: activeFeeConfig.processingFee,
              packagingFeeSnap: activeFeeConfig.packagingFee,
              otherProgramRateSnap: activeFeeConfig.otherProgramRate,
              otherProgramFixedSnap: activeFeeConfig.otherProgramFixed,
              otherProgramFeeSnap: financials.otherProgramFeeSnap,
              revenueTotal: financials.revenueTotal,
              cogsTotal: financials.cogsTotal,
              commissionFeeTotal: financials.commissionFeeTotal,
              transactionFeeTotal: financials.transactionFeeTotal,
              fixedFeeTotal: financials.fixedFeeTotal,
              returnShippingCost: financials.returnShippingCost,
              netProfit: financials.netProfit,
              isManualOverride: false,
              hasZeroCogsWarning: financials.hasZeroCogsWarning,
              items: {
                create: financials.items.map((fi) => ({
                  skuId: fi.skuId,
                  categoryId: fi.categoryId,
                  rawSkuName: fi.rawSkuName,
                  quantity: fi.quantity,
                  actualUnitPrice: fi.actualUnitPrice,
                  unitCogsSnapshot: fi.unitCogsSnapshot,
                  commissionRateSnapshot: fi.commissionRateSnapshot,
                  lineRevenue: fi.lineRevenue,
                  lineCogs: fi.lineCogs,
                  lineCommissionFee: fi.lineCommissionFee,
                })),
              },
            },
          });

          await this.ledgerService.applyStatusTransition(
            tx,
            createdOrder.id,
            null,
            createdOrder.status,
            {
              orderedAt: createdOrder.orderedAt,
              refundedAt: createdOrder.refundedAt,
              revenueTotal: createdOrder.revenueTotal,
              cogsTotal: createdOrder.cogsTotal,
              commissionFeeTotal: createdOrder.commissionFeeTotal,
              transactionFeeTotal: createdOrder.transactionFeeTotal,
              fixedFeeTotal: createdOrder.fixedFeeTotal,
              returnShippingCost: createdOrder.returnShippingCost,
              netProfit: createdOrder.netProfit,
            },
          );

          return 'inserted';
        });

        if (outcome === 'inserted') inserted++;
        else updated++;
      } catch (err: any) {
        errors.push({
          reference_id: orderInput.platform_order_id,
          error_code: err instanceof SyncDomainError ? err.errorCode : 'SYNC_ERROR',
          message: err?.message || 'Unexpected error syncing order',
        });
      }
    }

    return this.buildSyncResponse({
      total: dto.orders.length,
      inserted,
      updated,
      errors,
    });
  }

  private buildSyncResponse(params: {
    total: number;
    inserted: number;
    updated: number;
    errors: SyncErrorItemDto[];
  }): SyncBatchResponseDto {
    const successCount = params.inserted + params.updated;
    const failedCount = params.errors.length;

    return {
      total: params.total,
      success_count: successCount,
      failed_count: failedCount,
      inserted: params.inserted,
      updated: params.updated,
      errors: params.errors,
    };
  }
}
