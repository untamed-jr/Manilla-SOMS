// Pure arithmetic, shared by the server and the web test fakes so the fakes cannot drift from the server.
import type { AmountMismatchDetails } from './messages.ts';
import { sumCents } from './money.ts';

export type BundleAmounts = AmountMismatchDetails & { matches: boolean };

/**
 * The receipt amount check (spec 5.3), as plain integer cents: what the receipts add up to against the invoices minus
 * the credits. Credits count by their size whatever their sign, so a credit memo can only lower what is owed. Every sum
 * is checked to be a safe whole number (sumCents throws otherwise); 500 documents of at most 2^31 cents cannot overflow.
 * Members without a total are refused before this runs: a missing amount is never counted as $0.00.
 */
export function bundleAmounts(receipts: readonly number[], invoices: readonly number[], credits: readonly number[]): BundleAmounts {
  const receiptCents = sumCents(receipts);
  const invoicesCents = sumCents(invoices);
  const creditsCents = sumCents(credits.map((c) => Math.abs(c)));
  const owed = sumCents([invoicesCents, -creditsCents]);
  return { receiptCents, invoicesCents, creditsCents, matches: receiptCents === owed };
}
