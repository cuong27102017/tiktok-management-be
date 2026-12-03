import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  formatDateOnly,
  formatIsoVn,
  parseVnEndOfDay,
  parseVnStartOfDay,
} from '../../common/utils/timezone.util';
import { decimalToNumber, toNumber } from '../../common/utils/money.util';
import { calculateOrderFinancials } from '../ledger/financial-engine';
import { LedgerService } from '../ledger/ledger.service';
import { OverrideOrderDto, QueryOrdersDto } from './dto/orders.dto';

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledgerService: LedgerService,
  ) {}

  async listOrders(query: QueryOrdersDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.OrderWhereInput = {};

    if (query.status) {
      where.status = query.status;
    }

    if (query.start_date || query.end_date) {
      where.orderedAt = {};
      if (query.start_date) {
        where.orderedAt.gte = parseVnStartOfDay(query.start_date);
      }
      if (query.end_date) {
        where.orderedAt.lte = parseVnEndOfDay(query.end_date);
      }
    }

    if (query.sku_id) {
      where.items = { some: { skuId: query.sku_id } };
    }

    if (query.search) {
      where.platformOrderId = { contains: query.search, mode: 'insensitive' };
    }

    if (query.zero_cogs_only === 'true') {
      where.hasZeroCogsWarning = true;
    }

    const [total, orders] = await Promise.all([
      this.prisma.order.count({ where }),
      this.prisma.order.findMany({
        where,
        orderBy: { orderedAt: 'desc' },
        skip,
        take: limit,
        include: {
          items: {
            include: {
              sku: { select: { id: true, sellerSku: true, variantName: true } },
              category: { select: { id: true, code: true, name: true } },
            },
          },
        },
      }),
    ]);

    return {
      data: orders.map((o) => ({
        id: o.id,
        platform_order_id: o.platformOrderId,
        status: o.status,
        ordered_at: formatIsoVn(o.orderedAt),
        completed_at: formatIsoVn(o.completedAt),
        refunded_at: formatIsoVn(o.refundedAt),
        return_reason: o.returnReason,
        revenue_total: toNumber(o.revenueTotal),
        gross_amount: o.grossAmount !== null ? toNumber(o.grossAmount) : null,
        cogs_total: toNumber(o.cogsTotal),
        commission_fee_total: toNumber(o.commissionFeeTotal),
        transaction_fee_total: toNumber(o.transactionFeeTotal),
        fixed_fee_total: toNumber(o.fixedFeeTotal),
        total_fees: toNumber(
          o.commissionFeeTotal + o.transactionFeeTotal + o.fixedFeeTotal,
        ),
        return_shipping_cost: toNumber(o.returnShippingCost),
        net_profit: toNumber(o.netProfit),
        settlement_status: o.settlementStatus,
        settlement_synced_at: formatIsoVn(o.settlementSyncedAt),
        is_manual_override: o.isManualOverride,
        has_zero_cogs_warning: o.hasZeroCogsWarning,
        items: o.items.map((i) => ({
          id: i.id,
          sku_id: i.skuId,
          seller_sku: i.sku.sellerSku,
          raw_sku_name: i.rawSkuName,
          category: i.category,
          quantity: i.quantity,
          actual_unit_price: toNumber(i.actualUnitPrice),
          unit_cogs_snapshot: toNumber(i.unitCogsSnapshot),
          commission_rate_snapshot: decimalToNumber(i.commissionRateSnapshot),
          line_revenue: toNumber(i.lineRevenue),
          line_cogs: toNumber(i.lineCogs),
          line_commission_fee: toNumber(i.lineCommissionFee),
        })),
      })),
      meta: {
        total,
        page,
        limit,
        total_pages: Math.ceil(total / limit),
      },
    };
  }

  async getOrderDetail(id: string) {
    const order = await this.prisma.order.findUnique({
      where: { id },
      include: {
        items: {
          include: {
            sku: { select: { id: true, sellerSku: true, platformSkuId: true, variantName: true } },
            category: { select: { id: true, code: true, name: true } },
          },
        },
        ledgerEntries: {
          orderBy: { createdAt: 'asc' },
        },
        auditLogs: {
          orderBy: { createdAt: 'desc' },
          include: {
            changedBy: { select: { id: true, username: true, fullName: true } },
          },
        },
      },
    });

    if (!order) {
      throw new NotFoundException(`Order ${id} not found`);
    }

    return {
      id: order.id,
      platform_order_id: order.platformOrderId,
      status: order.status,
      ordered_at: formatIsoVn(order.orderedAt),
      completed_at: formatIsoVn(order.completedAt),
      refunded_at: formatIsoVn(order.refundedAt),
      return_reason: order.returnReason,
      settlement_status: order.settlementStatus,
      settlement_synced_at: formatIsoVn(order.settlementSyncedAt),
      is_manual_override: order.isManualOverride,
      has_zero_cogs_warning: order.hasZeroCogsWarning,
      formula_breakdown: {
        revenue_total: toNumber(order.revenueTotal),
        gross_amount: order.grossAmount !== null ? toNumber(order.grossAmount) : null,
        cogs_total: toNumber(order.cogsTotal),
        commission_fee_total: toNumber(order.commissionFeeTotal),
        transaction_fee_rate_snap: decimalToNumber(order.transactionFeeRateSnap),
        transaction_fee_total: toNumber(order.transactionFeeTotal),
        processing_fee_snap: toNumber(order.processingFeeSnap),
        packaging_fee_snap: toNumber(order.packagingFeeSnap),
        other_program_rate_snap: decimalToNumber(order.otherProgramRateSnap),
        other_program_fixed_snap: toNumber(order.otherProgramFixedSnap),
        other_program_fee_snap: toNumber(order.otherProgramFeeSnap),
        fixed_fee_total: toNumber(order.fixedFeeTotal),
        total_fees: toNumber(
          order.commissionFeeTotal +
            order.transactionFeeTotal +
            order.fixedFeeTotal,
        ),
        return_shipping_cost: toNumber(order.returnShippingCost),
        net_profit: toNumber(order.netProfit),
      },
      items: order.items.map((i) => ({
        id: i.id,
        sku_id: i.skuId,
        seller_sku: i.sku.sellerSku,
        platform_sku_id: i.sku.platformSkuId,
        variant_name: i.sku.variantName,
        raw_sku_name: i.rawSkuName,
        category: i.category,
        quantity: i.quantity,
        actual_unit_price: toNumber(i.actualUnitPrice),
        unit_cogs_snapshot: toNumber(i.unitCogsSnapshot),
        commission_rate_snapshot: decimalToNumber(i.commissionRateSnapshot),
        line_revenue: toNumber(i.lineRevenue),
        line_cogs: toNumber(i.lineCogs),
        line_commission_fee: toNumber(i.lineCommissionFee),
      })),
      ledger_entries: order.ledgerEntries.map((le) => ({
        id: le.id,
        scope: le.scope,
        entry_type: le.entryType,
        recognized_date: formatDateOnly(le.recognizedDate),
        is_voided: le.isVoided,
        revenue_delta: toNumber(le.revenueDelta),
        cogs_delta: toNumber(le.cogsDelta),
        commission_fee_delta: toNumber(le.commissionFeeDelta),
        transaction_fee_delta: toNumber(le.transactionFeeDelta),
        fixed_fee_delta: toNumber(le.fixedFeeDelta),
        return_shipping_cost_delta: toNumber(le.returnShippingCostDelta),
        profit_delta: toNumber(le.profitDelta),
        note: le.note,
        created_at: formatIsoVn(le.createdAt),
      })),
      audit_logs: order.auditLogs.map((al) => ({
        id: al.id,
        reason: al.reason,
        before_snapshot: al.beforeSnapshot,
        after_snapshot: al.afterSnapshot,
        changed_by: al.changedBy
          ? {
              id: al.changedBy.id,
              username: al.changedBy.username,
              full_name: al.changedBy.fullName,
            }
          : null,
        created_at: formatIsoVn(al.createdAt),
      })),
    };
  }

  async overrideOrder(orderId: string, dto: OverrideOrderDto, userId: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { items: true },
    });

    if (!order) {
      throw new NotFoundException(`Order ${orderId} not found`);
    }

    const itemOverrideMap = new Map(
      (dto.items ?? []).map((it) => [it.order_item_id, it]),
    );

    for (const overrideItemId of itemOverrideMap.keys()) {
      if (!order.items.some((i) => i.id === overrideItemId)) {
        throw new BadRequestException(
          `Order item ${overrideItemId} does not belong to order ${orderId}`,
        );
      }
    }

    const onlyReturnShippingCostChanged =
      dto.return_shipping_cost !== undefined &&
      dto.processing_fee_snap === undefined &&
      dto.packaging_fee_snap === undefined &&
      dto.other_program_fee_snap === undefined &&
      dto.transaction_fee_rate_snap === undefined &&
      (!dto.items || dto.items.length === 0);

    const newTransactionFeeRate =
      dto.transaction_fee_rate_snap !== undefined
        ? new Prisma.Decimal(dto.transaction_fee_rate_snap.toFixed(4))
        : order.transactionFeeRateSnap;
    const newProcessingFee =
      dto.processing_fee_snap !== undefined
        ? BigInt(dto.processing_fee_snap)
        : order.processingFeeSnap;
    const newPackagingFee =
      dto.packaging_fee_snap !== undefined
        ? BigInt(dto.packaging_fee_snap)
        : order.packagingFeeSnap;
    const newOtherProgramFee =
      dto.other_program_fee_snap !== undefined
        ? BigInt(dto.other_program_fee_snap)
        : order.otherProgramFeeSnap;
    const newReturnShippingCost =
      dto.return_shipping_cost !== undefined
        ? BigInt(dto.return_shipping_cost)
        : order.returnShippingCost;

    const itemCalcInputs = order.items.map((item) => {
      const ov = itemOverrideMap.get(item.id);
      return {
        skuId: item.skuId,
        categoryId: item.categoryId,
        rawSkuName: item.rawSkuName,
        quantity: item.quantity,
        actualUnitPrice:
          ov?.actual_unit_price !== undefined
            ? BigInt(ov.actual_unit_price)
            : item.actualUnitPrice,
        unitCogsSnapshot:
          ov?.unit_cogs_snapshot !== undefined
            ? BigInt(ov.unit_cogs_snapshot)
            : item.unitCogsSnapshot,
        commissionRateSnapshot:
          ov?.commission_rate_snapshot !== undefined
            ? new Prisma.Decimal(ov.commission_rate_snapshot.toFixed(4))
            : item.commissionRateSnapshot,
      };
    });

    const financials = calculateOrderFinancials(itemCalcInputs, {
      transactionFeeRateSnap: newTransactionFeeRate,
      processingFeeSnap: newProcessingFee,
      packagingFeeSnap: newPackagingFee,
      otherProgramRateSnap: order.otherProgramRateSnap,
      otherProgramFixedSnap: order.otherProgramFixedSnap,
      explicitOtherProgramFeeSnap: newOtherProgramFee,
      returnShippingCost: newReturnShippingCost,
    });

    const beforeSnapshot = {
      revenue_total: toNumber(order.revenueTotal),
      cogs_total: toNumber(order.cogsTotal),
      commission_fee_total: toNumber(order.commissionFeeTotal),
      transaction_fee_rate_snap: decimalToNumber(order.transactionFeeRateSnap),
      transaction_fee_total: toNumber(order.transactionFeeTotal),
      processing_fee_snap: toNumber(order.processingFeeSnap),
      packaging_fee_snap: toNumber(order.packagingFeeSnap),
      other_program_fee_snap: toNumber(order.otherProgramFeeSnap),
      fixed_fee_total: toNumber(order.fixedFeeTotal),
      return_shipping_cost: toNumber(order.returnShippingCost),
      net_profit: toNumber(order.netProfit),
    };

    const afterSnapshot = {
      revenue_total: toNumber(financials.revenueTotal),
      cogs_total: toNumber(financials.cogsTotal),
      commission_fee_total: toNumber(financials.commissionFeeTotal),
      transaction_fee_rate_snap: decimalToNumber(newTransactionFeeRate),
      transaction_fee_total: toNumber(financials.transactionFeeTotal),
      processing_fee_snap: toNumber(newProcessingFee),
      packaging_fee_snap: toNumber(newPackagingFee),
      other_program_fee_snap: toNumber(financials.otherProgramFeeSnap),
      fixed_fee_total: toNumber(financials.fixedFeeTotal),
      return_shipping_cost: toNumber(financials.returnShippingCost),
      net_profit: toNumber(financials.netProfit),
    };

    await this.prisma.$transaction(async (tx) => {
      // Update each order item
      for (let idx = 0; idx < order.items.length; idx++) {
        const orig = order.items[idx];
        const calc = financials.items[idx];
        await tx.orderItem.update({
          where: { id: orig.id },
          data: {
            actualUnitPrice: calc.actualUnitPrice,
            unitCogsSnapshot: calc.unitCogsSnapshot,
            commissionRateSnapshot: calc.commissionRateSnapshot,
            lineRevenue: calc.lineRevenue,
            lineCogs: calc.lineCogs,
            lineCommissionFee: calc.lineCommissionFee,
          },
        });
      }

      // Update order totals & mark is_manual_override = true
      await tx.order.update({
        where: { id: order.id },
        data: {
          transactionFeeRateSnap: newTransactionFeeRate,
          processingFeeSnap: newProcessingFee,
          packagingFeeSnap: newPackagingFee,
          otherProgramFeeSnap: financials.otherProgramFeeSnap,
          revenueTotal: financials.revenueTotal,
          cogsTotal: financials.cogsTotal,
          commissionFeeTotal: financials.commissionFeeTotal,
          transactionFeeTotal: financials.transactionFeeTotal,
          fixedFeeTotal: financials.fixedFeeTotal,
          returnShippingCost: financials.returnShippingCost,
          netProfit: financials.netProfit,
          isManualOverride: true,
          hasZeroCogsWarning: financials.hasZeroCogsWarning,
        },
      });

      // Record audit log
      await tx.orderAuditLog.create({
        data: {
          orderId: order.id,
          changedById: userId,
          reason: dto.reason,
          beforeSnapshot: beforeSnapshot as unknown as Prisma.InputJsonValue,
          afterSnapshot: afterSnapshot as unknown as Prisma.InputJsonValue,
        },
      });

      // Record MANUAL_ADJUSTMENT ledger entry
      await this.ledgerService.recordManualAdjustment(tx, order.id, {
        status: order.status,
        orderedAt: order.orderedAt,
        refundedAt: order.refundedAt,
        onlyReturnShippingCostChanged,
        before: {
          revenueTotal: order.revenueTotal,
          cogsTotal: order.cogsTotal,
          commissionFeeTotal: order.commissionFeeTotal,
          transactionFeeTotal: order.transactionFeeTotal,
          fixedFeeTotal: order.fixedFeeTotal,
          returnShippingCost: order.returnShippingCost,
          netProfit: order.netProfit,
        },
        after: {
          revenueTotal: financials.revenueTotal,
          cogsTotal: financials.cogsTotal,
          commissionFeeTotal: financials.commissionFeeTotal,
          transactionFeeTotal: financials.transactionFeeTotal,
          fixedFeeTotal: financials.fixedFeeTotal,
          returnShippingCost: financials.returnShippingCost,
          netProfit: financials.netProfit,
        },
        reason: dto.reason,
      });
    });

    return this.getOrderDetail(orderId);
  }
}
