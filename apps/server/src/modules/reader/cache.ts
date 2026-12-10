import type { ReadFields, ReadType } from '@manila/shared';
import type { PageWords } from './extract.ts';

// Recent readings, in memory only (plan 3, D7): the words and the details read from a file, so the save request can learn
// from the person's corrections (hints.ts) and suggestions can reuse a receipt's reading. Never written to disk, never
// logged, lost on a restart (then nothing is learned and a receipt is simply read again). Plan 7 runs one server process.

export type CachedReading = { pages: PageWords[]; type: ReadType | null; vendorId: string | null; fields: ReadFields };

export const READING_CACHE_MAX = 100;
export const READING_CACHE_MINUTES = 30;

/** The clock the cache ages by. A test moves it. */
export const cacheClock = { now: (): number => Date.now() };

const kept = new Map<string, { at: number; reading: CachedReading }>();

/** `range` null is the whole file. The organization is part of the key, so one organization never finds another's reading. */
function keyOf(orgId: string, sha256: string, range: { first: number; last: number } | null): string {
  return `${orgId}|${sha256}|${range ? `${range.first}-${range.last}` : 'all'}`;
}

function forgetOld(): void {
  const oldest = cacheClock.now() - READING_CACHE_MINUTES * 60_000;
  for (const [key, entry] of kept) {
    if (entry.at > oldest) break; // entries are in the order they were kept
    kept.delete(key);
  }
}

export function cacheKeepReading(
  orgId: string,
  sha256: string,
  range: { first: number; last: number } | null,
  reading: CachedReading,
): void {
  const key = keyOf(orgId, sha256, range);
  kept.delete(key); // a newer reading goes to the end
  kept.set(key, { at: cacheClock.now(), reading });
  forgetOld();
  while (kept.size > READING_CACHE_MAX) kept.delete(kept.keys().next().value!);
}

export function cachedReading(orgId: string, sha256: string, range: { first: number; last: number } | null): CachedReading | undefined {
  forgetOld();
  return kept.get(keyOf(orgId, sha256, range))?.reading;
}

/** For tests: forgets every reading, as a restart does. */
export function clearReadings(): void {
  kept.clear();
}
