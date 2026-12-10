// Company endings that do not make a vendor a different vendor.
const ENDINGS = ['inc', 'llc', 'corp', 'co'];

// Plain scans from the end (no regular expressions), so a long run of spaces can never make them slow.
function trimEnd(s: string, drop: (c: string) => boolean): string {
  let end = s.length;
  while (end > 0 && drop(s[end - 1]!)) end--;
  return s.slice(0, end);
}
const isSpaceOrComma = (c: string) => c === ',' || /\s/.test(c);
const isSpaceCommaOrDot = (c: string) => c === '.' || isSpaceOrComma(c);
const stripTrailingPunctuation = (s: string) => trimEnd(s, isSpaceCommaOrDot);

/** Removes one trailing " inc", ", llc.", " co" ... (at least one space or comma before it). */
function stripSuffix(s: string): string {
  const noDot = s.endsWith('.') ? s.slice(0, -1) : s;
  for (const ending of ENDINGS) {
    if (!noDot.endsWith(ending)) continue;
    const before = noDot.slice(0, noDot.length - ending.length);
    const trimmed = trimEnd(before, isSpaceOrComma);
    if (trimmed.length < before.length) return trimmed;
  }
  return s;
}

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
    const next = stripSuffix(stripTrailingPunctuation(key));
    if (next === key) break;
    key = next;
  }
  if (key !== '') return key;
  // Only endings or punctuation were left: fall back to the name without trailing punctuation.
  return stripTrailingPunctuation(base) || base;
}

// Hyphens and dashes of every common kind (hyphen-minus, hyphen, non-breaking hyphen, figure, en, em, minus).
const DASHES = /[-‐‑‒–—−]/g;

/**
 * The key an invoice number is compared by when looking for a duplicate: upper-cased with all
 * whitespace and all hyphens removed, so "INV-100", "inv-100", " INV-100 " and "INV 100" are one number.
 * A number made only of hyphens keeps them, so a real value never becomes an empty key.
 */
export function normalizeInvoiceNumber(s: string): string {
  // NFKC folds look-alikes (fullwidth letters and hyphens, ligatures) to their plain forms first.
  const upper = s.normalize('NFKC').trim().toUpperCase();
  const key = upper.replace(/\s+/g, '').replace(DASHES, '');
  return key !== '' ? key : upper.replace(/\s+/g, '');
}
