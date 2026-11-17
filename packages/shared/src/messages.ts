// Wording that both the server and the web test fakes produce, so the fakes cannot drift from the server.
// Kept free of Zod and of anything that runs on import.
import type { DocumentType } from './document-types.ts';
import { formatCents } from './money.ts';

/** "1 invoice", "2 credit memos": a count of things in words. */
export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/** The three sums of a bundle's amount check, as AMOUNT_MISMATCH sends them in `details`. */
export type AmountMismatchDetails = { receiptCents: number; invoicesCents: number; creditsCents: number };

/**
 * The amount question (spec 5.3): what the receipts say against the invoices minus the credits.
 * `where` is 'ticked' while bundling ticked bills, 'bundle' when a receipt is added to or replaced in a bundle.
 */
export function amountMismatchMessage(d: AmountMismatchDetails & { receiptCount: number }, where: 'ticked' | 'bundle'): string {
  const receipts = d.receiptCount === 1 ? `The receipt says ${formatCents(d.receiptCents)}` : `The receipts add up to ${formatCents(d.receiptCents)}`;
  const bills = where === 'ticked' ? 'the bills you ticked' : 'the bills in this bundle';
  const owed = formatCents(d.invoicesCents - d.creditsCents);
  const parts = d.creditsCents === 0 ? '' : ` (invoices ${formatCents(d.invoicesCents)} minus credits ${formatCents(d.creditsCents)})`;
  return `${receipts}, but ${bills} come to ${owed}${parts}. Attach anyway?`;
}

/**
 * The second-receipt question. `n` is the number of receipts selected while bundling, or the number the bundle
 * already has when one is added later.
 */
export function multipleReceiptsMessage(n: number, when: 'bundling' | 'adding'): string {
  if (when === 'adding') {
    return n === 1 ? 'This bundle already has a receipt. Did you mean to include two?' : `This bundle already has ${n} receipts. Did you mean to add another?`;
  }
  return n === 2
    ? "You've selected two receipts for this bundle. Did you mean to include both?"
    : `You've selected ${n} receipts for this bundle. Did you mean to include all of them?`;
}

/** The possible-duplicate warning. Invoices and credit memos are checked against their own kind. */
export function duplicateMessage(type: 'invoice' | 'credit_memo'): string {
  return type === 'credit_memo'
    ? 'This vendor already has a credit memo with that number. Continue only if it is really a different credit memo.'
    : 'This vendor already has an invoice with that number. Continue only if it is really a different invoice.';
}

/**
 * Why a document made before totals were required cannot be bundled yet. A missing amount is never counted as $0.00.
 * Dates are shown as stored (YYYY-MM-DD), like the other bundle refusals.
 */
export function noTotalMessage(d: { type: DocumentType; invoiceNumber: string | null; vendorName: string | null; docDate: string | null }): string {
  const from = d.vendorName ? ` from ${d.vendorName}` : '';
  const fix = 'Add it with Edit details, then try again.';
  if (d.type === 'receipt') return `The receipt${from}${d.docDate ? ` paid on ${d.docDate}` : ''} has no amount. ${fix}`;
  const what = d.type === 'credit_memo' ? 'Credit memo' : 'Invoice';
  return `${what} ${d.invoiceNumber ?? ''}${from} has no total. ${fix}`;
}

/** The vendor question (spec 5.7): a typed vendor that is not a known vendor or one of its spellings. */
export function vendorNotFoundMessage(typed: string): string {
  return `I don't know a vendor called "${typed}".`;
}

/** The folder question (spec 5.7): filing would need a vendor folder that does not exist yet. */
export function folderNotFoundMessage(vendorName: string, year: number): string {
  return `${vendorName} has no folder in ${year} yet.`;
}

/** The archived-folder question (spec 4.3). The screen shows the folder's title and year above it. */
export const FOLDER_ARCHIVED_MESSAGE = 'That folder is archived. Bring it back?';

/** The first of the two questions before filing away a document with a dollar amount (spec 5.5). */
export function fileWithAmountMessage(type: 'invoice' | 'credit_memo'): string {
  return `Are you sure you want to file away ${type === 'credit_memo' ? 'a credit memo' : 'an invoice'} with a dollar amount?`;
}

// Scans, scan parts and upload keys (Plan 2).

/** A scanned document holds at most MAX_SCAN_PAGES pages. */
export const SCAN_TOO_MANY_PAGES_MESSAGE = 'A scan can have at most 50 pages.';

/** A scan that does not open, is locked with a password, or has no pages. */
export const SCAN_UNREADABLE_MESSAGE = 'This scan could not be read. Please scan the pages again.';

export const SCAN_NOT_PDF_MESSAGE = 'A scan must be sent as a PDF.';

export const SCAN_PART_NOT_SCAN_MESSAGE = 'Only a scan can be saved in parts.';

/** MAX_PART_LABEL_LENGTH characters, so ", part 1 of 2" still fits in 80. */
export const SCAN_PART_LABEL_TOO_LONG_MESSAGE = 'Keep it to 67 characters or fewer, so the part number fits.';

/** Said by the screen before it sends a long scan as an invoice, credit memo or receipt (Task 9). */
export const SCAN_PARTS_OTHER_ONLY_MESSAGE =
  'An invoice, credit memo or receipt can have at most 50 pages. Remove pages with Change pages, or choose Other document to save this scan as Part 1 and Part 2.';

/** An upload key that already has a document, sent again with a different file or by another person. */
export const UPLOAD_KEY_REUSED_MESSAGE = 'This upload was already used for a different file. Close the window and add the document again.';

// Reading a document (Plan 3). The server reads; the screens show these sentences.
export const READING_MESSAGE = 'Reading the document…';
export const READ_FILLED_MESSAGE = 'Manila filled in what it could read. Check each detail before you save.';
export const READ_FROM_PICTURE_MESSAGE = 'This was read from a picture, which is less accurate.';
export const READ_NOTHING_MESSAGE = 'Manila could not read the details of this document. Type them in.';
export const READ_BUSY_MESSAGE = 'Manila is busy reading other documents. Type the details in.';
/** The tag beside a box Manila filled in. */
export const READ_TAG = 'Read by Manila';

// Suggested invoices for a receipt (Plan 3, spec 5.4). Suggestions are never ticked for the person.
export const SUGGESTED_TAG = 'Suggested';
export const ACCEPT_SUGGESTIONS_LABEL = 'Accept suggestions';
