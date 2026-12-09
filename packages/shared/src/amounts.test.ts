import { describe, expect, it } from 'vitest';
import { bundleAmounts } from './amounts.ts';

describe('bundleAmounts', () => {
  it('compares the receipts with the invoices minus the credits, by their size', () => {
    expect(bundleAmounts([421050], [450050], [-50000])).toEqual({
      receiptCents: 421050,
      invoicesCents: 450050,
      creditsCents: 50000,
      matches: false,
    });
    expect(bundleAmounts([400050], [450050], [-50000])).toEqual({
      receiptCents: 400050,
      invoicesCents: 450050,
      creditsCents: 50000,
      matches: true,
    });
  });

  it('adds several receipts, invoices and credits before comparing', () => {
    expect(bundleAmounts([200000, 200050], [250050, 200000], [-30000, -20000])).toMatchObject({
      receiptCents: 400050,
      invoicesCents: 450050,
      creditsCents: 50000,
      matches: true,
    });
  });

  it('matches only to the cent', () => {
    expect(bundleAmounts([400049], [450050], [-50000]).matches).toBe(false);
    expect(bundleAmounts([400051], [450050], [-50000]).matches).toBe(false);
  });

  it('never lets a credit add to the bills, whichever sign it carries', () => {
    // The database keeps credit memos below zero; their size is what counts.
    expect(bundleAmounts([400050], [450050], [50000])).toMatchObject({ creditsCents: 50000, matches: true });
  });

  it('works with no credits, and with $0.00 everywhere', () => {
    expect(bundleAmounts([1000], [1000], [])).toEqual({ receiptCents: 1000, invoicesCents: 1000, creditsCents: 0, matches: true });
    expect(bundleAmounts([0], [0], [])).toMatchObject({ matches: true });
  });

  it('handles credits that are larger than the invoices', () => {
    expect(bundleAmounts([0], [10000], [-25000])).toEqual({ receiptCents: 0, invoicesCents: 10000, creditsCents: 25000, matches: false });
  });

  it('works at the limits of the database column without losing a cent', () => {
    const max = 2_147_483_647;
    const many = Array.from({ length: 500 }, () => max);
    expect(bundleAmounts(many, many, [-2_147_483_648])).toMatchObject({
      receiptCents: 500 * max,
      invoicesCents: 500 * max,
      creditsCents: 2_147_483_648,
    });
  });

  it('refuses an amount that is not whole cents', () => {
    expect(() => bundleAmounts([1.5], [1], [])).toThrow(RangeError);
    expect(() => bundleAmounts([1], [Number.MAX_SAFE_INTEGER, 1], [])).toThrow(RangeError);
  });
});
