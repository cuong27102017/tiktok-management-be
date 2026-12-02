import { LedgerEntryType, LedgerScope, OrderStatus, Prisma } from '@prisma/client';
import {
  buildManualAdjustmentEntry,
  calculateOrderFinancials,
  planLedgerTransition,
} from './financial-engine';
import { roundMoneyByRate } from '../../common/utils/money.util';
import {
  formatDateOnly,
  formatIsoVn,
  toVnDateString,
  toVnRecognizedDate,
} from '../../common/utils/timezone.util';

describe('Core Financial Engine & Timezone Rules (BE-10)', () => {
  describe('Timezone UTC+7 (Asia/Ho_Chi_Minh)', () => {
    it('recognizes order placed at 23:30 UTC+7 on the same VN calendar date', () => {
      const orderedAt = new Date('2026-11-28T23:30:00+07:00');
      expect(toVnDateString(orderedAt)).toBe('2026-11-28');
      expect(formatDateOnly(toVnRecognizedDate(orderedAt))).toBe('2026-11-28');
      expect(formatIsoVn(orderedAt)).toBe('2026-11-28T23:30:00+07:00');
    });

    it('recognizes order placed at 00:30 UTC+7 (17:30 UTC previous day) on the VN date, not UTC date', () => {
      const orderedAt = new Date('2026-11-28T17:30:00Z'); // 2026-11-29 00:30:00+07:00
      expect(toVnDateString(orderedAt)).toBe('2026-11-29');
      expect(formatDateOnly(toVnRecognizedDate(orderedAt))).toBe('2026-11-29');
      expect(formatIsoVn(orderedAt)).toBe('2026-11-29T00:30:00+07:00');
    });
  });

  describe('Integer Money Rounding (BIGINT + NUMERIC(5,4))', () => {
    it('rounds half-away-from-zero accurately without floating-point drift', () => {
      // 89,000 * 0.0500 = 4,450 exact
      expect(roundMoneyByRate(89000n, '0.0500')).toBe(4450n);
      // 99,999 * 0.0500 = 4,999.95 -> 5,000
      expect(roundMoneyByRate(99999n, '0.0500')).toBe(5000n);
      // 10,010 * 0.0500 = 500.5 -> 501 (half away from zero)
      expect(roundMoneyByRate(10010n, '0.0500')).toBe(501n);
      // 10,009 * 0.0500 = 500.45 -> 500
      expect(roundMoneyByRate(10009n, '0.0500')).toBe(500n);
      // 123,456 * 0.1575 = 19,444.32 -> 19,444
      expect(roundMoneyByRate(123456n, new Prisma.Decimal('0.1575'))).toBe(19444n);
    });
  });

  describe('calculateOrderFinancials', () => {
    it('calculates multi-item order revenue, COGS, commission, transaction, fixed fees, and net profit', () => {
      const result = calculateOrderFinancials(
        [
          {
            skuId: 'sku-1',
            categoryId: 'cat-1',
            rawSkuName: 'Dây chuyền 45cm',
            quantity: 2,
            actualUnitPrice: 89000n,
            unitCogsSnapshot: 25000n,
            commissionRateSnapshot: '0.0500',
          },
          {
            skuId: 'sku-2',
            categoryId: 'cat-2',
            rawSkuName: 'Nhẫn trơn',
            quantity: 1,
            actualUnitPrice: 55000n,
            unitCogsSnapshot: 15000n,
            commissionRateSnapshot: '0.0400',
          },
        ],
        {
          transactionFeeRateSnap: '0.0500',
          processingFeeSnap: 3000n,
          packagingFeeSnap: 2000n,
          otherProgramRateSnap: '0.0200',
          otherProgramFixedSnap: 1000n,
          returnShippingCost: 0n,
        },
      );

      // R = 2*89000 + 55000 = 233,000
      expect(result.revenueTotal).toBe(233000n);
      // C = 2*25000 + 15000 = 65,000
      expect(result.cogsTotal).toBe(65000n);
      // F_comm = ROUND(178000*0.05) + ROUND(55000*0.04) = 8900 + 2200 = 11,100
      expect(result.commissionFeeTotal).toBe(11100n);
      // F_trans = ROUND(233000*0.05) = 11,650
      expect(result.transactionFeeTotal).toBe(11650n);
      // other_program_fee_snap = ROUND(233000*0.02) + 1000 = 4660 + 1000 = 5,660
      expect(result.otherProgramFeeSnap).toBe(5660n);
      // F_fixed = 3000 + 2000 + 5660 = 10,660
      expect(result.fixedFeeTotal).toBe(10660n);
      // P = 233000 - 65000 - 11100 - 11650 - 10660 - 0 = 134,590
      expect(result.netProfit).toBe(134590n);
      expect(result.hasZeroCogsWarning).toBe(false);
    });

    it('allows current_cogs = 0 and sets hasZeroCogsWarning = true', () => {
      const result = calculateOrderFinancials(
        [
          {
            skuId: 'sku-zero',
            categoryId: 'cat-1',
            rawSkuName: 'Bông tai mới',
            quantity: 1,
            actualUnitPrice: 100000n,
            unitCogsSnapshot: 0n,
            commissionRateSnapshot: '0.0500',
          },
        ],
        {
          transactionFeeRateSnap: '0.0500',
          processingFeeSnap: 3000n,
          packagingFeeSnap: 2000n,
          otherProgramRateSnap: '0.0000',
          otherProgramFixedSnap: 0n,
        },
      );

      expect(result.cogsTotal).toBe(0n);
      expect(result.hasZeroCogsWarning).toBe(true);
      expect(result.netProfit).toBe(100000n - 5000n - 5000n - 5000n);
    });
  });

  describe('Financial Ledger State Machine', () => {
    const baseOrder = {
      orderedAt: new Date('2026-11-28T23:30:00+07:00'),
      refundedAt: new Date('2026-12-02T01:15:00+07:00'),
      revenueTotal: 100000n,
      cogsTotal: 30000n,
      commissionFeeTotal: 5000n,
      transactionFeeTotal: 5000n,
      fixedFeeTotal: 5000n,
      returnShippingCost: 0n,
      netProfit: 55000n,
    };

    it('New -> SHIPPING inserts EXPECTED ORDER_RECOGNITION at DATE(ordered_at UTC+7)', () => {
      const plans = planLedgerTransition(null, OrderStatus.SHIPPING, baseOrder);
      expect(plans).toHaveLength(1);
      expect(plans[0].action).toBe('INSERT');
      expect(plans[0].entry?.scope).toBe(LedgerScope.EXPECTED);
      expect(plans[0].entry?.entryType).toBe(LedgerEntryType.ORDER_RECOGNITION);
      expect(formatDateOnly(plans[0].entry!.recognizedDate)).toBe('2026-11-28');
      expect(plans[0].entry?.profitDelta).toBe(55000n);
    });

    it('SHIPPING -> COMPLETED promotes EXPECTED to ACTUAL (preserving recognized_date)', () => {
      const plans = planLedgerTransition(
        OrderStatus.SHIPPING,
        OrderStatus.COMPLETED,
        baseOrder,
      );
      expect(plans).toEqual([{ action: 'PROMOTE_EXPECTED_TO_ACTUAL' }]);
    });

    it('COMPLETED -> RETURNED inserts negative RETURN_REVERSAL at DATE(refunded_at UTC+7)', () => {
      const plans = planLedgerTransition(
        OrderStatus.COMPLETED,
        OrderStatus.RETURNED,
        { ...baseOrder, returnShippingCost: 15000n, netProfit: 40000n },
      );
      expect(plans).toHaveLength(1);
      expect(plans[0].action).toBe('INSERT');
      expect(plans[0].entry?.scope).toBe(LedgerScope.ACTUAL);
      expect(plans[0].entry?.entryType).toBe(LedgerEntryType.RETURN_REVERSAL);
      expect(formatDateOnly(plans[0].entry!.recognizedDate)).toBe('2026-12-02');
      expect(plans[0].entry?.revenueDelta).toBe(-100000n);
      expect(plans[0].entry?.cogsDelta).toBe(-30000n);
      expect(plans[0].entry?.returnShippingCostDelta).toBe(15000n);
      // Original COMPLETED profit was +55,000; reversal must be -55,000 - 15,000 = -70,000 so net = -15,000
      expect(plans[0].entry?.profitDelta).toBe(-70000n);
    });

    it('SHIPPING -> RETURNED voids EXPECTED and inserts RETURN_COST_ONLY only when return_shipping_cost > 0', () => {
      const plansZeroCost = planLedgerTransition(
        OrderStatus.SHIPPING,
        OrderStatus.RETURNED,
        { ...baseOrder, returnShippingCost: 0n },
      );
      expect(plansZeroCost).toEqual([{ action: 'VOID_EXPECTED' }]);

      const plansWithCost = planLedgerTransition(
        OrderStatus.SHIPPING,
        OrderStatus.RETURNED,
        { ...baseOrder, returnShippingCost: 12000n },
      );
      expect(plansWithCost).toHaveLength(2);
      expect(plansWithCost[0].action).toBe('VOID_EXPECTED');
      expect(plansWithCost[1].action).toBe('INSERT');
      expect(plansWithCost[1].entry?.scope).toBe(LedgerScope.ACTUAL);
      expect(plansWithCost[1].entry?.entryType).toBe(LedgerEntryType.RETURN_COST_ONLY);
      expect(formatDateOnly(plansWithCost[1].entry!.recognizedDate)).toBe('2026-12-02');
      expect(plansWithCost[1].entry?.profitDelta).toBe(-12000n);
    });
  });

  describe('Manual Override Ledger Rules', () => {
    it('records MANUAL_ADJUSTMENT at DATE(refunded_at) when only return_shipping_cost changes on RETURNED order', () => {
      const entry = buildManualAdjustmentEntry({
        status: OrderStatus.RETURNED,
        orderedAt: new Date('2026-11-28T23:30:00+07:00'),
        refundedAt: new Date('2026-12-02T10:00:00+07:00'),
        onlyReturnShippingCostChanged: true,
        before: {
          revenueTotal: 100000n,
          cogsTotal: 30000n,
          commissionFeeTotal: 5000n,
          transactionFeeTotal: 5000n,
          fixedFeeTotal: 5000n,
          returnShippingCost: 0n,
          netProfit: 55000n,
        },
        after: {
          revenueTotal: 100000n,
          cogsTotal: 30000n,
          commissionFeeTotal: 5000n,
          transactionFeeTotal: 5000n,
          fixedFeeTotal: 5000n,
          returnShippingCost: 18000n,
          netProfit: 37000n,
        },
        reason: 'Actual carrier return fee',
      });

      expect(entry.scope).toBe(LedgerScope.ACTUAL);
      expect(entry.entryType).toBe(LedgerEntryType.MANUAL_ADJUSTMENT);
      expect(formatDateOnly(entry.recognizedDate)).toBe('2026-12-02');
      expect(entry.revenueDelta).toBe(0n);
      expect(entry.returnShippingCostDelta).toBe(18000n);
      expect(entry.profitDelta).toBe(-18000n);
    });

    it('inherits EXPECTED scope and DATE(ordered_at) when overriding a SHIPPING order', () => {
      const entry = buildManualAdjustmentEntry({
        status: OrderStatus.SHIPPING,
        orderedAt: new Date('2026-11-28T23:30:00+07:00'),
        refundedAt: null,
        onlyReturnShippingCostChanged: false,
        before: {
          revenueTotal: 100000n,
          cogsTotal: 30000n,
          commissionFeeTotal: 5000n,
          transactionFeeTotal: 5000n,
          fixedFeeTotal: 5000n,
          returnShippingCost: 0n,
          netProfit: 55000n,
        },
        after: {
          revenueTotal: 100000n,
          cogsTotal: 35000n,
          commissionFeeTotal: 5000n,
          transactionFeeTotal: 5000n,
          fixedFeeTotal: 5000n,
          returnShippingCost: 0n,
          netProfit: 50000n,
        },
        reason: 'Corrected COGS snapshot',
      });

      expect(entry.scope).toBe(LedgerScope.EXPECTED);
      expect(formatDateOnly(entry.recognizedDate)).toBe('2026-11-28');
      expect(entry.cogsDelta).toBe(5000n);
      expect(entry.profitDelta).toBe(-5000n);
    });
  });
});
