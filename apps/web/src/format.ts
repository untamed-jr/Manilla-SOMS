/** Whole cents as dollars: 123456 becomes "$1,234.56". Only text and whole-number steps are used, so no amount is ever rounded. */
export function formatCents(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents < 0) throw new RangeError('An amount must be a whole number of cents, not below zero.');
  const digits = String(cents).padStart(3, '0');
  const dollars = digits.slice(0, -2).replace(/\B(?=(\d{3})+$)/g, ',');
  return `$${dollars}.${digits.slice(-2)}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** A calendar date as words: "2026-03-05" becomes "Mar 5, 2026". Read from the text; no Date is built, so no time zone can move it. */
export function formatDate(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  return m && month ? `${month} ${Number(m[3])}, ${m[1]}` : date;
}

/** Like formatCents, but a bad amount from the server shows a plain note instead of breaking the page. */
export function formatCentsOrNote(cents: number): string {
  try {
    return formatCents(cents);
  } catch {
    return 'Amount unavailable';
  }
}
