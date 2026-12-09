// Property tests for the money boxes: fast-check tries thousands of generated amounts and typed texts
// (and every cents value in a small range) against rules that must hold for every one of them.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_CENTS } from '@manila/shared';
import { formatCents, formatMoneyText, parseCreditMemoAmount, parseDollars } from './format.ts';

const dollars = fc.integer({ min: 0, max: 21_474_835 });
const twoDigits = fc.integer({ min: 0, max: 99 }).map((n) => String(n).padStart(2, '0'));
const cents = fc.integer({ min: 0, max: MAX_CENTS });
const MONEY_BOX_TEXT = /^-?\d{1,3}(,\d{3})*\.\d{2}$/;

function centsOf(text: string): number | null {
  const r = parseDollars(text);
  return r.ok ? r.cents : null;
}

describe('parseDollars (properties)', () => {
  it('reads back every cents value from 0 to 20,000 exactly, in every common way of typing it', () => {
    for (let c = 0; c <= 20_000; c++) {
      const shown = formatCents(c); // "$1,234.56"
      expect(centsOf(shown)).toBe(c);
      expect(centsOf(shown.replace('$', ''))).toBe(c);
      expect(centsOf(shown.replace(/[$,]/g, ''))).toBe(c);
    }
  });

  it('reads back any amount up to the column limit exactly', () => {
    fc.assert(fc.property(cents, (c) => centsOf(formatCents(c)) === c));
  });

  it('gives dollars x 100 + cents for every "dollars.cents" text, with no floating-point artefact (1.15, 4.35, 0.07 ...)', () => {
    fc.assert(fc.property(dollars, twoDigits, (d, c) => centsOf(`${d}.${c}`) === d * 100 + Number(c)));
  });

  it('never accepts more than two decimals, and never cuts a third one off', () => {
    fc.assert(
      fc.property(dollars, fc.stringMatching(/^[0-9]{3,6}$/), (d, fraction) => {
        expect(parseDollars(`${d}.${fraction}`).ok).toBe(false);
      }),
    );
  });

  it('never returns an amount above the limit, a float or a negative number', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[0-9]{1,15}(\.[0-9]{1,2})?$/), (text) => {
        const r = parseDollars(text);
        if (r.ok && r.cents !== null) {
          expect(Number.isSafeInteger(r.cents)).toBe(true);
          expect(r.cents).toBeGreaterThanOrEqual(0);
          expect(r.cents).toBeLessThanOrEqual(MAX_CENTS);
        }
      }),
    );
  });

  it('refuses anything below zero', () => {
    fc.assert(fc.property(dollars, twoDigits, (d, c) => !parseDollars(`-${d}.${c}`).ok && !parseDollars(`$-${d}.${c}`).ok));
  });

  it('refuses a text with a letter in it, with a plain message', () => {
    const text = fc.tuple(
      fc.stringMatching(/^[0-9]{0,6}$/),
      fc.constantFrom('a', 'x', 'e', 'O', ' dollars'),
      fc.stringMatching(/^[0-9]{0,4}$/),
    );
    fc.assert(fc.property(text, ([a, mid, b]) => !parseDollars(a + mid + b).ok));
  });
});

describe('formatMoneyText (properties)', () => {
  it('is idempotent: formatting an already formatted box changes nothing, for typed amounts and for any text at all', () => {
    fc.assert(
      fc.property(fc.string(), fc.boolean(), (text, credit) => {
        const once = formatMoneyText(text, credit);
        expect(formatMoneyText(once, credit)).toBe(once);
      }),
    );
    fc.assert(
      fc.property(dollars, twoDigits, fc.boolean(), (d, c, credit) => {
        const once = formatMoneyText(`${d}.${c}`, credit);
        expect(formatMoneyText(once, credit)).toBe(once);
      }),
    );
  });

  it('shows a valid amount with commas and exactly two decimals, and the same cents as were typed', () => {
    fc.assert(
      fc.property(dollars, twoDigits, (d, c) => {
        const shown = formatMoneyText(`${d}.${c}`);
        expect(shown).toMatch(MONEY_BOX_TEXT);
        expect(centsOf(shown)).toBe(d * 100 + Number(c));
      }),
    );
  });

  it('fills in missing decimals without changing the amount', () => {
    fc.assert(fc.property(dollars, (d) => formatMoneyText(String(d)) === formatMoneyText(`${d}.00`)));
  });

  it('leaves text that is not an amount exactly as typed', () => {
    const notAmount = fc.tuple(
      fc.stringMatching(/^[0-9]{0,6}$/),
      fc.constantFrom('a', 'x', '#', '..', '1.234', ' dollars'),
      fc.stringMatching(/^[0-9]{0,4}$/),
    );
    fc.assert(
      fc.property(notAmount, fc.boolean(), ([a, mid, b], credit) => {
        const text = a + mid + b;
        // Only text that really is not an amount: the parsers decide, the formatter must then not touch it.
        const parsed = credit ? parseCreditMemoAmount(text) : parseDollars(text);
        fc.pre(!parsed.ok || parsed.cents === null);
        expect(formatMoneyText(text, credit)).toBe(text);
      }),
    );
  });

  it('leaves an amount above the limit exactly as typed', () => {
    fc.assert(fc.property(fc.integer({ min: 21_474_837, max: 99_999_999_999 }), (d) => formatMoneyText(`${d}.00`) === `${d}.00`));
  });
});

describe('credit memo amounts (properties)', () => {
  it('always give a size below zero, whichever way the minus sign and dollar sign are typed', () => {
    fc.assert(
      fc.property(dollars, twoDigits, (d, c) => {
        fc.pre(d > 0 || c !== '00');
        const want = -(d * 100 + Number(c));
        for (const text of [`${d}.${c}`, `-${d}.${c}`, `$${d}.${c}`, `-$${d}.${c}`, `- ${d}.${c}`]) {
          const r = parseCreditMemoAmount(text);
          expect(r.ok && r.cents).toBe(want);
        }
      }),
    );
  });

  it('refuse zero and the empty box, and refuse a second minus sign', () => {
    for (const text of ['', '   ', '0', '0.00', '-0', '$0.00', '-$0.00']) expect(parseCreditMemoAmount(text).ok).toBe(false);
    fc.assert(fc.property(dollars, (d) => !parseCreditMemoAmount(`--${d}`).ok));
  });

  it('are shown below zero in the box, with the same digits as a normal amount', () => {
    fc.assert(
      fc.property(dollars, twoDigits, (d, c) => {
        fc.pre(d > 0 || c !== '00');
        expect(formatMoneyText(`${d}.${c}`, true)).toBe(`-${formatMoneyText(`${d}.${c}`)}`);
      }),
    );
  });
});
