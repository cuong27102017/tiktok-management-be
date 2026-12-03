import { Injectable } from '@nestjs/common';
import { LedgerEntryType, LedgerScope, OrderStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedPrincipal } from '../../common/decorators/current-user.decorator';
import { toVnRecognizedDate } from '../../common/utils/timezone.util';
import { LedgerService } from '../ledger/ledger.service';
import { OrderItemCalcInput } from '../ledger/financial-engine';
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
  ) {}

  /**
   * 3-Tier Product / SKU Resolution:
   * Tier 1: skus.platform_sku_id
   * Tier 2: skus.seller_sku
   * Tier 3: products.platform_product_id (v2 Product-Level primary path)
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

    // Tier 3: Product-level lookup via platform_product_id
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
        const chosenSku =
          product.skus.find((s) => s.currentCogs > 0n) ??
          product.skus.find((s) => s.categoryId !== null) ??
          product.skus.find((s) => s.platformSkuId === product.platformProductId) ??
          product.skus[0];

        if (chosenSku) {
          return {
            ...chosenSku,
            categoryId: chosenSku.categoryId ?? product.categoryId ?? null,
          };
        }

        // Product exists with 0 SKUs -> create a default product-level SKU on the fly
        return tx.sku.create({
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
      }
    }

    const label = platformProductId || sellerSku || platformSkuId || 'UNKNOWN';
    throw new SyncDomainError(
      'PRODUCT_NOT_FOUND',
      `Sản phẩm '${label}' chưa tồn tại. Vui lòng sync màn hình Sản phẩm trước.`,
    );
  }

  // ==========================================================================
  // 1. POST /api/v1/sync/products (v2 Product-Level)
  // ==========================================================================

  async syncProducts(
    dto: SyncProductsRequestDto,
    _principal: AuthenticatedPrincipal,
    _headerExtVersion?: string,
  ): Promise<SyncBatchResponseDto> {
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
              // Never overwrite currentCogs or categoryId configured on Web App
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
  // 2. POST /api/v1/sync/orders (v2 Order List: ID, Status, Items & COGS)
  // ==========================================================================

  async syncOrders(
    dto: SyncOrdersRequestDto,
    _principal: AuthenticatedPrincipal,
    _headerExtVersion?: string,
  ): Promise<SyncBatchResponseDto> {
    const errors: SyncErrorItemDto[] = [];
    let inserted = 0;
    let updated = 0;

    for (const orderInput of dto.orders) {
      try {
        const outcome = await this.prisma.$transaction(async (tx) => {
          if (!orderInput.ordered_at) {
            throw new SyncDomainError(
              'MISSING_ORDERED_AT',
              `Đơn hàng '${orderInput.platform_order_id}' thiếu thời gian đặt hàng (ordered_at).`,
            );
          }

          const existingOrder = await tx.order.findUnique({
            where: { platformOrderId: orderInput.platform_order_id },
          });

          const orderedAt = new Date(orderInput.ordered_at);
          const completedAt = orderInput.completed_at
            ? new Date(orderInput.completed_at)
            : null;
          const refundedAt = orderInput.refunded_at
            ? new Date(orderInput.refunded_at)
            : null;

          // ---- EXISTING ORDER UPDATE ----
          if (existingOrder) {
            const hasIncomingSettlement =
              orderInput.revenue !== undefined && orderInput.revenue !== null;

            let newCogsTotal = existingOrder.cogsTotal;
            let newRevenueTotal = existingOrder.revenueTotal;
            let newGrossAmount = existingOrder.grossAmount;
            let newCommissionFeeTotal = existingOrder.commissionFeeTotal;
            let newTransactionFeeTotal = existingOrder.transactionFeeTotal;
            let newFixedFeeTotal = existingOrder.fixedFeeTotal;
            let newSettlementStatus = existingOrder.settlementStatus;
            let newSettlementSyncedAt = existingOrder.settlementSyncedAt;
            let newNetProfit = existingOrder.netProfit;
            let hasZeroCogsWarning = existingOrder.hasZeroCogsWarning;

            if (!existingOrder.isManualOverride) {
              if (orderInput.items.length > 0 && tx.orderItem) {
                const resolvedItems: OrderItemCalcInput[] = [];
                let computedCogs = 0n;
                let zeroWarn = false;

                for (const item of orderInput.items) {
                  const sku = await this.resolveSku(tx, {
                    platformSkuId: item.platform_sku_id,
                    sellerSku: item.seller_sku,
                    platformProductId: item.platform_product_id ?? item.product_id,
                  });
                  const lineCogs = sku.currentCogs * BigInt(item.quantity);
                  computedCogs += lineCogs;
                  if (sku.currentCogs === 0n) zeroWarn = true;

                  resolvedItems.push({
                    skuId: sku.id,
                    categoryId: sku.categoryId,
                    rawSkuName:
                      item.raw_sku_name?.trim() ||
                      item.product_name?.trim() ||
                      sku.variantName ||
                      sku.sellerSku,
                    quantity: item.quantity,
                    actualUnitPrice: BigInt(item.actual_unit_price ?? 0),
                    unitCogsSnapshot: sku.currentCogs,
                    commissionRateSnapshot: new Prisma.Decimal('0.0000'),
                  });
                }

                newCogsTotal = computedCogs;
                hasZeroCogsWarning = zeroWarn;

                await tx.orderItem.deleteMany({ where: { orderId: existingOrder.id } });
                await tx.orderItem.createMany({
                  data: resolvedItems.map((ri) => ({
                    orderId: existingOrder.id,
                    skuId: ri.skuId,
                    categoryId: ri.categoryId,
                    rawSkuName: ri.rawSkuName,
                    quantity: ri.quantity,
                    actualUnitPrice: ri.actualUnitPrice,
                    unitCogsSnapshot: ri.unitCogsSnapshot,
                    commissionRateSnapshot: new Prisma.Decimal('0.0000'),
                    lineRevenue: ri.actualUnitPrice * BigInt(ri.quantity),
                    lineCogs: ri.unitCogsSnapshot * BigInt(ri.quantity),
                    lineCommissionFee: 0n,
                  })),
                });
              }

              // Apply incoming inline settlement if revenue is provided; never overwrite existing settlement with null
              if (hasIncomingSettlement) {
                newRevenueTotal = BigInt(orderInput.revenue!);
                newCommissionFeeTotal = 0n;
                newTransactionFeeTotal = 0n;
                newFixedFeeTotal =
                  orderInput.total_fees !== undefined && orderInput.total_fees !== null
                    ? BigInt(orderInput.total_fees)
                    : existingOrder.fixedFeeTotal;
                newGrossAmount =
                  orderInput.gross_amount !== undefined && orderInput.gross_amount !== null
                    ? BigInt(orderInput.gross_amount)
                    : existingOrder.grossAmount;
                newSettlementStatus =
                  orderInput.settlement_status !== undefined
                    ? orderInput.settlement_status
                    : existingOrder.settlementStatus;
                newSettlementSyncedAt = new Date();
                newNetProfit =
                  newRevenueTotal - newCogsTotal - existingOrder.returnShippingCost;
              } else if (existingOrder.settlementSyncedAt !== null) {
                // Keep existing settlement financials; recalculate profit if COGS changed
                newNetProfit =
                  existingOrder.revenueTotal -
                  newCogsTotal -
                  existingOrder.returnShippingCost;
              }
            }

            const updatedOrder = await tx.order.update({
              where: { id: existingOrder.id },
              data: {
                status: orderInput.status,
                orderedAt,
                completedAt: completedAt ?? existingOrder.completedAt,
                refundedAt: refundedAt ?? existingOrder.refundedAt,
                returnReason: orderInput.return_reason ?? existingOrder.returnReason,
                revenueTotal: newRevenueTotal,
                grossAmount: newGrossAmount,
                cogsTotal: newCogsTotal,
                commissionFeeTotal: newCommissionFeeTotal,
                transactionFeeTotal: newTransactionFeeTotal,
                fixedFeeTotal: newFixedFeeTotal,
                netProfit: newNetProfit,
                settlementStatus: newSettlementStatus,
                settlementSyncedAt: newSettlementSyncedAt,
                hasZeroCogsWarning,
              },
            });

            // Sync financial_ledger_entries
            const hasRecognizedFinancials =
              updatedOrder.settlementSyncedAt !== null ||
              updatedOrder.revenueTotal !== 0n;

            if (hasRecognizedFinancials) {
              if (!existingOrder.isManualOverride && hasIncomingSettlement && tx.financialLedgerEntry) {
                await this.upsertSettlementLedgerEntry(
                  tx,
                  updatedOrder,
                  'Updated from inline order settlement sync',
                );
              } else if (existingOrder.status !== orderInput.status) {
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
              } else if (
                updatedOrder.settlementSyncedAt !== null &&
                newCogsTotal !== existingOrder.cogsTotal &&
                tx.financialLedgerEntry
              ) {
                await tx.financialLedgerEntry.updateMany({
                  where: {
                    orderId: updatedOrder.id,
                    entryType: LedgerEntryType.ORDER_RECOGNITION,
                    isVoided: false,
                  },
                  data: {
                    cogsDelta: updatedOrder.cogsTotal,
                    profitDelta: updatedOrder.netProfit,
                  },
                });
              }
            }

            return 'updated';
          }

          // ---- NEW ORDER CREATION (v2 Product-Level + COGS + optional inline settlement) ----
          const itemCalcInputs: OrderItemCalcInput[] = [];
          let totalCogs = 0n;
          let hasZeroCogsWarning = false;

          for (const item of orderInput.items) {
            const sku = await this.resolveSku(tx, {
              platformSkuId: item.platform_sku_id,
              sellerSku: item.seller_sku,
              platformProductId: item.platform_product_id ?? item.product_id,
            });

            if (sku.currentCogs === 0n) {
              hasZeroCogsWarning = true;
            }
            totalCogs += sku.currentCogs * BigInt(item.quantity);

            itemCalcInputs.push({
              skuId: sku.id,
              categoryId: sku.categoryId,
              rawSkuName:
                item.raw_sku_name?.trim() ||
                item.product_name?.trim() ||
                sku.variantName ||
                sku.sellerSku,
              quantity: item.quantity,
              actualUnitPrice: BigInt(item.actual_unit_price ?? 0),
              unitCogsSnapshot: sku.currentCogs,
              commissionRateSnapshot: new Prisma.Decimal('0.0000'),
            });
          }

          const hasInlineSettlement =
            orderInput.revenue !== undefined && orderInput.revenue !== null;
          const revenueTotal = hasInlineSettlement ? BigInt(orderInput.revenue!) : 0n;
          const fixedFeeTotal =
            hasInlineSettlement &&
            orderInput.total_fees !== undefined &&
            orderInput.total_fees !== null
              ? BigInt(orderInput.total_fees)
              : 0n;
          const grossAmount =
            orderInput.gross_amount !== undefined && orderInput.gross_amount !== null
              ? BigInt(orderInput.gross_amount)
              : null;
          const settlementStatus =
            orderInput.settlement_status !== undefined
              ? orderInput.settlement_status
              : null;
          const settlementSyncedAt = hasInlineSettlement ? new Date() : null;
          const netProfit = hasInlineSettlement ? revenueTotal - totalCogs : 0n;

          const createdOrder = await tx.order.create({
            data: {
              platformOrderId: orderInput.platform_order_id,
              status: orderInput.status,
              orderedAt,
              completedAt,
              refundedAt,
              returnReason: orderInput.return_reason ?? null,
              transactionFeeRateSnap: new Prisma.Decimal('0.0000'),
              processingFeeSnap: 0n,
              packagingFeeSnap: 0n,
              otherProgramRateSnap: new Prisma.Decimal('0.0000'),
              otherProgramFixedSnap: 0n,
              otherProgramFeeSnap: 0n,
              revenueTotal,
              grossAmount,
              cogsTotal: totalCogs,
              commissionFeeTotal: 0n,
              transactionFeeTotal: 0n,
              fixedFeeTotal,
              returnShippingCost: 0n,
              netProfit,
              settlementStatus,
              settlementSyncedAt,
              isManualOverride: false,
              hasZeroCogsWarning,
              items: {
                create: itemCalcInputs.map((fi) => ({
                  skuId: fi.skuId,
                  categoryId: fi.categoryId,
                  rawSkuName: fi.rawSkuName,
                  quantity: fi.quantity,
                  actualUnitPrice: fi.actualUnitPrice,
                  unitCogsSnapshot: fi.unitCogsSnapshot,
                  commissionRateSnapshot: new Prisma.Decimal('0.0000'),
                  lineRevenue: fi.actualUnitPrice * BigInt(fi.quantity),
                  lineCogs: fi.unitCogsSnapshot * BigInt(fi.quantity),
                  lineCommissionFee: 0n,
                })),
              },
            },
          });

          if (hasInlineSettlement && tx.financialLedgerEntry) {
            await this.upsertSettlementLedgerEntry(
              tx,
              createdOrder,
              'Recognized from inline order settlement sync',
            );
          }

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

  /**
   * Idempotently creates or updates the ORDER_RECOGNITION ledger entry for an order
   * using TikTok settlement revenue, total_fees, COGS, and UTC+7 recognized_date.
   */
  private async upsertSettlementLedgerEntry(
    tx: Prisma.TransactionClient,
    order: {
      id: string;
      status: OrderStatus;
      orderedAt: Date;
      refundedAt: Date | null;
      revenueTotal: bigint;
      cogsTotal: bigint;
      fixedFeeTotal: bigint;
      returnShippingCost: bigint;
      netProfit: bigint;
    },
    note: string,
  ): Promise<void> {
    const scope =
      order.status === OrderStatus.SHIPPING
        ? LedgerScope.EXPECTED
        : LedgerScope.ACTUAL;
    const recognizedDate = toVnRecognizedDate(
      order.status === OrderStatus.RETURNED
        ? (order.refundedAt ?? order.orderedAt)
        : order.orderedAt,
    );

    const existingLedger = await tx.financialLedgerEntry.findFirst({
      where: {
        orderId: order.id,
        entryType: LedgerEntryType.ORDER_RECOGNITION,
        isVoided: false,
      },
    });

    if (existingLedger) {
      await tx.financialLedgerEntry.update({
        where: { id: existingLedger.id },
        data: {
          scope,
          recognizedDate,
          revenueDelta: order.revenueTotal,
          cogsDelta: order.cogsTotal,
          commissionFeeDelta: 0n,
          transactionFeeDelta: 0n,
          fixedFeeDelta: order.fixedFeeTotal,
          returnShippingCostDelta: order.returnShippingCost,
          profitDelta: order.netProfit,
          note,
        },
      });
    } else {
      await tx.financialLedgerEntry.create({
        data: {
          orderId: order.id,
          scope,
          entryType: LedgerEntryType.ORDER_RECOGNITION,
          recognizedDate,
          revenueDelta: order.revenueTotal,
          cogsDelta: order.cogsTotal,
          commissionFeeDelta: 0n,
          transactionFeeDelta: 0n,
          fixedFeeDelta: order.fixedFeeTotal,
          returnShippingCostDelta: order.returnShippingCost,
          profitDelta: order.netProfit,
          note,
        },
      });
    }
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
