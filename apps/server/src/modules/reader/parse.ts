import { isCalendarDate, MAX_CENTS } from '@manila/shared';

// Turning printed text into amounts, dates and numbers. String arithmetic only: no Date is ever built, and every
// pattern is linear (no nested repeats) and runs on at most a few dozen characters, so hostile text cannot stall it.

/** Text longer than this is never an amount, a date or a number. */
const MAX_VALUE_CHARS = 60;

/**
 * An amount as whole cents, or null. Accepts "$1,234.56", "1234.56", "USD 12840.55", "$415.00 USD", "$-615.00",
 * "-$615.00", "(61.20)", "61.20-", "$640" (no cents) and "$ 512.90". One sign at most. Anything larger than the
 * database holds (MAX_CENTS either way) is not an amount.
 */
export function parseAmount(s: string): number | null {
  let t = s.trim();
  if (t === '' || t.length > 40) return null;
  t = t.replace(/^(?:USD|US\$)\s*/i, '').replace(/\s*USD$/i, '');
  let bracketsOrTrailing = false;
  if (t.startsWith('(') && t.endsWith(')')) {
    bracketsOrTrailing = true;
    t = t.slice(1, -1).trim();
  } else if (t.endsWith('-')) {
    bracketsOrTrailing = true;
    t = t.slice(0, -1).trim();
  }
  const m = /^(-?)\s*(\$?)\s*(-?)\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?$/.exec(t);
  if (!m) return null;
  const signs = (m[1] ? 1 : 0) + (m[3] ? 1 : 0) + (bracketsOrTrailing ? 1 : 0);
  if (signs > 1) return null;
  const digits = m[4]!.replace(/,/g, '').replace(/^0+(?=\d)/, '');
  if (digits.length > 8) return null;
  const cents = Number(digits + (m[5] ?? '00'));
  if (cents > MAX_CENTS) return null;
  return signs === 1 && cents !== 0 ? -cents : cents;
}

/**
 * An amount printed as money: with "$", "USD" or cents. A bare whole number beside a total label ("Total | 12") is
 * more likely a quantity than dollars, so it gives null.
 */
export function parseMoney(s: string): number | null {
  return /\$|usd|\.\d{2}/i.test(s) ? parseAmount(s) : null;
}

const MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};
/** What may follow a date: a time of day ("10:15", "12:51:50 EDT", "10:52:05AM", "#12:00:00"), or nothing. */
const TIME_AFTER = /^(?:[\s#T,]+\d{1,2}:\d{2}(?::\d{2})?\s*(?:[AP]\.?M\.?)?(?:\s+[A-Z]{2,4})?)?$/i;
const MONTH_FIRST = /^(\d{1,2})([/-])(\d{1,2})\2(\d{4}|\d{2})(.*)$/;
const ISO = /^(\d{4})-(\d{2})-(\d{2})(.*)$/;
const DAY_MONTH_NAME = /^(\d{1,2})([- ])([A-Za-z]{3,9})\2(\d{4}|\d{2})(.*)$/;
const MONTH_NAME_DAY = /^([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})(.*)$/;

/**
 * A calendar date printed as "3/9/2027", "3/9/27", "3-9-2027", "2027-03-09", "09-MAR-27", "09-Mar-2027",
 * "9 Mar 2027", "Mar 9, 2027", "March 9, 2027" or "2027-02-14#12:00:00", optionally followed by a time of day, as
 * YYYY-MM-DD; or null. Month first (US vendors); a two-digit year is 20YY. A day that does not exist, or a date more
 * than a year after `today`, gives null.
 */
export function parseDate(s: string, today: string): string | null {
  const t = s.trim();
  if (t.length > MAX_VALUE_CHARS) return null;
  let parts: [string, number, number, string] | null = null;
  let m: RegExpExecArray | null;
  if ((m = MONTH_FIRST.exec(t))) parts = [m[4]!, Number(m[1]), Number(m[3]), m[5]!];
  else if ((m = ISO.exec(t))) parts = [m[1]!, Number(m[2]), Number(m[3]), m[4]!];
  else if ((m = DAY_MONTH_NAME.exec(t))) parts = [m[4]!, MONTHS[m[3]!.toLowerCase()] ?? 0, Number(m[1]), m[5]!];
  else if ((m = MONTH_NAME_DAY.exec(t))) parts = [m[3]!, MONTHS[m[1]!.toLowerCase()] ?? 0, Number(m[2]), m[4]!];
  if (!parts || !TIME_AFTER.test(parts[3])) return null;
  const [year, month, day] = parts;
  const iso = `${year.length === 2 ? `20${year}` : year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  if (!isCalendarDate(iso)) return null;
  const latest = `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`;
  return iso <= latest ? iso : null;
}

/** A label as compared with the label lists: lower case, with spaces, dots and colons left out ("Customer P .O." is "customerpo"). */
export function normalizeLabel(s: string): string {
  const lower = s.toLowerCase();
  return /[\s.:]/.test(lower) ? lower.replace(/[\s.:]+/g, '') : lower;
}

/**
 * A card number, once spaces and dashes are left out: a run of 13 digits or more (cards have 13 to 19), or of exactly
 * 12 that passes the card check (Luhn). Never read as any detail, so an unmasked card number printed by mistake cannot
 * fill a box. A real 12-digit invoice number passes the check by chance about one time in ten, and is then left blank.
 */
export function looksLikeCard(s: string): boolean {
  const runs = s.replace(/[\s-]+/g, '').match(/\d{12,}/g) ?? [];
  return runs.some((run) => run.length > 12 || luhn(run));
}

/** The Luhn check digit test that card numbers pass. */
function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
    sum += d;
  }
  return sum % 10 === 0;
}

/** A US phone number ("800-555-0142", "(800) 555-0142", "800.555.0142") is not a document number. */
const PHONE = /^(?:\+?1[-. ]?)?\(?\d{3}\)?[-. ]?\d{3}[-. ]\d{4}$/;
const NUMBER_TOKEN = /^[A-Za-z0-9](?:[A-Za-z0-9./-]*[A-Za-z0-9])?$/;

/**
 * A document number as printed (an invoice, credit memo or receipt number), or null: one to three tokens of letters,
 * digits, dashes, slashes and dots, at least three characters with a digit (each token has a digit when there are
 * several, so "Net 30" is not a number), after a leading "#" or "No." is taken off. A date, an amount, a phone
 * number or a card number is not a document number.
 */
export function parseNumber(s: string): string | null {
  const t = s.trim().replace(/^(?:#\s*|no\.\s*)/i, '');
  if (t.length > 30) return null;
  const tokens = t.split(/\s+/);
  if (t === '' || tokens.length > 3) return null;
  if (!tokens.every((tok) => NUMBER_TOKEN.test(tok) && (tokens.length === 1 || /\d/.test(tok)))) return null;
  if (!/\d/.test(t) || tokens.join('').length < 3) return null;
  if (/\.\d{2}$/.test(t) || PHONE.test(t) || looksLikeCard(t) || parseDate(t, '9998-12-31') !== null) return null;
  return tokens.join(' ');
}

/**
 * A PO as printed (a code, a name or initials), with a leading "PO", "PO#" or "P.O." taken off; null when nothing is
 * left, when it is longer than 40 characters, says "N/A", looks like a card number, or holds a
 * colon (a cell such as "INV:12345678 PO:", which is labels and not a PO).
 */
export function cleanPo(s: string): string | null {
  const t = s
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^p\.?\s?o\b\.?\s*#?\s*/i, '');
  if (t === '' || t.length > 40 || t.includes(':') || looksLikeCard(t) || /^(?:n\/?a|none|-+)$/i.test(t)) return null;
  return t;
}
