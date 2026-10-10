import { compareVendorNames } from '@manila/shared';

/** A known vendor and every key it can be typed as: its name key and its aliases, already normalized. */
export type VendorCandidate = { id: string; name: string; keys: string[] };

/**
 * Damerau-Levenshtein distance (the "optimal string alignment" form): how many single-character insertions, deletions,
 * changes or swaps of two neighbouring characters turn `a` into `b`. "permoibl" is one step from "permobil".
 */
export function editDistance(a: string, b: string): number {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const d: number[][] = Array.from({ length: rows }, (_, i) => Array.from({ length: cols }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, d[i - 2]![j - 2]! + 1);
      d[i]![j] = best;
    }
  }
  return d[a.length]![b.length]!;
}

/**
 * Close enough to offer: a few typing slips (more for a longer name), or one name starting with the other. Two slips
 * can turn any short name into any other ("GE" into "3M"), so a name of 3 characters or fewer must share a character.
 */
function isClose(typed: string, key: string, distance: number): boolean {
  const short = typed.length <= 3 || key.length <= 3;
  if (short && ![...typed].some((ch) => key.includes(ch))) return false;
  if (distance <= (typed.length > 8 ? 3 : 2)) return true;
  return typed.length >= 3 && key.length >= 3 && (typed.startsWith(key) || key.startsWith(typed));
}

/**
 * Up to `max` known vendors whose spelling is close to the typed key (spec 5.7, "Did you mean Permobil?"), closest first,
 * then A to Z. Each vendor appears once, ranked by its closest spelling. Pure: the caller passes this organization's vendors.
 */
export function suggestVendors(typedKey: string, candidates: VendorCandidate[], max = 3): { id: string; name: string }[] {
  const ranked: { id: string; name: string; distance: number }[] = [];
  for (const c of candidates) {
    let best: number | null = null;
    for (const key of c.keys) {
      const distance = editDistance(typedKey, key);
      if (isClose(typedKey, key, distance) && (best === null || distance < best)) best = distance;
    }
    if (best !== null) ranked.push({ id: c.id, name: c.name, distance: best });
  }
  return ranked
    .sort((x, y) => x.distance - y.distance || compareVendorNames(x.name, y.name) || x.id.localeCompare(y.id))
    .slice(0, max)
    .map(({ id, name }) => ({ id, name }));
}
