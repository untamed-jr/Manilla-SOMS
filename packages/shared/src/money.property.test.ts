// Property tests: instead of a few hand-picked amounts, fast-check tries thousands of generated ones
// (and every cents value in a small range) against rules that must hold for every amount.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { bundleAmounts } from './amounts.ts';
import { creditMemoCents, formatCents, MAX_CENTS, MIN_CENTS, parseAmountCents, sumCents, totalSignAllowed } from './money.ts';

const safe = fc.integer({ min: Number.MIN_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER });
const column = fc.integer({ min: MIN_CENTS, max: MAX_CENTS });

/** Reads the digits of a formatted amount back as whole cents, with no division, so it is exact. */
function centsOfText(text: string): number {
  return (text.startsWith('-') ? -1 : 1) * Number(text.replace(/[^0-9]/g, ''));
}

describe('formatCents (properties)', () => {
  it('writes every cents value from -5,000 to 5,000 so that its digits read back as the same cents', () => {
    for (let c = -5000; c <= 5000; c++) expect(centsOfText(formatCents(c))).toBe(c);
  });

  it('round-trips any safe whole number of cents, with no rounding at the limits', () => {
    fc.assert(fc.property(safe, (c) => centsOfText(formatCents(c)) === c));
  });

  it('always has the same shape: optional minus, dollar sign, comma groups, exactly two decimals', () => {
    fc.assert(fc.property(safe, (c) => /^-?\$\d{1,3}(,\d{3})*\.\d{2}$/.test(formatCents(c))));
  });

  it('shows a minus sign exactly when the amount is below zero', () => {
    fc.assert(fc.property(safe, (c) => formatCents(c).startsWith('-') === c < 0));
  });

  it('refuses anything that is not a whole safe number, instead of producing a float artefact', () => {
    const notWhole = fc.oneof(
      fc.double({ noInteger: true, noNaN: true, noDefaultInfinity: true }),
      fc.constantFrom(Number.NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1, Number.MIN_SAFE_INTEGER - 1),
    );
    fc.assert(
      fc.property(notWhole, (c) => {
        expect(() => formatCents(c)).toThrow(RangeError);
      }),
    );
  });
});

describe('parseAmountCents (properties)', () => {
  it('reads back any formatted amount as its size, whatever its sign (a search ignores the minus sign)', () => {
    fc.assert(
      fc.property(fc.integer({ min: -(10 ** 14 - 1), max: 10 ** 14 - 1 }), (c) => parseAmountCents(formatCents(c)) === Math.abs(c)),
    );
  });

  it('reads every plain "dollars.cents" pair exactly, including the ones floating point gets wrong', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 10 ** 9 }), fc.integer({ min: 0, max: 99 }), (d, c) => {
        expect(parseAmountCents(`${d}.${String(c).padStart(2, '0')}`)).toBe(d * 100 + c);
      }),
    );
  });

  it('leaves text that is not an amount alone (returns null)', () => {
    const withLetter = fc.tuple(
      fc.stringMatching(/^[0-9]{0,5}$/),
      fc.constantFrom('a', 'x', 'e', '#', '..', '--'),
      fc.stringMatching(/^[0-9]{0,5}$/),
    );
    fc.assert(fc.property(withLetter, ([a, mid, b]) => parseAmountCents(a + mid + b) === null));
  });
});

describe('credit memo sign rules (properties)', () => {
  it('a credit memo is always stored below zero, whichever sign was typed, and keeps its size', () => {
    fc.assert(
      fc.property(column, (typed) => {
        const stored = creditMemoCents(typed);
        expect(stored).toBeLessThanOrEqual(0);
        expect(Math.abs(stored)).toBe(Math.abs(typed));
        expect(creditMemoCents(-typed)).toBe(stored);
      }),
    );
  });

  it('allows a credit memo total only below zero, and every other type only at or above zero', () => {
    fc.assert(
      fc.property(column, fc.constantFrom('invoice', 'receipt', 'other'), (c, type) => {
        expect(totalSignAllowed('credit_memo', c)).toBe(c < 0);
        expect(totalSignAllowed(type as 'invoice', c)).toBe(c >= 0);
      }),
    );
  });
});

describe('sumCents and bundleAmounts (properties)', () => {
  const amounts = fc.array(column, { maxLength: 500 });

  it('adds exactly: the same answer as arbitrary-size arithmetic, and never throws for 500 amounts in the column range', () => {
    fc.assert(
      fc.property(amounts, (values) => {
        expect(BigInt(sumCents(values))).toBe(values.reduce((s, v) => s + BigInt(v), 0n));
      }),
    );
  });

  it('only ever returns a safe whole number, or refuses', () => {
    fc.assert(
      fc.property(fc.array(safe, { maxLength: 20 }), (values) => {
        try {
          const sum = sumCents(values);
          expect(Number.isSafeInteger(sum)).toBe(true);
          expect(BigInt(sum)).toBe(values.reduce((s, v) => s + BigInt(v), 0n));
        } catch (e) {
          expect(e).toBeInstanceOf(RangeError);
        }
      }),
    );
  });

  it('bundle amounts match exactly when receipts equal invoices minus the size of the credits, and a credit never counts as a bill', () => {
    fc.assert(
      fc.property(amounts, amounts, amounts, (receipts, invoices, credits) => {
        const result = bundleAmounts(receipts, invoices, credits);
        const big = (xs: number[]) => xs.reduce((s, v) => s + BigInt(v), 0n);
        const creditSize = credits.reduce((s, v) => s + BigInt(Math.abs(v)), 0n);
        expect(BigInt(result.receiptCents)).toBe(big(receipts));
        expect(BigInt(result.invoicesCents)).toBe(big(invoices));
        expect(BigInt(result.creditsCents)).toBe(creditSize);
        expect(result.matches).toBe(big(receipts) === big(invoices) - creditSize);
        // Flipping every credit's sign changes nothing.
        expect(
          bundleAmounts(
            receipts,
            invoices,
            credits.map((c) => -c),
          ),
        ).toEqual(result);
      }),
    );
  });

  it('matches when the receipts are made to equal what is owed', () => {
    fc.assert(
      fc.property(amounts, amounts, (invoices, credits) => {
        const owed = sumCents(invoices) - sumCents(credits.map(Math.abs));
        fc.pre(Number.isSafeInteger(owed));
        expect(bundleAmounts([owed], invoices, credits).matches).toBe(true);
        expect(bundleAmounts([owed + 1], invoices, credits).matches).toBe(false);
      }),
    );
  });
});
