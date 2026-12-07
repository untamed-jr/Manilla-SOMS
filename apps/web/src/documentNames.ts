import type { DocumentDto } from '@manila/shared';

/** What each type is called on every screen. The stored name `misc` is shown as "Other document". */
export const TYPE_NAMES: Record<DocumentDto['type'], string> = {
  invoice: 'Invoice',
  receipt: 'Receipt',
  credit_memo: 'Credit memo',
  misc: 'Other document',
};

/** How a document is named in lists and questions: an other document by its "What is it?" label, anything else (or an older one with no label) by its file name. */
export function displayName(d: Pick<DocumentDto, 'type' | 'label' | 'originalName'>): string {
  return d.type === 'misc' && d.label ? d.label : d.originalName;
}

/** The text beside the No payment tag: the reason when one was given. */
export function noPaymentText(d: Pick<DocumentDto, 'noPaymentReason'>): string {
  if (d.noPaymentReason?.code === 'card_refund') return 'No payment: refunded to our credit card';
  if (d.noPaymentReason?.code === 'other') return `No payment: ${d.noPaymentReason.text}`;
  return 'No payment';
}

/** "invoice 123 from Palmwood", "credit memo CM-7 from Palmwood": how a bill is named in buttons and questions. */
export function billName(d: Pick<DocumentDto, 'type' | 'invoiceNumber' | 'vendorName'>): string {
  const what = d.type === 'credit_memo' ? 'credit memo' : 'invoice';
  return `${what} ${d.invoiceNumber ?? ''} from ${d.vendorName ?? 'this vendor'}`;
}
