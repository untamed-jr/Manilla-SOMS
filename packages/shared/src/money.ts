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
