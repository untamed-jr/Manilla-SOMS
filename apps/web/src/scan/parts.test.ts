import { MAX_SCAN_PAGES, MAX_SCAN_PARTS } from '@manila/shared';
import { describe, expect, it } from 'vitest';
import { splitIntoParts } from './parts.ts';

const pages = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

describe('splitIntoParts', () => {
  it('keeps up to 50 pages as one part and splits 51 to 100 into 50 and the rest', () => {
    expect(MAX_SCAN_PAGES).toBe(50);
    expect(MAX_SCAN_PARTS).toBe(2);
    expect(splitIntoParts(pages(1))).toEqual([{ index: 1, of: 1, pages: [1] }]);
    expect(splitIntoParts(pages(50))).toEqual([{ index: 1, of: 1, pages: pages(50) }]);
    expect(splitIntoParts(pages(51))).toEqual([
      { index: 1, of: 2, pages: pages(50) },
      { index: 2, of: 2, pages: [51] },
    ]);
    const hundred = splitIntoParts(pages(100));
    expect(hundred.map((p) => [p.index, p.of, p.pages[0], p.pages.at(-1), p.pages.length])).toEqual([
      [1, 2, 1, 50, 50],
      [2, 2, 51, 100, 50],
    ]);
    // Every page once, in order; nothing in Part 1 past page 50.
    for (const n of [1, 2, 49, 50, 51, 52, 75, 99, 100]) {
      const parts = splitIntoParts(pages(n));
      expect(parts.flatMap((p) => p.pages)).toEqual(pages(n));
      for (const p of parts) expect(p.pages.length).toBeLessThanOrEqual(MAX_SCAN_PAGES);
      expect(parts.length).toBe(n > 50 ? 2 : 1);
    }
  });

  it('refuses no pages and more than 100', () => {
    expect(() => splitIntoParts([])).toThrow(/1 to 100 pages \(got 0\)/);
    expect(() => splitIntoParts(pages(101))).toThrow(RangeError);
    expect(() => splitIntoParts(pages(150))).toThrow(RangeError);
  });

  it('leaves the list it was given as it was', () => {
    const list = pages(60);
    splitIntoParts(list);
    expect(list).toEqual(pages(60));
  });
});
