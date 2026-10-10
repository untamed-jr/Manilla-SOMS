import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { dialog, fillCreditMemo, fillInvoice, openAddDocument, pdf, saveDocument } from '../test/addDocument.ts';
import type { FakeBill } from '../test/bills.ts';
import type { FakeFolder } from '../test/cabinet.ts';
import { renderApp } from '../test/render.tsx';
import { makeUser, useFakeApi, type FakeOptions, type TestYear } from '../test/server.ts';

/**
 * The one Add document dialog (spec 5.1). The server decides every rule; these tests check what the screen asks,
 * what it sends first, and that it never sends an answer the person has not given.
 */

type User = ReturnType<typeof userEvent.setup>;

const bills = (): FakeBill[] => [
  { vendorName: 'Permobil', invoiceNumber: 'INV-100', docDate: '2026-12-18', totalCents: 421000 },
  { vendorName: 'Medline', invoiceNumber: 'CM-1', docDate: '2026-12-21', totalCents: -5000, type: 'credit_memo' },
];
const folders = (): FakeFolder[] => [
  { id: 'permobil-2027', year: 2027, title: 'Permobil', vendorId: 'vendor-permobil' },
  { id: 'medline-2027', year: 2027, title: 'Medline', vendorId: 'vendor-medline' },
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
    await fillInvoice(user, { vendor: 'Permobil', number: 'INV-400', date: '2026-12-31', po: 'PO-4', total: '$4,210.50' });
    expect(dialog().getByRole('radio', { name: 'Open Bills' })).toBeChecked();
    await saveDocument(user);
    await gone();
    await screen.findByText('Showing 3 of 3 open bills');
    expect(sent.cabinet.uploads).toEqual([
      {
        name: 'invoice.pdf',
        meta: { kind: 'invoice', vendorName: 'Permobil', invoiceNumber: 'INV-400', invoiceDate: '2026-12-31', poNumber: 'PO-4', totalCents: 421050, destination: 'open_bills' },
      },
    ]);
    expect(screen.getByText('Added to Open Bills.')).toBeInTheDocument();
  });

  it('shows no details until the person has chosen what they are adding, and saves nothing until then', async () => {
    const { user } = await openOpenBills();
    expect(dialog().getByRole('heading', { name: 'Add document' })).toBeInTheDocument();
    for (const name of ['Invoice', 'Receipt', 'Credit memo', 'Other document']) expect(dialog().getByRole('radio', { name })).not.toBeChecked();
    expect(dialog().queryByLabelText('Vendor')).not.toBeInTheDocument();
    await user.upload(dialog().getByLabelText('Choose a file'), pdf());
    expect(dialog().getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('offers every known vendor as a suggestion', async () => {
    const { user } = await openOpenBills();
    await choose(user, 'Invoice');
    const list = document.querySelector('datalist')!;
    expect(Array.from(list.querySelectorAll('option')).map((o) => o.getAttribute('value'))).toEqual(['Medline', 'Permobil']);
    expect(dialog().getByLabelText('Vendor')).toHaveAttribute('list', list.id);
  });

  it('refuses to send an invoice without a total, a vendor, a number or a date', async () => {
    const { sent, user } = await openOpenBills();
    await fillInvoice(user, { vendor: 'Permobil', number: 'INV-400', date: '2026-12-31', total: '' });
    await saveDocument(user);
    expect(await dialog().findByRole('alert')).toHaveTextContent('Enter the invoice total.');
    await user.type(dialog().getByLabelText('Total'), '10.00');
    await user.clear(dialog().getByLabelText('Vendor'));
    await saveDocument(user);
    expect(await dialog().findByRole('alert')).toHaveTextContent('Enter the vendor.');
    await user.type(dialog().getByLabelText('Vendor'), 'Permobil');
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
    await fillInvoice(user, { vendor: 'Permobil', number: 'Z-1', date: '2026-11-02', total: '0.00' });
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
    await fillInvoice(user, { vendor: 'PERMOBIL ', number: 'inv-100', date: '2026-12-31' });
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
    await fillCreditMemo(user, { vendor: 'Medline', number: 'CM-9', date: '2026-12-30', po: 'PO-3', total: typed });
    await saveDocument(user);
    await gone();
    expect(sent.cabinet.uploads).toEqual([
      {
        name: 'credit-memo.pdf',
        meta: { kind: 'credit_memo', vendorName: 'Medline', creditMemoNumber: 'CM-9', creditMemoDate: '2026-12-30', poNumber: 'PO-3', totalCents: cents, destination: 'open_bills' },
      },
    ]);
  });

  it('refuses an amount of 0.00 or none before anything is sent', async () => {
    const { sent, user } = await openOpenBills();
    await fillCreditMemo(user, { vendor: 'Medline', number: 'CM-9', date: '2026-12-30', total: '0.00' });
    await saveDocument(user);
    expect(await dialog().findByRole('alert')).toHaveTextContent('A credit memo needs an amount above $0.00.');
    await user.clear(dialog().getByLabelText('Amount'));
    await saveDocument(user);
    expect(await dialog().findByRole('alert')).toHaveTextContent('Enter the credit memo amount.');
    expect(sent.cabinet.uploads).toEqual([]);
  });

  it('asks the duplicate question for a credit memo number the vendor already has', async () => {
    const { sent, user } = await openOpenBills();
    await fillCreditMemo(user, { vendor: 'Medline', number: 'cm-1', date: '2026-12-30', total: '50.00' });
    await saveDocument(user);
    expect(await screen.findByRole('heading', { name: 'Possible duplicate' })).toBeInTheDocument();
    expect(dialog().getByText('This vendor already has a credit memo with that number. Continue only if it is really a different credit memo.')).toBeInTheDocument();
    await user.click(dialog().getByRole('button', { name: 'File it anyway' }));
    await gone();
    expect(sent.cabinet.uploads.map((u) => u.meta)).toMatchObject([{ creditMemoNumber: 'cm-1' }, { creditMemoNumber: 'cm-1', confirmDuplicate: true }]);
  });

  it('asks why before filing away a credit memo directly', async () => {
    const { sent, user } = await openOpenBills();
    await fillCreditMemo(user, { vendor: 'Medline', number: 'CM-9', date: '2027-01-30', total: '250' });
    await user.click(dialog().getByRole('radio', { name: 'File directly' }));
    await saveDocument(user);
    expect(await screen.findByRole('heading', { name: 'File directly?' })).toBeInTheDocument();
    expect(sent.cabinet.uploads).toHaveLength(1);
    await user.click(dialog().getByRole('button', { name: 'Yes, file it' }));
    await user.click(await dialog().findByRole('radio', { name: 'A refund was issued to our credit card' }));
    await user.click(dialog().getByRole('button', { name: 'File it' }));
    await gone();
    expect(meta(sent, 0)).not.toHaveProperty('confirmFileWithAmount');
    expect(meta(sent, 1)).toMatchObject({ totalCents: -25000, destination: 'direct', confirmFileWithAmount: true, noPaymentReason: { code: 'card_refund' } });
  });
});

describe('Add document: Receipt', () => {
  it('adds a receipt and says it is waiting to be attached', async () => {
    const { sent, user } = await openOpenBills();
    await user.upload(dialog().getByLabelText('Choose a file'), pdf('wire.pdf'));
    await choose(user, 'Receipt');
    expect(dialog().queryByLabelText('Invoice number')).not.toBeInTheDocument();
    expect(dialog().queryByRole('radio', { name: 'File directly' })).not.toBeInTheDocument();
    await user.type(dialog().getByLabelText('Vendor'), 'Permobil');
    fireEvent.change(dialog().getByLabelText('Payment date'), { target: { value: '2027-01-14' } });
    await user.type(dialog().getByLabelText('Amount'), '4,210.00');
    await saveDocument(user);
    await gone();
    expect(sent.cabinet.uploads).toEqual([{ name: 'wire.pdf', meta: { kind: 'receipt', vendorName: 'Permobil', paymentDate: '2027-01-14', totalCents: 421000 } }]);
    expect(screen.getByText('The receipt was saved. It is listed under Receipts waiting to be attached.')).toBeInTheDocument();
  });

  it('refuses a receipt without its amount or date before anything is sent', async () => {
    const { sent, user } = await openOpenBills();
    await user.upload(dialog().getByLabelText('Choose a file'), pdf('wire.pdf'));
    await choose(user, 'Receipt');
    await user.type(dialog().getByLabelText('Vendor'), 'Permobil');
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
    expect(Array.from(document.querySelectorAll('datalist option')).map((o) => o.getAttribute('value'))).toEqual(expect.arrayContaining(['W-9', 'Contract', 'Statement', 'Misc']));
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

  it('lists the newest open year first and that year\'s folders in natural order', async () => {
    const years: TestYear[] = [
      { year: 2028, status: 'closed', folderCount: 0 },
      { year: 2027, status: 'open', folderCount: 4 },
      { year: 2026, status: 'open', folderCount: 1 },
    ];
    const { user } = await openOpenBills({ years });
    await pickOther(user);
    const yearBox = await dialog().findByLabelText('Year');
    expect(within(yearBox).getAllByRole('option').map((o) => o.textContent)).toEqual(['2027', '2026']);
    expect(yearBox).toHaveValue('2027');
    const folderOptions = async () => within(await dialog().findByLabelText('Which folder?')).getAllByRole('option').map((o) => o.textContent);
    await waitFor(async () => expect(await folderOptions()).toEqual(['Choose a folder', 'Folder 2', 'Folder 10', 'Medline', 'Permobil']));
    await user.selectOptions(yearBox, '2026');
    await waitFor(async () => expect(await folderOptions()).toEqual(['Choose a folder', 'Old Co']));
  });

  it('says so when the year has no folders', async () => {
    const { user } = await openOpenBills({ folders: [{ id: 'old-2026', year: 2026, title: 'Old Co' }], years: [{ year: 2027, status: 'open', folderCount: 0 }, { year: 2026, status: 'open', folderCount: 1 }] });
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
    await fillInvoice(user, { vendor: 'Permobil', number: 'INV-401', date: '2026-12-31', total: '' });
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
    await fillInvoice(user, { vendor: 'Permobil', number: 'INV-402', date: '2026-12-31', total: '0' });
    await user.tab();
    expect(dialog().getByLabelText('Total')).toHaveValue('0.00');
    expect(dialog().getByRole('radio', { name: 'File directly' })).toBeChecked();
  });

  it('an invalid total is left exactly as typed and the usual message appears', async () => {
    const { sent, user } = await openOpenBills();
    await fillInvoice(user, { vendor: 'Permobil', number: 'INV-403', date: '2026-12-31', total: '1e3' });
    await user.tab();
    expect(dialog().getByLabelText('Total')).toHaveValue('1e3');
    await saveDocument(user);
    expect(await screen.findByText('Enter the amount in dollars, like 4,210.50.')).toBeInTheDocument();
    expect(sent.cabinet.uploads).toHaveLength(0);
  });

  it('credit memo amount: 250 shows as -250.00 after tabbing away, and -25000 cents is what is sent', async () => {
    const { sent, user } = await openOpenBills();
    await fillCreditMemo(user, { vendor: 'Medline', number: 'CM-8', date: '2026-12-30', total: '250' });
    expect(dialog().getByLabelText('Amount')).toHaveValue('250');
    await user.tab();
    expect(dialog().getByLabelText('Amount')).toHaveValue('-250.00');
    await saveDocument(user);
    await gone();
    expect(meta(sent)).toMatchObject({ kind: 'credit_memo', totalCents: -25000 });
  });

  it('credit memo amount typed -250 stays -250.00', async () => {
    const { user } = await openOpenBills();
    await fillCreditMemo(user, { vendor: 'Medline', number: 'CM-7', date: '2026-12-30', total: '-250' });
    await user.tab();
    expect(dialog().getByLabelText('Amount')).toHaveValue('-250.00');
  });

  it('receipt amount: .5 shows as 0.50 after tabbing away, and 50 cents is what is sent', async () => {
    const { sent, user } = await openOpenBills();
    await user.upload(dialog().getByLabelText('Choose a file'), pdf('wire.pdf'));
    await choose(user, 'Receipt');
    await user.type(dialog().getByLabelText('Vendor'), 'Permobil');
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
