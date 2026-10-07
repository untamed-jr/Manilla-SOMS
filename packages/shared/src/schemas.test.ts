import { describe, expect, it } from 'vitest';
import { isCalendarDate, patchDocumentInput, uploadMeta } from './schemas.ts';

describe('isCalendarDate', () => {
  it('accepts real dates and rejects impossible ones', () => {
    for (const s of ['2026-12-30', '2028-02-29', '2026-01-01', '2000-02-29']) expect(isCalendarDate(s)).toBe(true);
    for (const s of ['2026-02-30', '2027-02-29', '2026-13-01', '2026-00-10', '2026-1-1', '2026-04-31', '1900-02-29', '2100-02-29', 'abc', ''])
      expect(isCalendarDate(s)).toBe(false);
  });
});

describe('uploadMeta', () => {
  const inv = { kind: 'invoice', vendorName: ' Permobil ', invoiceNumber: 'INV-1', invoiceDate: '2026-12-30', destination: 'open_bills' };
  it('accepts an invoice and trims strings', () => {
    const m = uploadMeta.parse(inv);
    expect(m.kind === 'invoice' && m.vendorName).toBe('Permobil');
  });
  it('accepts a $0.00 total and refuses negative, fractional or oversized totals', () => {
    expect(uploadMeta.safeParse({ ...inv, totalCents: 0 }).success).toBe(true);
    for (const totalCents of [-1, 1.5, 2147483648]) expect(uploadMeta.safeParse({ ...inv, totalCents }).success).toBe(false);
  });
  it('refuses a date that does not exist', () => {
    expect(uploadMeta.safeParse({ ...inv, invoiceDate: '2026-02-30' }).success).toBe(false);
  });
  it('accepts receipts and misc, refuses unknown kinds and blank vendors', () => {
    expect(uploadMeta.safeParse({ kind: 'receipt', vendorName: 'A', paymentDate: '2027-01-01' }).success).toBe(true);
    expect(uploadMeta.safeParse({ kind: 'misc', folderId: '00000000-0000-4000-8000-000000000009' }).success).toBe(true);
    expect(uploadMeta.safeParse({ kind: 'memo' }).success).toBe(false);
    expect(uploadMeta.safeParse({ ...inv, vendorName: '   ' }).success).toBe(false);
  });
});

describe('patchDocumentInput', () => {
  it('needs at least one change', () => {
    expect(patchDocumentInput.safeParse({}).success).toBe(false);
    expect(patchDocumentInput.safeParse({ confirmDuplicate: true }).success).toBe(false);
    expect(patchDocumentInput.safeParse({ poNumber: null }).success).toBe(true);
  });
});
