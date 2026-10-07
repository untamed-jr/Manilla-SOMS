// Company endings that do not make a vendor a different vendor.
const SUFFIX = /[\s,]+(?:inc|llc|corp|co)\.?$/;
const TRAILING_PUNCTUATION = /[\s,.]+$/;

/**
 * The key a vendor is matched by: trimmed, inner whitespace collapsed, lower-cased, with trailing
 * "inc", "llc", "corp", "co" (and their dotted forms) and trailing commas or periods removed.
 * A name that is nothing but an ending ("Co", "Inc.") keeps it, so the key is never empty
 * unless the name itself has no letters or digits at all and is blank.
 */
export function normalizeVendorName(s: string): string {
  const base = s.trim().replace(/\s+/g, ' ').toLowerCase();
  let key = base;
  for (;;) {
    const next = key.replace(TRAILING_PUNCTUATION, '').replace(SUFFIX, '');
    if (next === key) break;
    key = next;
  }
  if (key !== '') return key;
  // Only endings or punctuation were left: fall back to the name without trailing punctuation.
  return base.replace(TRAILING_PUNCTUATION, '') || base;
}
