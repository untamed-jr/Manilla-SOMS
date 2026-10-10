import { formatCents, MAX_CENTS } from '@manila/shared';

// One copy of the money formatting, shared with the server: -25000 is "-$250.00".
export { formatCents };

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

export type DollarsResult = { ok: true; cents: number | null } | { ok: false; message: string };

/**
 * An amount typed in dollars, as whole cents: "4210", "4,210.00" and "$4,210.50" are fine, an empty box means no amount.
 * Only digits and whole-number steps are used, so nothing is rounded: a third decimal digit is refused, not cut off.
 * The server checks the amount again; this only gives the person a plain message before anything is sent.
 */
export function parseDollars(text: string): DollarsResult {
  const t = text.trim();
  if (t === '') return { ok: true, cents: null };
  if (/^(\$\s*)?-/.test(t)) return { ok: false, message: 'An amount cannot be below zero.' };
  const m = /^\$?\s*(?:(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?|\.(\d+))$/.exec(t);
  if (!m) return { ok: false, message: 'Enter the amount in dollars, like 4,210.50.' };
  const fraction = m[2] ?? m[3] ?? '';
  if (fraction.length > 2) return { ok: false, message: 'Use at most two digits after the point, like 4,210.50.' };
  // Leading zeros are not digits of the amount, so "00000000001" is one dollar.
  const whole = (m[1] ?? '0').replace(/,/g, '').replace(/^0+(?=\d)/, '');
  const tooLarge = { ok: false, message: 'That amount is too large.' } as const;
  if (whole.length > 10) return tooLarge;
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return cents > MAX_CENTS ? tooLarge : { ok: true, cents };
}

/**
 * What a money box shows once the person leaves it: "11" becomes "11.00", ".5" becomes "0.50", "1,234.5" becomes
 * "1,234.50". A credit memo amount always shows below zero ("250" becomes "-250.00"). An empty box, and anything the
 * parsers refuse (letters, too many decimals, too large), is returned exactly as typed so the usual message appears.
 * Whole cents only, so no floating-point money. Called when the person leaves the box, never while typing.
 */
export function formatMoneyText(text: string, creditMemo = false): string {
  if (text.trim() === '') return text;
  const parsed = creditMemo ? parseCreditMemoAmount(text) : parseDollars(text);
  if (!parsed.ok || parsed.cents === null) return text;
  return formatCents(parsed.cents).replace('$', '');
}

/**
 * A credit memo amount as whole cents, always below zero: "250", "-250", "$250.00" and "-$250.00" all give -25000.
 * Nothing is rounded. An empty box and $0.00 are refused with a plain message; the server checks the amount again.
 */
export function parseCreditMemoAmount(text: string): DollarsResult {
  const t = text.trim();
  if (t === '') return { ok: false, message: 'Enter the credit memo amount.' };
  const unsigned = t.replace(/^-\s*/, '');
  if (/^(\$\s*)?-/.test(unsigned)) return { ok: false, message: 'Enter the amount in dollars, like 250.00.' };
  const amount = parseDollars(unsigned);
  if (!amount.ok) return amount;
  if (amount.cents === null || amount.cents === 0) return { ok: false, message: 'A credit memo needs an amount above $0.00.' };
  return { ok: true, cents: -amount.cents };
}

/**
 * A moment in time (an ISO timestamp such as a Trash or audit time) as words in the person's own time zone:
 * "Jan 5, 2027" or, with the time, "Jan 5, 2027, 3:04 PM". Only for timestamps, never for a calendar date (use formatDate).
 */
export function formatMoment(iso: string, withTime = false): string {
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return iso;
  return when.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    ...(withTime ? { hour: 'numeric', minute: '2-digit' } : {}),
  });
}
