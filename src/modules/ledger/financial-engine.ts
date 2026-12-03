import { LedgerEntryType, LedgerScope, OrderStatus, Prisma } from '@prisma/client';
import { roundMoneyByRate } from '../../common/utils/money.util';
import { toVnRecognizedDate } from '../../common/utils/timezone.util';

export interface OrderItemCalcInput {
  skuId: string;
  categoryId: string | null;
  rawSkuName: string;
  quantity: number;
  actualUnitPrice: bigint;
  unitCogsSnapshot: bigint;
  commissionRateSnapshot: Prisma.Decimal | number | string;
}

export interface OrderFeeSnapshotInput {
  transactionFeeRateSnap: Prisma.Decimal | number | string;
  processingFeeSnap: bigint;
  packagingFeeSnap: bigint;
  otherProgramRateSnap: Prisma.Decimal | number | string;
  otherProgramFixedSnap: bigint;
  /** Optional explicit override of otherProgramFeeSnap (used during manual override) */
  explicitOtherProgramFeeSnap?: bigint;
  returnShippingCost?: bigint;
}

export interface CalculatedOrderItem {
  skuId: string;
  categoryId: string | null;
  rawSkuName: string;
  quantity: number;
  actualUnitPrice: bigint;
  unitCogsSnapshot: bigint;
  commissionRateSnapshot: Prisma.Decimal;
  lineRevenue: bigint;
  lineCogs: bigint;
  lineCommissionFee: bigint;
}

export interface CalculatedOrderFinancials {
  items: CalculatedOrderItem[];
  revenueTotal: bigint;
  cogsTotal: bigint;
  commissionFeeTotal: bigint;
  transactionFeeTotal: bigint;
  otherProgramFeeSnap: bigint;
  fixedFeeTotal: bigint;
  returnShippingCost: bigint;
  netProfit: bigint;
  hasZeroCogsWarning: boolean;
}

/**
 * Pure deterministic Core Financial Engine (Section 3.1 of Engineering Spec).
 * Uses exact integer arithmetic (VNĐ BIGINT) and half-away-from-zero ROUND().
 */
export function calculateOrderFinancials(
  itemInputs: OrderItemCalcInput[],
  feeSnap: OrderFeeSnapshotInput,
): CalculatedOrderFinancials {
  let revenueTotal = 0n;
  let cogsTotal = 0n;
  let commissionFeeTotal = 0n;
  let hasZeroCogsWarning = false;

  const items: CalculatedOrderItem[] = itemInputs.map((item) => {
    const qty = BigInt(item.quantity);
    const lineRevenue = item.actualUnitPrice * qty;
    const lineCogs = item.unitCogsSnapshot * qty;
    const lineCommissionFee = roundMoneyByRate(lineRevenue, item.commissionRateSnapshot);

    if (item.unitCogsSnapshot === 0n) {
      hasZeroCogsWarning = true;
    }

    revenueTotal += lineRevenue;
    cogsTotal += lineCogs;
    commissionFeeTotal += lineCommissionFee;

    return {
      skuId: item.skuId,
      categoryId: item.categoryId,
      rawSkuName: item.rawSkuName,
      quantity: item.quantity,
      actualUnitPrice: item.actualUnitPrice,
      unitCogsSnapshot: item.unitCogsSnapshot,
      commissionRateSnapshot: new Prisma.Decimal(
        Number(item.commissionRateSnapshot.toString()).toFixed(4),
      ),
      lineRevenue,
      lineCogs,
      lineCommissionFee,
    };
  });

  const transactionFeeTotal = roundMoneyByRate(
    revenueTotal,
    feeSnap.transactionFeeRateSnap,
  );

  const otherProgramFeeSnap =
    feeSnap.explicitOtherProgramFeeSnap !== undefined
      ? feeSnap.explicitOtherProgramFeeSnap
      : roundMoneyByRate(revenueTotal, feeSnap.otherProgramRateSnap) +
        feeSnap.otherProgramFixedSnap;

  const fixedFeeTotal =
    feeSnap.processingFeeSnap + feeSnap.packagingFeeSnap + otherProgramFeeSnap;

  const returnShippingCost = feeSnap.returnShippingCost ?? 0n;

  const netProfit =
    revenueTotal -
    cogsTotal -
    commissionFeeTotal -
    transactionFeeTotal -
    fixedFeeTotal -
    returnShippingCost;

  return {
    items,
    revenueTotal,
    cogsTotal,
    commissionFeeTotal,
    transactionFeeTotal,
    otherProgramFeeSnap,
    fixedFeeTotal,
    returnShippingCost,
    netProfit,
    hasZeroCogsWarning,
  };
}

export interface LedgerEntryPlan {
  action: 'INSERT' | 'PROMOTE_EXPECTED_TO_ACTUAL' | 'VOID_EXPECTED';
  entry?: {
    scope: LedgerScope;
    entryType: LedgerEntryType;
    recognizedDate: Date;
    revenueDelta: bigint;
    cogsDelta: bigint;
    commissionFeeDelta: bigint;
    transactionFeeDelta: bigint;
    fixedFeeDelta: bigint;
    returnShippingCostDelta: bigint;
    profitDelta: bigint;
    note?: string;
  };
}

export interface OrderLedgerSnapshot {
  orderedAt: Date;
  refundedAt: Date | null;
  revenueTotal: bigint;
  cogsTotal: bigint;
  commissionFeeTotal: bigint;
  transactionFeeTotal: bigint;
  fixedFeeTotal: bigint;
  returnShippingCost: bigint;
  netProfit: bigint;
}

/**
 * Pure Financial Ledger State Machine (Section 3.2 of Engineering Spec).
 * Computes the exact ledger mutations required for an order status transition.
 */
export function planLedgerTransition(
  previousStatus: OrderStatus | null,
  nextStatus: OrderStatus,
  order: OrderLedgerSnapshot,
): LedgerEntryPlan[] {
  const orderedDate = toVnRecognizedDate(order.orderedAt);
  const refundedDate = toVnRecognizedDate(order.refundedAt ?? order.orderedAt);

  // Case 1: New order created
  if (previousStatus === null) {
    if (nextStatus === OrderStatus.SHIPPING) {
      return [
        {
          action: 'INSERT',
          entry: {
            scope: LedgerScope.EXPECTED,
            entryType: LedgerEntryType.ORDER_RECOGNITION,
            recognizedDate: orderedDate,
            revenueDelta: order.revenueTotal,
            cogsDelta: order.cogsTotal,
            commissionFeeDelta: order.commissionFeeTotal,
            transactionFeeDelta: order.transactionFeeTotal,
            fixedFeeDelta: order.fixedFeeTotal,
            returnShippingCostDelta: order.returnShippingCost,
            profitDelta: order.netProfit,
            note: 'Initial SHIPPING order recognition',
          },
        },
      ];
    }

    if (nextStatus === OrderStatus.COMPLETED) {
      return [
        {
          action: 'INSERT',
          entry: {
            scope: LedgerScope.ACTUAL,
            entryType: LedgerEntryType.ORDER_RECOGNITION,
            recognizedDate: orderedDate,
            revenueDelta: order.revenueTotal,
            cogsDelta: order.cogsTotal,
            commissionFeeDelta: order.commissionFeeTotal,
            transactionFeeDelta: order.transactionFeeTotal,
            fixedFeeDelta: order.fixedFeeTotal,
            returnShippingCostDelta: order.returnShippingCost,
            profitDelta: order.netProfit,
            note: 'Initial COMPLETED order recognition',
          },
        },
      ];
    }

    // New -> RETURNED directly
    if (order.returnShippingCost > 0n) {
      return [
        {
          action: 'INSERT',
          entry: {
            scope: LedgerScope.ACTUAL,
            entryType: LedgerEntryType.RETURN_COST_ONLY,
            recognizedDate: refundedDate,
            revenueDelta: 0n,
            cogsDelta: 0n,
            commissionFeeDelta: 0n,
            transactionFeeDelta: 0n,
            fixedFeeDelta: 0n,
            returnShippingCostDelta: order.returnShippingCost,
            profitDelta: -order.returnShippingCost,
            note: 'Direct RETURNED order return shipping cost',
          },
        },
      ];
    }
    return [];
  }

  // No status change -> no state transition ledger action
  if (previousStatus === nextStatus) {
    return [];
  }

  // Case 2: SHIPPING -> COMPLETED
  if (previousStatus === OrderStatus.SHIPPING && nextStatus === OrderStatus.COMPLETED) {
    return [{ action: 'PROMOTE_EXPECTED_TO_ACTUAL' }];
  }

  // Case 3: COMPLETED -> RETURNED
  // Keep original ACTUAL row at DATE(ordered_at).
  // Insert RETURN_REVERSAL negative row at DATE(refunded_at) (UTC+7).
  if (previousStatus === OrderStatus.COMPLETED && nextStatus === OrderStatus.RETURNED) {
    const preReturnProfit =
      order.revenueTotal -
      order.cogsTotal -
      order.commissionFeeTotal -
      order.transactionFeeTotal -
      order.fixedFeeTotal;

    return [
      {
        action: 'INSERT',
        entry: {
          scope: LedgerScope.ACTUAL,
          entryType: LedgerEntryType.RETURN_REVERSAL,
          recognizedDate: refundedDate,
          revenueDelta: -order.revenueTotal,
          cogsDelta: -order.cogsTotal,
          commissionFeeDelta: -order.commissionFeeTotal,
          transactionFeeDelta: -order.transactionFeeTotal,
          fixedFeeDelta: -order.fixedFeeTotal,
          returnShippingCostDelta: order.returnShippingCost,
          profitDelta: -preReturnProfit - order.returnShippingCost,
          note: 'Reversal for COMPLETED -> RETURNED order',
        },
      },
    ];
  }

  // Case 4: SHIPPING -> RETURNED
  // Void existing EXPECTED entry. If return_shipping_cost > 0, insert ACTUAL RETURN_COST_ONLY at DATE(refunded_at).
  if (previousStatus === OrderStatus.SHIPPING && nextStatus === OrderStatus.RETURNED) {
    const plans: LedgerEntryPlan[] = [{ action: 'VOID_EXPECTED' }];
    if (order.returnShippingCost > 0n) {
      plans.push({
        action: 'INSERT',
        entry: {
          scope: LedgerScope.ACTUAL,
          entryType: LedgerEntryType.RETURN_COST_ONLY,
          recognizedDate: refundedDate,
          revenueDelta: 0n,
          cogsDelta: 0n,
          commissionFeeDelta: 0n,
          transactionFeeDelta: 0n,
          fixedFeeDelta: 0n,
          returnShippingCostDelta: order.returnShippingCost,
          profitDelta: -order.returnShippingCost,
          note: 'Return shipping cost for SHIPPING -> RETURNED order',
        },
      });
    }
    return plans;
  }

  return [];
}

/**
 * Pure helper for Manual Override ledger adjustment entry (Section 3.2).
 */
export function buildManualAdjustmentEntry(params: {
  status: OrderStatus;
  orderedAt: Date;
  refundedAt: Date | null;
  onlyReturnShippingCostChanged: boolean;
  before: {
    revenueTotal: bigint;
    cogsTotal: bigint;
    commissionFeeTotal: bigint;
    transactionFeeTotal: bigint;
    fixedFeeTotal: bigint;
    returnShippingCost: bigint;
    netProfit: bigint;
  };
  after: {
    revenueTotal: bigint;
    cogsTotal: bigint;
    commissionFeeTotal: bigint;
    transactionFeeTotal: bigint;
    fixedFeeTotal: bigint;
    returnShippingCost: bigint;
    netProfit: bigint;
  };
  reason: string;
}) {
  const scope =
    params.status === OrderStatus.SHIPPING
      ? LedgerScope.EXPECTED
      : LedgerScope.ACTUAL;

  const isReturnedReturnCostOnly =
    params.status === OrderStatus.RETURNED && params.onlyReturnShippingCostChanged;

  const recognizedDate = isReturnedReturnCostOnly
    ? toVnRecognizedDate(params.refundedAt ?? params.orderedAt)
    : toVnRecognizedDate(params.orderedAt);

  if (isReturnedReturnCostOnly) {
    const returnCostDelta =
      params.after.returnShippingCost - params.before.returnShippingCost;
    return {
      scope,
      entryType: LedgerEntryType.MANUAL_ADJUSTMENT,
      recognizedDate,
      revenueDelta: 0n,
      cogsDelta: 0n,
      commissionFeeDelta: 0n,
      transactionFeeDelta: 0n,
      fixedFeeDelta: 0n,
      returnShippingCostDelta: returnCostDelta,
      profitDelta: -returnCostDelta,
      note: params.reason,
    };
  }

  return {
    scope,
    entryType: LedgerEntryType.MANUAL_ADJUSTMENT,
    recognizedDate,
    revenueDelta: params.after.revenueTotal - params.before.revenueTotal,
    cogsDelta: params.after.cogsTotal - params.before.cogsTotal,
    commissionFeeDelta: params.after.commissionFeeTotal - params.before.commissionFeeTotal,
    transactionFeeDelta: params.after.transactionFeeTotal - params.before.transactionFeeTotal,
    fixedFeeDelta: params.after.fixedFeeTotal - params.before.fixedFeeTotal,
    returnShippingCostDelta:
      params.after.returnShippingCost - params.before.returnShippingCost,
    profitDelta: params.after.netProfit - params.before.netProfit,
    note: params.reason,
  };
}
