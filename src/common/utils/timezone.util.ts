/**
 * Timezone utilities enforcing Asia/Ho_Chi_Minh (UTC+7) for all date cutoffs
 * and ISO 8601 (+07:00) formatting across API responses.
 */

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

/**
 * Formats a Date into ISO 8601 in Asia/Ho_Chi_Minh (+07:00):
 * YYYY-MM-DDTHH:mm:ss+07:00
 */
export function formatIsoVn(date: Date | null | undefined): string | null {
  if (!date) return null;
  const shifted = new Date(date.getTime() + VN_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = pad2(shifted.getUTCMonth() + 1);
  const day = pad2(shifted.getUTCDate());
  const hours = pad2(shifted.getUTCHours());
  const minutes = pad2(shifted.getUTCMinutes());
  const seconds = pad2(shifted.getUTCSeconds());
  return `${year}-${month}-${day}T${hours}:${minutes}:${seconds}+07:00`;
}

/**
 * Extracts calendar date string (YYYY-MM-DD) in Asia/Ho_Chi_Minh (UTC+7).
 * Example: 2026-11-28T23:30:00+07:00 (which is 2026-11-28T16:30:00Z) -> "2026-11-28"
 * Example: 2026-11-28T17:30:00Z (which is 2026-11-29T00:30:00+07:00) -> "2026-11-29"
 */
export function toVnDateString(date: Date): string {
  const shifted = new Date(date.getTime() + VN_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = pad2(shifted.getUTCMonth() + 1);
  const day = pad2(shifted.getUTCDate());
  return `${year}-${month}-${day}`;
}

/**
 * Returns a Date object set to UTC 00:00:00 of the Asia/Ho_Chi_Minh calendar date.
 * Safe for storing into PostgreSQL DATE columns via Prisma (@db.Date).
 */
export function toVnRecognizedDate(date: Date): Date {
  const ymd = toVnDateString(date);
  return new Date(`${ymd}T00:00:00.000Z`);
}

/**
 * Formats a PostgreSQL @db.Date (already UTC midnight) to YYYY-MM-DD.
 */
export function formatDateOnly(date: Date): string {
  const year = date.getUTCFullYear();
  const month = pad2(date.getUTCMonth() + 1);
  const day = pad2(date.getUTCDate());
  return `${year}-${month}-${day}`;
}

/**
 * Parses a YYYY-MM-DD date string as start/end of day in UTC+7.
 */
export function parseVnStartOfDay(ymd: string): Date {
  return new Date(`${ymd}T00:00:00+07:00`);
}

export function parseVnEndOfDay(ymd: string): Date {
  return new Date(`${ymd}T23:59:59.999+07:00`);
}
