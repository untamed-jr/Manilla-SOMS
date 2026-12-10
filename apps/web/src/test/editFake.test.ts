import { describe, expect, it } from 'vitest';
import { duplicateMessage, folderNotFoundMessage, FOLDER_ARCHIVED_MESSAGE, vendorNotFoundMessage } from '@manila/shared';
import { api, ApiError } from '../api.ts';
import { bundleItem, documentItem, type FakeFolder } from './cabinet.ts';
import { makeUser, useFakeApi, type TestYear } from './server.ts';

/**
 * The demo and the web tests answer Edit details with a stand-in for the server. These checks hold the stand-in to the
 * real rules in apps/server/src/modules/documents/edit.ts: what a closed year refuses, which year a bundle moves to, and
 * the order of the questions.
 */

const CLOSED_2026 = 'An admin has to reopen it before it can be changed.';
const years = (...rest: TestYear[]): TestYear[] => rest;
const open = (year: number): TestYear => ({ year, status: 'open', folderCount: 1 });
const closed = (year: number): TestYear => ({ year, status: 'closed', folderCount: 1 });

const PM = { vendorId: 'v-pm', vendorName: 'Palmwood' };
function palmwood(year: number, id = `pm-${year}`, items: FakeFolder['items'] = []): FakeFolder {
  return { id, year, title: 'Palmwood', vendorId: PM.vendorId, items };
}
/** A Palmwood bundle filed in 2027: a receipt dated Jan 14, an invoice and a credit memo. */
const bundle27 = () =>
  bundleItem({
    id: 'bundle-1',
    folderId: 'pm-2027',
    year: 2027,
    ...PM,
    receiptDate: '2027-01-14',
    receipts: [{ id: 'r1', docDate: '2027-01-14', totalCents: 10000, ...PM }],
    invoices: [{ id: 'i1', invoiceNumber: 'INV-1', docDate: '2027-01-03', totalCents: 11000, ...PM }],
    creditMemos: [{ id: 'c1', invoiceNumber: 'CM-1', docDate: '2027-01-04', totalCents: -1000, ...PM }],
  });
const direct27 = () =>
  documentItem(
    {
      id: 'd1',
      type: 'invoice',
      ...PM,
      invoiceNumber: 'INV-9',
      docDate: '2027-01-20',
      totalCents: 0,
      noPayment: true,
      folderId: 'pm-2027',
    },
    '2027-01-20',
  );
const bundleOf = (f: FakeFolder) => (f.items![0] as { bundle: { year: number; folderId: string; receiptDate: string } }).bundle;

async function refused(run: Promise<unknown>): Promise<ApiError> {
  try {
    await run;
  } catch (e) {
    if (e instanceof ApiError) return e;
    throw e;
  }
  throw new Error('Expected the server to refuse, but it said yes.');
}
const patch = (id: string, body: Record<string, unknown>) =>
  api.patch<{ document: { docDate: string }; moved: { title: string; year: number } | null }>(`/api/documents/${id}`, body);

describe('Edit details fake: a receipt date moves its whole bundle (spec 5.6)', () => {
  it('refuses a date in a closed year with the plain message and changes nothing', async () => {
    const f27 = palmwood(2027, 'pm-2027', [bundle27()]);
    useFakeApi({ user: makeUser('filer'), folders: [f27], years: years(open(2027), closed(2026)), openBills: 0 });
    const e = await refused(patch('r1', { docDate: '2026-12-30' }));
    expect(e.code).toBe('YEAR_CLOSED');
    expect(e.message).toBe(`2026 is closed. ${CLOSED_2026}`);
    expect(bundleOf(f27).year).toBe(2027);
    expect(f27.items).toHaveLength(1);
    const b = (f27.items![0] as { bundle: { receipts: { docDate: string }[] } }).bundle;
    expect(b.receipts[0]!.docDate).toBe('2027-01-14');
  });

  it('asks the folder question first when the vendor has no folder in an open year, and moves nothing until answered', async () => {
    const f27 = palmwood(2027, 'pm-2027', [bundle27()]);
    useFakeApi({ user: makeUser('filer'), folders: [f27], years: years(open(2027), closed(2026), open(2025)), openBills: 0 });
    const e = await refused(patch('r1', { docDate: '2025-12-30' }));
    expect(e.code).toBe('FOLDER_NOT_FOUND');
    expect(e.message).toBe(folderNotFoundMessage('Palmwood', 2025));
    expect(bundleOf(f27).year).toBe(2027);
    const done = await patch('r1', { docDate: '2025-12-30', confirmCreateFolder: true });
    expect(done.moved).toMatchObject({ title: 'Palmwood', year: 2025 });
    expect(f27.items).toHaveLength(0);
  });

  it('moves the whole bundle, with all its documents, to the vendor folder of the earliest receipt year', async () => {
    const f27 = palmwood(2027, 'pm-2027', [bundle27()]);
    const f25 = palmwood(2025);
    useFakeApi({ user: makeUser('filer'), folders: [f27, f25], years: years(open(2027), closed(2026), open(2025)), openBills: 0 });
    const done = await patch('r1', { docDate: '2025-12-30' });
    expect(done.moved).toMatchObject({ title: 'Palmwood', year: 2025 });
    expect(f27.items).toHaveLength(0);
    expect(f25.items).toHaveLength(1);
    const b = bundleOf(f25);
    expect(b).toMatchObject({ year: 2025, folderId: 'pm-2025', receiptDate: '2025-12-30' });
    const whole = (f25.items![0] as { bundle: { receipts: unknown[]; invoices: unknown[]; creditMemos: unknown[] } }).bundle;
    expect([whole.receipts.length, whole.invoices.length, whole.creditMemos.length]).toEqual([1, 1, 1]);
  });

  it('uses the earliest receipt of several, so a later receipt moving does not move the bundle', async () => {
    const two = bundleItem({
      id: 'bundle-2',
      folderId: 'pm-2027',
      year: 2027,
      ...PM,
      receiptDate: '2027-01-14',
      receipts: [
        { id: 'r1', docDate: '2027-01-14', totalCents: 5000, ...PM },
        { id: 'r2', docDate: '2027-01-16', totalCents: 5000, ...PM },
      ],
      invoices: [{ id: 'i1', invoiceNumber: 'INV-1', docDate: '2027-01-03', totalCents: 10000, ...PM }],
    });
    const f27 = palmwood(2027, 'pm-2027', [two]);
    useFakeApi({ user: makeUser('filer'), folders: [f27], years: years(open(2027), open(2025)), openBills: 0 });
    const done = await patch('r2', { docDate: '2027-01-30' });
    expect(done.moved).toBeNull();
    expect(bundleOf(f27)).toMatchObject({ year: 2027, receiptDate: '2027-01-14' });
  });

  it('keeps the bundle in its folder for a date in the same year, and shows the new receipt date', async () => {
    const f27 = palmwood(2027, 'pm-2027', [bundle27()]);
    useFakeApi({ user: makeUser('filer'), folders: [f27], years: years(open(2027)), openBills: 0 });
    const done = await patch('r1', { docDate: '2027-01-02' });
    expect(done.moved).toBeNull();
    expect(bundleOf(f27)).toMatchObject({ year: 2027, receiptDate: '2027-01-02' });
  });

  it('never moves a bundle for an invoice or credit memo date', async () => {
    const f27 = palmwood(2027, 'pm-2027', [bundle27()]);
    useFakeApi({ user: makeUser('filer'), folders: [f27], years: years(open(2027), closed(2026), open(2025)), openBills: 0 });
    expect((await patch('i1', { docDate: '2025-05-05' })).moved).toBeNull();
    expect((await patch('c1', { docDate: '2026-05-05' })).moved).toBeNull();
    expect(bundleOf(f27).year).toBe(2027);
  });

  it('asks to bring back an archived folder in the destination year', async () => {
    const f27 = palmwood(2027, 'pm-2027', [bundle27()]);
    const f25 = { ...palmwood(2025), archived: true };
    useFakeApi({ user: makeUser('filer'), folders: [f27, f25], years: years(open(2027), open(2025)), openBills: 0 });
    const e = await refused(patch('r1', { docDate: '2025-12-30' }));
    expect(e.code).toBe('FOLDER_ARCHIVED');
    expect(e.message).toBe(FOLDER_ARCHIVED_MESSAGE);
    const done = await patch('r1', { docDate: '2025-12-30', confirmUnarchive: true });
    expect(done.moved).toMatchObject({ year: 2025 });
    expect(f25.archived).toBe(false);
  });
});

describe('Edit details fake: a directly filed document moves by its own date', () => {
  it('refuses a date in a closed year before it asks anything else', async () => {
    const f27 = palmwood(2027, 'pm-2027', [direct27()]);
    useFakeApi({ user: makeUser('filer'), folders: [f27], years: years(open(2027), closed(2026)), openBills: 0 });
    // An unknown vendor would be asked about first if the year were open; the closed year comes first.
    const e = await refused(patch('d1', { docDate: '2026-02-02', vendorName: 'Nobody Known' }));
    expect(e.code).toBe('YEAR_CLOSED');
    expect(f27.items).toHaveLength(1);
  });

  it('asks the folder question for an open year without a folder', async () => {
    const f27 = palmwood(2027, 'pm-2027', [direct27()]);
    useFakeApi({ user: makeUser('filer'), folders: [f27], years: years(open(2027), open(2025)), openBills: 0 });
    const e = await refused(patch('d1', { docDate: '2025-02-02' }));
    expect(e.code).toBe('FOLDER_NOT_FOUND');
    const done = await patch('d1', { docDate: '2025-02-02', confirmCreateFolder: true });
    expect(done.moved).toMatchObject({ title: 'Palmwood', year: 2025 });
  });
});

describe('Edit details fake: the other edit rules', () => {
  it('asks the duplicate question when an invoice number is changed to one the vendor already has, and a confirm lets it through', async () => {
    const f27 = palmwood(2027, 'pm-2027', [
      direct27(),
      documentItem(
        {
          id: 'd2',
          type: 'invoice',
          ...PM,
          invoiceNumber: 'INV-10',
          docDate: '2027-01-21',
          totalCents: 0,
          noPayment: true,
          folderId: 'pm-2027',
        },
        '2027-01-21',
      ),
    ]);
    useFakeApi({ user: makeUser('filer'), folders: [f27], years: years(open(2027)), openBills: 0 });
    const e = await refused(patch('d1', { invoiceNumber: ' inv-10 ' }));
    expect(e.code).toBe('DUPLICATE_INVOICE');
    expect(e.message).toBe(duplicateMessage('invoice'));
    expect((await patch('d1', { invoiceNumber: 'INV-10', confirmDuplicate: true })).document).toBeTruthy();
  });

  it('does not call the document itself a duplicate, nor a credit memo with the same number', async () => {
    const f27 = palmwood(2027, 'pm-2027', [bundle27(), direct27()]);
    useFakeApi({ user: makeUser('filer'), folders: [f27], years: years(open(2027)), openBills: 0 });
    expect((await patch('d1', { invoiceNumber: 'inv-9' })).document).toBeTruthy();
    expect((await patch('d1', { invoiceNumber: 'CM-1' })).document).toBeTruthy();
  });

  it('asks the vendor question first, then the duplicate question, then the folder question', async () => {
    const f27 = palmwood(2027, 'pm-2027', [direct27()]);
    const med27: FakeFolder = {
      id: 'med-2027',
      year: 2027,
      title: 'Marlowe',
      vendorId: 'v-ml',
      items: [
        documentItem(
          {
            id: 'm1',
            type: 'invoice',
            vendorId: 'v-ml',
            vendorName: 'Marlowe',
            invoiceNumber: 'INV-9',
            docDate: '2027-01-02',
            totalCents: 0,
            noPayment: true,
            folderId: 'med-2027',
          },
          '2027-01-02',
        ),
      ],
    };
    useFakeApi({ user: makeUser('filer'), folders: [f27, med27], years: years(open(2027), open(2025)), openBills: 0 });
    const body = { vendorName: 'Medlin', docDate: '2025-02-02' };
    expect((await refused(patch('d1', body))).message).toBe(vendorNotFoundMessage('Medlin'));
    const named = { ...body, vendorName: 'Marlowe' };
    expect((await refused(patch('d1', named))).code).toBe('DUPLICATE_INVOICE');
    const dup = { ...named, confirmDuplicate: true };
    expect((await refused(patch('d1', dup))).code).toBe('FOLDER_NOT_FOUND');
    expect((await patch('d1', { ...dup, confirmCreateFolder: true })).moved).toMatchObject({ title: 'Marlowe', year: 2025 });
  });

  it('refuses a vendor change on a bundle member and never asks about it', async () => {
    const f27 = palmwood(2027, 'pm-2027', [bundle27()]);
    useFakeApi({ user: makeUser('filer'), folders: [f27], years: years(open(2027)), openBills: 0 });
    const e = await refused(patch('i1', { vendorName: 'Somebody New' }));
    expect(e.code).toBe('VALIDATION');
    expect(e.message).toBe(
      'This document is part of a bundle, and a bundle has one vendor. Unfile the bundle first, then change the vendor.',
    );
    expect((await patch('i1', { vendorName: 'palmwood' })).document).toBeTruthy();
  });

  it('refuses edits in a closed year and fields the type does not have', async () => {
    const f26 = palmwood(2026, 'pm-2026', [
      bundleItem({
        id: 'b26',
        folderId: 'pm-2026',
        year: 2026,
        ...PM,
        receiptDate: '2026-02-02',
        receipts: [{ id: 'r26', docDate: '2026-02-02', totalCents: 100, ...PM }],
        invoices: [{ id: 'i26', invoiceNumber: 'X', docDate: '2026-02-01', totalCents: 100, ...PM }],
      }),
    ]);
    const f27 = palmwood(2027, 'pm-2027', [bundle27(), documentItem({ id: 'note', label: 'Lease', folderId: 'pm-2027' }, '2027-01-05')]);
    useFakeApi({ user: makeUser('filer'), folders: [f26, f27], years: years(open(2027), closed(2026)), openBills: 0 });
    expect((await refused(patch('r26', { totalCents: 200 }))).code).toBe('YEAR_CLOSED');
    expect((await refused(patch('note', { totalCents: 200 }))).message).toBe(
      'An other document has only its "What is it?" label to change.',
    );
    expect((await refused(patch('i1', { label: 'x' }))).message).toBe('Only an other document has a "What is it?" label.');
    expect((await refused(patch('r1', { invoiceNumber: 'x' }))).message).toBe(
      'Only an invoice or a credit memo has a number or a PO number.',
    );
  });

  it('uses the server words for a total of the wrong sign', async () => {
    const f27 = palmwood(2027, 'pm-2027', [bundle27()]);
    useFakeApi({ user: makeUser('filer'), folders: [f27], years: years(open(2027)), openBills: 0 });
    expect((await refused(patch('c1', { totalCents: 500 }))).message).toBe('A credit memo is an amount below zero.');
    expect((await refused(patch('i1', { totalCents: -500 }))).message).toBe('Only a credit memo can be below zero.');
  });

  it('refuses a No payment reason on a document that is not filed directly with no payment', async () => {
    const f27 = palmwood(2027, 'pm-2027', [bundle27(), direct27()]);
    useFakeApi({ user: makeUser('filer'), folders: [f27], years: years(open(2027)), openBills: 0 });
    const words = 'Only a document filed directly, with no payment, has a reason to change.';
    expect((await refused(patch('i1', { noPaymentReason: { code: 'card_refund' } }))).message).toBe(words);
    expect((await patch('d1', { noPaymentReason: { code: 'card_refund' } })).document).toBeTruthy();
  });

  it('trims the "What is it?" label and refuses an empty or too long one', async () => {
    const f27 = palmwood(2027, 'pm-2027', [documentItem({ id: 'note', label: 'Lease', folderId: 'pm-2027' }, '2027-01-05')]);
    useFakeApi({ user: makeUser('filer'), folders: [f27], years: years(open(2027)), openBills: 0 });
    expect((await refused(patch('note', { label: '   ' }))).message).toBe('Say what the document is, for example W-9.');
    expect((await refused(patch('note', { label: 'x'.repeat(81) }))).message).toBe('Keep it to 80 characters or fewer.');
    const done = await api.patch<{ document: { label: string } }>('/api/documents/note', { label: '  W-9  ' });
    expect(done.document.label).toBe('W-9');
  });
});
