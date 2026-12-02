import { Injectable } from '@nestjs/common';
import { LedgerScope } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { formatDateOnly, toVnDateString } from '../../common/utils/timezone.util';
import { DashboardReportQueryDto } from './dto/reports.dto';

export interface FinancialBucket {
  revenue: number;
  cogs: number;
  commission_fee: number;
  transaction_fee: number;
  fixed_fee: number;
  return_shipping_cost: number;
  total_fees: number;
  net_profit: number;
}

function createEmptyBucket(): FinancialBucket {
  return {
    revenue: 0,
    cogs: 0,
    commission_fee: 0,
    transaction_fee: 0,
    fixed_fee: 0,
    return_shipping_cost: 0,
    total_fees: 0,
    net_profit: 0,
  };
}

function addToBucket(
  bucket: FinancialBucket,
  delta: {
    revenue: number;
    cogs: number;
    commissionFee: number;
    transactionFee: number;
    fixedFee: number;
    returnShippingCost: number;
    profit: number;
  },
) {
  bucket.revenue += delta.revenue;
  bucket.cogs += delta.cogs;
  bucket.commission_fee += delta.commissionFee;
  bucket.transaction_fee += delta.transactionFee;
  bucket.fixed_fee += delta.fixedFee;
  bucket.return_shipping_cost += delta.returnShippingCost;
  bucket.total_fees +=
    delta.commissionFee +
    delta.transactionFee +
    delta.fixedFee +
    delta.returnShippingCost;
  bucket.net_profit += delta.profit;
}

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async getDashboardReport(query: DashboardReportQueryDto) {
    const now = new Date();
    const defaultEnd = toVnDateString(now);
    const thirtyDaysAgo = new Date(now.getTime() - 29 * 24 * 60 * 60 * 1000);
    const defaultStart = toVnDateString(thirtyDaysAgo);

    const startDateStr = query.start_date || defaultStart;
    const endDateStr = query.end_date || defaultEnd;
    const groupBy = query.group_by || 'day';
    const categoryId = query.category_id;

    const startDate = new Date(`${startDateStr}T00:00:00.000Z`);
    const endDate = new Date(`${endDateStr}T00:00:00.000Z`);

    const entries = await this.prisma.financialLedgerEntry.findMany({
      where: {
        isVoided: false,
        recognizedDate: {
          gte: startDate,
          lte: endDate,
        },
        ...(categoryId
          ? {
              order: {
                items: {
                  some: { categoryId },
                },
              },
            }
          : {}),
      },
      include: categoryId
        ? {
            order: {
              select: {
                revenueTotal: true,
                cogsTotal: true,
                commissionFeeTotal: true,
                items: {
                  select: {
                    categoryId: true,
                    lineRevenue: true,
                    lineCogs: true,
                    lineCommissionFee: true,
                  },
                },
              },
            },
          }
        : undefined,
      orderBy: { recognizedDate: 'asc' },
    });

    const summaryExpected = createEmptyBucket(); // Total projected = ACTUAL + EXPECTED
    const summaryActual = createEmptyBucket(); // Realized = ACTUAL only
    const summaryInTransit = createEmptyBucket(); // Shipping only = EXPECTED only

    const seriesMap = new Map<
      string,
      {
        period: string;
        expected: FinancialBucket;
        actual: FinancialBucket;
        in_transit: FinancialBucket;
      }
    >();

    for (const entry of entries) {
      const dateStr = formatDateOnly(entry.recognizedDate);
      const periodKey = groupBy === 'month' ? dateStr.slice(0, 7) : dateStr;

      let bucketGroup = seriesMap.get(periodKey);
      if (!bucketGroup) {
        bucketGroup = {
          period: periodKey,
          expected: createEmptyBucket(),
          actual: createEmptyBucket(),
          in_transit: createEmptyBucket(),
        };
        seriesMap.set(periodKey, bucketGroup);
      }

      // Compute effective delta (exact if no category filter, pro-rated if category filter applied)
      const delta = this.extractEffectiveDelta(entry as any, categoryId);

      // All non-voided entries contribute to EXPECTED (projected total)
      addToBucket(summaryExpected, delta);
      addToBucket(bucketGroup.expected, delta);

      if (entry.scope === LedgerScope.ACTUAL) {
        addToBucket(summaryActual, delta);
        addToBucket(bucketGroup.actual, delta);
      } else {
        addToBucket(summaryInTransit, delta);
        addToBucket(bucketGroup.in_transit, delta);
      }
    }

    const series = Array.from(seriesMap.values()).sort((a, b) =>
      a.period.localeCompare(b.period),
    );

    return {
      filters: {
        start_date: startDateStr,
        end_date: endDateStr,
        group_by: groupBy,
        category_id: categoryId ?? null,
        timezone: 'Asia/Ho_Chi_Minh',
      },
      summary: {
        expected: summaryExpected,
        actual: summaryActual,
        in_transit: summaryInTransit,
      },
      series,
    };
  }

  private extractEffectiveDelta(entry: any, categoryId?: string) {
    if (!categoryId || !entry.order) {
      return {
        revenue: Number(entry.revenueDelta),
        cogs: Number(entry.cogsDelta),
        commissionFee: Number(entry.commissionFeeDelta),
        transactionFee: Number(entry.transactionFeeDelta),
        fixedFee: Number(entry.fixedFeeDelta),
        returnShippingCost: Number(entry.returnShippingCostDelta),
        profit: Number(entry.profitDelta),
      };
    }

    // Pro-rate order-level ledger deltas by category share of order items
    const items: Array<{
      categoryId: string;
      lineRevenue: bigint;
      lineCogs: bigint;
      lineCommissionFee: bigint;
    }> = entry.order.items ?? [];

    const totalRev = Number(entry.order.revenueTotal);
    const totalCogs = Number(entry.order.cogsTotal);
    const totalComm = Number(entry.order.commissionFeeTotal);

    const catRev = items
      .filter((i) => i.categoryId === categoryId)
      .reduce((sum, i) => sum + Number(i.lineRevenue), 0);
    const catCogs = items
      .filter((i) => i.categoryId === categoryId)
      .reduce((sum, i) => sum + Number(i.lineCogs), 0);
    const catComm = items
      .filter((i) => i.categoryId === categoryId)
      .reduce((sum, i) => sum + Number(i.lineCommissionFee), 0);

    const revRatio = totalRev > 0 ? catRev / totalRev : 1 / Math.max(items.length, 1);
    const cogsRatio = totalCogs > 0 ? catCogs / totalCogs : revRatio;
    const commRatio = totalComm > 0 ? catComm / totalComm : revRatio;

    const revenue = Math.round(Number(entry.revenueDelta) * revRatio);
    const cogs = Math.round(Number(entry.cogsDelta) * cogsRatio);
    const commissionFee = Math.round(Number(entry.commissionFeeDelta) * commRatio);
    const transactionFee = Math.round(Number(entry.transactionFeeDelta) * revRatio);
    const fixedFee = Math.round(Number(entry.fixedFeeDelta) * revRatio);
    const returnShippingCost = Math.round(Number(entry.returnShippingCostDelta) * revRatio);
    const profit =
      revenue -
      cogs -
      commissionFee -
      transactionFee -
      fixedFee -
      returnShippingCost;

    return {
      revenue,
      cogs,
      commissionFee,
      transactionFee,
      fixedFee,
      returnShippingCost,
      profit,
    };
  }
}
