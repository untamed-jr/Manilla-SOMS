import { focusManager } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { api } from '../api.ts';
import { renderApp } from '../test/render.tsx';
import { errorBody, makeUser, server, useFakeApi, type FakeOptions } from '../test/server.ts';
import { fillInvoice } from '../test/addDocument.ts';
import type { FakeBill } from '../test/bills.ts';
import type { FakeFolder } from '../test/cabinet.ts';

const bills = (): FakeBill[] => [
  { vendorName: 'Palmwood', invoiceNumber: 'INV-100', docDate: '2026-12-18', poNumber: 'PO-1', totalCents: 421000 },
  { vendorName: 'Palmwood', invoiceNumber: 'INV-200', docDate: '2026-12-29', poNumber: 'PO-2', totalCents: 100050 },
  { vendorName: 'Ironbark', invoiceNumber: 'INV-300', docDate: '2026-12-20', poNumber: 'PO-9', totalCents: 25000 },
];

const pdf = (name = 'receipt.pdf') => new File(['%PDF-1.4 test'], name, { type: 'application/pdf' });

/** Both vendors have their folders for both years, so filing asks no folder question; those are tested in Questions.test.tsx. */
const folders = (): FakeFolder[] =>
  [2026, 2027].flatMap((year) => [
    { id: `palmwood-${year}`, year, title: 'Palmwood', vendorId: 'vendor-palmwood' },
    { id: `ironbark-${year}`, year, title: 'Ironbark', vendorId: 'vendor-ironbark' },
  ]);

async function openPage(role: 'admin' | 'filer' | 'viewer' = 'filer', extra: FakeOptions = {}) {
  const sent = useFakeApi({ user: makeUser(role), openBills: bills(), folders: folders(), ...extra });
  const user = userEvent.setup();
  renderApp('/open-bills');
  await screen.findByRole('heading', { level: 1, name: 'Open Bills' });
  await screen.findByText(/Showing \d+ of \d+ open bills/);
  return { sent, user };
}

const tick = (user: ReturnType<typeof userEvent.setup>, invoice: string, vendor: string) =>
  user.click(screen.getByRole('checkbox', { name: `Select invoice ${invoice} from ${vendor}` }));
const dialog = () => within(screen.getByRole('dialog'));
const dateInput = (box: HTMLElement, value: string) => fireEvent.change(box, { target: { value } });

/** Fills the Attach receipt dialog with one receipt. The amount is required; $4,210.00 pays INV-100 exactly. */
async function fillReceipt(user: ReturnType<typeof userEvent.setup>, name = 'receipt.pdf', date = '2027-01-14', amount = '4,210.00') {
  const d = dialog();
  await user.upload(d.getByLabelText('Receipt files'), pdf(name));
  dateInput(d.getByLabelText(`Payment date for ${name}`), date);
  if (amount) await user.type(d.getByLabelText(`Amount paid for ${name}`), amount);
}

const billsShown = () => screen.queryAllByRole('checkbox').map((c) => c.getAttribute('aria-label'));

describe('Open Bills page', () => {
  it('groups bills by vendor, in the server order, with the invoice, date, PO and total', async () => {
    await openPage();
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(['Ironbark', 'Palmwood']);
    const palmwood = within(screen.getByRole('region', { name: 'Palmwood' }));
    const rows = palmwood.getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('INV-100');
    expect(rows[0]).toHaveTextContent('Dec 18, 2026');
    expect(rows[0]).toHaveTextContent('PO-1');
    expect(rows[0]).toHaveTextContent('$4,210.00');
    expect(within(rows[0]!).getByText('INV-100')).toHaveClass('mono');
    expect(screen.getByText('Showing 3 of 3 open bills')).toBeInTheDocument();
    const original = within(rows[0]!).getByRole('link', { name: /Open original/ });
    expect(original).toHaveAttribute('target', '_blank');
    expect(original).toHaveAttribute('rel', expect.stringContaining('noopener'));
    expect(original.getAttribute('href')).toMatch(/^\/api\/documents\/.+\/file$/);
  });

  it('shows "Amount unavailable" for an amount the server should never send', async () => {
    await openPage('filer', { openBills: [{ vendorName: 'Palmwood', invoiceNumber: 'INV-1', totalCents: 1.5 }] });
    expect(screen.getByText('Amount unavailable')).toBeInTheDocument();
  });

  it('filters by the search box and by a vendor button, and shows the counts', async () => {
    const { sent, user } = await openPage();
    expect(screen.getByRole('button', { name: 'Palmwood 2' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ironbark 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'All vendors' })).toHaveAttribute('aria-pressed', 'true');

    await user.type(screen.getByRole('searchbox', { name: 'Find an open bill' }), 'inv-2');
    await screen.findByText('Showing 1 of 3 open bills');
    expect(billsShown()).toEqual(['Select invoice INV-200 from Palmwood']);
    expect(sent.bills.listRequests.at(-1)).toBe('?q=inv-2');
    // The vendor counts come from every open bill, not from the search.
    expect(screen.getByRole('button', { name: 'Ironbark 1' })).toBeInTheDocument();

    await user.clear(screen.getByRole('searchbox', { name: 'Find an open bill' }));
    await screen.findByText('Showing 3 of 3 open bills');
    await user.click(screen.getByRole('button', { name: 'Ironbark 1' }));
    await screen.findByText('Showing 1 of 3 open bills');
    expect(screen.getByRole('button', { name: 'Ironbark 1' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'All vendors' })).toHaveAttribute('aria-pressed', 'false');
    expect(billsShown()).toEqual(['Select invoice INV-300 from Ironbark']);
    expect(sent.bills.listRequests.at(-1)).toBe('?vendorId=vendor-ironbark');

    await user.click(screen.getByRole('button', { name: 'All vendors' }));
    await screen.findByText('Showing 3 of 3 open bills');
  });

  it('finds a bill by its amount', async () => {
    const { user } = await openPage();
    await user.type(screen.getByRole('searchbox', { name: 'Find an open bill' }), '$4,210');
    await screen.findByText('Showing 1 of 3 open bills');
    expect(billsShown()).toEqual(['Select invoice INV-100 from Palmwood']);
  });

  it('says so when nothing matches, and when there are no open bills at all', async () => {
    const { user } = await openPage();
    await user.type(screen.getByRole('searchbox', { name: 'Find an open bill' }), 'zzz');
    expect(await screen.findByText('No open bills match. Try fewer letters, or choose All vendors.')).toBeInTheDocument();
  });

  it('shows an empty cabinet plainly', async () => {
    useFakeApi({ user: makeUser('filer'), openBills: [] });
    renderApp('/open-bills');
    expect(await screen.findByText('There are no open bills. Use Add document to add one.')).toBeInTheDocument();
  });

  it('keeps Attach receipt disabled until the ticked bills share one vendor', async () => {
    const { user } = await openPage();
    const attach = screen.getByRole('button', { name: 'Attach receipt' });
    expect(attach).toBeDisabled();
    expect(screen.getByText('Tick the bills a receipt paid, then choose Attach receipt.')).toBeInTheDocument();

    await tick(user, 'INV-100', 'Palmwood');
    expect(attach).toBeEnabled();
    await tick(user, 'INV-200', 'Palmwood');
    expect(attach).toBeEnabled();
    expect(screen.getByText('2 bills ticked')).toBeInTheDocument();

    await tick(user, 'INV-300', 'Ironbark');
    expect(attach).toBeDisabled();
    expect(screen.getByText('Tick bills from one vendor to attach a receipt.')).toBeInTheDocument();

    await tick(user, 'INV-300', 'Ironbark');
    expect(attach).toBeEnabled();
  });

  it('lets the tick boxes be reached and ticked from the keyboard', async () => {
    const { user } = await openPage();
    const box = screen.getByRole('checkbox', { name: 'Select invoice INV-300 from Ironbark' });
    box.focus();
    await user.keyboard(' ');
    expect(box).toBeChecked();
  });

  it('drops a tick that a search has hidden, so only visible bills are attached', async () => {
    const { user } = await openPage();
    await tick(user, 'INV-300', 'Ironbark');
    await tick(user, 'INV-100', 'Palmwood');
    expect(screen.getByRole('button', { name: 'Attach receipt' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Palmwood 2' }));
    await screen.findByText('Showing 2 of 3 open bills');
    expect(screen.getByRole('button', { name: 'Attach receipt' })).toBeEnabled();
    expect(screen.getByText('1 bill ticked')).toBeInTheDocument();
  });

  it('creates a bundle and removes its bills from the list', async () => {
    const { sent, user } = await openPage();
    await tick(user, 'INV-100', 'Palmwood');
    await tick(user, 'INV-200', 'Palmwood');
    await user.click(screen.getByRole('button', { name: 'Attach receipt' }));
    await fillReceipt(user, 'receipt.pdf', '2027-01-14', '5,210.50');
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));

    expect(await screen.findByText('Filed in the Palmwood folder for 2027.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await screen.findByText('Showing 1 of 1 open bills');
    expect(billsShown()).toEqual(['Select invoice INV-300 from Ironbark']);
    expect(screen.queryByRole('button', { name: /^Palmwood/ })).not.toBeInTheDocument();

    expect(sent.cabinet.uploads).toHaveLength(1);
    expect(sent.cabinet.uploads[0]!.meta).toEqual({
      kind: 'receipt',
      vendorName: 'Palmwood',
      paymentDate: '2027-01-14',
      totalCents: 521050,
    });
    expect(sent.bills.bundleRequests).toHaveLength(1);
    const body = sent.bills.bundleRequests[0]!.body;
    expect(body.invoiceIds).toHaveLength(2);
    expect(body.receiptIds).toHaveLength(1);
    expect(body).not.toHaveProperty('confirmMultipleReceipts');
    expect(body).not.toHaveProperty('confirmAmountMismatch');
    expect(body.creditMemoIds).toEqual([]);
  });

  it('reads the year from the server answer, not from the receipt date', async () => {
    const { user } = await openPage();
    await tick(user, 'INV-300', 'Ironbark');
    await user.click(screen.getByRole('button', { name: 'Attach receipt' }));
    await fillReceipt(user, 'receipt.pdf', '2026-12-31', '250.00');
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    expect(await screen.findByText('Filed in the Ironbark folder for 2026.')).toBeInTheDocument();
  });

  it('asks for the amount paid before it uploads anything, and no longer calls it optional', async () => {
    const { sent, user } = await openPage();
    await tick(user, 'INV-300', 'Ironbark');
    await user.click(screen.getByRole('button', { name: 'Attach receipt' }));
    await fillReceipt(user, 'receipt.pdf', '2027-01-14', '');
    expect(dialog().queryByText(/optional/)).not.toBeInTheDocument();
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    expect(await dialog().findByRole('alert')).toHaveTextContent('Enter the amount paid for receipt.pdf.');
    expect(sent.cabinet.uploads).toHaveLength(0);
  });

  it('asks for the payment date before it uploads anything', async () => {
    const { sent, user } = await openPage();
    await tick(user, 'INV-300', 'Ironbark');
    await user.click(screen.getByRole('button', { name: 'Attach receipt' }));
    await user.upload(dialog().getByLabelText('Receipt files'), pdf());
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    expect(await dialog().findByRole('alert')).toHaveTextContent('Enter the payment date for receipt.pdf.');
    expect(sent.cabinet.uploads).toHaveLength(0);
  });

  it('asks before bundling two receipts, using the server wording, and proceeds on confirm without uploading again', async () => {
    const { sent, user } = await openPage();
    await tick(user, 'INV-100', 'Palmwood');
    await user.click(screen.getByRole('button', { name: 'Attach receipt' }));
    await fillReceipt(user, 'first.pdf', '2027-01-14', '4,000.00');
    await fillReceipt(user, 'second.pdf', '2027-01-20', '210.00');
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));

    expect(await screen.findByText("You've selected two receipts for this bundle. Did you mean to include both?")).toBeInTheDocument();
    expect(sent.cabinet.uploads.map((u) => u.name)).toEqual(['first.pdf', 'second.pdf']);
    expect(sent.bills.bundleRequests).toHaveLength(1);

    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Yes, include them' }));
    expect(await screen.findByText('Filed in the Palmwood folder for 2027.')).toBeInTheDocument();
    expect(sent.cabinet.uploads).toHaveLength(2);
    expect(sent.bills.bundleRequests).toHaveLength(2);
    expect(sent.bills.bundleRequests[1]!.body).toMatchObject({ confirmMultipleReceipts: true });
    expect(sent.bills.bundleRequests[1]!.body.receiptIds).toEqual(sent.bills.bundleRequests[0]!.body.receiptIds);
  });

  it('goes back to the receipts when the person cancels the two-receipt question', async () => {
    const { sent, user } = await openPage();
    await tick(user, 'INV-100', 'Palmwood');
    await user.click(screen.getByRole('button', { name: 'Attach receipt' }));
    await fillReceipt(user, 'first.pdf', '2027-01-14', '4,000.00');
    await fillReceipt(user, 'second.pdf', '2027-01-20', '210.00');
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    await screen.findByText("You've selected two receipts for this bundle. Did you mean to include both?");
    await user.click(dialog().getByRole('button', { name: 'Cancel' }));
    // Back on the receipts, still saved, ready to change.
    expect(await screen.findByLabelText('Receipt files')).toBeInTheDocument();
    expect(dialog().getAllByText('Saved')).toHaveLength(2);
    // Saved receipts cannot be dropped from the list; the person can ask again.
    expect(dialog().getByRole('button', { name: 'Remove second.pdf' })).toBeDisabled();
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    await user.click(await dialog().findByRole('button', { name: 'Yes, include them' }));
    expect(await screen.findByText('Filed in the Palmwood folder for 2027.')).toBeInTheDocument();
    expect(sent.cabinet.uploads).toHaveLength(2);
  });

  it('shows which bundle already has a receipt when the server says RECEIPT_IN_USE', async () => {
    const message = 'This receipt is already attached to the Palmwood bundle paid on 2027-01-03. A receipt can belong to only one bundle.';
    const { user } = await openPage();
    server.use(http.post('/api/bundles', () => errorBody('RECEIPT_IN_USE', message, 409, { bundleId: 'b1' })));
    await tick(user, 'INV-100', 'Palmwood');
    await user.click(screen.getByRole('button', { name: 'Attach receipt' }));
    await fillReceipt(user);
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    expect(await dialog().findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('shows the server message when the bills are from different vendors', async () => {
    const { user } = await openPage();
    server.use(
      http.post('/api/bundles', () =>
        errorBody('MIXED_VENDORS', 'All invoices and receipts in a bundle must be from the same vendor.', 409),
      ),
    );
    await tick(user, 'INV-100', 'Palmwood');
    await user.click(screen.getByRole('button', { name: 'Attach receipt' }));
    await fillReceipt(user);
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    expect(await dialog().findByRole('alert')).toHaveTextContent('All invoices and receipts in a bundle must be from the same vendor.');
  });

  it('keeps a saved receipt when bundling fails, says so, and does not upload it again on retry', async () => {
    const { sent, user } = await openPage();
    let refuse = true;
    server.use(
      http.post('/api/bundles', () => {
        if (!refuse) return undefined;
        refuse = false;
        return errorBody(
          'INVOICE_NOT_OPEN',
          'One of these bills is no longer in Open Bills. Someone may have just filed it. Refresh and try again.',
          409,
        );
      }),
    );
    await tick(user, 'INV-100', 'Palmwood');
    await user.click(screen.getByRole('button', { name: 'Attach receipt' }));
    await fillReceipt(user);
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));

    const alert = await dialog().findByRole('alert');
    expect(alert).toHaveTextContent('One of these bills is no longer in Open Bills.');
    expect(alert).toHaveTextContent('The receipt was saved but is not attached yet.');
    expect(dialog().getByText('Saved')).toBeInTheDocument();

    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    expect(await screen.findByText('Filed in the Palmwood folder for 2027.')).toBeInTheDocument();
    expect(sent.cabinet.uploads).toHaveLength(1);
  });

  it('tells the person when Attach receipt is closed after a receipt was saved', async () => {
    const { user } = await openPage();
    server.use(http.post('/api/bundles', () => errorBody('INVOICE_NOT_OPEN', 'One of these bills is no longer in Open Bills.', 409)));
    await tick(user, 'INV-100', 'Palmwood');
    await user.click(screen.getByRole('button', { name: 'Attach receipt' }));
    await fillReceipt(user);
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    await dialog().findByRole('alert');
    await user.click(dialog().getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByText('The receipt was saved but is not attached to a bill yet.')).toHaveAttribute('role', 'status');
    // Nothing is said when nothing was saved, and the line clears on the next action.
    await user.click(screen.getByRole('button', { name: 'Attach receipt' }));
    expect(screen.queryByText('The receipt was saved but is not attached to a bill yet.')).not.toBeInTheDocument();
    await user.click(dialog().getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('The receipt was saved but is not attached to a bill yet.')).not.toBeInTheDocument();
  });

  it('does not upload a receipt again when a later receipt in the same batch failed', async () => {
    const { sent, user } = await openPage();
    await tick(user, 'INV-100', 'Palmwood');
    await user.click(screen.getByRole('button', { name: 'Attach receipt' }));
    await fillReceipt(user, 'good.pdf', '2027-01-14');
    await fillReceipt(user, 'notes.txt', '2027-01-15');
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    expect(await dialog().findByRole('alert')).toHaveTextContent('Only PDF, JPG, PNG and HEIC files can be stored.');
    expect(dialog().getByRole('alert')).toHaveTextContent('1 of 2 receipts were saved and will not be uploaded again.');
    expect(dialog().getByText('Saved')).toBeInTheDocument();
    expect(sent.bills.bundleRequests).toHaveLength(0);

    await user.click(dialog().getByRole('button', { name: 'Remove notes.txt' }));
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    expect(await screen.findByText('Filed in the Palmwood folder for 2027.')).toBeInTheDocument();
    expect(sent.cabinet.uploads.map((u) => u.name)).toEqual(['good.pdf', 'notes.txt']);
  });

  it('shows the server message when a receipt is dated in a closed year, and keeps the dialog open', async () => {
    const { user } = await openPage('filer', { years: [{ year: 2027, status: 'closed', folderCount: 1 }] });
    await tick(user, 'INV-100', 'Palmwood');
    await user.click(screen.getByRole('button', { name: 'Attach receipt' }));
    await fillReceipt(user);
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    expect(await dialog().findByRole('alert')).toHaveTextContent('2027 is closed. An admin has to reopen it before it can be changed.');
  });

  it('moves a bill to the Trash after asking, and it leaves the list', async () => {
    const { sent, user } = await openPage();
    await user.click(screen.getByRole('button', { name: 'Move to Trash invoice INV-300 from Ironbark' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Move invoice INV-300 from Ironbark to the Trash?');
    await user.click(dialog().getByRole('button', { name: 'Move to Trash' }));
    await screen.findByText('Showing 2 of 2 open bills');
    expect(sent.cabinet.trashed).toHaveLength(1);
    expect(billsShown()).not.toContain('Select invoice INV-300 from Ironbark');
    expect(screen.queryByRole('button', { name: 'Ironbark 1' })).not.toBeInTheDocument();
  });
});

describe('Add document: an invoice on the Open Bills page', () => {
  const open = async (extra: FakeOptions = {}) => {
    const page = await openPage('filer', extra);
    await page.user.click(screen.getByRole('button', { name: 'Add document' }));
    return page;
  };

  it('files directly into the year of the invoice date, so it never shows in Open Bills', async () => {
    const { sent, user } = await open({
      folders: [...folders(), { id: 'palmwood-2025', year: 2025, title: 'Palmwood', vendorId: 'vendor-palmwood' }],
    });
    await fillInvoice(user, { vendor: 'Palmwood', number: 'CM-1', date: '2025-12-31', total: '0.00' });
    await user.click(dialog().getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(sent.cabinet.uploads[0]!.meta).toMatchObject({ invoiceDate: '2025-12-31', destination: 'direct' });
    expect(screen.getByText('Showing 3 of 3 open bills')).toBeInTheDocument();
  });

  it('goes back to the form, with everything typed, when the duplicate question is cancelled', async () => {
    const { sent, user } = await open();
    await fillInvoice(user, { vendor: 'Palmwood', number: 'INV-100', date: '2026-12-31' });
    await user.click(dialog().getByRole('button', { name: 'Save' }));
    await screen.findByText('This vendor already has invoice # INV-100. File it anyway?');
    await user.click(dialog().getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByLabelText('Invoice number')).toHaveValue('INV-100');
    expect(screen.getByLabelText('Vendor')).toHaveValue('Palmwood');
    expect(sent.cabinet.uploads).toHaveLength(1);
  });

  it('shows a refused file in the dialog and keeps it open', async () => {
    const { user } = await open();
    await fillInvoice(user, { vendor: 'Palmwood', number: 'INV-400', date: '2026-12-31', file: pdf('notes.txt') });
    await user.click(dialog().getByRole('button', { name: 'Save' }));
    expect(await dialog().findByRole('alert')).toHaveTextContent('Only PDF, JPG, PNG and HEIC files can be stored.');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('shows a closed year in the dialog when filing directly into it', async () => {
    const { user } = await open({ years: [{ year: 2025, status: 'closed', folderCount: 1 }] });
    await fillInvoice(user, { vendor: 'Palmwood', number: 'CM-9', date: '2025-06-01', total: '0' });
    await user.click(dialog().getByRole('button', { name: 'Save' }));
    expect(await dialog().findByRole('alert')).toHaveTextContent('2025 is closed. An admin has to reopen it before it can be changed.');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('shows a plain message for a total that is not an amount, and sends nothing', async () => {
    const { sent, user } = await open();
    await fillInvoice(user, { vendor: 'Palmwood', number: 'INV-400', date: '2026-12-31', total: '1.234' });
    await user.click(dialog().getByRole('button', { name: 'Save' }));
    expect(await dialog().findByRole('alert')).toHaveTextContent('Use at most two digits after the point');
    expect(sent.cabinet.uploads).toHaveLength(0);
  });

  it('asks for the invoice total, and no longer calls it optional', async () => {
    const { sent, user } = await open();
    expect(dialog().queryByText(/Total \(optional\)/)).not.toBeInTheDocument();
    await fillInvoice(user, { vendor: 'Palmwood', number: 'INV-400', date: '2026-12-31', total: '' });
    await user.click(dialog().getByRole('button', { name: 'Save' }));
    expect(await dialog().findByRole('alert')).toHaveTextContent('Enter the invoice total.');
    expect(sent.cabinet.uploads).toHaveLength(0);
  });

  it('asks for the missing details in plain words instead of sending the form', async () => {
    const { sent, user } = await open();
    await user.upload(dialog().getByLabelText('Choose a file'), pdf());
    await user.click(dialog().getByRole('radio', { name: 'Invoice' }));
    await user.click(dialog().getByRole('button', { name: 'Save' }));
    expect(await dialog().findByRole('alert')).toHaveTextContent('Enter the vendor.');
    expect(sent.cabinet.uploads).toHaveLength(0);
  });

  it('keeps Save off until a file and a type are chosen', async () => {
    await open();
    expect(dialog().getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('does not build a Date from the invoice date', async () => {
    const original = globalThis.Date;
    const { user } = await open();
    const seen: unknown[] = [];
    // A Date made from the text of a calendar date is the mistake this guards against.
    globalThis.Date = new Proxy(original, {
      construct(target, args) {
        if (typeof args[0] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args[0])) seen.push(args[0]);
        return Reflect.construct(target, args);
      },
    });
    try {
      await fillInvoice(user, { vendor: 'Palmwood', number: 'INV-400', date: '2026-12-31' });
      await user.click(dialog().getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    } finally {
      globalThis.Date = original;
    }
    expect(seen).toEqual([]);
  });
});

describe('credit memos in Open Bills', () => {
  const withCredit = (): FakeBill[] => [
    ...bills(),
    { vendorName: 'Palmwood', invoiceNumber: 'CM-7', type: 'credit_memo', docDate: '2027-01-02', poNumber: 'PO-5', totalCents: -12500 },
  ];

  it("lists a credit memo on top of its vendor's invoices, marked, with its amount below zero and a tick box", async () => {
    await openPage('filer', { openBills: withCredit() });
    const rows = within(screen.getByRole('region', { name: 'Palmwood' })).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    const credit = within(rows[0]!);
    expect(credit.getByText('Credit memo', { selector: '.tag' })).toBeInTheDocument();
    expect(credit.getByText('Credit memo number')).toBeInTheDocument();
    expect(credit.getByText('CM-7')).toHaveClass('mono');
    expect(credit.getByText('Credit memo date')).toBeInTheDocument();
    expect(credit.getByText('Jan 2, 2027')).toBeInTheDocument();
    expect(credit.getByText('PO-5')).toBeInTheDocument();
    expect(credit.getByText('-$125.00')).toBeInTheDocument();
    // A screen reader hears "credit of $125.00" rather than a minus sign.
    expect(credit.getByText('-$125.00')).toHaveAttribute('aria-hidden', 'true');
    expect(credit.getByText('credit of $125.00')).toHaveClass('sr-only');
    expect(credit.getByRole('checkbox', { name: 'Select credit memo CM-7 from Palmwood' })).not.toBeChecked();
    expect(credit.getByRole('link', { name: /Open original/ })).toBeInTheDocument();
    expect(credit.getByRole('button', { name: /Move to Trash credit memo CM-7 from Palmwood/ })).toBeInTheDocument();
    expect(within(rows[1]!).getByText('INV-100')).toBeInTheDocument();
    expect(within(rows[1]!).queryByText('Credit memo', { selector: '.tag' })).not.toBeInTheDocument();
  });

  it('keeps Attach receipt off while only credit memos are ticked, and says why', async () => {
    const { user } = await openPage('filer', { openBills: withCredit() });
    const attach = screen.getByRole('button', { name: 'Attach receipt' });
    await user.click(screen.getByRole('checkbox', { name: 'Select credit memo CM-7 from Palmwood' }));
    expect(attach).toBeDisabled();
    expect(attach).toHaveAccessibleDescription('Tick at least one invoice. Credit memos are attached together with invoices.');
    await tick(user, 'INV-100', 'Palmwood');
    expect(attach).toBeEnabled();
    expect(attach).toHaveAccessibleDescription('2 bills ticked');
    // A credit memo of another vendor cannot be attached with these invoices.
    await tick(user, 'INV-300', 'Ironbark');
    expect(attach).toBeDisabled();
  });

  it('attaches a receipt to an invoice and a credit memo, sending the credit memo apart', async () => {
    const { sent, user } = await openPage('filer', { openBills: withCredit() });
    await user.click(screen.getByRole('checkbox', { name: 'Select credit memo CM-7 from Palmwood' }));
    await tick(user, 'INV-100', 'Palmwood');
    await user.click(screen.getByRole('button', { name: 'Attach receipt' }));
    expect(dialog().getByText(/paying 1 bill, less 1 credit memo/)).toBeInTheDocument();
    // $4,210.00 minus $125.00.
    await fillReceipt(user, 'receipt.pdf', '2027-01-14', '4,085.00');
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    expect(await screen.findByText('Filed in the Palmwood folder for 2027.')).toBeInTheDocument();
    expect(sent.bills.bundleRequests).toHaveLength(1);
    const body = sent.bills.bundleRequests[0]!.body;
    const cm = sent.model.everyDocument().find((d) => d.invoiceNumber === 'CM-7')!;
    const inv = sent.model.everyDocument().find((d) => d.invoiceNumber === 'INV-100')!;
    expect(body).toEqual({ invoiceIds: [inv.id], creditMemoIds: [cm.id], receiptIds: [expect.any(String)] });
    await screen.findByText('Showing 2 of 2 open bills');
  });

  it("asks the amount question with the server's sentence and attaches only on Attach anyway", async () => {
    const { sent, user } = await openPage('filer', { openBills: withCredit() });
    await user.click(screen.getByRole('checkbox', { name: 'Select credit memo CM-7 from Palmwood' }));
    await tick(user, 'INV-100', 'Palmwood');
    await user.click(screen.getByRole('button', { name: 'Attach receipt' }));
    await fillReceipt(user, 'receipt.pdf', '2027-01-14', '4,210.00');
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));

    const sentence =
      'The receipt says $4,210.00, but the bills you ticked come to $4,085.00 (invoices $4,210.00 minus credits $125.00). Attach anyway?';
    expect(await screen.findByRole('heading', { name: 'Amounts do not match' })).toBeInTheDocument();
    expect(dialog().getByText(sentence)).toBeInTheDocument();
    expect(sent.bills.bundleRequests).toHaveLength(1);
    expect(sent.bills.bundleRequests[0]!.body).not.toHaveProperty('confirmAmountMismatch');

    // Go back sends nothing and leaves the attach window as it was, with the receipt saved.
    await user.click(dialog().getByRole('button', { name: 'Go back' }));
    expect(await screen.findByRole('heading', { name: 'Attach receipt' })).toBeInTheDocument();
    expect(dialog().getByText('Saved')).toBeInTheDocument();
    expect(dialog().queryByRole('alert')).not.toBeInTheDocument();
    expect(sent.bills.bundleRequests).toHaveLength(1);

    // Asked again from the start: the first request again carries no answer.
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    await screen.findByText(sentence);
    expect(sent.bills.bundleRequests[1]!.body).not.toHaveProperty('confirmAmountMismatch');
    await user.click(dialog().getByRole('button', { name: 'Attach anyway' }));
    expect(await screen.findByText('Filed in the Palmwood folder for 2027.')).toBeInTheDocument();
    expect(sent.bills.bundleRequests).toHaveLength(3);
    expect(sent.bills.bundleRequests[2]!.body).toMatchObject({ confirmAmountMismatch: true });
    expect(sent.bills.bundleRequests[2]!.body).not.toHaveProperty('confirmMultipleReceipts');
    expect(sent.cabinet.uploads).toHaveLength(1);
  });

  it('lists a receipt under Receipts waiting as soon as the window is closed after an amount question was answered with Go back', async () => {
    const { user } = await openPage('filer', { openBills: withCredit() });
    expect(screen.queryByRole('heading', { name: 'Receipts waiting to be attached' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Select credit memo CM-7 from Palmwood' }));
    await tick(user, 'INV-100', 'Palmwood');
    await user.click(screen.getByRole('button', { name: 'Attach receipt' }));
    await fillReceipt(user, 'receipt.pdf', '2027-01-14', '4,210.00');
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    await screen.findByRole('heading', { name: 'Amounts do not match' });
    await user.click(dialog().getByRole('button', { name: 'Go back' }));
    await user.click(dialog().getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('heading', { name: 'Receipts waiting to be attached' })).toBeInTheDocument();
  });

  it('confirms exactly the bills the question was about, even if the list changes behind it', async () => {
    const { sent, user } = await openPage('filer', { openBills: withCredit() });
    await user.click(screen.getByRole('checkbox', { name: 'Select credit memo CM-7 from Palmwood' }));
    await tick(user, 'INV-100', 'Palmwood');
    await user.click(screen.getByRole('button', { name: 'Attach receipt' }));
    await fillReceipt(user, 'receipt.pdf', '2027-01-14', '4,210.00');
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    await screen.findByRole('heading', { name: 'Amounts do not match' });
    const first = sent.bills.bundleRequests[0]!.body;
    expect(first.creditMemoIds).toHaveLength(1);

    // Someone else files the credit memo while the question is open, and the list is read again (window focus).
    const at = sent.model.openBills.findIndex((d) => d.invoiceNumber === 'CM-7');
    sent.model.openBills.splice(at, 1);
    const reads = sent.bills.listRequests.length;
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    await waitFor(() => expect(sent.bills.listRequests.length).toBeGreaterThan(reads));
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: 'Select credit memo CM-7 from Palmwood' })).not.toBeInTheDocument());

    // "Attach anyway" answers the question that was shown: the same bills, never a smaller set picked up meanwhile.
    await user.click(screen.getByRole('button', { name: 'Attach anyway' }));
    await waitFor(() => expect(sent.bills.bundleRequests).toHaveLength(2));
    expect(sent.bills.bundleRequests[1]!.body).toEqual({ ...first, confirmAmountMismatch: true });
    act(() => focusManager.setFocused(undefined));
  });

  it('keeps the earlier answer: two receipts, then the amounts, sends both', async () => {
    const { sent, user } = await openPage('filer', { openBills: withCredit() });
    await tick(user, 'INV-100', 'Palmwood');
    await user.click(screen.getByRole('button', { name: 'Attach receipt' }));
    await fillReceipt(user, 'first.pdf', '2027-01-14', '100.00');
    await fillReceipt(user, 'second.pdf', '2027-01-20', '100.00');
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    await user.click(await screen.findByRole('button', { name: 'Yes, include them' }));
    expect(
      await screen.findByText('The receipts add up to $200.00, but the bills you ticked come to $4,210.00. Attach anyway?'),
    ).toBeInTheDocument();
    expect(sent.bills.bundleRequests[1]!.body).toMatchObject({ confirmMultipleReceipts: true });
    expect(sent.bills.bundleRequests[1]!.body).not.toHaveProperty('confirmAmountMismatch');
    await user.click(dialog().getByRole('button', { name: 'Attach anyway' }));
    expect(await screen.findByText('Filed in the Palmwood folder for 2027.')).toBeInTheDocument();
    expect(sent.bills.bundleRequests[2]!.body).toMatchObject({ confirmMultipleReceipts: true, confirmAmountMismatch: true });
  });

  it('counts credit memos with the bills and finds one by amount with or without the minus', async () => {
    const { sent, user } = await openPage('filer', { openBills: withCredit() });
    expect(screen.getByText('Showing 4 of 4 open bills')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Palmwood 3' })).toBeInTheDocument();
    const box = screen.getByRole('searchbox', { name: 'Find an open bill' });
    for (const typed of ['125', '-125', '-$125.00']) {
      await user.clear(box);
      await user.type(box, typed);
      // Wait for the search for exactly what was typed, so an earlier answer on screen cannot satisfy the check.
      await waitFor(() => expect(sent.bills.listRequests.at(-1)).toBe(`?q=${encodeURIComponent(typed)}`));
      await screen.findByText('Showing 1 of 4 open bills');
      expect(screen.getByText('-$125.00')).toBeInTheDocument();
    }
  });

  it("refuses amounts outside the server's ranges in the fake, so tests cannot pass on a bad amount", async () => {
    await openPage('filer', { openBills: withCredit() });
    const send = (meta: Record<string, unknown>) => {
      const form = new FormData();
      form.append('file', pdf('x.pdf'));
      form.append('meta', JSON.stringify(meta));
      return api.postForm('/api/documents', form).then(
        () => 'ok',
        (e: { code?: string }) => e.code,
      );
    };
    const inv = { kind: 'invoice', vendorName: 'Palmwood', invoiceDate: '2027-01-02', destination: 'open_bills' };
    const cm = { kind: 'credit_memo', vendorName: 'Palmwood', creditMemoDate: '2027-01-02', destination: 'open_bills' };
    expect(await send({ ...inv, invoiceNumber: 'A', totalCents: 2_147_483_647 })).toBe('ok');
    expect(await send({ ...inv, invoiceNumber: 'B', totalCents: 2_147_483_648 })).toBe('VALIDATION');
    expect(await send({ ...inv, invoiceNumber: 'C', totalCents: -1 })).toBe('VALIDATION');
    expect(await send({ ...inv, invoiceNumber: 'D', totalCents: 0 })).toBe('ok');
    expect(await send({ kind: 'receipt', vendorName: 'Palmwood', paymentDate: '2027-01-02', totalCents: -1 })).toBe('VALIDATION');
    expect(await send({ kind: 'receipt', vendorName: 'Palmwood', paymentDate: '2027-01-02', totalCents: 2_147_483_648 })).toBe(
      'VALIDATION',
    );
    expect(await send({ ...cm, creditMemoNumber: 'E', totalCents: -2_147_483_648 })).toBe('ok');
    expect(await send({ ...cm, creditMemoNumber: 'F', totalCents: -2_147_483_649 })).toBe('VALIDATION');
    expect(await send({ ...cm, creditMemoNumber: 'G', totalCents: 0 })).toBe('VALIDATION');
    expect(await send({ ...cm, creditMemoNumber: 'H', totalCents: 1 })).toBe('VALIDATION');
  });

  it('shows a viewer the credit memo without any buttons that change things', async () => {
    await openPage('viewer', { openBills: withCredit(), viewersSeeOpenBills: true });
    expect(screen.getByText('-$125.00')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Move to Trash/ })).not.toBeInTheDocument();
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  });
});

describe('Open Bills for each role', () => {
  it('shows a viewer who is allowed a read-only list', async () => {
    await openPage('viewer', { viewersSeeOpenBills: true });
    expect(screen.getByRole('region', { name: 'Palmwood' })).toBeInTheDocument();
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Add document' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Attach receipt' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Move to Trash/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /Open original/ })).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Palmwood 2' })).toBeInTheDocument();
  });

  it('shows a viewer who is not allowed the message from the server', async () => {
    useFakeApi({ user: makeUser('viewer'), openBills: bills(), viewersSeeOpenBills: false });
    renderApp('/open-bills');
    expect(await screen.findByRole('alert')).toHaveTextContent('You do not have permission to do that.');
    expect(screen.queryByRole('region', { name: 'Palmwood' })).not.toBeInTheDocument();
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
  });

  it('gives an admin the same actions as a filer', async () => {
    await openPage('admin');
    expect(screen.getByRole('button', { name: 'Add document' })).toBeInTheDocument();
    expect(screen.getAllByRole('checkbox')).toHaveLength(3);
  });

  it('shows the server message when the list cannot be read, with a way to try again', async () => {
    useFakeApi({ user: makeUser('filer'), openBills: bills() });
    server.use(http.get('/api/open-bills', () => errorBody('INTERNAL', 'Something went wrong on the server. Please try again.', 500)));
    renderApp('/open-bills');
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong on the server. Please try again.');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('names the page in the tab title', async () => {
    await openPage();
    expect(document.title).toBe('Open Bills - Manila');
  });
});

const gate = () => {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
};

describe('Open Bills while a request is running', () => {
  it('counts one document when Save is double-clicked, and ignores Escape and Cancel until the answer is in', async () => {
    const hold = gate();
    const { sent, user } = await openPage('filer', { holdUpload: hold.promise });
    await user.click(screen.getByRole('button', { name: 'Add document' }));
    await fillInvoice(user, { vendor: 'Palmwood', number: 'INV-400', date: '2026-12-31' });
    await user.dblClick(dialog().getByRole('button', { name: 'Save' }));
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(dialog().getByRole('button', { name: 'Cancel' })).toBeDisabled();
    hold.open();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(sent.cabinet.uploads).toHaveLength(1);
  });

  it('makes one bundle when Attach and file is double-clicked', async () => {
    const hold = gate();
    const { sent, user } = await openPage('filer', { holdUpload: hold.promise });
    await tick(user, 'INV-100', 'Palmwood');
    await user.click(screen.getByRole('button', { name: 'Attach receipt' }));
    await fillReceipt(user);
    await user.dblClick(dialog().getByRole('button', { name: 'Attach and file' }));
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    hold.open();
    expect(await screen.findByText('Filed in the Palmwood folder for 2027.')).toBeInTheDocument();
    expect(sent.cabinet.uploads).toHaveLength(1);
    expect(sent.bills.bundleRequests).toHaveLength(1);
  });

  it('cannot be cancelled, or started a second time, while the two-receipt answer is being sent', async () => {
    const { sent, user } = await openPage();
    const hold = gate();
    server.use(
      http.post('/api/bundles', async ({ request }) => {
        const body = (await request.clone().json()) as { confirmMultipleReceipts?: boolean };
        if (body.confirmMultipleReceipts) await hold.promise;
        return undefined;
      }),
    );
    await tick(user, 'INV-100', 'Palmwood');
    await user.click(screen.getByRole('button', { name: 'Attach receipt' }));
    await fillReceipt(user, 'first.pdf', '2027-01-14', '4,000.00');
    await fillReceipt(user, 'second.pdf', '2027-01-20', '210.00');
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    await screen.findByText("You've selected two receipts for this bundle. Did you mean to include both?");
    await user.dblClick(dialog().getByRole('button', { name: 'Yes, include them' }));
    expect(dialog().getByRole('button', { name: 'Cancel' })).toHaveAttribute('aria-disabled', 'true');
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toHaveTextContent('Did you mean to include both?');
    hold.open();
    expect(await screen.findByText('Filed in the Palmwood folder for 2027.')).toBeInTheDocument();
    expect(sent.bills.bundleRequests).toHaveLength(2);
    expect(sent.cabinet.uploads).toHaveLength(2);
  });

  it('reads the list again when a bill was filed behind the screen, and retries without the stale bill', async () => {
    const { sent, user } = await openPage();
    await tick(user, 'INV-100', 'Palmwood');
    await tick(user, 'INV-200', 'Palmwood');
    await user.click(screen.getByRole('button', { name: 'Attach receipt' }));
    await fillReceipt(user, 'receipt.pdf', '2027-01-14', '1,000.50');
    // Someone else files INV-100 now.
    const gone = sent.model.openBills.findIndex((d) => d.invoiceNumber === 'INV-100');
    sent.model.openBills.splice(gone, 1);
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    expect(await dialog().findByRole('alert')).toHaveTextContent('Refresh and try again.');
    await waitFor(() => expect(billsShown()).not.toContain('Select invoice INV-100 from Palmwood'));
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    expect(await screen.findByText('Filed in the Palmwood folder for 2027.')).toBeInTheDocument();
    expect(sent.bills.bundleRequests).toHaveLength(2);
    expect(sent.bills.bundleRequests[1]!.body.invoiceIds).toHaveLength(1);
    expect(sent.cabinet.uploads).toHaveLength(1);
  });

  it('shows the too-large message from the server when a file is refused', async () => {
    const { user } = await openPage();
    server.use(http.post('/api/documents', () => errorBody('FILE_TOO_LARGE', 'That file is too large (limit 50 MB).', 413)));
    await user.click(screen.getByRole('button', { name: 'Add document' }));
    await fillInvoice(user, { vendor: 'Palmwood', number: 'INV-400', date: '2026-12-31' });
    await user.click(dialog().getByRole('button', { name: 'Save' }));
    expect(await dialog().findByRole('alert')).toHaveTextContent('That file is too large (limit 50 MB).');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('leaves the receipts alone when the file picker is closed without a choice, and keeps a saved receipt from being removed', async () => {
    const { user } = await openPage();
    server.use(http.post('/api/bundles', () => errorBody('INVOICE_NOT_OPEN', 'One of these bills is no longer in Open Bills.', 409)));
    await tick(user, 'INV-100', 'Palmwood');
    await user.click(screen.getByRole('button', { name: 'Attach receipt' }));
    fireEvent.change(dialog().getByLabelText('Receipt files'), { target: { files: [] } });
    expect(dialog().queryByRole('list', { name: 'Chosen receipts' })).not.toBeInTheDocument();
    await fillReceipt(user);
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    await dialog().findByRole('alert');
    expect(dialog().getByText('Saved')).toBeInTheDocument();
    expect(dialog().getByRole('button', { name: 'Remove receipt.pdf' })).toBeDisabled();
  });
});

describe('Open Bills on a phone: the ticked bar and the whole row', () => {
  const credit = (): FakeBill[] => [
    ...bills(),
    { vendorName: 'Palmwood', invoiceNumber: 'CM-7', type: 'credit_memo', docDate: '2027-01-02', poNumber: 'PO-5', totalCents: -12500 },
  ];

  it('says how many bills are ticked next to Attach receipt, and has one Attach receipt button', async () => {
    const { user } = await openPage();
    await tick(user, 'INV-100', 'Palmwood');
    expect(screen.getByText('1 bill ticked')).toBeInTheDocument();
    await tick(user, 'INV-200', 'Palmwood');
    const attach = screen.getByRole('button', { name: 'Attach receipt' });
    const bar = attach.closest('.attach-bar') as HTMLElement;
    expect(bar).not.toBeNull();
    expect(within(bar).getByText('2 bills ticked')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Attach receipt' })).toHaveLength(1);
    expect(bar).toHaveAttribute('data-ticked', 'true');
    expect(attach).toHaveAccessibleDescription('2 bills ticked');
  });

  it('counts a ticked credit memo with the bills', async () => {
    const { user } = await openPage('filer', { openBills: credit() });
    await tick(user, 'INV-100', 'Palmwood');
    await user.click(screen.getByRole('checkbox', { name: 'Select credit memo CM-7 from Palmwood' }));
    expect(screen.getByText('2 bills ticked')).toBeInTheDocument();
  });

  it('shows no ticked line when nothing is ticked, and the bar is not raised', async () => {
    const { user } = await openPage();
    const attach = screen.getByRole('button', { name: 'Attach receipt' });
    expect(screen.queryByText(/bills? ticked/)).not.toBeInTheDocument();
    expect(attach.closest('.attach-bar')).toHaveAttribute('data-ticked', 'false');
    await tick(user, 'INV-100', 'Palmwood');
    await tick(user, 'INV-100', 'Palmwood');
    expect(screen.queryByText(/bills? ticked/)).not.toBeInTheDocument();
    expect(attach.closest('.attach-bar')).toHaveAttribute('data-ticked', 'false');
  });

  it('ticks a bill when its details are tapped, but not when its own link or buttons are', async () => {
    const { user } = await openPage();
    const box = screen.getByRole('checkbox', { name: 'Select invoice INV-300 from Ironbark' });
    const row = box.closest('li') as HTMLElement;
    await user.click(within(row).getByText('INV-300'));
    expect(box).toBeChecked();
    await user.click(within(row).getByText('INV-300'));
    expect(box).not.toBeChecked();
    // The row's own link and buttons do their own work and leave the tick alone.
    const link = within(row).getByRole('link', { name: /Open original/ });
    link.addEventListener('click', (e) => e.preventDefault());
    await user.click(link);
    await user.click(within(row).getByRole('button', { name: /^Edit details/ }));
    expect(box).not.toBeChecked();
  });

  it('does not tick a bill when the person is selecting its text', async () => {
    await openPage();
    const box = screen.getByRole('checkbox', { name: 'Select invoice INV-300 from Ironbark' });
    const number = within(box.closest('li') as HTMLElement).getByText('INV-300');
    const range = document.createRange();
    range.selectNodeContents(number);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    // A drag that selects text ends in a click with the text still selected; no mouse press is made here, which would clear it.
    fireEvent.click(number);
    expect(box).not.toBeChecked();
    window.getSelection()?.removeAllRanges();
    fireEvent.click(number);
    expect(box).toBeChecked();
  });

  it('puts the vendor buttons in the sideways strip', async () => {
    await openPage();
    expect(screen.getByRole('group', { name: 'Vendors' })).toHaveClass('strip');
  });
});
