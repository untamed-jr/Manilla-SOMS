import { describe, expect, it } from 'vitest';
import { formatCents, formatDate } from './format.ts';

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

  it('refuses amounts that are not whole, non-negative cents', () => {
    for (const bad of [1.5, -1, Number.NaN, Infinity]) expect(() => formatCents(bad)).toThrow(RangeError);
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
