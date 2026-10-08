import { describe, expect, it } from 'vitest';
import { creditMemoCents, formatCents, MAX_CENTS, MIN_CENTS, parseAmountCents, sumCents, totalSignAllowed } from './money.ts';

describe('formatCents', () => {
  it('formats negative cents with a leading minus', () => {
    expect(formatCents(-25000)).toBe('-$250.00');
    expect(formatCents(123456)).toBe('$1,234.56');
    expect(formatCents(-5)).toBe('-$0.05');
    expect(formatCents(0)).toBe('$0.00');
    expect(formatCents(-123456789)).toBe('-$1,234,567.89');
  });
  it('refuses an amount that is not whole cents', () => {
    for (const bad of [1.5, -0.5, Number.NaN, Infinity, Number.MAX_SAFE_INTEGER + 2]) expect(() => formatCents(bad)).toThrow(RangeError);
  });
});

describe('creditMemoCents', () => {
  it('always gives the negative amount, whichever sign was typed', () => {
    expect(creditMemoCents(25000)).toBe(-25000);
    expect(creditMemoCents(-25000)).toBe(-25000);
    expect(creditMemoCents(0)).toBe(0);
    expect(Object.is(creditMemoCents(0), -0)).toBe(false);
  });
});

describe('sumCents', () => {
  it('adds whole cents', () => {
    expect(sumCents([450050, -50000])).toBe(400050);
    expect(sumCents([])).toBe(0);
  });
  it('refuses a sum that is not a safe whole number', () => {
    expect(() => sumCents([Number.MAX_SAFE_INTEGER, 1])).toThrow(RangeError);
    expect(() => sumCents([1.5])).toThrow(RangeError);
  });
});

describe('the limits of an amount', () => {
  it('are what the database column holds: 2^31 cents either way', () => {
    expect(MAX_CENTS).toBe(2 ** 31 - 1);
    expect(MIN_CENTS).toBe(-(2 ** 31));
  });
});

describe('totalSignAllowed', () => {
  it('wants a credit memo below zero and everything else at or above zero', () => {
    expect(totalSignAllowed('credit_memo', -1)).toBe(true);
    expect(totalSignAllowed('credit_memo', 0)).toBe(false);
    expect(totalSignAllowed('credit_memo', 25000)).toBe(false);
    for (const type of ['invoice', 'receipt', 'misc'] as const) {
      expect(totalSignAllowed(type, 0)).toBe(true);
      expect(totalSignAllowed(type, 25000)).toBe(true);
      expect(totalSignAllowed(type, -1)).toBe(false);
    }
  });
});

describe('parseAmountCents', () => {
  it('reads a typed amount as exact cents, with or without $, commas or a minus', () => {
    expect(parseAmountCents('4210')).toBe(421000);
    expect(parseAmountCents('$4,210.5')).toBe(421050);
    expect(parseAmountCents('4210.')).toBe(421000);
    expect(parseAmountCents('-250')).toBe(25000);
    expect(parseAmountCents('-$250.00')).toBe(25000);
  });
  it('is null for anything that is not an amount', () => {
    for (const q of ['', 'inv-2', '1.234', '--5', '4210.0.0']) expect(parseAmountCents(q)).toBeNull();
  });
});
