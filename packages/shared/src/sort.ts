// Digit runs and non-digit runs, so "INV-99" becomes ["INV-", "99"].
const CHUNKS = /(\d+|\D+)/g;

// Letters compare the way a person sorts them: accents and capitals do not matter, so Émile sits among the E's.
const letters = new Intl.Collator('en', { sensitivity: 'base' });

function plain(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Compares two digit runs by value without turning them into numbers, so any length is safe. */
function compareDigits(a: string, b: string): number {
  const x = a.replace(/^0+(?=\d)/, '');
  const y = b.replace(/^0+(?=\d)/, '');
  return x.length - y.length || plain(x, y);
}

/**
 * Natural order: digit runs compare by value ("99" before "100"), letters ignore case.
 * It is a total order: strings that are equal once case and leading zeros are ignored
 * ("a" and "A", "007" and "7") fall back to a plain comparison, so only identical strings compare as 0.
 */
export function naturalCompare(a: string, b: string): number {
  const x = a.match(CHUNKS) ?? [];
  const y = b.match(CHUNKS) ?? [];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const p = x[i]!;
    const q = y[i]!;
    const bothDigits = /^\d/.test(p) && /^\d/.test(q);
    const c = bothDigits ? compareDigits(p, q) : letters.compare(p, q);
    if (c !== 0) return c;
  }
  return x.length - y.length || plain(a, b);
}

/** A to Z ignoring case; missing or empty names go last. */
export function compareVendorNames(a: string | null, b: string | null): number {
  return compareMissingLast(a, b, (x, y) => plain(x.toLowerCase(), y.toLowerCase()));
}

function compareMissingLast(a: string | null, b: string | null, cmp: (x: string, y: string) => number): number {
  const ma = a === null || a === '';
  const mb = b === null || b === '';
  if (ma || mb) return ma === mb ? 0 : ma ? 1 : -1;
  return cmp(a, b);
}

export type OpenBillKey = { vendorName: string | null; docDate: string | null; invoiceNumber: string | null };

/**
 * The Open Bills order: vendor name A to Z (ignoring case), then invoice date (oldest first),
 * then invoice number in natural order. A missing value sorts after every real value.
 * Dates are YYYY-MM-DD text, which sorts correctly as plain text.
 */
export function compareOpenBills(a: OpenBillKey, b: OpenBillKey): number {
  return (
    compareVendorNames(a.vendorName, b.vendorName) ||
    compareMissingLast(a.docDate, b.docDate, plain) ||
    compareMissingLast(a.invoiceNumber, b.invoiceNumber, naturalCompare) ||
    plain(a.vendorName ?? '', b.vendorName ?? '')
  );
}

export type OpenBillRowKey = OpenBillKey & { type: 'invoice' | 'credit_memo' };

/** Credit memos come before invoices within a vendor. */
const TYPE_RANK = { credit_memo: 0, invoice: 1 } as const;

/**
 * The Open Bills order for rows that may be credit memos: vendor name A to Z, then the vendor's credit memos before its
 * invoices, then date (oldest first), then number in natural order. Missing values sort last.
 */
export function compareOpenBillRows(a: OpenBillRowKey, b: OpenBillRowKey): number {
  return compareVendorNames(a.vendorName, b.vendorName) || TYPE_RANK[a.type] - TYPE_RANK[b.type] || compareOpenBills(a, b);
}
