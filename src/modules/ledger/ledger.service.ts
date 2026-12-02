import { Injectable } from '@nestjs/common';
import { LedgerScope, OrderStatus, Prisma } from '@prisma/client';
import {
  buildManualAdjustmentEntry,
  OrderLedgerSnapshot,
  planLedgerTransition,
} from './financial-engine';

@Injectable()
export class LedgerService {
  async applyStatusTransition(
    tx: Prisma.TransactionClient,
    orderId: string,
    previousStatus: OrderStatus | null,
    nextStatus: OrderStatus,
    order: OrderLedgerSnapshot,
  ): Promise<void> {
    const plans = planLedgerTransition(previousStatus, nextStatus, order);

    for (const plan of plans) {
      if (plan.action === 'PROMOTE_EXPECTED_TO_ACTUAL') {
        await tx.financialLedgerEntry.updateMany({
          where: {
            orderId,
            scope: LedgerScope.EXPECTED,
            isVoided: false,
          },
          data: {
            scope: LedgerScope.ACTUAL,
          },
        });
      } else if (plan.action === 'VOID_EXPECTED') {
        await tx.financialLedgerEntry.updateMany({
          where: {
            orderId,
            scope: LedgerScope.EXPECTED,
            isVoided: false,
          },
          data: {
            isVoided: true,
          },
        });
      } else if (plan.action === 'INSERT' && plan.entry) {
        await tx.financialLedgerEntry.create({
          data: {
            orderId,
            ...plan.entry,
          },
        });
      }
    }
  }

  async recordManualAdjustment(
    tx: Prisma.TransactionClient,
    orderId: string,
    params: Parameters<typeof buildManualAdjustmentEntry>[0],
  ): Promise<void> {
    const entry = buildManualAdjustmentEntry(params);

    // Only insert if at least one delta is non-zero
    const hasChange =
      entry.revenueDelta !== 0n ||
      entry.cogsDelta !== 0n ||
      entry.commissionFeeDelta !== 0n ||
      entry.transactionFeeDelta !== 0n ||
      entry.fixedFeeDelta !== 0n ||
      entry.returnShippingCostDelta !== 0n ||
      entry.profitDelta !== 0n;

    if (!hasChange) return;

    await tx.financialLedgerEntry.create({
      data: {
        orderId,
        ...entry,
      },
    });
  }
}
