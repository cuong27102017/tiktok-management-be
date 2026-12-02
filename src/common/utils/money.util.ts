import { Prisma } from '@prisma/client';

/**
 * Exact integer arithmetic for VNĐ money amounts (BIGINT) multiplied by
 * percentage rates stored as NUMERIC(5,4) (e.g. 0.1500 = 15.00%).
 *
 * Uses half-away-from-zero ROUND() without floating-point drift:
 *   rateBps = Math.round(Number(rate) * 10000)
 *   ROUND(amount * rate) = sign * ((|amount| * rateBps + 5000) / 10000)
 */
export function roundMoneyByRate(
  amount: bigint,
  rate: Prisma.Decimal | number | string,
): bigint {
  const numericRate = typeof rate === 'number' ? rate : Number(rate.toString());
  const rateScaled = BigInt(Math.round(numericRate * 10000));
  const product = amount * rateScaled;
  if (product >= 0n) {
    return (product + 5000n) / 10000n;
  }
  return -((-product + 5000n) / 10000n);
}

export function toNumber(value: bigint | number | null | undefined): number {
  if (value === null || value === undefined) return 0;
  return typeof value === 'bigint' ? Number(value) : value;
}

export function decimalToNumber(value: Prisma.Decimal | number | string | null | undefined): number {
  if (value === null || value === undefined) return 0;
  return typeof value === 'number' ? value : Number(value.toString());
}
