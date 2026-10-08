import { describe, expect, it } from 'vitest';
import { creditMemoCents, formatCents, sumCents } from './money.ts';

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
