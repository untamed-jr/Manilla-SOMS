import { afterEach, describe, expect, it } from 'vitest';
import { cacheClock, cacheKeepReading, cachedReading, clearReadings, READING_CACHE_MAX, READING_CACHE_MINUTES } from './cache.ts';

const R = {
  pages: [],
  type: null,
  vendorId: null,
  fields: { vendorName: null, number: null, date: null, poNumber: null, totalCents: null, paidInvoiceNumbers: [] },
};
const realNow = cacheClock.now;
afterEach(() => {
  cacheClock.now = realNow;
  clearReadings();
});

describe('recent readings', () => {
  it('are found by organization, file and page range, and never across organizations', () => {
    cacheKeepReading('org-a', 'sha1', null, R);
    cacheKeepReading('org-a', 'sha1', { first: 2, last: 3 }, { ...R, type: 'receipt' });
    expect(cachedReading('org-a', 'sha1', null)).toBe(R);
    expect(cachedReading('org-a', 'sha1', { first: 2, last: 3 })?.type).toBe('receipt');
    expect(cachedReading('org-a', 'sha1', { first: 2, last: 4 })).toBeUndefined();
    expect(cachedReading('org-b', 'sha1', null)).toBeUndefined();
  });

  it('are forgotten after 30 minutes', () => {
    let now = 1_000_000;
    cacheClock.now = () => now;
    cacheKeepReading('org-a', 'sha1', null, R);
    now += READING_CACHE_MINUTES * 60_000 - 1;
    expect(cachedReading('org-a', 'sha1', null)).toBeDefined();
    now += 2;
    expect(cachedReading('org-a', 'sha1', null)).toBeUndefined();
  });

  it('keep at most 100, dropping the oldest', () => {
    for (let i = 0; i <= READING_CACHE_MAX; i++) cacheKeepReading('org-a', `sha${i}`, null, R);
    expect(READING_CACHE_MAX).toBe(100);
    expect(cachedReading('org-a', 'sha0', null)).toBeUndefined();
    expect(cachedReading('org-a', 'sha1', null)).toBeDefined();
    expect(cachedReading('org-a', `sha${READING_CACHE_MAX}`, null)).toBeDefined();
  });
});
