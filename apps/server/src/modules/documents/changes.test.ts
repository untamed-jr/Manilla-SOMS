import { describe, expect, it } from 'vitest';
import type { DocumentDto } from '@manila/shared';
import { changeSummary, diffDocument } from './changes.ts';

const base: DocumentDto = {
  id: 'd1',
  type: 'invoice',
  vendorId: 'v1',
  vendorName: 'Permobil',
  invoiceNumber: '100',
  docDate: '2027-01-03',
  poNumber: null,
  totalCents: 40000,
  location: 'folder',
  folderId: 'f1',
  bundleId: null,
  noPayment: true,
  noPaymentReason: null,
  label: null,
  permanent: false,
  source: 'upload',
  originalName: 'bill.pdf',
  mime: 'application/pdf',
};
const doc = (o: Partial<DocumentDto>): DocumentDto => ({ ...base, ...o });

describe('diffDocument', () => {
  it('lists each changed field before and after, in plain English, and nothing that stayed the same', () => {
    const after = doc({ totalCents: 45000, docDate: '2027-01-04', folderId: 'f2' });
    expect(diffDocument(base, after)).toEqual([
      { field: 'totalCents', name: 'total', before: '$400.00', after: '$450.00' },
      { field: 'docDate', name: 'invoice date', before: '2027-01-03', after: '2027-01-04' },
    ]);
    expect(diffDocument(base, doc({}))).toEqual([]);
  });

  it('names fields by the document type and shows blanks and credits plainly', () => {
    const cm = doc({ type: 'credit_memo', invoiceNumber: 'CM-1', totalCents: -25000 });
    expect(diffDocument(cm, { ...cm, invoiceNumber: 'CM-2', totalCents: -30000, poNumber: '12345-PM', vendorName: 'Invacare' })).toEqual([
      { field: 'vendorName', name: 'vendor', before: 'Permobil', after: 'Invacare' },
      { field: 'invoiceNumber', name: 'credit memo number', before: 'CM-1', after: 'CM-2' },
      { field: 'totalCents', name: 'amount', before: '-$250.00', after: '-$300.00' },
      { field: 'poNumber', name: 'PO number', before: null, after: '12345-PM' },
    ]);
    const rc = doc({ type: 'receipt', invoiceNumber: null, docDate: '2027-01-14', totalCents: 1000 });
    expect(diffDocument(rc, { ...rc, docDate: '2026-12-31', totalCents: 2000 })).toEqual([
      { field: 'totalCents', name: 'amount', before: '$10.00', after: '$20.00' },
      { field: 'docDate', name: 'payment date', before: '2027-01-14', after: '2026-12-31' },
    ]);
  });

  it('shows the label, the no-payment reason and the Permanent tag in words', () => {
    const misc = doc({ type: 'misc', label: 'W-9', vendorName: null, invoiceNumber: null, totalCents: null });
    expect(diffDocument(misc, { ...misc, label: 'Contract', permanent: true })).toEqual([
      { field: 'label', name: '"What is it?"', before: 'W-9', after: 'Contract' },
      { field: 'permanent', name: 'Permanent tag', before: 'off', after: 'on' },
    ]);
    const filed = doc({ noPaymentReason: { code: 'card_refund' } });
    expect(diffDocument(filed, { ...filed, noPaymentReason: { code: 'other', text: 'Sample, not billed' } })).toEqual([
      { field: 'noPaymentReason', name: 'no-payment reason', before: 'refunded to our credit card', after: 'Sample, not billed' },
    ]);
  });
});

describe('changeSummary', () => {
  it('says who changed what, field by field, and where it moved', () => {
    const after = doc({ totalCents: 45000, docDate: '2027-01-04' });
    expect(changeSummary('Ana', base, diffDocument(base, after), { folderId: 'f2', title: 'Permobil', year: 2027 })).toBe(
      'Ana changed invoice 100 from Permobil: total $400.00 to $450.00; invoice date 2027-01-03 to 2027-01-04. Moved to the Permobil folder for 2027.',
    );
  });

  it('writes a blank as "(blank)" and leaves out the move when there is none', () => {
    const after = doc({ poNumber: '12345-PM' });
    expect(changeSummary('Ana', base, diffDocument(base, after), null)).toBe('Ana changed invoice 100 from Permobil: PO number (blank) to 12345-PM.');
  });
});
