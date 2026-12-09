import { describe, expect, it } from 'vitest';
import type { Word } from './extract.ts';
import { linesOf } from './layout.ts';
import { domainsIn, findVendor } from './vendor.ts';

/** One line of text at (x, y) on a page, its words one space apart. */
function at(text: string, x: number, y: number, page = 1): Word[] {
  let pos = x;
  return text.split(' ').map((part) => {
    const word = { page, x: pos, y, w: part.length * 6, h: 10, text: part };
    pos += part.length * 6 + 6;
    return word;
  });
}
const lines = (...parts: Word[][]) => linesOf(parts.flat());

const VENDORS = [
  { id: 'cedar', name: 'Cedar Ridge Supply, Inc.', spellings: ['CRS Medical'] },
  { id: 'harbor', name: 'Harbor Mobility', spellings: [] },
  { id: 'motion', name: 'Alder Holdings d/b/a Motion Works', spellings: [] },
  { id: 'self', name: 'Maple Street Clinic', spellings: [] },
];
const ctx = { vendors: VENDORS, markers: new Map<string, string>(), orgName: 'Maple Street Clinic' };
const vendorOf = (...parts: Word[][]) => findVendor(lines(...parts), ctx);

describe('findVendor', () => {
  it('finds a known name or spelling as whole words, ignoring case, punctuation and company endings', () => {
    expect(vendorOf(at('CEDAR RIDGE SUPPLY', 20, 20))).toBe('cedar');
    expect(vendorOf(at('Remit to crs medical, LLC', 20, 20))).toBe('cedar');
    expect(vendorOf(at('Questions: ar@harbor-mobility.example', 20, 20))).toBe('harbor');
    expect(vendorOf(at('Cedar Ridge Supplyhouse', 20, 20))).toBeNull();
    expect(vendorOf(at('Harbor', 20, 20), at('Mobility', 20, 40))).toBeNull();
  });

  it('either side of "d/b/a" names the vendor', () => {
    expect(vendorOf(at('Motion Works', 20, 20))).toBe('motion');
    expect(vendorOf(at('Alder Holdings', 20, 20))).toBe('motion');
  });

  it('takes a name from the top half of page 1 (the letterhead), never from lower down or a later page alone', () => {
    expect(vendorOf(at('Harbor Mobility', 20, 20), at('Cedar Ridge Supply', 20, 500))).toBe('harbor');
    expect(vendorOf(at('Remit to: Harbor Mobility', 20, 600))).toBeNull();
    expect(vendorOf(at('Total', 20, 20), at('Harbor Mobility', 20, 300, 2))).toBeNull();
    expect(vendorOf(at('Harbor Mobility', 20, 20), at('Cedar Ridge Supply', 20, 40))).toBeNull();
    // The first page given is the document's first page (a part of a split file starts later).
    expect(vendorOf(at('Harbor Mobility', 20, 20, 3), at('Cedar Ridge Supply', 20, 40, 4))).toBe('harbor');
  });

  it('takes a name printed lower down only when it is on every page', () => {
    expect(vendorOf(at('Harbor Mobility', 20, 700), at('Harbor Mobility', 20, 700, 2))).toBe('harbor');
    expect(vendorOf(at('Harbor Mobility', 20, 700), at('Other words', 20, 700, 2))).toBeNull();
    expect(vendorOf(at('Harbor Mobility', 20, 700), at('Harbor Mobility', 20, 700, 2), at('Cedar Ridge Supply', 20, 20))).toBe('cedar');
  });

  it("never takes the organization's own name", () => {
    expect(vendorOf(at('Bill To: Maple Street Clinic', 20, 20))).toBeNull();
    const nested = { ...ctx, vendors: [{ id: 'oak', name: 'Street Clinic', spellings: [] }] };
    expect(findVendor(lines(at('Maple Street Clinic', 20, 20)), nested)).toBeNull();
    expect(findVendor(lines(at('Street Clinic', 20, 20)), nested)).toBe('oak');
  });

  it('uses a learned web or email address only when no name is found, and only when it points at one vendor', () => {
    const markers = new Map([
      ['bbhost.example', 'harbor'],
      ['shared.example', 'cedar'],
    ]);
    const withMarkers = { ...ctx, markers };
    expect(findVendor(lines(at('billing@BBHost.example', 20, 700)), withMarkers)).toBe('harbor');
    expect(findVendor(lines(at('www.bbhost.example', 20, 700), at('Cedar Ridge Supply', 20, 20)), withMarkers)).toBe('cedar');
    expect(findVendor(lines(at('www.bbhost.example', 20, 700), at('Remit to Cedar Ridge Supply', 20, 720)), withMarkers)).toBe('harbor');
    expect(findVendor(lines(at('www.bbhost.example', 20, 700), at('ap@shared.example', 20, 720)), withMarkers)).toBeNull();
    expect(findVendor(lines(at('www.other.example', 20, 700)), withMarkers)).toBeNull();
  });

  it('handles 20,000 words and many vendors quickly', () => {
    const words = Array.from({ length: 20_000 }, (_, i) => ({
      page: 1,
      x: (i % 50) * 12,
      y: Math.floor(i / 50) * 2,
      w: 10,
      h: 10,
      text: 'x'.repeat(1 + (i % 200)),
    }));
    const many = Array.from({ length: 2000 }, (_, i) => ({ id: `v${i}`, name: `Vendor number ${i} x`, spellings: [`x xx v${i}`] }));
    const read = linesOf(words);
    const t0 = performance.now();
    expect(findVendor(read, { ...ctx, vendors: many })).toBeNull();
    expect(performance.now() - t0).toBeLessThan(500);
  });
});

describe('domainsIn', () => {
  it('takes the domains of web and email addresses, in lower case, without "www."', () => {
    expect(
      domainsIn('Pay at https://Pay.Cedar-Ridge.example/invoices?id=1 or WWW.harbor.example. Mail ar@Bluebird.example, thanks'),
    ).toEqual(['pay.cedar-ridge.example', 'harbor.example', 'bluebird.example']);
    expect(domainsIn('3.5 lbs, v1.2, e.g. nothing, a@b')).toEqual([]);
    expect(domainsIn('www.a.example www.a.example')).toEqual(['a.example']);
  });
});
