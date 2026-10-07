import { z } from 'zod';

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
export const cents = z.number().int().min(0).max(2_147_483_647);

const vendorName = z.string().trim().min(1, 'A vendor needs a name.').max(200);
const invoiceNumber = z.string().trim().min(1, 'An invoice needs a number.').max(100);
// An empty box means "none".
const optionalText = z
  .string()
  .trim()
  .max(100)
  .transform((s) => (s === '' ? null : s));

export const uploadMeta = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('invoice'),
    vendorName,
    invoiceNumber,
    invoiceDate: calendarDate,
    poNumber: optionalText.optional(),
    totalCents: cents.optional(),
    destination: z.enum(['open_bills', 'direct']),
    confirmDuplicate: z.boolean().optional(),
  }),
  z.strictObject({
    kind: z.literal('receipt'),
    vendorName,
    paymentDate: calendarDate,
    totalCents: cents.optional(),
  }),
  z.strictObject({
    kind: z.literal('misc'),
    folderId: z.uuid(),
    title: z.string().trim().max(200).optional(),
  }),
]);
export type UploadMeta = z.infer<typeof uploadMeta>;

export const patchDocumentInput = z
  .strictObject({
    vendorName: vendorName.optional(),
    invoiceNumber: invoiceNumber.optional(),
    docDate: calendarDate.optional(),
    poNumber: optionalText.nullable().optional(),
    totalCents: cents.nullable().optional(),
    permanent: z.boolean().optional(),
    confirmDuplicate: z.boolean().optional(),
  })
  .refine((v) => Object.entries(v).some(([k, x]) => k !== 'confirmDuplicate' && x !== undefined), {
    message: 'Nothing to change.',
  });
export type PatchDocumentInput = z.infer<typeof patchDocumentInput>;

export type DocumentDto = {
  id: string;
  type: 'invoice' | 'receipt' | 'misc';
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
  permanent: boolean;
  source: 'upload' | 'email' | 'scan';
  originalName: string;
  mime: string;
};

// Bundles. Repeated ids are allowed here and ignored by the server.
const documentIds = z.array(z.uuid()).max(500);

export const createBundleInput = z.strictObject({
  invoiceIds: documentIds,
  receiptIds: documentIds,
  confirmMultipleReceipts: z.boolean().optional(),
});
export type CreateBundleInput = z.infer<typeof createBundleInput>;

export const addReceiptInput = z.strictObject({
  receiptId: z.uuid(),
  invoiceIds: documentIds,
  confirmMultipleReceipts: z.boolean().optional(),
});
export type AddReceiptInput = z.infer<typeof addReceiptInput>;

export const replaceReceiptInput = z.strictObject({ newReceiptId: z.uuid() });
export type ReplaceReceiptInput = z.infer<typeof replaceReceiptInput>;

/** A bundle as it leaves the server: receipts by date, then invoices in Open Bills order. */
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
  receipts: DocumentDto[];
  invoices: DocumentDto[];
};

/** One entry in a folder, newest first by sortDate (YYYY-MM-DD). */
export type FolderItem =
  | { kind: 'bundle'; sortDate: string; bundle: BundleDto }
  | { kind: 'document'; sortDate: string; document: DocumentDto };
