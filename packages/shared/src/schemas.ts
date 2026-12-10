import { z } from 'zod';
import type { DocumentType } from './document-types.ts';
import { MAX_SCAN_PARTS } from './limits.ts';
import { SPLIT_WITH_SCAN_PART_MESSAGE } from './messages.ts';
import { MAX_CENTS, MIN_CENTS } from './money.ts';

/** True only for a real calendar day written exactly as YYYY-MM-DD. Pure arithmetic: no Date is built. */
export function isCalendarDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1) return false;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]!;
  return day <= days;
}

export const calendarDate = z.string().refine(isCalendarDate, 'Use a real date written as YYYY-MM-DD.');

/** Whole cents, never negative ($0.00 is valid), and within what the database column holds. */
export const cents = z.number().int().min(0).max(MAX_CENTS);

/** Whole cents below zero, for a credit memo. $0.00 is not a credit memo. */
export const negativeCents = z.number().int().min(MIN_CENTS).max(-1);

/** An invoice total is required; $0.00 is allowed. */
const invoiceTotal = z.number({ error: 'Enter the invoice total.' }).int().min(0).max(MAX_CENTS);

/** A receipt amount is required; $0.00 is allowed, below zero is not. */
const receiptAmount = z.number({ error: 'Enter the amount paid.' }).int().min(0).max(MAX_CENTS);

const vendorName = z.string().trim().min(1, 'A vendor needs a name.').max(200);
const invoiceNumber = z.string().trim().min(1, 'An invoice needs a number.').max(100);
const creditMemoNumber = z.string().trim().min(1, 'A credit memo needs a number.').max(100);
// An empty box means "none".
const optionalText = z
  .string()
  .trim()
  .max(100)
  .transform((s) => (s === '' ? null : s));

/** The short "What is it?" name of an other document: trimmed, 1 to 80 characters. */
const documentLabel = z
  .string({ error: 'Say what the document is, for example W-9.' })
  .trim()
  .min(1, 'Say what the document is, for example W-9.')
  .max(80, 'Keep it to 80 characters or fewer.');

/** Why an invoice or credit memo with a dollar amount was filed without a payment. */
export const noPaymentReason = z.discriminatedUnion('code', [
  z.strictObject({ code: z.literal('card_refund') }),
  z.strictObject({
    code: z.literal('other'),
    text: z
      .string({ error: 'Say why it is filed without a payment.' })
      .trim()
      .min(1, 'Say why it is filed without a payment.')
      .max(120, 'Keep the reason to 120 characters or fewer.'),
  }),
]);
export type NoPaymentReason = z.infer<typeof noPaymentReason>;

/**
 * The answers to the folder questions (spec 5.7), sent only after the person chose: make the vendor's folder, use this
 * folder, or bring an archived folder back. Each answers its own question only; the server checks everything again.
 */
export const folderChoice = z.strictObject({
  confirmCreateFolder: z.boolean().optional(),
  useFolderId: z.uuid().optional(),
  confirmUnarchive: z.boolean().optional(),
});
export type FolderChoice = z.infer<typeof folderChoice>;

/** The two answers before filing away an invoice or credit memo with a dollar amount (spec 5.5). Sent together. */
const fileWithAmountAnswers = {
  confirmFileWithAmount: z.boolean().optional(),
  noPaymentReason: noPaymentReason.optional(),
};

/** Where a file came from, as a screen may say it. `email` is not here: only the server records it (Plan 4). Missing means `upload`. */
export const uploadSource = z.enum(['upload', 'scan']);
export type UploadSource = z.infer<typeof uploadSource>;

/**
 * Sent with every upload from the screens: `uploadKey` is a random key made when the file was chosen, so a repeated
 * request returns the document already saved instead of filing it twice. It is lower-cased here, once, so the same key
 * in capitals is the same key everywhere (its lock, its lookup and the database's unique index).
 */
const uploadOrigin = {
  source: uploadSource.optional(),
  uploadKey: z
    .uuid()
    .transform((k) => k.toLowerCase())
    .optional(),
};

/** Which part of a long scan this is (only an Other document, only a scan). Part 1 of 2, Part 2 of 2. */
export const scanPart = z
  .strictObject({ index: z.int().min(1).max(MAX_SCAN_PARTS), of: z.int().min(2).max(MAX_SCAN_PARTS) })
  .refine((p) => p.index <= p.of, 'A part number cannot be more than the number of parts.');
export type ScanPart = z.infer<typeof scanPart>;

/** Which pages of the uploaded PDF become this document (a PDF that holds several): `first` to `last`, counted from 1. */
export const splitPages = z
  .strictObject({ first: z.int().min(1), last: z.int().min(1) })
  .refine((p) => p.last >= p.first, 'The last page cannot come before the first.');
export type SplitPages = z.infer<typeof splitPages>;

export const uploadMeta = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('invoice'),
    vendorName,
    invoiceNumber,
    invoiceDate: calendarDate,
    poNumber: optionalText.optional(),
    totalCents: invoiceTotal,
    destination: z.enum(['open_bills', 'direct']),
    confirmNewVendor: z.boolean().optional(),
    confirmDuplicate: z.boolean().optional(),
    // Only used when filing directly.
    ...fileWithAmountAnswers,
    ...folderChoice.shape,
    ...uploadOrigin,
    split: splitPages.optional(),
  }),
  z.strictObject({
    kind: z.literal('credit_memo'),
    vendorName,
    creditMemoNumber,
    creditMemoDate: calendarDate,
    poNumber: optionalText.optional(),
    totalCents: negativeCents,
    destination: z.enum(['open_bills', 'direct']),
    confirmNewVendor: z.boolean().optional(),
    confirmDuplicate: z.boolean().optional(),
    // Only used when filing directly.
    ...fileWithAmountAnswers,
    ...folderChoice.shape,
    ...uploadOrigin,
    split: splitPages.optional(),
  }),
  z.strictObject({
    kind: z.literal('receipt'),
    vendorName,
    paymentDate: calendarDate,
    totalCents: receiptAmount,
    confirmNewVendor: z.boolean().optional(),
    ...uploadOrigin,
    split: splitPages.optional(),
  }),
  z
    .strictObject({
      kind: z.literal('misc'),
      folderId: z.uuid(),
      label: documentLabel,
      confirmUnarchive: z.boolean().optional(),
      ...uploadOrigin,
      scanPart: scanPart.optional(),
      split: splitPages.optional(),
    })
    .refine((m) => !(m.scanPart && m.split), SPLIT_WITH_SCAN_PART_MESSAGE),
]);
export type UploadMeta = z.infer<typeof uploadMeta>;

/** The details Edit details can change (spec 5.6). Everything else in the request is an answer to a question. */
const PATCH_FIELDS = ['vendorName', 'invoiceNumber', 'docDate', 'poNumber', 'totalCents', 'label', 'noPaymentReason'] as const;

export const patchDocumentInput = z
  .strictObject({
    vendorName: vendorName.optional(),
    invoiceNumber: invoiceNumber.optional(),
    docDate: calendarDate.optional(),
    poNumber: optionalText.nullable().optional(),
    // The sign depends on the document's type (a credit memo is below zero), so the server checks it against the stored type.
    // A total can be corrected but never removed, so null is refused.
    totalCents: z.number().int().min(MIN_CENTS).max(MAX_CENTS).optional(),
    label: documentLabel.optional(),
    // Only for a document filed directly with a dollar amount. Can be changed, never removed.
    noPaymentReason: noPaymentReason.optional(),
    // The answers to the questions (spec 5.7, 5.5): each answers its own question only.
    confirmNewVendor: z.boolean().optional(),
    confirmDuplicate: z.boolean().optional(),
    confirmFileWithAmount: z.boolean().optional(),
    ...folderChoice.shape,
  })
  .refine((v) => PATCH_FIELDS.some((k) => v[k] !== undefined), {
    message: 'Nothing to change.',
  });
export type PatchDocumentInput = z.infer<typeof patchDocumentInput>;

/**
 * The Permanent tag (spec 5.1a). Removing it needs `confirmRemovePermanent: true`, which the screen sends only after
 * both questions are answered; the server refuses a removal without it.
 */
export const setPermanentInput = z.strictObject({
  permanent: z.boolean(),
  confirmRemovePermanent: z.boolean().optional(),
});
export type SetPermanentInput = z.infer<typeof setPermanentInput>;

/** What Edit details answers: the document as it now is, where it moved to (if it moved), and whether a bundle's amounts changed. */
export type PatchDocumentResult = {
  document: DocumentDto;
  /** The folder the document (or its whole bundle) moved to, or null when it stayed where it was. */
  moved: { folderId: string; title: string; year: number } | null;
  /** True when a total in a bundle changed; the receipt amount check is not run again (spec 5.6). */
  bundleAmountsChanged: boolean;
};

/**
 * The DO NOT PAY hold on an open bill (amendment of November 17, 2026). Who asked for it is required; Notes is optional and
 * a blank box means none. Clearing asks how it was settled, which is required and kept in the audit trail.
 */
export const setHoldInput = z.strictObject({
  askedBy: z
    .string({ error: 'Say who asked for the hold.' })
    .trim()
    .min(1, 'Say who asked for the hold.')
    .max(80, 'Keep it to 80 characters or fewer.'),
  notes: z
    .string()
    .trim()
    .max(500, 'Keep the notes to 500 characters or fewer.')
    .transform((s) => (s === '' ? null : s))
    .optional(),
});
export type SetHoldInput = z.infer<typeof setHoldInput>;

/** How a hold was settled: asked by Clear hold, and by File directly on a held bill. Kept in the audit trail. */
const howSettled = z
  .string({ error: 'Say how it was settled.' })
  .trim()
  .min(1, 'Say how it was settled.')
  .max(500, 'Keep it to 500 characters or fewer.');

export const clearHoldInput = z.strictObject({ howSettled });
export type ClearHoldInput = z.infer<typeof clearHoldInput>;

/** A DO NOT PAY hold as the screens get it: who asked, the notes, and who marked it (their name then) and when (an instant). */
export type BillHold = { askedBy: string; notes: string | null; byUserId: string; byName: string; at: string };

/**
 * One-click File directly of a bill or credit memo waiting in Open Bills. Every answer is optional here; the server
 * requires `howSettled` when the bill is on hold (DO NOT PAY) and ignores it when it is not.
 */
export const fileDirectlyInput = z.strictObject({ ...fileWithAmountAnswers, ...folderChoice.shape, howSettled: howSettled.optional() });
export type FileDirectlyInput = z.infer<typeof fileDirectlyInput>;

export type DocumentDto = {
  id: string;
  type: DocumentType;
  vendorId: string | null;
  vendorName: string | null;
  invoiceNumber: string | null;
  docDate: string | null;
  poNumber: string | null;
  totalCents: number | null;
  location: 'open_bills' | 'unattached' | 'bundle' | 'folder' | 'trash';
  folderId: string | null;
  bundleId: string | null;
  noPayment: boolean;
  /** Why a document with a dollar amount was filed without a payment, or null. */
  noPaymentReason: NoPaymentReason | null;
  /** The "What is it?" label of an other document; null for every other type. */
  label: string | null;
  permanent: boolean;
  source: 'upload' | 'email' | 'scan';
  originalName: string;
  mime: string;
  /** For a document split from a PDF: its pages in the original, and the original's file name. */
  splitFrom: { first: number; last: number; originalName: string } | null;
  /** The DO NOT PAY hold on a bill in Open Bills, or null. */
  hold: BillHold | null;
};

// Bundles. Repeated ids are allowed here and ignored by the server.
const documentIds = z.array(z.uuid()).max(500);

export const createBundleInput = z.strictObject({
  invoiceIds: documentIds,
  /** Credit memos used against the invoices: optional, any number. */
  creditMemoIds: documentIds.default([]),
  receiptIds: documentIds,
  confirmMultipleReceipts: z.boolean().optional(),
  confirmAmountMismatch: z.boolean().optional(),
  ...folderChoice.shape,
});
export type CreateBundleInput = z.infer<typeof createBundleInput>;

export const addReceiptInput = z.strictObject({
  receiptId: z.uuid(),
  invoiceIds: documentIds,
  creditMemoIds: documentIds.default([]),
  confirmMultipleReceipts: z.boolean().optional(),
  confirmAmountMismatch: z.boolean().optional(),
  ...folderChoice.shape,
});
export type AddReceiptInput = z.infer<typeof addReceiptInput>;

export const replaceReceiptInput = z.strictObject({
  newReceiptId: z.uuid(),
  confirmAmountMismatch: z.boolean().optional(),
  ...folderChoice.shape,
});
export type ReplaceReceiptInput = z.infer<typeof replaceReceiptInput>;

/** A bundle as it leaves the server, in the order it is shown and printed: receipts, then credit memos, then invoices. */
export type BundleDto = {
  id: string;
  vendorId: string;
  vendorName: string;
  folderId: string;
  year: number;
  /** The earliest receipt date, which decides the year. */
  receiptDate: string;
  /** What the receipts add up to, or null when any receipt has no total. */
  totalCents: number | null;
  /** By payment date. */
  receipts: DocumentDto[];
  /** By date, then number in natural order. */
  creditMemos: DocumentDto[];
  /** In Open Bills order: date, then number. */
  invoices: DocumentDto[];
};

/** One entry in a folder, newest first by sortDate (YYYY-MM-DD). */
export type FolderItem =
  { kind: 'bundle'; sortDate: string; bundle: BundleDto } | { kind: 'document'; sortDate: string; document: DocumentDto };
