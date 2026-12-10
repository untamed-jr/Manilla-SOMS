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
  const receipts =
    d.receiptCount === 1 ? `The receipt says ${formatCents(d.receiptCents)}` : `The receipts add up to ${formatCents(d.receiptCents)}`;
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
    return n === 1
      ? 'This bundle already has a receipt. Did you mean to include two?'
      : `This bundle already has ${n} receipts. Did you mean to add another?`;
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
export function noTotalMessage(d: {
  type: DocumentType;
  invoiceNumber: string | null;
  vendorName: string | null;
  docDate: string | null;
}): string {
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

// A PDF that holds more than one document (Plan 3, Task 8; spec 5.1).
export const SPLIT_NOT_PDF_MESSAGE = 'Only a PDF can be split.';
export const SPLIT_PAGES_MESSAGE = 'Those pages are not in this file.';
export const SPLIT_UNREADABLE_MESSAGE = 'This PDF could not be split. Add it as one document.';
export const SPLIT_WITH_SCAN_PART_MESSAGE = 'A scan saved in two parts cannot also be split.';
export const KEEP_AS_ONE_LABEL = 'Keep as one document';
export const OPEN_ORIGINAL_LABEL = 'Open the original';

/** "pages 3 to 4", or "page 2" for one page. */
export function pagesText(first: number, last: number): string {
  return first === last ? `page ${first}` : `pages ${first} to ${last}`;
}

/** "Made from pages 3 to 4 of bills.pdf", shown on a document split from a PDF. */
export function madeFromText(first: number, last: number, originalName: string): string {
  return `Made from ${pagesText(first, last)} of ${originalName}`;
}

const READ_TYPE_WORDS = { invoice: 'invoice', credit_memo: 'credit memo', receipt: 'receipt' } as const;

/** "This PDF seems to hold 2 documents: pages 1 to 2 (credit memo CM-7) and pages 3 to 4 (invoice 100)." */
export function splitOfferMessage(
  parts: { first: number; last: number; type: keyof typeof READ_TYPE_WORDS | null; number: string | null }[],
): string {
  const named = parts.map((p) => {
    const what = [p.type && READ_TYPE_WORDS[p.type], p.number].filter(Boolean).join(' ');
    return what ? `${pagesText(p.first, p.last)} (${what})` : pagesText(p.first, p.last);
  });
  return `This PDF seems to hold ${parts.length} documents: ${named.slice(0, -1).join(', ')} and ${named.at(-1)}.`;
}

/** The button that splits: "Make 2 separate documents". */
export const makeSeparateLabel = (n: number): string => `Make ${n} separate documents`;

/** The heading while one part is checked: "Document 1 of 2: pages 1 to 2". */
export const splitHeading = (index: number, parts: { first: number; last: number }[]): string =>
  `Document ${index + 1} of ${parts.length}: ${pagesText(parts[index]!.first, parts[index]!.last)}`;

/** Said when the window closes after `saved` of the parts were saved. The pages left are those after the last saved part. */
export function splitStoppedMessage(saved: number, parts: { first: number; last: number }[]): string {
  const done = saved === 1 ? `Document 1 of ${parts.length} was saved.` : `Documents 1 to ${saved} of ${parts.length} were saved.`;
  const left = pagesText(parts[saved]!.first, parts.at(-1)!.last);
  const one = parts[saved]!.first === parts.at(-1)!.last;
  return `${done} ${left[0]!.toUpperCase()}${left.slice(1)} ${one ? 'was' : 'were'} not saved as a document; ${one ? 'it stays' : 'they stay'} in the original, which you can open from document 1.`;
}

// Suggested invoices for a receipt (Plan 3, spec 5.4). Suggestions are never ticked for the person.
export const SUGGESTED_TAG = 'Suggested';
export const ACCEPT_SUGGESTIONS_LABEL = 'Accept suggestions';

// The Inbox tray (Plan 4, spec 6).
export const MAILBOX_UNAVAILABLE_MESSAGE =
  'The mailbox cannot be reached right now. Open Bills, the cabinet and uploads keep working. Try again in a moment.';
export const MAILBOX_NOT_SET_UP_MESSAGE = "The mailbox is not set up yet. Whoever runs the server adds its login to the server's settings.";
export const MAILBOX_INCOMPLETE_MESSAGE = 'The mailbox settings on the server are incomplete. Whoever runs the server should check them.';
export const EMAIL_MOVED_MESSAGE = 'That email has moved. Refresh the tray.';
export const EMAIL_ALREADY_FILED_MESSAGE = 'This email was already filed.';
export const ATTACHMENT_TOO_LARGE_MESSAGE = 'This attachment is too large to file.';
export const WAITING_TO_MOVE_TAG = 'Already filed, waiting to move';
export const FILED_TAG = 'Filed';
export const RECEIPT_WAITING_TAG = 'Receipt saved, waiting to be attached';
export const TEXT_CUT_MESSAGE = 'The rest of this email is not shown.';
export const ATTACHMENT_NOT_IN_EMAIL_MESSAGE = 'That attachment is not in this email. Refresh the tray.';
export const EMAIL_ITSELF_HAS_ATTACHMENTS_MESSAGE = 'This email has an attachment. Save the attachment, not the email itself.';
export const EMAIL_ITSELF_KINDS_MESSAGE = 'Only a receipt or an other document can be saved from the email itself.';
/** The last line of an email saved as a PDF when its text runs past the page limit (plan D4). */
export const EMAIL_PDF_CUT_LINE = 'The rest of the email is not included.';

// Move, delete and forward (Plan 4 Task 5, spec 6.4 and 6.5).
/** The question before forwarding an invoice to the rehab centre (spec 6.4). */
export const rehabPrompt = (address: string): string => `Forward to ${address}?`;
export const FORWARD_FAILED_MESSAGE = 'The email was not sent: the mail server did not confirm it. Try again.';
export const FORWARD_TOO_LARGE_MESSAGE = "These attachments are too large to forward. Forward it from the mail provider's portal.";
export const REHAB_ADDRESS_NOT_SET_MESSAGE = 'The rehab forwarding address is not set. An Admin sets it in Inbox settings.';
export const REHAB_NOT_AN_INVOICE_MESSAGE = 'That invoice could not be found.';
/** The question before deleting emails: they go to the mailbox's deleted items, where the mail provider's portal can bring them back. */
export const deleteConfirm = (n: number): string =>
  n === 1
    ? "Delete this email? It goes to the mailbox's deleted items, where the mail provider's portal can bring it back."
    : `Delete ${n} emails? They go to the mailbox's deleted items, where the mail provider's portal can bring them back.`;
export const DELETE_FOREVER_CONFIRM = 'Delete forever? This cannot be undone.';
export const DELETE_FOREVER_REFUSED_MESSAGE = 'Only emails already in the deleted items can be deleted forever.';
export const DELETE_ALREADY_THERE_MESSAGE = 'That email is already in the deleted items. Delete it forever from there.';
export const NO_DELETED_ITEMS_MESSAGE = 'This mailbox has no deleted items folder, so an email can only be deleted forever.';
export const MOVE_FOLDER_UNKNOWN_MESSAGE = 'That mail folder does not exist. Refresh the tray.';
export const MOVE_SAME_FOLDER_MESSAGE = 'That email is already in that folder.';
