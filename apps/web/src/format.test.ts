import { describe, expect, it } from 'vitest';
import { formatCents, formatCentsOrNote, formatDate, formatMoneyText, parseCreditMemoAmount, parseDollars } from './format.ts';

describe('formatCents', () => {
  it.each([
    [0, '$0.00'],
    [5, '$0.05'],
    [99, '$0.99'],
    [100, '$1.00'],
    [123456, '$1,234.56'],
    [100000, '$1,000.00'],
    [99999999, '$999,999.99'],
    [100000000, '$1,000,000.00'],
    [2_147_483_647, '$21,474,836.47'],
    // Beyond what floating point divides cleanly: still exact, because no division happens.
    [Number.MAX_SAFE_INTEGER, '$90,071,992,547,409.91'],
  ])('writes %i cents as %s', (cents, text) => {
    expect(formatCents(cents)).toBe(text);
  });

  it('writes an amount below zero with a leading minus', () => {
    expect(formatCents(-25000)).toBe('-$250.00');
    expect(formatCents(-5)).toBe('-$0.05');
  });

  it('refuses amounts that are not whole cents', () => {
    for (const bad of [1.5, Number.NaN, Infinity]) expect(() => formatCents(bad)).toThrow(RangeError);
  });
});

describe('formatDate', () => {
  it('writes a calendar date in words without building a Date', () => {
    expect(formatDate('2026-03-05')).toBe('Mar 5, 2026');
    expect(formatDate('2026-12-31')).toBe('Dec 31, 2026');
    expect(formatDate('2027-01-01')).toBe('Jan 1, 2027');
  });

  it('leaves anything that is not a calendar date as it came', () => {
    expect(formatDate('soon')).toBe('soon');
  });
});

describe('parseDollars', () => {
  it.each([
    ['4210', 421000],
    ['4,210.00', 421000],
    ['$4,210.50', 421050],
    ['  $ 4,210.5 ', 421050],
    ['0', 0],
    ['0.00', 0],
    ['$0', 0],
    ['0.05', 5],
    ['1234567.89', 123456789],
    ['21,474,836.47', 2147483647],
    ['00000000001', 100],
    ['007.50', 750],
    ['00', 0],
  ])('reads %s as %i cents', (text, cents) => {
    expect(parseDollars(text)).toEqual({ ok: true, cents });
  });

  it('treats an empty box as no amount', () => {
    expect(parseDollars('')).toEqual({ ok: true, cents: null });
    expect(parseDollars('   ')).toEqual({ ok: true, cents: null });
  });

  it.each([
    ['1.234', /two digits after the point/],
    ['-5', /below zero/],
    ['-$5.00', /below zero/],
    ['abc', /in dollars/],
    ['12a', /in dollars/],
    ['1.2.3', /in dollars/],
    ['4210.', /in dollars/],
    ['1,23,456', /in dollars/],
    ['21,474,836.48', /too large/],
    ['99999999999999999999', /too large/],
  ])('refuses %s in plain English', (text, message) => {
    const result = parseDollars(text);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(message);
  });
});

describe('formatCentsOrNote', () => {
  it('shows a credit memo amount, and a note for an amount that is not whole cents', () => {
    expect(formatCentsOrNote(-25000)).toBe('-$250.00');
    expect(formatCentsOrNote(1.5)).toBe('Amount unavailable');
  });
});

describe('parseCreditMemoAmount', () => {
  it.each(['250', '-250', '$250.00', '-$250.00', ' -250.00 ', '- 250', '250.0', '0250'])('stores %s as minus $250.00', (text) => {
    expect(parseCreditMemoAmount(text)).toEqual({ ok: true, cents: -25000 });
  });

  it('keeps cents and thousands separators', () => {
    expect(parseCreditMemoAmount('-1,234.05')).toEqual({ ok: true, cents: -123405 });
    expect(parseCreditMemoAmount('0.01')).toEqual({ ok: true, cents: -1 });
  });

  it.each([
    ['', 'Enter the credit memo amount.'],
    ['   ', 'Enter the credit memo amount.'],
    ['0', 'A credit memo needs an amount above $0.00.'],
    ['-0.00', 'A credit memo needs an amount above $0.00.'],
    ['$0', 'A credit memo needs an amount above $0.00.'],
  ])('refuses %j in plain English', (text, message) => {
    expect(parseCreditMemoAmount(text)).toEqual({ ok: false, message });
  });

  it.each(['--250', '$-250', 'abc', '2.505', '99999999999999999999'])('refuses %s without a second sign or rounding', (text) => {
    expect(parseCreditMemoAmount(text).ok).toBe(false);
  });
});

describe('parseDollars: a leading point', () => {
  it('reads ".5" as fifty cents and still refuses a lone point', () => {
    expect(parseDollars('.5')).toEqual({ ok: true, cents: 50 });
    expect(parseDollars('$.05')).toEqual({ ok: true, cents: 5 });
    expect(parseDollars('.').ok).toBe(false);
  });
});

describe('formatMoneyText (what a money box shows after the person leaves it)', () => {
  it.each([
    ['11', '11.00'],
    ['11.1', '11.10'],
    ['11.21', '11.21'],
    ['.5', '0.50'],
    ['1,234.5', '1,234.50'],
    ['1234.5', '1,234.50'],
    ['$4210', '4,210.00'],
    ['0', '0.00'],
    ['  7 ', '7.00'],
    ['00012', '12.00'],
    ['21474836.47', '21,474,836.47'],
  ])('turns %s into %s', (typed, shown) => {
    expect(formatMoneyText(typed)).toBe(shown);
  });

  it('leaves an empty box empty', () => {
    expect(formatMoneyText('')).toBe('');
    expect(formatMoneyText('   ')).toBe('   ');
  });

  it.each(['abc', '1e3', '1.234', '12,34', '-5', '$-5', '99999999999', '21474836.48', '1.2.3', '4,210.505'])(
    'leaves %s exactly as typed',
    (typed) => {
      expect(formatMoneyText(typed)).toBe(typed);
    },
  );

  it('never goes through floating point: amounts that floating point gets wrong keep every cent', () => {
    expect(formatMoneyText('21474836.47')).toBe('21,474,836.47');
    expect(formatMoneyText('0.07')).toBe('0.07');
    expect(formatMoneyText('1.15')).toBe('1.15');
    expect(formatMoneyText('4.35')).toBe('4.35');
  });

  it('shows a credit memo below zero whether or not the minus was typed', () => {
    expect(formatMoneyText('250', true)).toBe('-250.00');
    expect(formatMoneyText('-250', true)).toBe('-250.00');
    expect(formatMoneyText('$250.5', true)).toBe('-250.50');
    expect(formatMoneyText('-$1,234.5', true)).toBe('-1,234.50');
    expect(formatMoneyText('', true)).toBe('');
  });

  it('leaves a bad or zero credit memo amount as typed so the message appears', () => {
    expect(formatMoneyText('abc', true)).toBe('abc');
    expect(formatMoneyText('0', true)).toBe('0');
    expect(formatMoneyText('--5', true)).toBe('--5');
    expect(formatMoneyText('1.234', true)).toBe('1.234');
  });
});
