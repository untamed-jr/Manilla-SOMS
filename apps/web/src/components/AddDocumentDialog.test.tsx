import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SCAN_PARTS_OTHER_ONLY_MESSAGE } from '@manila/shared';
import { setTouchFirst } from '../touch.ts';
import { dialog, fillCreditMemo, fillInvoice, openAddDocument, pdf, photo, saveDocument, scanPages } from '../test/addDocument.ts';
import type { FakeBill } from '../test/bills.ts';
import type { FakeFolder } from '../test/cabinet.ts';
import { renderApp } from '../test/render.tsx';
import { makeUser, useFakeApi, type FakeOptions, type TestYear } from '../test/server.ts';

// The real scanner draws on a canvas and the real PDF maker needs real JPEGs; both are checked in the browser journeys.
vi.mock('../scan/scanner.ts', async () => {
  const { standInPage } = await import('../test/addDocument.ts');
  return {
    preparePhoto: async (file: File, choice?: { use?: 'page' | 'whole' }) => ({ ...standInPage(file), use: choice?.use ?? 'page' }),
  };
});
vi.mock('../scan/makePdf.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../scan/makePdf.ts')>()),
  makeScanPdf: async (pages: unknown[]) => new TextEncoder().encode(`%PDF-1.4 scan of ${pages.length} pages`),
}));
afterEach(() => setTouchFirst(null));

/**
 * The one Add document dialog (spec 5.1). The server decides every rule; these tests check what the screen asks,
 * what it sends first, and that it never sends an answer the person has not given.
 */

type User = ReturnType<typeof userEvent.setup>;

const bills = (): FakeBill[] => [
  { vendorName: 'Palmwood', invoiceNumber: 'INV-100', docDate: '2026-12-18', totalCents: 421000 },
  { vendorName: 'Marlowe', invoiceNumber: 'CM-1', docDate: '2026-12-21', totalCents: -5000, type: 'credit_memo' },
];
const folders = (): FakeFolder[] => [
  { id: 'palmwood-2027', year: 2027, title: 'Palmwood', vendorId: 'vendor-palmwood' },
  { id: 'marlowe-2027', year: 2027, title: 'Marlowe', vendorId: 'vendor-marlowe' },
  { id: 'f-w9', year: 2027, title: 'Folder 10' },
  { id: 'f-w2', year: 2027, title: 'Folder 2' },
  { id: 'old-2026', year: 2026, title: 'Old Co' },
];
const gone = () => waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

async function openOpenBills(extra: FakeOptions = {}) {
  const sent = useFakeApi({ user: makeUser('filer'), openBills: bills(), folders: folders(), ...extra });
  const user = userEvent.setup();
  renderApp('/open-bills');
  await screen.findByText(/Showing \d+ of \d+ open bills/);
  await openAddDocument(user);
  return { sent, user };
}
const choose = (user: User, type: string) => user.click(dialog().getByRole('radio', { name: type }));
const meta = (sent: ReturnType<typeof useFakeApi>, i = 0) => sent.cabinet.uploads[i]!.meta;

describe('Add document: Invoice', () => {
  it('adds an invoice to Open Bills with the details as typed, the total in cents and no answer on the first request', async () => {
    const { sent, user } = await openOpenBills();
    await fillInvoice(user, { vendor: 'Palmwood', number: 'INV-400', date: '2026-12-31', po: 'PO-4', total: '$4,210.50' });
    expect(dialog().getByRole('radio', { name: 'Open Bills' })).toBeChecked();
    await saveDocument(user);
    await gone();
    await screen.findByText('Showing 3 of 3 open bills');
    expect(sent.cabinet.uploads).toEqual([
      {
        name: 'invoice.pdf',
        meta: {
          kind: 'invoice',
          vendorName: 'Palmwood',
          invoiceNumber: 'INV-400',
          invoiceDate: '2026-12-31',
          poNumber: 'PO-4',
          totalCents: 421050,
          destination: 'open_bills',
        },
      },
    ]);
    expect(screen.getByText('Added to Open Bills.')).toBeInTheDocument();
  });

  it('shows no details until the person has chosen what they are adding, and saves nothing until then', async () => {
    const { user } = await openOpenBills();
    expect(dialog().getByRole('heading', { name: 'Add document' })).toBeInTheDocument();
    for (const name of ['Invoice', 'Receipt', 'Credit memo', 'Other document'])
      expect(dialog().getByRole('radio', { name })).not.toBeChecked();
    expect(dialog().queryByLabelText('Vendor')).not.toBeInTheDocument();
    await user.upload(dialog().getByLabelText('Choose a file'), pdf());
    expect(dialog().getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('offers every known vendor as a suggestion', async () => {
    const { user } = await openOpenBills();
    await choose(user, 'Invoice');
    const list = document.querySelector('datalist')!;
    expect(Array.from(list.querySelectorAll('option')).map((o) => o.getAttribute('value'))).toEqual(['Marlowe', 'Palmwood']);
    expect(dialog().getByLabelText('Vendor')).toHaveAttribute('list', list.id);
  });

  it('refuses to send an invoice without a total, a vendor, a number or a date', async () => {
    const { sent, user } = await openOpenBills();
    await fillInvoice(user, { vendor: 'Palmwood', number: 'INV-400', date: '2026-12-31', total: '' });
    await saveDocument(user);
    expect(await dialog().findByRole('alert')).toHaveTextContent('Enter the invoice total.');
    await user.type(dialog().getByLabelText('Total'), '10.00');
    await user.clear(dialog().getByLabelText('Vendor'));
    await saveDocument(user);
    expect(await dialog().findByRole('alert')).toHaveTextContent('Enter the vendor.');
    await user.type(dialog().getByLabelText('Vendor'), 'Palmwood');
    await user.clear(dialog().getByLabelText('Invoice number'));
    await saveDocument(user);
    expect(await dialog().findByRole('alert')).toHaveTextContent('Enter the invoice number.');
    await user.type(dialog().getByLabelText('Invoice number'), 'INV-400');
    fireEvent.change(dialog().getByLabelText('Invoice date'), { target: { value: '' } });
    await saveDocument(user);
    expect(await dialog().findByRole('alert')).toHaveTextContent('Enter the invoice date.');
    expect(sent.cabinet.uploads).toEqual([]);
  });

  it('pre-selects File directly only for a total of 0.00, and lets the person change it', async () => {
    const { sent, user } = await openOpenBills();
    await fillInvoice(user, { vendor: 'Palmwood', number: 'Z-1', date: '2026-11-02', total: '0.00' });
    const direct = dialog().getByRole('radio', { name: 'File directly' });
    const inOpen = dialog().getByRole('radio', { name: 'Open Bills' });
    expect(direct).toBeChecked();
    await user.click(inOpen);
    // Typing another zero amount does not take the choice back.
    await user.clear(dialog().getByLabelText('Total'));
    await user.type(dialog().getByLabelText('Total'), '0');
    expect(inOpen).toBeChecked();
    await saveDocument(user);
    await gone();
    expect(meta(sent)).toMatchObject({ totalCents: 0, destination: 'open_bills' });
  });

  it.each(['0.01', '10', '1,000.00'])('does not pre-select File directly for a total of %s', async (total) => {
    const { user } = await openOpenBills();
    await choose(user, 'Invoice');
    await user.type(dialog().getByLabelText('Total'), total);
    expect(dialog().getByRole('radio', { name: 'Open Bills' })).toBeChecked();
    expect(dialog().getByRole('radio', { name: 'File directly' })).not.toBeChecked();
  });

  it('pre-selects File directly for a total typed as just 0, also when the type is chosen after the total', async () => {
    const { user } = await openOpenBills();
    await choose(user, 'Invoice');
    await user.type(dialog().getByLabelText('Total'), '0');
    expect(dialog().getByRole('radio', { name: 'File directly' })).toBeChecked();
    // A credit memo has no such pre-selection: its amount is never 0.
    await choose(user, 'Credit memo');
    expect(dialog().getByRole('radio', { name: 'Open Bills' })).toBeChecked();
  });

  it('asks the vendor question for an unknown vendor, and the first request carries no answer', async () => {
    const { sent, user } = await openOpenBills();
    await fillInvoice(user, { vendor: 'Zeta Parts', number: 'Z-1', date: '2026-12-30' });
    await saveDocument(user);
    expect(await screen.findByRole('heading', { name: 'Which vendor?' })).toBeInTheDocument();
    expect(meta(sent)).not.toHaveProperty('confirmNewVendor');
    expect(sent.cabinet.uploads).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Create new vendor' }));
    await gone();
    expect(meta(sent, 1)).toMatchObject({ vendorName: 'Zeta Parts', confirmNewVendor: true });
  });

  it('Go back from a question sends nothing and keeps everything typed', async () => {
    const { sent, user } = await openOpenBills();
    await fillInvoice(user, { vendor: 'Zeta Parts', number: 'Z-1', date: '2026-12-30' });
    await saveDocument(user);
    await screen.findByRole('heading', { name: 'Which vendor?' });
    await user.click(screen.getByRole('button', { name: 'Go back' }));
    expect(await screen.findByLabelText('Vendor')).toHaveValue('Zeta Parts');
    expect(screen.getByLabelText('Invoice number')).toHaveValue('Z-1');
    expect(sent.cabinet.uploads).toHaveLength(1);
  });

  it('asks before filing a duplicate invoice and proceeds on confirm', async () => {
    const { sent, user } = await openOpenBills();
    await fillInvoice(user, { vendor: 'PALMWOOD ', number: 'inv-100', date: '2026-12-31' });
    await saveDocument(user);
    expect(await screen.findByText('This vendor already has invoice # inv-100. File it anyway?')).toBeInTheDocument();
    expect(meta(sent)).not.toHaveProperty('confirmDuplicate');
    await user.click(dialog().getByRole('button', { name: 'File it anyway' }));
    await gone();
    expect(meta(sent, 1)).toMatchObject({ confirmDuplicate: true, invoiceNumber: 'inv-100' });
  });
});

describe('Add document: Credit memo', () => {
  it.each([
    ['250', -25000],
    ['-250', -25000],
    ['$250.00', -25000],
    ['-$250.00', -25000],
  ])('stores a credit memo typed as %s as %i cents', async (typed, cents) => {
    const { sent, user } = await openOpenBills();
    await fillCreditMemo(user, { vendor: 'Marlowe', number: 'CM-9', date: '2026-12-30', po: 'PO-3', total: typed });
    await saveDocument(user);
    await gone();
    expect(sent.cabinet.uploads).toEqual([
      {
        name: 'credit-memo.pdf',
        meta: {
          kind: 'credit_memo',
          vendorName: 'Marlowe',
          creditMemoNumber: 'CM-9',
          creditMemoDate: '2026-12-30',
          poNumber: 'PO-3',
          totalCents: cents,
          destination: 'open_bills',
        },
      },
    ]);
  });

  it('refuses an amount of 0.00 or none before anything is sent', async () => {
    const { sent, user } = await openOpenBills();
    await fillCreditMemo(user, { vendor: 'Marlowe', number: 'CM-9', date: '2026-12-30', total: '0.00' });
    await saveDocument(user);
    expect(await dialog().findByRole('alert')).toHaveTextContent('A credit memo needs an amount above $0.00.');
    await user.clear(dialog().getByLabelText('Amount'));
    await saveDocument(user);
    expect(await dialog().findByRole('alert')).toHaveTextContent('Enter the credit memo amount.');
    expect(sent.cabinet.uploads).toEqual([]);
  });

  it('asks the duplicate question for a credit memo number the vendor already has', async () => {
    const { sent, user } = await openOpenBills();
    await fillCreditMemo(user, { vendor: 'Marlowe', number: 'cm-1', date: '2026-12-30', total: '50.00' });
    await saveDocument(user);
    expect(await screen.findByRole('heading', { name: 'Possible duplicate' })).toBeInTheDocument();
    expect(
      dialog().getByText('This vendor already has a credit memo with that number. Continue only if it is really a different credit memo.'),
    ).toBeInTheDocument();
    await user.click(dialog().getByRole('button', { name: 'File it anyway' }));
    await gone();
    expect(sent.cabinet.uploads.map((u) => u.meta)).toMatchObject([
      { creditMemoNumber: 'cm-1' },
      { creditMemoNumber: 'cm-1', confirmDuplicate: true },
    ]);
  });

  it('asks why before filing away a credit memo directly', async () => {
    const { sent, user } = await openOpenBills();
    await fillCreditMemo(user, { vendor: 'Marlowe', number: 'CM-9', date: '2027-01-30', total: '250' });
    await user.click(dialog().getByRole('radio', { name: 'File directly' }));
    await saveDocument(user);
    expect(await screen.findByRole('heading', { name: 'File directly?' })).toBeInTheDocument();
    expect(sent.cabinet.uploads).toHaveLength(1);
    await user.click(dialog().getByRole('button', { name: 'Yes, file it' }));
    await user.click(await dialog().findByRole('radio', { name: 'A refund was issued to our credit card' }));
    await user.click(dialog().getByRole('button', { name: 'File it' }));
    await gone();
    expect(meta(sent, 0)).not.toHaveProperty('confirmFileWithAmount');
    expect(meta(sent, 1)).toMatchObject({
      totalCents: -25000,
      destination: 'direct',
      confirmFileWithAmount: true,
      noPaymentReason: { code: 'card_refund' },
    });
  });
});

describe('Add document: Receipt', () => {
  it('adds a receipt and says it is waiting to be attached', async () => {
    const { sent, user } = await openOpenBills();
    await user.upload(dialog().getByLabelText('Choose a file'), pdf('wire.pdf'));
    await choose(user, 'Receipt');
    expect(dialog().queryByLabelText('Invoice number')).not.toBeInTheDocument();
    expect(dialog().queryByRole('radio', { name: 'File directly' })).not.toBeInTheDocument();
    await user.type(dialog().getByLabelText('Vendor'), 'Palmwood');
    fireEvent.change(dialog().getByLabelText('Payment date'), { target: { value: '2027-01-14' } });
    await user.type(dialog().getByLabelText('Amount'), '4,210.00');
    await saveDocument(user);
    await gone();
    expect(sent.cabinet.uploads).toEqual([
      { name: 'wire.pdf', meta: { kind: 'receipt', vendorName: 'Palmwood', paymentDate: '2027-01-14', totalCents: 421000 } },
    ]);
    expect(screen.getByText('The receipt was saved. It is listed under Receipts waiting to be attached.')).toBeInTheDocument();
  });

  it('refuses a receipt without its amount or date before anything is sent', async () => {
    const { sent, user } = await openOpenBills();
    await user.upload(dialog().getByLabelText('Choose a file'), pdf('wire.pdf'));
    await choose(user, 'Receipt');
    await user.type(dialog().getByLabelText('Vendor'), 'Palmwood');
    await saveDocument(user);
    expect(await dialog().findByRole('alert')).toHaveTextContent('Enter the payment date.');
    fireEvent.change(dialog().getByLabelText('Payment date'), { target: { value: '2027-01-14' } });
    await saveDocument(user);
    expect(await dialog().findByRole('alert')).toHaveTextContent('Enter the receipt amount.');
    expect(sent.cabinet.uploads).toEqual([]);
  });
});

describe('Add document: Other document', () => {
  async function pickOther(user: User) {
    await user.upload(dialog().getByLabelText('Choose a file'), pdf('w9.pdf'));
    await choose(user, 'Other document');
  }

  it('needs "What is it?" and a folder, sends both, and says where it went', async () => {
    const { sent, user } = await openOpenBills();
    await pickOther(user);
    const what = dialog().getByLabelText('What is it?');
    expect(what).toBeRequired();
    expect(what).toHaveAttribute('maxlength', '80');
    expect(Array.from(document.querySelectorAll('datalist option')).map((o) => o.getAttribute('value'))).toEqual(
      expect.arrayContaining(['W-9', 'Contract', 'Statement', 'Misc']),
    );
    expect(dialog().getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.type(what, '   ');
    await user.selectOptions(await dialog().findByLabelText('Which folder?'), 'Folder 2');
    expect(dialog().getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.type(what, ' W-9 ');
    await saveDocument(user);
    await gone();
    expect(sent.cabinet.uploads).toEqual([{ name: 'w9.pdf', meta: { kind: 'misc', folderId: 'f-w2', label: 'W-9' } }]);
    expect(screen.getByText('Added to the Folder 2 folder for 2027.')).toBeInTheDocument();
  });

  it('will not save until a folder is chosen', async () => {
    const { user } = await openOpenBills();
    await pickOther(user);
    await user.type(dialog().getByLabelText('What is it?'), 'W-9');
    expect(dialog().getByLabelText('Which folder?')).toHaveValue('');
    expect(dialog().getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it("lists the newest open year first and that year's folders in natural order", async () => {
    const years: TestYear[] = [
      { year: 2028, status: 'closed', folderCount: 0 },
      { year: 2027, status: 'open', folderCount: 4 },
      { year: 2026, status: 'open', folderCount: 1 },
    ];
    const { user } = await openOpenBills({ years });
    await pickOther(user);
    const yearBox = await dialog().findByLabelText('Year');
    expect(
      within(yearBox)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['2027', '2026']);
    expect(yearBox).toHaveValue('2027');
    const folderOptions = async () =>
      within(await dialog().findByLabelText('Which folder?'))
        .getAllByRole('option')
        .map((o) => o.textContent);
    await waitFor(async () => expect(await folderOptions()).toEqual(['Choose a folder', 'Folder 2', 'Folder 10', 'Marlowe', 'Palmwood']));
    await user.selectOptions(yearBox, '2026');
    await waitFor(async () => expect(await folderOptions()).toEqual(['Choose a folder', 'Old Co']));
  });

  it('says so when the year has no folders', async () => {
    const { user } = await openOpenBills({
      folders: [{ id: 'old-2026', year: 2026, title: 'Old Co' }],
      years: [
        { year: 2027, status: 'open', folderCount: 0 },
        { year: 2026, status: 'open', folderCount: 1 },
      ],
    });
    await pickOther(user);
    expect(await dialog().findByText('There are no folders in 2027 yet. Make one in the drawer first.')).toBeInTheDocument();
  });
});

describe('Add document: opened from a folder', () => {
  async function openFromFolder(extra: FakeOptions = {}) {
    const sent = useFakeApi({ user: makeUser('filer'), folders: folders(), openBills: 0, ...extra });
    const user = userEvent.setup();
    renderApp('/folders/f-w2');
    await screen.findByRole('heading', { name: 'Folder 2' });
    return { sent, user };
  }

  it('starts with Other document and that folder fixed, and the other types still work', async () => {
    const { sent, user } = await openFromFolder();
    await openAddDocument(user);
    expect(dialog().getByRole('radio', { name: 'Other document' })).toBeChecked();
    expect(dialog().getByText('Folder 2 (2027)')).toBeInTheDocument();
    expect(dialog().queryByLabelText('Which folder?')).not.toBeInTheDocument();
    await user.upload(dialog().getByLabelText('Choose a file'), pdf('lease.pdf'));
    await user.type(dialog().getByLabelText('What is it?'), 'Lease');
    await saveDocument(user);
    await gone();
    expect(sent.cabinet.uploads).toEqual([{ name: 'lease.pdf', meta: { kind: 'misc', folderId: 'f-w2', label: 'Lease' } }]);
    await openAddDocument(user);
    await choose(user, 'Receipt');
    expect(dialog().getByLabelText('Payment date')).toBeInTheDocument();
  });

  it('opens with the file when one is dropped on the page', async () => {
    const { sent, user } = await openFromFolder();
    fireEvent.drop(screen.getByRole('heading', { level: 1 }), { dataTransfer: { files: [pdf('dropped.pdf')] } });
    const box = within(await screen.findByRole('dialog', { name: 'Add document' }));
    expect(box.getByText('dropped.pdf')).toBeInTheDocument();
    expect(box.getByRole('radio', { name: 'Other document' })).toBeChecked();
    expect(sent.cabinet.uploads).toEqual([]);
    await user.type(box.getByLabelText('What is it?'), 'Dropped');
    await user.click(box.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent.cabinet.uploads).toHaveLength(1));
  });
});

describe('Add document: drag and drop', () => {
  it('takes a file dropped anywhere on the dialog, replacing the one chosen, and opens no second dialog', async () => {
    const { user } = await openOpenBills();
    await user.upload(dialog().getByLabelText('Choose a file'), pdf('first.pdf'));
    expect(dialog().getByText('first.pdf')).toBeInTheDocument();
    fireEvent.drop(dialog().getByRole('heading', { name: 'Add document' }), { dataTransfer: { files: [pdf('second.pdf')] } });
    expect(dialog().getByText('second.pdf')).toBeInTheDocument();
    expect(dialog().queryByText('first.pdf')).not.toBeInTheDocument();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
  });

  it('says which files can be stored, and leaves the decision about a wrong type to the server', async () => {
    const { sent, user } = await openOpenBills();
    expect(dialog().getByText(/Drop a file here, or choose one\. PDF, JPG, PNG and HEIC files can be stored\./)).toBeInTheDocument();
    expect(dialog().getByLabelText('Choose a file')).toHaveAttribute('accept', expect.stringMatching(/heic/i));
    // A drop is not filtered on the screen: it is sent, and the server's own message is shown.
    fireEvent.drop(dialog().getByText(/Drop a file here/), { dataTransfer: { files: [new File(['hello'], 'notes.docx')] } });
    expect(dialog().getByText('notes.docx')).toBeInTheDocument();
    await choose(user, 'Other document');
    await user.type(dialog().getByLabelText('What is it?'), 'Notes');
    await user.selectOptions(await dialog().findByLabelText('Which folder?'), 'Folder 2');
    await saveDocument(user);
    expect(await dialog().findByRole('alert')).toHaveTextContent('Only PDF, JPG, PNG and HEIC files can be stored.');
    expect(sent.cabinet.uploads).toHaveLength(1);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('ignores a drop that carries no file', async () => {
    const { user } = await openOpenBills();
    fireEvent.drop(dialog().getByRole('heading', { name: 'Add document' }), { dataTransfer: { files: [] } });
    expect(dialog().getByText(/Drop a file here/)).toBeInTheDocument();
    expect(dialog().queryByText(/\.pdf$/)).not.toBeInTheDocument();
    await user.upload(dialog().getByLabelText('Choose a file'), pdf('after.pdf'));
    expect(dialog().getByText('after.pdf')).toBeInTheDocument();
  });
});

describe('Add document: amounts tidy themselves when the person leaves the box', () => {
  it('invoice total: 4210.5 shows as 4,210.50 after tabbing away, and 421050 cents is what is sent', async () => {
    const { sent, user } = await openOpenBills();
    await fillInvoice(user, { vendor: 'Palmwood', number: 'INV-401', date: '2026-12-31', total: '' });
    await user.type(dialog().getByLabelText('Total'), '4210.5');
    expect(dialog().getByLabelText('Total')).toHaveValue('4210.5');
    await user.tab();
    expect(dialog().getByLabelText('Total')).toHaveValue('4,210.50');
    await saveDocument(user);
    await gone();
    expect(meta(sent)).toMatchObject({ kind: 'invoice', totalCents: 421050 });
  });

  it('invoice total typed as 0 shows 0.00 and still pre-selects File directly', async () => {
    const { user } = await openOpenBills();
    await fillInvoice(user, { vendor: 'Palmwood', number: 'INV-402', date: '2026-12-31', total: '0' });
    await user.tab();
    expect(dialog().getByLabelText('Total')).toHaveValue('0.00');
    expect(dialog().getByRole('radio', { name: 'File directly' })).toBeChecked();
  });

  it('an invalid total is left exactly as typed and the usual message appears', async () => {
    const { sent, user } = await openOpenBills();
    await fillInvoice(user, { vendor: 'Palmwood', number: 'INV-403', date: '2026-12-31', total: '1e3' });
    await user.tab();
    expect(dialog().getByLabelText('Total')).toHaveValue('1e3');
    await saveDocument(user);
    expect(await screen.findByText('Enter the amount in dollars, like 4,210.50.')).toBeInTheDocument();
    expect(sent.cabinet.uploads).toHaveLength(0);
  });

  it('credit memo amount: 250 shows as -250.00 after tabbing away, and -25000 cents is what is sent', async () => {
    const { sent, user } = await openOpenBills();
    await fillCreditMemo(user, { vendor: 'Marlowe', number: 'CM-8', date: '2026-12-30', total: '250' });
    expect(dialog().getByLabelText('Amount')).toHaveValue('250');
    await user.tab();
    expect(dialog().getByLabelText('Amount')).toHaveValue('-250.00');
    await saveDocument(user);
    await gone();
    expect(meta(sent)).toMatchObject({ kind: 'credit_memo', totalCents: -25000 });
  });

  it('credit memo amount typed -250 stays -250.00', async () => {
    const { user } = await openOpenBills();
    await fillCreditMemo(user, { vendor: 'Marlowe', number: 'CM-7', date: '2026-12-30', total: '-250' });
    await user.tab();
    expect(dialog().getByLabelText('Amount')).toHaveValue('-250.00');
  });

  it('receipt amount: .5 shows as 0.50 after tabbing away, and 50 cents is what is sent', async () => {
    const { sent, user } = await openOpenBills();
    await user.upload(dialog().getByLabelText('Choose a file'), pdf('wire.pdf'));
    await choose(user, 'Receipt');
    await user.type(dialog().getByLabelText('Vendor'), 'Palmwood');
    fireEvent.change(dialog().getByLabelText('Payment date'), { target: { value: '2027-01-14' } });
    await user.type(dialog().getByLabelText('Amount'), '.5');
    await user.tab();
    expect(dialog().getByLabelText('Amount')).toHaveValue('0.50');
    await saveDocument(user);
    await gone();
    expect(meta(sent)).toMatchObject({ kind: 'receipt', totalCents: 50 });
  });
});

describe('Add document: switching the type keeps the amount sensible', () => {
  it('credit memo 250 shown as -250.00, switched to Invoice, becomes 250.00 with no error; switching back leaves it alone', async () => {
    const { user } = await openOpenBills();
    await user.upload(dialog().getByLabelText('Choose a file'), pdf('x.pdf'));
    await choose(user, 'Credit memo');
    await user.type(dialog().getByLabelText('Amount'), '250');
    await user.tab();
    expect(dialog().getByLabelText('Amount')).toHaveValue('-250.00');
    await choose(user, 'Invoice');
    expect(dialog().getByLabelText('Total')).toHaveValue('250.00');
    await choose(user, 'Credit memo');
    expect(dialog().getByLabelText('Amount')).toHaveValue('250.00');
    await user.tab();
    await choose(user, 'Receipt');
    expect(dialog().getByLabelText('Amount')).toHaveValue('250.00');
  });

  it('a minus on a receipt amount is dropped too when leaving Credit memo', async () => {
    const { user } = await openOpenBills();
    await user.upload(dialog().getByLabelText('Choose a file'), pdf('x.pdf'));
    await choose(user, 'Credit memo');
    await user.type(dialog().getByLabelText('Amount'), '-5');
    await choose(user, 'Receipt');
    expect(dialog().getByLabelText('Amount')).toHaveValue('5.00');
  });
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const note = (text: string) => screen.findByText(text);

describe('Add document: upload keys', () => {
  it('sends a key made when the file was chosen, and the same one with each answer to a question', async () => {
    const { sent, user } = await openOpenBills();
    await fillInvoice(user, { vendor: 'Zeta Parts', number: 'Z-1', date: '2026-12-30' });
    await saveDocument(user);
    await user.click(await screen.findByRole('button', { name: 'Create new vendor' }));
    await gone();
    expect(sent.cabinet.origins).toHaveLength(2);
    expect(sent.cabinet.origins[0]!.uploadKey).toMatch(UUID);
    expect(sent.cabinet.origins[1]!.uploadKey).toBe(sent.cabinet.origins[0]!.uploadKey);
    expect(sent.cabinet.origins[0]!.source).toBeUndefined();
  });

  it('makes a new key when a different file is chosen', async () => {
    const { sent, user } = await openOpenBills({ dropUploadReplies: 1 });
    await fillInvoice(user, { vendor: 'Palmwood', number: 'INV-500', date: '2026-12-31', file: pdf('first.pdf') });
    await saveDocument(user);
    expect(await dialog().findByRole('alert')).toHaveTextContent('Manila could not reach the server. Check your connection and try again.');
    await user.upload(dialog().getByLabelText('Choose a file'), pdf('second.pdf'));
    await saveDocument(user);
    // The first one did reach the server, so a second INV-500 is a possible duplicate: a new file is a new upload.
    await user.click(await dialog().findByRole('button', { name: 'File it anyway' }));
    await gone();
    expect(sent.cabinet.origins[1]!.uploadKey).toMatch(UUID);
    expect(sent.cabinet.origins[1]!.uploadKey).not.toBe(sent.cabinet.origins[0]!.uploadKey);
    await screen.findByText('Showing 4 of 4 open bills'); // both were saved: the first reply was lost
  });

  it('sends the same file and key again after the connection drops, keeps what was typed, and says when it was already saved', async () => {
    const { sent, user } = await openOpenBills({ dropUploadReplies: 1 });
    await fillInvoice(user, { vendor: 'Palmwood', number: 'INV-500', date: '2026-12-31' });
    await saveDocument(user);
    expect(await dialog().findByRole('alert')).toHaveTextContent('Manila could not reach the server. Check your connection and try again.');
    expect(dialog().getByLabelText('Invoice number')).toHaveValue('INV-500');
    await saveDocument(user);
    await gone();
    expect(sent.cabinet.origins[1]!.uploadKey).toBe(sent.cabinet.origins[0]!.uploadKey);
    expect(sent.cabinet.uploads.map((u) => u.name)).toEqual(['invoice.pdf', 'invoice.pdf']);
    expect(await note('This was already saved before the connection dropped. Nothing was added twice.')).toBeInTheDocument();
    await screen.findByText('Showing 3 of 3 open bills'); // one bill, not two
  });
});

describe('Add document: Scan pages', () => {
  it('offers Scan with camera on a phone and leaves a computer as it was', async () => {
    setTouchFirst(true);
    const phone = await openOpenBills();
    expect(dialog().getByText('Choose a file, or scan paper with the camera.')).toBeInTheDocument();
    expect(dialog().getByRole('button', { name: 'Scan with camera' })).toBeInTheDocument();
    expect(dialog().getByLabelText('Choose a file')).toBeInTheDocument();
    await phone.user.click(dialog().getByRole('button', { name: 'Cancel' }));
    setTouchFirst(false);
    await openAddDocument(phone.user);
    expect(dialog().queryByRole('button', { name: 'Scan with camera' })).not.toBeInTheDocument();
    expect(dialog().getByText(/Drop a file here, or choose one/)).toBeInTheDocument();
  });

  it('opens Scan pages inside the same dialog, and Back returns to the details with the pages kept', async () => {
    setTouchFirst(true);
    const { user } = await openOpenBills();
    await user.click(dialog().getByRole('button', { name: 'Scan with camera' }));
    expect(await dialog().findByLabelText('Take a photo')).toBeInTheDocument();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(dialog().getByRole('heading', { name: 'Scan pages' })).toBeInTheDocument();
    await user.upload(dialog().getByLabelText('Add photos already taken'), photo());
    await dialog().findByText('Page 1 of 1');
    await user.click(dialog().getByRole('button', { name: 'Back' }));
    expect(dialog().getByRole('heading', { name: 'Add document' })).toBeInTheDocument();
    expect(dialog().queryByText(/^Scan, /)).not.toBeInTheDocument(); // not used yet
    await user.click(dialog().getByRole('button', { name: 'Scan with camera' }));
    expect(await dialog().findByText('Page 1 of 1')).toBeInTheDocument();
  });

  it('sends a scan with source scan and an upload key, and no confirm flag at first', async () => {
    setTouchFirst(true);
    const { sent, user } = await openOpenBills();
    await scanPages(user, 2);
    expect(dialog().getByText(/^Scan, 2 pages \(\d+(\.\d)? MB\)$/)).toBeInTheDocument();
    await fillInvoice(user, { vendor: 'Palmwood', number: 'INV-600', date: '2026-12-31', file: null });
    await saveDocument(user);
    await gone();
    expect(sent.cabinet.uploads).toHaveLength(1);
    expect(sent.cabinet.uploads[0]!.name).toMatch(/^Scan \d{4}-\d\d-\d\d \d\d\.\d\d\.pdf$/);
    expect(sent.cabinet.uploads[0]!.meta).toEqual({
      kind: 'invoice',
      vendorName: 'Palmwood',
      invoiceNumber: 'INV-600',
      invoiceDate: '2026-12-31',
      totalCents: 1000,
      destination: 'open_bills',
    });
    expect(sent.cabinet.origins[0]).toEqual({ uploadKey: expect.stringMatching(UUID), source: 'scan', scanPart: undefined });
  });

  it('resends the same scan and key with each answer to a question, and keeps the pages on Go back', async () => {
    setTouchFirst(true);
    const { sent, user } = await openOpenBills();
    await scanPages(user, 1);
    await fillInvoice(user, { vendor: 'Zeta Parts', number: 'Z-1', date: '2026-12-30', file: null });
    await saveDocument(user);
    await screen.findByRole('heading', { name: 'Which vendor?' });
    await user.click(screen.getByRole('button', { name: 'Go back' }));
    expect(await screen.findByLabelText('Vendor')).toHaveValue('Zeta Parts');
    await user.click(dialog().getByRole('button', { name: 'Change pages' }));
    expect(await dialog().findByText('Page 1 of 1')).toBeInTheDocument(); // the pages are still there
    await user.click(dialog().getByRole('button', { name: 'Back' }));
    await saveDocument(user);
    await user.click(await screen.findByRole('button', { name: 'Create new vendor' }));
    await gone();
    const [first, second, third] = sent.cabinet.origins;
    expect(second!.uploadKey).toBe(first!.uploadKey);
    expect(third!.uploadKey).toBe(first!.uploadKey);
    expect(new Set(sent.cabinet.uploads.map((u) => u.name)).size).toBe(1);
    expect(sent.cabinet.uploads[2]!.meta).toMatchObject({ confirmNewVendor: true });
    expect(third!.source).toBe('scan');
  });

  it('files a scanned credit memo directly after "Are you sure?" and "Why?"', async () => {
    setTouchFirst(true);
    const { sent, user } = await openOpenBills();
    await scanPages(user, 1);
    await fillCreditMemo(user, { vendor: 'Marlowe', number: 'CM-9', date: '2027-01-30', total: '250', file: null });
    await user.click(dialog().getByRole('radio', { name: 'File directly' }));
    await saveDocument(user);
    await screen.findByRole('heading', { name: 'File directly?' });
    await user.click(dialog().getByRole('button', { name: 'Yes, file it' }));
    await user.click(await dialog().findByRole('radio', { name: 'A refund was issued to our credit card' }));
    await user.click(dialog().getByRole('button', { name: 'File it' }));
    await gone();
    expect(sent.cabinet.uploads.length).toBeGreaterThanOrEqual(2);
    expect(new Set(sent.cabinet.origins.map((o) => o.uploadKey)).size).toBe(1);
    expect(sent.cabinet.origins.every((o) => o.source === 'scan')).toBe(true);
    expect(sent.cabinet.uploads.at(-1)!.meta).toMatchObject({
      kind: 'credit_memo',
      destination: 'direct',
      noPaymentReason: { code: 'card_refund' },
    });
  });

  it('makes new PDFs and a new key when the pages are used again', async () => {
    setTouchFirst(true);
    const { sent, user } = await openOpenBills({ dropUploadReplies: 1 });
    await scanPages(user, 1);
    await fillInvoice(user, { vendor: 'Palmwood', number: 'INV-700', date: '2026-12-31', file: null });
    await saveDocument(user);
    await dialog().findByRole('alert'); // the reply was lost
    await user.click(dialog().getByRole('button', { name: 'Change pages' }));
    await user.click(await dialog().findByRole('button', { name: 'Use these pages' }));
    await dialog().findByRole('button', { name: 'Change pages' });
    await saveDocument(user);
    await user.click(await dialog().findByRole('button', { name: 'File it anyway' })); // new pages are a new file: the number is a possible duplicate
    await gone();
    expect(sent.cabinet.origins[1]!.uploadKey).not.toBe(sent.cabinet.origins[0]!.uploadKey);
  });

  it('lets Choose a file replace a scan, and a new scan replace a chosen file', async () => {
    setTouchFirst(true);
    const { user } = await openOpenBills();
    await scanPages(user, 1);
    await user.upload(dialog().getByLabelText('Choose a file'), pdf('chosen.pdf'));
    expect(dialog().getByText('chosen.pdf')).toBeInTheDocument();
    expect(dialog().queryByRole('button', { name: 'Change pages' })).not.toBeInTheDocument();
    await user.click(dialog().getByRole('button', { name: 'Scan with camera' }));
    await dialog().findByLabelText('Add photos already taken');
    expect(dialog().queryByText('Page 1 of 1')).not.toBeInTheDocument(); // the old pages were dropped
    await user.click(dialog().getByRole('button', { name: 'Back' }));
    await scanPages(user, 1);
    expect(dialog().queryByText('chosen.pdf')).not.toBeInTheDocument();
  });

  describe('a scan in two parts', () => {
    it('is allowed only for an Other document: an invoice shows the sentence and cannot be saved', async () => {
      setTouchFirst(true);
      const { sent, user } = await openOpenBills();
      await scanPages(user, 51);
      expect(dialog().getByText(/^Scan in two parts: Part 1, 50 pages \(.+ MB\); Part 2, 1 page \(.+ MB\)$/)).toBeInTheDocument();
      await fillInvoice(user, { vendor: 'Palmwood', number: 'INV-800', date: '2026-12-31', file: null });
      expect(dialog().getByText(SCAN_PARTS_OTHER_ONLY_MESSAGE)).toBeInTheDocument();
      expect(dialog().getByRole('button', { name: 'Save' })).toBeDisabled();
      await choose(user, 'Other document');
      expect(dialog().queryByText(SCAN_PARTS_OTHER_ONLY_MESSAGE)).not.toBeInTheDocument();
      expect(sent.cabinet.uploads).toHaveLength(0);
    }, 30_000);

    it('allows 67 characters under "What is it?", names the parts, and saves both with their own keys', async () => {
      setTouchFirst(true);
      const { sent, user } = await openOpenBills();
      await scanPages(user, 51);
      await choose(user, 'Other document');
      const what = dialog().getByLabelText('What is it?');
      expect(what).toHaveAttribute('maxlength', '67');
      await user.type(what, 'Statement');
      expect(dialog().getByText('Saved as "Statement, part 1 of 2" and "Statement, part 2 of 2".')).toBeInTheDocument();
      await user.selectOptions(await dialog().findByLabelText('Which folder?'), 'Folder 2');
      await saveDocument(user);
      await gone();
      expect(sent.cabinet.uploads.map((u) => u.meta)).toEqual([
        { kind: 'misc', folderId: 'f-w2', label: 'Statement' },
        { kind: 'misc', folderId: 'f-w2', label: 'Statement' },
      ]);
      expect(sent.cabinet.origins.map((o) => [o.source, o.scanPart])).toEqual([
        ['scan', { index: 1, of: 2 }],
        ['scan', { index: 2, of: 2 }],
      ]);
      expect(sent.cabinet.origins[0]!.uploadKey).toMatch(UUID);
      expect(sent.cabinet.origins[1]!.uploadKey).toMatch(UUID);
      expect(sent.cabinet.origins[1]!.uploadKey).not.toBe(sent.cabinet.origins[0]!.uploadKey);
      expect(sent.cabinet.uploads.map((u) => u.name)).toEqual([
        expect.stringMatching(/, part 1 of 2\.pdf$/),
        expect.stringMatching(/, part 2 of 2\.pdf$/),
      ]);
      expect(await note('Saved as Part 1 and Part 2.')).toBeInTheDocument();
    }, 30_000);

    it('says Part 1 was saved when Part 2 cannot be sent, and the next Save sends only Part 2', async () => {
      setTouchFirst(true);
      const { sent, user } = await openOpenBills({ lostUploads: [2] });
      await scanPages(user, 51);
      await choose(user, 'Other document');
      await user.type(dialog().getByLabelText('What is it?'), 'Statement');
      await user.selectOptions(await dialog().findByLabelText('Which folder?'), 'Folder 2');
      await saveDocument(user);
      expect(await dialog().findByRole('alert')).toHaveTextContent(
        'Part 1 was saved. Part 2 was not saved: Manila could not reach the server. Check your connection and try again.',
      );
      expect(sent.cabinet.uploads).toHaveLength(1);
      await saveDocument(user);
      await gone();
      expect(sent.cabinet.origins.map((o) => o.scanPart?.index)).toEqual([1, 2]);
      expect(await note('Saved as Part 1 and Part 2.')).toBeInTheDocument();
    }, 30_000);
  });
});
