import { describe, expect, it } from 'vitest';
import { OTHER_DOCUMENT_SUGGESTIONS } from './document-types.ts';
import { SPLIT_WITH_SCAN_PART_MESSAGE } from './messages.ts';
import {
  addReceiptInput,
  createBundleInput,
  fileDirectlyInput,
  folderChoice,
  isCalendarDate,
  noPaymentReason,
  patchDocumentInput,
  replaceReceiptInput,
  uploadMeta,
} from './schemas.ts';

describe('isCalendarDate', () => {
  it('accepts real dates and rejects impossible ones', () => {
    for (const s of ['2026-12-30', '2028-02-29', '2026-01-01', '2000-02-29']) expect(isCalendarDate(s)).toBe(true);
    for (const s of [
      '2026-02-30',
      '2027-02-29',
      '2026-13-01',
      '2026-00-10',
      '2026-1-1',
      '2026-04-31',
      '1900-02-29',
      '2100-02-29',
      'abc',
      '',
    ])
      expect(isCalendarDate(s)).toBe(false);
  });
});

describe('uploadMeta', () => {
  const inv = {
    kind: 'invoice',
    vendorName: ' Palmwood ',
    invoiceNumber: 'INV-1',
    invoiceDate: '2026-12-30',
    totalCents: 1000,
    destination: 'open_bills',
  };
  it('accepts an invoice and trims strings', () => {
    const m = uploadMeta.parse(inv);
    expect(m.kind === 'invoice' && m.vendorName).toBe('Palmwood');
  });
  it('accepts a $0.00 total and refuses negative, fractional or oversized totals', () => {
    expect(uploadMeta.safeParse({ ...inv, totalCents: 0 }).success).toBe(true);
    for (const totalCents of [-1, 1.5, 2147483648]) expect(uploadMeta.safeParse({ ...inv, totalCents }).success).toBe(false);
  });
  it('refuses a date that does not exist', () => {
    expect(uploadMeta.safeParse({ ...inv, invoiceDate: '2026-02-30' }).success).toBe(false);
  });
  it('accepts receipts and misc, refuses unknown kinds and blank vendors', () => {
    expect(uploadMeta.safeParse({ kind: 'receipt', vendorName: 'A', paymentDate: '2027-01-01', totalCents: 0 }).success).toBe(true);
    expect(uploadMeta.safeParse({ kind: 'misc', folderId: '00000000-0000-4000-8000-000000000009', label: 'W-9' }).success).toBe(true);
    expect(uploadMeta.safeParse({ kind: 'memo' }).success).toBe(false);
    expect(uploadMeta.safeParse({ ...inv, vendorName: '   ' }).success).toBe(false);
  });
});

describe('uploadMeta totals and credit memos', () => {
  const inv = { kind: 'invoice', vendorName: 'Palmwood', invoiceNumber: 'INV-1', invoiceDate: '2026-12-30', destination: 'open_bills' };
  const cm = {
    kind: 'credit_memo',
    vendorName: 'Palmwood',
    creditMemoNumber: 'CM-1',
    creditMemoDate: '2026-12-30',
    totalCents: -25000,
    destination: 'open_bills',
  };
  const FOLDER = '00000000-0000-4000-8000-000000000009';
  const message = (r: { success: boolean; error?: { issues: { message: string }[] } }) => r.error?.issues[0]?.message;

  it('requires an invoice total, with $0.00 allowed', () => {
    const missing = uploadMeta.safeParse(inv);
    expect(missing.success).toBe(false);
    expect(message(missing)).toBe('Enter the invoice total.');
    expect(uploadMeta.safeParse({ ...inv, totalCents: 0 }).success).toBe(true);
  });
  it('accepts a credit memo and requires its number and a total below zero', () => {
    expect(uploadMeta.safeParse(cm).success).toBe(true);
    for (const totalCents of [0, 25000, -1.5, -2147483649]) expect(uploadMeta.safeParse({ ...cm, totalCents }).success).toBe(false);
    expect(uploadMeta.safeParse({ ...cm, totalCents: undefined }).success).toBe(false);
    expect(uploadMeta.safeParse({ ...cm, creditMemoNumber: '  ' }).success).toBe(false);
    expect(uploadMeta.safeParse({ ...cm, creditMemoNumber: undefined }).success).toBe(false);
    expect(uploadMeta.safeParse({ ...cm, creditMemoDate: '2026-02-30' }).success).toBe(false);
    expect(uploadMeta.safeParse({ ...cm, totalCents: -2147483648 }).success).toBe(true);
  });
  it('does not take invoice fields on a credit memo, or the other way round', () => {
    expect(uploadMeta.safeParse({ ...cm, invoiceNumber: 'X' }).success).toBe(false);
    expect(uploadMeta.safeParse({ ...inv, totalCents: 5, creditMemoNumber: 'X' }).success).toBe(false);
  });
  it('requires the "What is it?" label of an other document, trimmed, 1 to 80 characters', () => {
    const missing = uploadMeta.safeParse({ kind: 'misc', folderId: FOLDER });
    expect(missing.success).toBe(false);
    expect(message(missing)).toBe('Say what the document is, for example W-9.');
    expect(uploadMeta.safeParse({ kind: 'misc', folderId: FOLDER, label: '   ' }).success).toBe(false);
    expect(uploadMeta.safeParse({ kind: 'misc', folderId: FOLDER, label: 'x'.repeat(81) }).success).toBe(false);
    const ok = uploadMeta.parse({ kind: 'misc', folderId: FOLDER, label: `  ${'x'.repeat(80)} ` });
    expect(ok.kind === 'misc' && ok.label).toBe('x'.repeat(80));
  });
  it('no longer takes the old title', () => {
    expect(uploadMeta.safeParse({ kind: 'misc', folderId: FOLDER, label: 'W-9', title: 'W-9' }).success).toBe(false);
  });
  it('suggests W-9, Contract, Statement and Misc', () => {
    expect([...OTHER_DOCUMENT_SUGGESTIONS]).toEqual(['W-9', 'Contract', 'Statement', 'Misc']);
  });
});

describe('noPaymentReason', () => {
  it('is a card refund, or other with 1 to 120 characters of text', () => {
    expect(noPaymentReason.safeParse({ code: 'card_refund' }).success).toBe(true);
    expect(noPaymentReason.parse({ code: 'other', text: '  vendor error ' })).toEqual({ code: 'other', text: 'vendor error' });
    for (const bad of [
      { code: 'other' },
      { code: 'other', text: '  ' },
      { code: 'other', text: 'x'.repeat(121) },
      { code: 'card_refund', text: 'x' },
      { code: 'cash' },
    ]) {
      expect(noPaymentReason.safeParse(bad).success).toBe(false);
    }
    expect(noPaymentReason.safeParse({ code: 'other', text: '' }).error?.issues[0]?.message).toBe('Say why it is filed without a payment.');
  });
});

describe('patchDocumentInput', () => {
  it('needs at least one change', () => {
    expect(patchDocumentInput.safeParse({}).success).toBe(false);
    expect(patchDocumentInput.safeParse({ confirmDuplicate: true }).success).toBe(false);
    expect(patchDocumentInput.safeParse({ poNumber: null }).success).toBe(true);
  });

  it('counts only answers as no change at all', () => {
    const answers = {
      confirmNewVendor: true,
      confirmDuplicate: true,
      confirmFileWithAmount: true,
      confirmCreateFolder: true,
      confirmUnarchive: true,
      useFolderId: '00000000-0000-4000-8000-000000000001',
    };
    expect(patchDocumentInput.safeParse(answers).success).toBe(false);
    expect(patchDocumentInput.safeParse({ ...answers, docDate: '2027-01-01' }).success).toBe(true);
  });

  it('takes a label and a no-payment reason, but never removes a total or a reason', () => {
    expect(patchDocumentInput.safeParse({ label: ' W-9 ' }).data).toEqual({ label: 'W-9' });
    expect(patchDocumentInput.safeParse({ label: '  ' }).success).toBe(false);
    expect(patchDocumentInput.safeParse({ noPaymentReason: { code: 'other', text: 'Sample' } }).success).toBe(true);
    expect(patchDocumentInput.safeParse({ noPaymentReason: { code: 'other', text: ' ' } }).success).toBe(false);
    expect(patchDocumentInput.safeParse({ noPaymentReason: null }).success).toBe(false);
    expect(patchDocumentInput.safeParse({ totalCents: null }).success).toBe(false);
  });
});

describe('receipt amount', () => {
  const rc = { kind: 'receipt', vendorName: 'Palmwood', paymentDate: '2027-01-14' };
  it('is required, never below zero, and $0.00 is allowed', () => {
    const missing = uploadMeta.safeParse(rc);
    expect(missing.success).toBe(false);
    expect(missing.error?.issues[0]?.message).toBe('Enter the amount paid.');
    expect(uploadMeta.safeParse({ ...rc, totalCents: 0 }).success).toBe(true);
    expect(uploadMeta.safeParse({ ...rc, totalCents: 421050 }).success).toBe(true);
    for (const totalCents of [-1, 1.5, 2147483648, null]) expect(uploadMeta.safeParse({ ...rc, totalCents }).success).toBe(false);
  });
});

describe('bundle requests', () => {
  const A = '00000000-0000-4000-8000-00000000000a';
  const B = '00000000-0000-4000-8000-00000000000b';
  it('take credit memo ids, empty when not sent, and the amount answer', () => {
    expect(createBundleInput.parse({ invoiceIds: [A], receiptIds: [B] })).toEqual({ invoiceIds: [A], creditMemoIds: [], receiptIds: [B] });
    expect(createBundleInput.parse({ invoiceIds: [A], creditMemoIds: [B], receiptIds: [B], confirmAmountMismatch: true })).toMatchObject({
      creditMemoIds: [B],
      confirmAmountMismatch: true,
    });
    expect(addReceiptInput.parse({ receiptId: A, invoiceIds: [] })).toEqual({ receiptId: A, invoiceIds: [], creditMemoIds: [] });
    expect(addReceiptInput.safeParse({ receiptId: A, invoiceIds: [], creditMemoIds: [B], confirmAmountMismatch: true }).success).toBe(true);
    expect(replaceReceiptInput.safeParse({ newReceiptId: A, confirmAmountMismatch: true }).success).toBe(true);
    expect(createBundleInput.safeParse({ invoiceIds: [A], receiptIds: [B], creditMemoIds: ['nope'] }).success).toBe(false);
    expect(replaceReceiptInput.safeParse({ newReceiptId: A, confirmAmountMismatch: 'yes' }).success).toBe(false);
  });
});

describe('the answers to the ask-first questions', () => {
  const A = '00000000-0000-4000-8000-00000000000a';
  const B = '00000000-0000-4000-8000-00000000000b';
  const inv = {
    kind: 'invoice',
    vendorName: 'Palmwood',
    invoiceNumber: 'INV-1',
    invoiceDate: '2026-12-30',
    totalCents: 1000,
    destination: 'direct',
  };
  const cm = {
    kind: 'credit_memo',
    vendorName: 'Palmwood',
    creditMemoNumber: 'CM-1',
    creditMemoDate: '2026-12-30',
    totalCents: -1000,
    destination: 'direct',
  };
  const answers = {
    confirmNewVendor: true,
    confirmFileWithAmount: true,
    noPaymentReason: { code: 'card_refund' },
    confirmCreateFolder: true,
    useFolderId: A,
    confirmUnarchive: true,
  };

  it('are all optional on an invoice and a credit memo', () => {
    for (const meta of [inv, cm]) {
      expect(uploadMeta.safeParse(meta).success).toBe(true);
      expect(uploadMeta.parse({ ...meta, ...answers })).toMatchObject(answers);
    }
  });

  it('let a receipt answer only the vendor question, and an other document only the archived-folder one', () => {
    const rc = { kind: 'receipt', vendorName: 'Palmwood', paymentDate: '2027-01-14', totalCents: 0 };
    expect(uploadMeta.safeParse({ ...rc, confirmNewVendor: true }).success).toBe(true);
    expect(uploadMeta.safeParse({ ...rc, confirmCreateFolder: true }).success).toBe(false);
    const misc = { kind: 'misc', folderId: A, label: 'W-9' };
    expect(uploadMeta.safeParse({ ...misc, confirmUnarchive: true }).success).toBe(true);
    expect(uploadMeta.safeParse({ ...misc, confirmNewVendor: true }).success).toBe(false);
  });

  it('refuses a flag that is not true or false, and a folder id that is not an id', () => {
    expect(uploadMeta.safeParse({ ...inv, confirmNewVendor: 'yes' }).success).toBe(false);
    expect(uploadMeta.safeParse({ ...inv, useFolderId: 'nope' }).success).toBe(false);
    expect(uploadMeta.safeParse({ ...inv, noPaymentReason: { code: 'other' } }).success).toBe(false);
  });

  it('take the folder answers on every bundle request and on File directly', () => {
    const choice = { confirmCreateFolder: true, useFolderId: B, confirmUnarchive: true };
    expect(folderChoice.parse(choice)).toEqual(choice);
    expect(folderChoice.parse({})).toEqual({});
    expect(folderChoice.safeParse({ confirmNewVendor: true }).success).toBe(false);
    expect(createBundleInput.parse({ invoiceIds: [A], receiptIds: [B], ...choice })).toMatchObject(choice);
    expect(addReceiptInput.parse({ receiptId: A, invoiceIds: [], ...choice })).toMatchObject(choice);
    expect(replaceReceiptInput.parse({ newReceiptId: A, ...choice })).toMatchObject(choice);
    expect(fileDirectlyInput.parse({})).toEqual({});
    expect(
      fileDirectlyInput.parse({ confirmFileWithAmount: true, noPaymentReason: { code: 'other', text: ' Vendor error ' }, ...choice }),
    ).toEqual({
      confirmFileWithAmount: true,
      noPaymentReason: { code: 'other', text: 'Vendor error' },
      ...choice,
    });
    expect(fileDirectlyInput.safeParse({ confirmNewVendor: true }).success).toBe(false);
    // How a DO NOT PAY hold was settled, asked when the bill is held: trimmed, 1 to 500 characters.
    expect(fileDirectlyInput.parse({ howSettled: ' Vendor sent a credit ' })).toEqual({ howSettled: 'Vendor sent a credit' });
    expect(fileDirectlyInput.parse({ howSettled: 's'.repeat(500) }).howSettled).toHaveLength(500);
    for (const howSettled of ['   ', 's'.repeat(501), 5]) expect(fileDirectlyInput.safeParse({ howSettled }).success).toBe(false);
    expect(noPaymentReason.safeParse({ code: 'other', text: 'x'.repeat(121) }).success).toBe(false);
  });
});

describe('uploadMeta: scans, parts and upload keys', () => {
  const KEY = '3f1c2b9a-7d4e-4c1a-9b2e-5a6f7c8d9e0f';
  const FOLDER = '00000000-0000-4000-8000-000000000009';
  const kinds = [
    { kind: 'invoice', vendorName: 'A', invoiceNumber: '1', invoiceDate: '2027-01-14', totalCents: 100, destination: 'open_bills' },
    {
      kind: 'credit_memo',
      vendorName: 'A',
      creditMemoNumber: '1',
      creditMemoDate: '2027-01-14',
      totalCents: -100,
      destination: 'open_bills',
    },
    { kind: 'receipt', vendorName: 'A', paymentDate: '2027-01-14', totalCents: 100 },
    { kind: 'misc', folderId: FOLDER, label: 'Statement' },
  ];

  it('accepts source and uploadKey on every kind and refuses source "email"', () => {
    for (const k of kinds) {
      for (const source of ['upload', 'scan']) {
        const m = uploadMeta.parse({ ...k, source, uploadKey: KEY });
        expect(m).toMatchObject({ source, uploadKey: KEY });
      }
      expect(uploadMeta.parse(k).source).toBeUndefined();
      expect(uploadMeta.safeParse({ ...k, source: 'email' }).success).toBe(false);
      expect(uploadMeta.safeParse({ ...k, source: 'fax' }).success).toBe(false);
      expect(uploadMeta.safeParse({ ...k, uploadKey: 'not-a-key' }).success).toBe(false);
      // Capitals are the same key: it is lower-cased once, before anything else uses it.
      expect(uploadMeta.parse({ ...k, uploadKey: KEY.toUpperCase() }).uploadKey).toBe(KEY);
    }
  });

  it('accepts scanPart only on an Other document, with index at most of, and of at most 2', () => {
    const misc = kinds[3]!;
    expect(uploadMeta.parse({ ...misc, source: 'scan', scanPart: { index: 1, of: 2 } })).toMatchObject({ scanPart: { index: 1, of: 2 } });
    expect(uploadMeta.safeParse({ ...misc, source: 'scan', scanPart: { index: 2, of: 2 } }).success).toBe(true);
    for (const scanPart of [
      { index: 3, of: 2 },
      { index: 1, of: 3 },
      { index: 0, of: 2 },
      { index: 1, of: 1 },
      { index: 1.5, of: 2 },
      { index: 1 },
      { index: 1, of: 2, extra: 1 },
    ]) {
      expect(uploadMeta.safeParse({ ...misc, source: 'scan', scanPart }).success).toBe(false);
    }
    for (const k of kinds.slice(0, 3)) {
      expect(uploadMeta.safeParse({ ...k, source: 'scan', scanPart: { index: 1, of: 2 } }).success).toBe(false);
    }
  });

  it('accepts split pages on every kind, first at least 1 and last not before first, never with scanPart', () => {
    for (const k of kinds) {
      expect(uploadMeta.parse({ ...k, split: { first: 3, last: 4 } })).toMatchObject({ split: { first: 3, last: 4 } });
      expect(uploadMeta.safeParse({ ...k, split: { first: 2, last: 2 } }).success).toBe(true);
      for (const split of [
        { first: 0, last: 1 },
        { first: 3, last: 2 },
        { first: 1.5, last: 2 },
        { first: 1 },
        { first: 1, last: 2, extra: 1 },
      ]) {
        expect(uploadMeta.safeParse({ ...k, split }).success).toBe(false);
      }
    }
    const both = uploadMeta.safeParse({ ...kinds[3]!, source: 'scan', scanPart: { index: 1, of: 2 }, split: { first: 1, last: 2 } });
    expect(both.success).toBe(false);
    expect(both.error?.issues[0]?.message).toBe(SPLIT_WITH_SCAN_PART_MESSAGE);
  });
});
