import type { DocumentType } from './document-types.ts';

/** The smallest and largest amounts a total can hold, in cents: what the database column (a 32-bit integer) holds. */
export const MIN_CENTS = -2_147_483_648;
export const MAX_CENTS = 2_147_483_647;

/**
 * Whole cents as dollars: 123456 becomes "$1,234.56" and -25000 becomes "-$250.00".
 * Only text and whole-number steps are used, so no amount is ever rounded.
 */
export function formatCents(cents: number): string {
  if (!Number.isSafeInteger(cents)) throw new RangeError('An amount must be a whole number of cents.');
  const digits = String(Math.abs(cents)).padStart(3, '0');
  const dollars = digits.slice(0, -2).replace(/\B(?=(\d{3})+$)/g, ',');
  return `${cents < 0 ? '-' : ''}$${dollars}.${digits.slice(-2)}`;
}

/** What a person typed for a credit memo, as the amount Manila stores: always below zero ("250" and "-250" both give -250). */
export function creditMemoCents(typed: number): number {
  return typed === 0 ? 0 : -Math.abs(typed);
}

/** Adds whole cents. Plain integer addition; the check documents that the sum cannot overflow (500 documents of at most 2^31 cents). */
export function sumCents(values: readonly number[]): number {
  let sum = 0;
  for (const v of values) {
    if (!Number.isSafeInteger(v)) throw new RangeError('An amount must be a whole number of cents.');
    sum += v;
    if (!Number.isSafeInteger(sum)) throw new RangeError('That amount is too large.');
  }
  return sum;
}

/** The sign rule for a total: a credit memo is below zero; everything else is never below zero ($0.00 allowed). */
export function totalSignAllowed(type: DocumentType, cents: number): boolean {
  return type === 'credit_memo' ? cents < 0 : cents >= 0;
}

/**
 * Turns what a person typed into an amount in cents, or null when it is not an amount.
 * Spaces, "$" and commas are dropped; what is left must be digits with an optional point and at most two decimals
 * ("4210", "4,210.00", "$4,210.5", "4210."). Whole-number arithmetic only. A search is an exact amount, never a
 * prefix: "4210.0" means $4,210.00, so it does not match $4,210.50 or $42,100.
 * One leading minus sign is allowed and ignored, because a search matches the amount without its sign: "250" and
 * "-250" both find a credit memo of -$250.00.
 */
export function parseAmountCents(q: string): number | null {
  const m = /^-?(\d{1,12})(?:\.(\d{0,2}))?$/.exec(q.replace(/[\s$,]/g, ''));
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
}
