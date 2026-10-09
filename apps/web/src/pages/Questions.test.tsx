import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { trashItem } from '../test/admin.ts';
import type { FakeBill } from '../test/bills.ts';
import { bundleItem, type FakeFolder } from '../test/cabinet.ts';
import { renderApp } from '../test/render.tsx';
import { makeUser, useFakeApi, type FakeOptions } from '../test/server.ts';

/**
 * What the screens do with the server's questions (spec 5.7, 5.5, 4.3): the first request carries no answer, each yes
 * adds only its own answer, and Go back sends nothing more. The rules themselves are the server's and are tested there.
 */

const VENDOR = 'vendor-permobil';
const pdf = (name: string) => new File(['%PDF-1.4 test'], name, { type: 'application/pdf' });
const dialog = () => within(screen.getByRole('dialog'));
const gone = () => waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
type User = ReturnType<typeof userEvent.setup>;

const bills = (): FakeBill[] => [
  { vendorName: 'Permobil', invoiceNumber: 'INV-100', docDate: '2026-12-18', totalCents: 421000 },
  { vendorName: 'Permobil', invoiceNumber: 'INV-200', docDate: '2026-12-29', totalCents: 100050 },
  { vendorName: 'Medline', invoiceNumber: 'INV-300', docDate: '2026-12-20', totalCents: 0 },
  { vendorName: 'Medline', invoiceNumber: 'CM-1', docDate: '2026-12-21', totalCents: -5000, type: 'credit_memo' },
];

/** Permobil already has its folder for 2026, and nothing else does. */
const permobil2026 = (over: Partial<FakeFolder> = {}): FakeFolder => ({ id: 'folder-permobil-2026', year: 2026, title: 'Permobil', vendorId: VENDOR, ...over });

async function openBillsPage(folders: FakeFolder[] = [permobil2026()], extra: FakeOptions = {}) {
  const sent = useFakeApi({ user: makeUser('filer'), openBills: bills(), folders, ...extra });
  const user = userEvent.setup();
  renderApp('/open-bills');
  await screen.findByRole('heading', { level: 1, name: 'Open Bills' });
  await screen.findByText(/Showing \d+ of \d+ open bills/);
  return { sent, user, folders };
}

async function fillInvoice(user: User, v: { vendor: string; number: string; date: string; total: string; direct?: boolean }) {
  const d = dialog();
  await user.upload(d.getByLabelText('Invoice file'), pdf('invoice.pdf'));
  await user.type(d.getByLabelText('Vendor'), v.vendor);
  await user.type(d.getByLabelText('Invoice number'), v.number);
  fireEvent.change(d.getByLabelText('Invoice date'), { target: { value: v.date } });
  await user.type(d.getByLabelText('Total'), v.total);
  if (v.direct) await user.click(d.getByRole('radio', { name: 'File directly' }));
}
const addInvoice = async (user: User) => user.click(screen.getByRole('button', { name: 'Add invoice' }));
const save = (user: User) => user.click(dialog().getByRole('button', { name: 'Save invoice' }));

describe('Add invoice: the vendor question', () => {
  it('sends the first request with no answer, then files under the suggested vendor', async () => {
    const { sent, user } = await openBillsPage();
    await addInvoice(user);
    await fillInvoice(user, { vendor: 'Permoibl', number: 'INV-900', date: '2026-12-30', total: '10.00' });
    await save(user);
    expect(await screen.findByRole('heading', { name: 'Which vendor?' })).toBeInTheDocument();
    expect(dialog().getByText('I don\'t know a vendor called "Permoibl".')).toBeInTheDocument();
    expect(dialog().getByText('Did you mean Permobil? Or create it as a new vendor?')).toBeInTheDocument();
    expect(sent.cabinet.uploads).toHaveLength(1);
    expect(sent.cabinet.uploads[0]!.meta).not.toHaveProperty('confirmNewVendor');
    await user.click(dialog().getByRole('button', { name: 'Use Permobil' }));
    await gone();
    expect(sent.cabinet.uploads).toHaveLength(2);
    expect(sent.cabinet.uploads[1]!.meta).toMatchObject({ vendorName: 'Permobil', invoiceNumber: 'INV-900' });
    expect(sent.cabinet.uploads[1]!.meta).not.toHaveProperty('confirmNewVendor');
    expect(await screen.findByRole('region', { name: 'Permobil' })).toHaveTextContent('INV-900');
  });

  it('creates a new vendor only after Create new vendor', async () => {
    const { sent, user } = await openBillsPage();
    await addInvoice(user);
    await fillInvoice(user, { vendor: 'Zeta Parts', number: 'Z-1', date: '2026-12-30', total: '10.00' });
    await save(user);
    await screen.findByRole('heading', { name: 'Which vendor?' });
    expect(dialog().getByText('Create it as a new vendor?')).toBeInTheDocument();
    expect(sent.cabinet.uploads).toHaveLength(1);
    await user.click(dialog().getByRole('button', { name: 'Create new vendor' }));
    await gone();
    expect(sent.cabinet.uploads[1]!.meta).toMatchObject({ vendorName: 'Zeta Parts', confirmNewVendor: true });
    expect(await screen.findByRole('region', { name: 'Zeta Parts' })).toBeInTheDocument();
  });

  it('Go back returns to the form, with everything typed, and sends nothing more', async () => {
    const { sent, user } = await openBillsPage();
    await addInvoice(user);
    await fillInvoice(user, { vendor: 'Zeta Parts', number: 'Z-1', date: '2026-12-30', total: '10.00' });
    await save(user);
    await screen.findByRole('heading', { name: 'Which vendor?' });
    await user.click(dialog().getByRole('button', { name: 'Go back' }));
    expect(await screen.findByLabelText('Vendor')).toHaveValue('Zeta Parts');
    expect(screen.getByLabelText('Invoice number')).toHaveValue('Z-1');
    expect(sent.cabinet.uploads).toHaveLength(1);
  });

  it('keeps the duplicate wording of Plan 1 and carries earlier answers into it', async () => {
    const { sent, user } = await openBillsPage();
    await addInvoice(user);
    await fillInvoice(user, { vendor: 'Permoibl', number: 'inv-100', date: '2026-12-30', total: '10.00' });
    await save(user);
    await user.click(await dialog().findByRole('button', { name: 'Use Permobil' }));
    expect(await screen.findByText('This vendor already has invoice # inv-100. File it anyway?')).toBeInTheDocument();
    await user.click(dialog().getByRole('button', { name: 'File it anyway' }));
    await gone();
    expect(sent.cabinet.uploads.map((u) => u.meta)).toMatchObject([
      { vendorName: 'Permoibl' },
      { vendorName: 'Permobil' },
      { vendorName: 'Permobil', confirmDuplicate: true },
    ]);
    expect(sent.cabinet.uploads[1]!.meta).not.toHaveProperty('confirmDuplicate');
  });
});

describe('Add invoice: filing directly', () => {
  it('asks to create the vendor folder, then files with confirmCreateFolder only', async () => {
    const { sent, user, folders } = await openBillsPage();
    await addInvoice(user);
    await fillInvoice(user, { vendor: 'Medline', number: 'M-1', date: '2026-11-02', total: '0.00', direct: true });
    await save(user);
    expect(await screen.findByRole('heading', { name: 'No folder yet' })).toBeInTheDocument();
    expect(dialog().getByText('Medline has no folder in 2026 yet.')).toBeInTheDocument();
    expect(folders.some((f) => f.title === 'Medline')).toBe(false);
    expect(sent.cabinet.uploads[0]!.meta).not.toHaveProperty('confirmCreateFolder');
    await user.click(dialog().getByRole('button', { name: 'Create the folder' }));
    await gone();
    expect(sent.cabinet.uploads[1]!.meta).toMatchObject({ confirmCreateFolder: true, destination: 'direct' });
    expect(folders.find((f) => f.title === 'Medline')?.items).toHaveLength(1);
  });

  it('offers the matching hand-made folder first and files with useFolderId', async () => {
    const handMade: FakeFolder = { id: 'hand-medline', year: 2026, title: 'Medline' };
    const other: FakeFolder = { id: 'hand-acme', year: 2026, title: 'Acme' };
    const { sent, user } = await openBillsPage([permobil2026(), other, handMade]);
    await addInvoice(user);
    await fillInvoice(user, { vendor: 'Medline', number: 'M-1', date: '2026-11-02', total: '0.00', direct: true });
    await save(user);
    await user.click(await dialog().findByRole('button', { name: 'Use an existing folder' }));
    await screen.findByText('Matches the vendor\'s name');
    expect(dialog().getAllByRole('button').map((b) => b.textContent)).toEqual(['Medline', 'Acme', 'Back']);
    await user.click(dialog().getByRole('button', { name: 'Medline' }));
    await gone();
    expect(sent.cabinet.uploads[1]!.meta).toMatchObject({ useFolderId: 'hand-medline' });
    expect(sent.cabinet.uploads[1]!.meta).not.toHaveProperty('confirmCreateFolder');
  });

  it('asks to bring back an archived vendor folder', async () => {
    const { sent, user, folders } = await openBillsPage([permobil2026({ archived: true })]);
    await addInvoice(user);
    await fillInvoice(user, { vendor: 'Permobil', number: 'P-9', date: '2026-11-02', total: '0.00', direct: true });
    await save(user);
    expect(await screen.findByRole('heading', { name: 'Archived folder' })).toBeInTheDocument();
    expect(dialog().getByText('Permobil (2026)')).toBeInTheDocument();
    expect(folders[0]!.archived).toBe(true);
    await user.click(dialog().getByRole('button', { name: 'Bring it back' }));
    await gone();
    expect(sent.cabinet.uploads[1]!.meta).toMatchObject({ confirmUnarchive: true });
    expect(folders[0]!.archived).toBe(false);
  });

  it('asks "Are you sure" then "Why?" before filing away a dollar amount, and sends both answers together', async () => {
    const { sent, user } = await openBillsPage();
    await addInvoice(user);
    await fillInvoice(user, { vendor: 'Permobil', number: 'P-9', date: '2026-11-02', total: '25.00', direct: true });
    await save(user);
    expect(await screen.findByRole('heading', { name: 'File directly?' })).toBeInTheDocument();
    expect(dialog().getByText('Are you sure you want to file away an invoice with a dollar amount?')).toBeInTheDocument();
    await user.click(dialog().getByRole('button', { name: 'Yes, file it' }));
    await user.click(await dialog().findByRole('radio', { name: 'Other' }));
    await user.type(dialog().getByLabelText('Reason'), 'Vendor error');
    expect(sent.cabinet.uploads).toHaveLength(1);
    await user.click(dialog().getByRole('button', { name: 'File it' }));
    await gone();
    expect(sent.cabinet.uploads).toHaveLength(2);
    expect(sent.cabinet.uploads[0]!.meta).not.toHaveProperty('confirmFileWithAmount');
    expect(sent.cabinet.uploads[1]!.meta).toMatchObject({ confirmFileWithAmount: true, noPaymentReason: { code: 'other', text: 'Vendor error' } });
  });

  it('keeps the dollar-amount answers while the folder is asked next', async () => {
    const { sent, user } = await openBillsPage();
    await addInvoice(user);
    await fillInvoice(user, { vendor: 'Medline', number: 'M-2', date: '2026-11-02', total: '25.00', direct: true });
    await save(user);
    await user.click(await dialog().findByRole('button', { name: 'Yes, file it' }));
    await user.click(await dialog().findByRole('radio', { name: 'A refund was issued to our credit card' }));
    await user.click(dialog().getByRole('button', { name: 'File it' }));
    await screen.findByRole('heading', { name: 'No folder yet' });
    await user.click(dialog().getByRole('button', { name: 'Create the folder' }));
    await gone();
    expect(sent.cabinet.uploads.map((u) => Object.keys(u.meta).filter((k) => k.startsWith('confirm') || k === 'noPaymentReason'))).toEqual([
      [],
      ['confirmFileWithAmount', 'noPaymentReason'],
      ['confirmFileWithAmount', 'noPaymentReason', 'confirmCreateFolder'],
    ]);
  });
});

describe('Attach receipt: the folder question', () => {
  async function attach(user: User, folders: FakeFolder[]) {
    // A receipt paid in 2027 files into a 2027 folder, which Permobil does not have yet.
    await user.click(screen.getByRole('checkbox', { name: 'Select invoice INV-100 from Permobil' }));
    await user.click(screen.getByRole('button', { name: 'Attach receipt' }));
    await user.upload(dialog().getByLabelText('Receipt files'), pdf('wire.pdf'));
    fireEvent.change(dialog().getByLabelText('Payment date for wire.pdf'), { target: { value: '2027-01-14' } });
    await user.type(dialog().getByLabelText('Amount paid for wire.pdf'), '4,210.00');
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    return folders;
  }

  it('asks, then files with confirmCreateFolder, resending exactly the same bills and receipts', async () => {
    const { sent, user, folders } = await openBillsPage();
    await attach(user, folders);
    expect(await screen.findByRole('heading', { name: 'No folder yet' })).toBeInTheDocument();
    expect(dialog().getByText('Permobil has no folder in 2027 yet.')).toBeInTheDocument();
    expect(sent.bills.bundleRequests[0]!.body).not.toHaveProperty('confirmCreateFolder');
    // The list on screen changes meanwhile: the question is still about the first request's bills.
    await user.click(dialog().getByRole('button', { name: 'Create the folder' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const [first, second] = sent.bills.bundleRequests.map((r) => r.body);
    expect(second).toMatchObject({ invoiceIds: first!.invoiceIds, creditMemoIds: first!.creditMemoIds, receiptIds: first!.receiptIds, confirmCreateFolder: true });
    expect(sent.cabinet.uploads).toHaveLength(1);
    expect(await screen.findByText('Filed in the Permobil folder for 2027.')).toBeInTheDocument();
  });

  it('Cancel and go back sends nothing more and leaves the Attach receipt window as it was', async () => {
    const { sent, user, folders } = await openBillsPage();
    await attach(user, folders);
    await user.click(await dialog().findByRole('button', { name: 'Cancel and go back' }));
    expect(await screen.findByRole('heading', { name: 'Attach receipt' })).toBeInTheDocument();
    expect(sent.bills.bundleRequests).toHaveLength(1);
    expect(folders.some((f) => f.year === 2027)).toBe(false);
  });
});

describe('File directly on a bill', () => {
  const fileDirectly = (user: User, bill: string, vendor: string, type = 'invoice') =>
    user.click(screen.getByRole('button', { name: `File directly ${type} ${bill} from ${vendor}` }));

  it('asks about a dollar amount first, with no payment reason asked for until yes, and files with both answers', async () => {
    const { sent, user, folders } = await openBillsPage();
    await fileDirectly(user, 'INV-100', 'Permobil');
    // The first request carries no answer; the server asks.
    expect(await screen.findByRole('heading', { name: 'File directly?' })).toBeInTheDocument();
    expect(sent.bills.bundleRequests).toEqual([{ method: 'POST', path: expect.stringMatching(/file-directly$/), body: {} }]);
    await user.click(dialog().getByRole('button', { name: 'Yes, file it' }));
    await user.click(await dialog().findByRole('radio', { name: 'A refund was issued to our credit card' }));
    await user.click(dialog().getByRole('button', { name: 'File it' }));
    expect(await screen.findByText('Filed in the Permobil folder for 2026, marked No payment.')).toBeInTheDocument();
    expect(sent.bills.bundleRequests[1]!.body).toEqual({ confirmFileWithAmount: true, noPaymentReason: { code: 'card_refund' } });
    expect(folders[0]!.items).toHaveLength(1);
    expect(screen.queryByRole('checkbox', { name: 'Select invoice INV-100 from Permobil' })).not.toBeInTheDocument();
  });

  it('asks one plain question for a $0.00 invoice, and sends nothing until File directly', async () => {
    const { sent, user } = await openBillsPage([permobil2026(), { id: 'medline-2026', year: 2026, title: 'Medline', vendorId: 'vendor-medline' }]);
    await fileDirectly(user, 'INV-300', 'Medline');
    expect(await screen.findByRole('heading', { name: 'File directly?' })).toBeInTheDocument();
    expect(dialog().getByText('File invoice INV-300 from Medline directly, with no payment?')).toBeInTheDocument();
    expect(sent.bills.bundleRequests).toHaveLength(0);
    await user.click(dialog().getByRole('button', { name: 'File directly' }));
    expect(await screen.findByText('Filed in the Medline folder for 2026, marked No payment.')).toBeInTheDocument();
    expect(sent.bills.bundleRequests).toHaveLength(1);
    expect(sent.bills.bundleRequests[0]!.body).toEqual({});
  });

  it('Cancel on the plain question sends nothing', async () => {
    const { sent, user } = await openBillsPage();
    await fileDirectly(user, 'INV-300', 'Medline');
    await user.click(await dialog().findByRole('button', { name: 'Cancel' }));
    await gone();
    expect(sent.bills.bundleRequests).toHaveLength(0);
  });

  it('files a credit memo with the credit memo wording, then asks for the missing folder', async () => {
    const { sent, user, folders } = await openBillsPage();
    await fileDirectly(user, 'CM-1', 'Medline', 'credit memo');
    expect(await screen.findByText('Are you sure you want to file away a credit memo with a dollar amount?')).toBeInTheDocument();
    await user.click(dialog().getByRole('button', { name: 'Yes, file it' }));
    await user.click(await dialog().findByRole('radio', { name: 'A refund was issued to our credit card' }));
    await user.click(dialog().getByRole('button', { name: 'File it' }));
    await screen.findByRole('heading', { name: 'No folder yet' });
    await user.click(dialog().getByRole('button', { name: 'Create the folder' }));
    expect(await screen.findByText('Filed in the Medline folder for 2026, marked No payment.')).toBeInTheDocument();
    expect(sent.bills.bundleRequests.map((r) => Object.keys(r.body))).toEqual([
      [],
      ['confirmFileWithAmount', 'noPaymentReason'],
      ['confirmFileWithAmount', 'noPaymentReason', 'confirmCreateFolder'],
    ]);
    expect(folders.some((f) => f.title === 'Medline')).toBe(true);
  });

  it('names the folder the bill really went into, not the vendor', async () => {
    const { user } = await openBillsPage([permobil2026(), { id: 'hand-ml', year: 2026, title: 'Medline Supplies' }]);
    await fileDirectly(user, 'INV-300', 'Medline');
    await user.click(await dialog().findByRole('button', { name: 'File directly' }));
    await user.click(await dialog().findByRole('button', { name: 'Use an existing folder' }));
    await user.click(await dialog().findByRole('button', { name: 'Medline Supplies' }));
    expect(await screen.findByText('Filed in the Medline Supplies folder for 2026, marked No payment.')).toBeInTheDocument();
  });

  it('has no File directly button for a viewer', async () => {
    useFakeApi({ user: makeUser('viewer'), openBills: bills(), viewersSeeOpenBills: true });
    renderApp('/open-bills');
    await screen.findByText(/Showing \d+ of \d+ open bills/);
    expect(screen.queryByRole('button', { name: /File directly/ })).not.toBeInTheDocument();
  });
});

describe('Trash: Restore asks the same questions', () => {
  async function openTrash(asks: NonNullable<NonNullable<FakeOptions['admin']>['trash']>['restoreAsks']) {
    const item = trashItem({ id: 'a' });
    const sent = useFakeApi({ user: makeUser('filer'), openBills: 0, admin: { trash: { items: [item], restoreAsks: asks } } });
    const user = userEvent.setup();
    renderApp('/trash');
    await screen.findByRole('heading', { level: 1, name: 'Trash' });
    await user.click(await screen.findByRole('button', { name: /^Restore/ }));
    return { sent, user };
  }
  const missing = { code: 'FOLDER_NOT_FOUND', message: 'Permobil has no folder in 2026 yet.', details: { vendorId: 'v', vendorName: 'Permobil', year: 2026, handMadeCandidates: [] }, answeredBy: ['confirmCreateFolder', 'useFolderId'] };
  const archived = { code: 'FOLDER_ARCHIVED', message: 'That folder is archived. Bring it back?', details: { folderId: 'f', title: 'Permobil', year: 2026 }, answeredBy: ['confirmUnarchive'] };

  it('sends the first restore with no answer, then restores after Create the folder', async () => {
    const { sent, user } = await openTrash({ a: [missing] });
    expect(await screen.findByRole('heading', { name: 'No folder yet' })).toBeInTheDocument();
    expect(sent.admin.restoreBodies).toEqual([{}]);
    await user.click(dialog().getByRole('button', { name: 'Create the folder' }));
    await gone();
    expect(sent.admin.restoreBodies).toEqual([{}, { confirmCreateFolder: true }]);
    expect(sent.admin.restored).toEqual(['a']);
  });

  it('brings an archived folder back only on Bring it back, and Go back restores nothing', async () => {
    const { sent, user } = await openTrash({ a: [archived] });
    await screen.findByRole('heading', { name: 'Archived folder' });
    await user.click(dialog().getByRole('button', { name: 'Go back' }));
    await gone();
    expect(sent.admin.restored).toEqual([]);
    await user.click(screen.getByRole('button', { name: /^Restore/ }));
    await user.click(await dialog().findByRole('button', { name: 'Bring it back' }));
    await gone();
    expect(sent.admin.restoreBodies).toEqual([{}, {}, { confirmUnarchive: true }]);
    expect(sent.admin.restored).toEqual(['a']);
  });
});

describe('Drawer: + New folder', () => {
  it('offers to bring an archived folder back when the new name matches it', async () => {
    const sent = useFakeApi({ user: makeUser('filer'), openBills: 0, folders: [{ id: 'old', year: 2026, title: 'Medline', archived: true }] });
    const user = userEvent.setup();
    renderApp('/years/2026');
    await user.click(await screen.findByRole('button', { name: '+ New folder' }));
    await user.type(dialog().getByLabelText('Folder name'), 'medline');
    await user.click(dialog().getByRole('button', { name: 'Create folder' }));
    expect(await screen.findByRole('heading', { name: 'Archived folder' })).toBeInTheDocument();
    expect(dialog().getByText('Medline (2026)')).toBeInTheDocument();
    expect(sent.cabinet.created).toHaveLength(0);
    await user.click(dialog().getByRole('button', { name: 'Go back' }));
    // Back to the name box with what was typed.
    expect(await screen.findByLabelText('Folder name')).toHaveValue('medline');
    await user.click(dialog().getByRole('button', { name: 'Create folder' }));
    await user.click(await dialog().findByRole('button', { name: 'Bring it back' }));
    await gone();
    expect(sent.cabinet.created).toEqual([{ year: 2026, title: 'medline' }]);
  });
});

describe('Folder: Upload into an archived folder', () => {
  it('asks first and brings the folder back on yes', async () => {
    const folder: FakeFolder = { id: 'folder-w9', year: 2026, title: 'Old Co', archived: true };
    const sent = useFakeApi({ user: makeUser('filer'), openBills: 0, folders: [folder] });
    const user = userEvent.setup();
    renderApp('/folders/folder-w9');
    await user.click(await screen.findByRole('button', { name: 'Upload document' }));
    await user.upload(dialog().getByLabelText('Choose a file'), pdf('w9.pdf'));
    await user.type(dialog().getByLabelText('What is it?'), 'W-9');
    await user.click(dialog().getByRole('button', { name: 'Upload' }));
    expect(await screen.findByRole('heading', { name: 'Archived folder' })).toBeInTheDocument();
    expect(sent.cabinet.uploads[0]!.meta).toEqual({ kind: 'misc', folderId: 'folder-w9', label: 'W-9' });
    await user.click(dialog().getByRole('button', { name: 'Bring it back' }));
    await gone();
    expect(sent.cabinet.uploads[1]!.meta).toEqual({ kind: 'misc', folderId: 'folder-w9', label: 'W-9', confirmUnarchive: true });
    expect(folder.archived).toBe(false);
  });
});

describe('Bundle receipts: the folder question', () => {
  const FOLDER_ID = 'folder-permobil-2027';
  const BUNDLE_ID = 'bundle-1';
  const folder2027 = (): FakeFolder => ({
    id: FOLDER_ID,
    year: 2027,
    title: 'Permobil',
    vendorId: VENDOR,
    items: [
      bundleItem({
        id: BUNDLE_ID,
        vendorId: VENDOR,
        folderId: FOLDER_ID,
        year: 2027,
        receiptDate: '2027-01-14',
        receipts: [{ id: 'r-old', vendorId: VENDOR, originalName: 'wire.pdf', docDate: '2027-01-14', totalCents: 421000 }],
        invoices: [{ id: 'i-100', vendorId: VENDOR, invoiceNumber: 'INV-100', docDate: '2026-12-18', totalCents: 421000 }],
      }),
    ],
  });
  async function openBundleFolder() {
    const sent = useFakeApi({ user: makeUser('filer'), folders: [folder2027()], openBills: [{ vendorName: 'Permobil', invoiceNumber: 'INV-400', docDate: '2026-12-20', totalCents: 0 }] });
    const user = userEvent.setup();
    renderApp(`/folders/${FOLDER_ID}`);
    await screen.findByText('Receipt Jan 14, 2027');
    return { sent, user };
  }
  async function chooseReceipt(user: User, name: string, date: string) {
    await user.upload(dialog().getByLabelText(/^Receipt file/), pdf(name));
    fireEvent.change(dialog().getByLabelText(`Payment date for ${name}`), { target: { value: date } });
    await user.type(dialog().getByLabelText(`Amount paid for ${name}`), '0.00');
  }

  it('Replace receipt: a receipt dated in the year before asks for that year\'s folder, resending the same receipt', async () => {
    const { sent, user } = await openBundleFolder();
    await user.click(screen.getByRole('button', { name: /Permobil/ }));
    await user.click(screen.getByRole('button', { name: /Replace receipt/ }));
    await chooseReceipt(user, 'new.pdf', '2026-12-30');
    // The old receipt paid $4,210.00; a $0.00 one does not match, so the amount question comes first, then the folder.
    await user.click(dialog().getByRole('button', { name: 'Replace it' }));
    await user.click(await dialog().findByRole('button', { name: 'Attach anyway' }));
    expect(await screen.findByRole('heading', { name: 'No folder yet' })).toBeInTheDocument();
    expect(dialog().getByText('Permobil has no folder in 2026 yet.')).toBeInTheDocument();
    await user.click(dialog().getByRole('button', { name: 'Create the folder' }));
    await gone();
    const bodies = sent.bills.bundleRequests.map((r) => r.body);
    expect(bodies.map((b) => Object.keys(b).filter((k) => k !== 'newReceiptId'))).toEqual([
      [],
      ['confirmAmountMismatch'],
      ['confirmAmountMismatch', 'confirmCreateFolder'],
    ]);
    expect(new Set(bodies.map((b) => b.newReceiptId)).size).toBe(1);
    expect(sent.cabinet.uploads).toHaveLength(1);
  });

  it('Add another receipt: keeps the second-receipt step first, then asks for the folder with the same ids', async () => {
    const { sent, user } = await openBundleFolder();
    await user.click(screen.getByRole('button', { name: 'Add another receipt' }));
    await chooseReceipt(user, 'early.pdf', '2026-12-30');
    await user.click(dialog().getByRole('button', { name: 'Continue' }));
    await user.click(await dialog().findByRole('button', { name: 'Yes, include them' }));
    await user.click(await dialog().findByRole('checkbox', { name: 'Select invoice INV-400 from Permobil' }));
    await user.click(dialog().getByRole('button', { name: 'Add receipt' }));
    expect(await screen.findByRole('heading', { name: 'No folder yet' })).toBeInTheDocument();
    await user.click(dialog().getByRole('button', { name: 'Create the folder' }));
    await gone();
    const [ask, ...rest] = sent.bills.bundleRequests.map((r) => r.body);
    expect(ask).not.toHaveProperty('confirmCreateFolder');
    expect(rest).toHaveLength(2);
    expect(rest[0]).not.toHaveProperty('confirmCreateFolder');
    expect(rest[1]).toMatchObject({ invoiceIds: rest[0]!.invoiceIds, receiptId: rest[0]!.receiptId, confirmMultipleReceipts: true, confirmCreateFolder: true });
  });
});
