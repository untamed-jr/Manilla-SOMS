import { MAX_SCAN_PAGES, MAX_SCAN_PARTS } from '@manila/shared';

export type ScanPartPages<T> = { index: number; of: number; pages: T[] };

/**
 * Splits a scan's pages into the documents it is saved as (plan 2, D15): 1 to 50 pages are one document (`of` is 1,
 * and no part is sent to the server); 51 to 100 are Part 1 (pages 1 to 50) and Part 2 (the rest). Throws for no pages
 * or more than MAX_SCAN_PAGES * MAX_SCAN_PARTS; the screen stops before either.
 */
export function splitIntoParts<T>(pages: readonly T[]): ScanPartPages<T>[] {
  if (pages.length === 0 || pages.length > MAX_SCAN_PAGES * MAX_SCAN_PARTS) {
    throw new RangeError(`A scan has 1 to ${MAX_SCAN_PAGES * MAX_SCAN_PARTS} pages (got ${pages.length}).`);
  }
  const of = Math.ceil(pages.length / MAX_SCAN_PAGES);
  return Array.from({ length: of }, (_, i) => ({ index: i + 1, of, pages: pages.slice(i * MAX_SCAN_PAGES, (i + 1) * MAX_SCAN_PAGES) }));
}
