import { formatCents, type DocumentDto } from '@manila/shared';
import { describe } from './service.ts';

/** One corrected field, before and after, as the audit trail shows it (spec 5.6). Values are words, never raw codes. */
export type FieldChange = { field: string; name: string; before: string | null; after: string | null };

/** Where a correction moved the document (or its bundle). */
export type Moved = { folderId: string; title: string; year: number };

type Field = { field: keyof DocumentDto; name: (d: DocumentDto) => string; show: (d: DocumentDto) => string | null };

const numberName = (d: DocumentDto) => (d.type === 'credit_memo' ? 'credit memo number' : 'invoice number');
const dateName = (d: DocumentDto) =>
  d.type === 'credit_memo' ? 'credit memo date' : d.type === 'receipt' ? 'payment date' : d.type === 'invoice' ? 'invoice date' : 'date';
const reasonInWords = (d: DocumentDto) =>
  d.noPaymentReason === null ? null : d.noPaymentReason.code === 'card_refund' ? 'refunded to our credit card' : d.noPaymentReason.text;

// The order the summary lists them in.
const FIELDS: Field[] = [
  { field: 'vendorName', name: () => 'vendor', show: (d) => d.vendorName },
  { field: 'invoiceNumber', name: numberName, show: (d) => d.invoiceNumber },
  { field: 'totalCents', name: (d) => (d.type === 'invoice' ? 'total' : 'amount'), show: (d) => (d.totalCents === null ? null : formatCents(d.totalCents)) },
  { field: 'docDate', name: dateName, show: (d) => d.docDate },
  { field: 'poNumber', name: () => 'PO number', show: (d) => d.poNumber },
  { field: 'label', name: () => '"What is it?"', show: (d) => d.label },
  { field: 'noPaymentReason', name: () => 'no-payment reason', show: reasonInWords },
  { field: 'permanent', name: () => 'Permanent tag', show: (d) => (d.permanent ? 'on' : 'off') },
];

/** The fields that differ between two versions of a document, in plain English. Its place (folder, bundle) is not a field. */
export function diffDocument(before: DocumentDto, after: DocumentDto): FieldChange[] {
  return FIELDS.flatMap((f) => {
    const b = f.show(before);
    const a = f.show(after);
    return a === b ? [] : [{ field: f.field, name: f.name(before), before: b, after: a }];
  });
}

/**
 * "Ana changed invoice 100 from Permobil: total $400.00 to $450.00; invoice date 2027-01-03 to 2027-01-04. Moved to the
 * Permobil folder for 2027." A `note` (for a bundle member, "(in the … bundle …)") goes before the first full stop.
 */
export function changeSummary(user: string, before: DocumentDto, changes: FieldChange[], moved: Moved | null, note = ''): string {
  const words = (v: string | null) => v ?? '(blank)';
  const list = changes.map((c) => `${c.name} ${words(c.before)} to ${words(c.after)}`).join('; ');
  const move = moved ? ` Moved to the ${moved.title} folder for ${moved.year}.` : '';
  return `${user} changed ${describe(before)}: ${list}${note}.${move}`;
}
