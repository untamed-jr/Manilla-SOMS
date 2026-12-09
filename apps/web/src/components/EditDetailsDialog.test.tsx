import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import type { DocumentDto } from '@manila/shared';
import { renderApp } from '../test/render.tsx';
import { bundleItem, documentItem, type FakeFolder } from '../test/cabinet.ts';
import { makeUser, useFakeApi, type TestYear } from '../test/server.ts';
import { EditDetailsDialog } from './EditDetailsDialog.tsx';

const dialog = () => within(screen.getByRole('dialog'));
const editButton = (scope: ReturnType<typeof within>) => scope.getByRole('button', { name: /^Edit details/ });
const palmwood = (): FakeFolder => ({ id: 'palmwood-2026', year: 2026, title: 'Palmwood', vendorId: 'v-pm', items: [] });
const marlowe = (): FakeFolder => ({ id: 'marlowe-2026', year: 2026, title: 'Marlowe', vendorId: 'v-ml', items: [] });

/** The Open Bills page with a few bills and a waiting receipt. */
async function openBills(role: 'admin' | 'filer' | 'viewer' = 'filer', extra: Parameters<typeof useFakeApi>[0] = {}) {
  const sent = useFakeApi({
    user: makeUser(role),
    folders: [palmwood(), marlowe()],
    viewersSeeOpenBills: true,
    openBills: [
      { vendorName: 'Palmwood', invoiceNumber: 'INV-100', docDate: '2026-12-18', totalCents: 421000, poNumber: 'PO-1' },
      { vendorName: 'Palmwood', invoiceNumber: 'CM-1', type: 'credit_memo', docDate: '2026-12-20', totalCents: -50000 },
    ],
    receiptsWaiting: [{ vendorName: 'Palmwood', docDate: '2027-01-14', totalCents: 421000, originalName: 'palmwood-receipt.pdf' }],
    ...extra,
  });
  const user = userEvent.setup();
  renderApp('/open-bills');
  await screen.findByRole('heading', { level: 1, name: 'Open Bills' });
  await screen.findByText(/Showing \d+ of \d+ open bills/);
  return { sent, user };
}
const bill = (name: string) => within(screen.getByText(name).closest('li')!);
const sentPatches = (sent: ReturnType<typeof useFakeApi>) => sent.cabinet.documentsPatched;

describe('Edit details on Open Bills', () => {
  it('says which pages of which file a split bill was made from, and opens the original', async () => {
    const { user } = await openBills('filer', {
      openBills: [
        {
          id: 'split-1',
          vendorName: 'Palmwood',
          invoiceNumber: 'INV-300',
          docDate: '2026-12-18',
          totalCents: 5000,
          splitFrom: { first: 3, last: 4, originalName: 'bills.pdf' },
        },
      ],
    });
    await user.click(editButton(bill('INV-300')));
    expect(dialog().getByText('Made from pages 3 to 4 of bills.pdf')).toBeInTheDocument();
    expect(dialog().getByRole('link', { name: /Open the original/ })).toHaveAttribute('href', '/api/documents/split-1/original');
  });

  it("also shows where a split bill was made from on the bill's own row, with a link to the original", async () => {
    await openBills('filer', {
      openBills: [
        {
          id: 'split-2',
          vendorName: 'Palmwood',
          invoiceNumber: 'INV-301',
          docDate: '2026-12-18',
          totalCents: 5000,
          splitFrom: { first: 1, last: 2, originalName: 'bills.pdf' },
        },
      ],
    });
    expect(screen.getByText('Made from pages 1 to 2 of bills.pdf')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Open the original/ })).toHaveAttribute('href', '/api/documents/split-2/original');
  });

  it('edits an open bill and sends only what changed, with no answer attached', async () => {
    const { sent, user } = await openBills();
    await user.click(editButton(bill('INV-100')));
    const box = dialog();
    expect(screen.getByRole('dialog', { name: 'Edit details' })).toBeInTheDocument();
    // The fields are filled in from the bill.
    expect(box.getByLabelText('Vendor')).toHaveValue('Palmwood');
    expect(box.getByLabelText('Invoice number')).toHaveValue('INV-100');
    expect(box.getByLabelText('Invoice date')).toHaveValue('2026-12-18');
    expect(box.getByLabelText('PO number (optional)')).toHaveValue('PO-1');
    expect(box.getByLabelText('Total')).toHaveValue('4,210.00');
    await user.clear(box.getByLabelText('Invoice number'));
    await user.type(box.getByLabelText('Invoice number'), 'INV-101');
    await user.click(box.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
    expect(sentPatches(sent)).toHaveLength(1);
    // Only the field that changed, and no confirm flag on the first request.
    expect(sentPatches(sent)[0]!.body).toStrictEqual({ invoiceNumber: 'INV-101' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await screen.findByText('INV-101')).toBeInTheDocument();
  });

  it('sends a changed amount as cents, a credit memo always below zero, and clears a PO number with null', async () => {
    const { sent, user } = await openBills();
    await user.click(editButton(bill('INV-100')));
    await user.clear(dialog().getByLabelText('Total'));
    await user.type(dialog().getByLabelText('Total'), '$4,000.50');
    await user.clear(dialog().getByLabelText('PO number (optional)'));
    await user.click(dialog().getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sentPatches(sent)).toHaveLength(1));
    expect(sentPatches(sent)[0]!.body).toStrictEqual({ totalCents: 400050, poNumber: null });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await user.click(editButton(bill('Credit memo')));
    expect(dialog().getByLabelText('Credit memo number')).toHaveValue('CM-1');
    expect(dialog().getByLabelText('Amount')).toHaveValue('-500.00');
    await user.clear(dialog().getByLabelText('Amount'));
    await user.type(dialog().getByLabelText('Amount'), '250');
    await user.click(dialog().getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sentPatches(sent)).toHaveLength(2));
    expect(sentPatches(sent)[1]!.body).toStrictEqual({ totalCents: -25000 });
  });

  it('edits the amount of a waiting receipt', async () => {
    const { sent, user } = await openBills();
    const waiting = within(await screen.findByRole('region', { name: 'Receipts waiting to be attached' }));
    await user.click(editButton(waiting));
    expect(dialog().getByLabelText('Payment date')).toHaveValue('2027-01-14');
    expect(dialog().queryByLabelText('Invoice number')).not.toBeInTheDocument();
    await user.clear(dialog().getByLabelText('Amount'));
    await user.type(dialog().getByLabelText('Amount'), '4210.50');
    await user.click(dialog().getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sentPatches(sent)).toHaveLength(1));
    expect(sentPatches(sent)[0]!.body).toStrictEqual({ totalCents: 421050 });
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
  });

  it('says so, and sends nothing, when nothing was changed', async () => {
    const { sent, user } = await openBills();
    await user.click(editButton(bill('INV-100')));
    await user.click(dialog().getByRole('button', { name: 'Save' }));
    expect(await dialog().findByRole('alert')).toHaveTextContent('Nothing has changed.');
    expect(sentPatches(sent)).toEqual([]);
  });

  it('shows a plain message for an amount that is not an amount, and sends nothing', async () => {
    const { sent, user } = await openBills();
    await user.click(editButton(bill('INV-100')));
    await user.clear(dialog().getByLabelText('Total'));
    await user.type(dialog().getByLabelText('Total'), 'abc');
    await user.click(dialog().getByRole('button', { name: 'Save' }));
    expect(await dialog().findByRole('alert')).toHaveTextContent('Enter the amount in dollars');
    await user.clear(dialog().getByLabelText('Total'));
    await user.click(dialog().getByRole('button', { name: 'Save' }));
    expect(await dialog().findByRole('alert')).toHaveTextContent('Enter the invoice total.');
    expect(sentPatches(sent)).toEqual([]);
  });

  it('Cancel closes the window and sends nothing', async () => {
    const { sent, user } = await openBills();
    await user.click(editButton(bill('INV-100')));
    await user.type(dialog().getByLabelText('Invoice number'), 'X');
    await user.click(dialog().getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(sentPatches(sent)).toEqual([]);
  });

  it('asks about an unknown vendor first, and the first request carried no answer', async () => {
    const { sent, user } = await openBills();
    await user.click(editButton(bill('INV-100')));
    await user.clear(dialog().getByLabelText('Vendor'));
    await user.type(dialog().getByLabelText('Vendor'), 'Palmwodo');
    await user.click(dialog().getByRole('button', { name: 'Save' }));
    await screen.findByRole('heading', { name: 'Which vendor?' });
    expect(sentPatches(sent)[0]!.body).toStrictEqual({ vendorName: 'Palmwodo' });
    await user.click(dialog().getByRole('button', { name: 'Use Palmwood' }));
    await waitFor(() => expect(sentPatches(sent)).toHaveLength(2));
    // The same request again, now naming the vendor the person chose.
    expect(sentPatches(sent)[1]!.body).toStrictEqual({ vendorName: 'Palmwood' });
  });

  it('is not offered to a viewer', async () => {
    await openBills('viewer');
    expect(screen.queryByRole('button', { name: /Edit details/ })).not.toBeInTheDocument();
  });
});

describe('Edit details in a folder', () => {
  function folderWithDocuments(): FakeFolder {
    return {
      id: 'palmwood-2026',
      year: 2026,
      title: 'Palmwood',
      vendorId: 'v-pm',
      items: [
        bundleItem({
          id: 'bundle-1',
          folderId: 'palmwood-2026',
          vendorId: 'v-pm',
          receiptDate: '2026-04-20',
          receipts: [{ id: 'receipt-1', originalName: 'wire.pdf', docDate: '2026-04-20', totalCents: 123456, vendorId: 'v-pm' }],
          invoices: [
            {
              id: 'invoice-1',
              originalName: 'inv-100.pdf',
              invoiceNumber: 'INV-100',
              docDate: '2026-02-01',
              totalCents: 123456,
              vendorId: 'v-pm',
            },
          ],
        }),
        documentItem(
          {
            id: 'direct',
            type: 'invoice',
            vendorName: 'Palmwood',
            vendorId: 'v-pm',
            invoiceNumber: 'INV-300',
            docDate: '2026-03-15',
            totalCents: 5000,
            noPayment: true,
            noPaymentReason: { code: 'card_refund' },
            originalName: 'inv-300.pdf',
            folderId: 'palmwood-2026',
          },
          '2026-03-15',
        ),
        documentItem(
          { id: 'note', label: 'Lease', originalName: 'lease.pdf', docDate: '2026-01-05', folderId: 'palmwood-2026' },
          '2026-01-05',
        ),
      ],
    };
  }
  async function openFolder(role: 'admin' | 'filer' | 'viewer' = 'filer', extra: Parameters<typeof useFakeApi>[0] = {}) {
    const folder = folderWithDocuments();
    const sent = useFakeApi({ user: makeUser(role), folders: [folder, marlowe()], openBills: 0, ...extra });
    const user = userEvent.setup();
    renderApp(`/folders/${folder.id}`);
    await screen.findByRole('heading', { level: 1, name: 'Palmwood' });
    await waitFor(() => expect(screen.queryByText('Loading the folder…')).not.toBeInTheDocument());
    return { sent, user, folder };
  }
  const item = (text: string) =>
    within(screen.getAllByRole('listitem').find((li) => li.className.includes('doc') && li.textContent?.includes(text))!);

  it('edits an other document by its label alone', async () => {
    const { sent, user } = await openFolder();
    await user.click(editButton(item('Lease')));
    expect(dialog().getByLabelText('What is it?')).toHaveValue('Lease');
    expect(dialog().queryByLabelText('Vendor')).not.toBeInTheDocument();
    await user.clear(dialog().getByLabelText('What is it?'));
    await user.type(dialog().getByLabelText('What is it?'), 'Lease 2026');
    await user.click(dialog().getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sentPatches(sent)).toHaveLength(1));
    expect(sentPatches(sent)[0]!.body).toStrictEqual({ label: 'Lease 2026' });
  });

  it('tells the person where a moved document went', async () => {
    const { sent, user } = await openFolder();
    await user.click(editButton(item('INV-300')));
    await user.clear(dialog().getByLabelText('Vendor'));
    await user.type(dialog().getByLabelText('Vendor'), 'Marlowe');
    await user.click(dialog().getByRole('button', { name: 'Save' }));
    // Marlowe is a known vendor with a folder: no question.
    expect(await screen.findByText('Saved. Moved to the Marlowe folder for 2026.')).toBeInTheDocument();
    expect(sentPatches(sent)[0]!.body).toStrictEqual({ vendorName: 'Marlowe' });
    await waitFor(() => expect(screen.queryByText('INV-300')).not.toBeInTheDocument());
  });

  it('asks the folder question before moving, and answers it with the original payload', async () => {
    const { sent, user } = await openFolder();
    await user.click(editButton(item('INV-300')));
    await user.clear(dialog().getByLabelText('Invoice date'));
    fireEvent.change(dialog().getByLabelText('Invoice date'), { target: { value: '2027-01-02' } });
    await user.click(dialog().getByRole('button', { name: 'Save' }));
    await screen.findByRole('heading', { name: 'No folder yet' });
    expect(sentPatches(sent)).toHaveLength(1);
    expect(sentPatches(sent)[0]!.body).toStrictEqual({ docDate: '2027-01-02' });
    await user.click(dialog().getByRole('button', { name: 'Create the folder' }));
    expect(await screen.findByText('Saved. Moved to the Palmwood folder for 2027.')).toBeInTheDocument();
    expect(sentPatches(sent)[1]!.body).toStrictEqual({ docDate: '2027-01-02', confirmCreateFolder: true });
  });

  it('Cancel on the folder question sends nothing more', async () => {
    const { sent, user } = await openFolder();
    await user.click(editButton(item('INV-300')));
    fireEvent.change(dialog().getByLabelText('Invoice date'), { target: { value: '2027-01-02' } });
    await user.click(dialog().getByRole('button', { name: 'Save' }));
    await screen.findByRole('heading', { name: 'No folder yet' });
    await user.click(dialog().getByRole('button', { name: 'Cancel and go back' }));
    expect(sentPatches(sent)).toHaveLength(1);
  });

  it('says the amounts of a bundle changed and were not checked again', async () => {
    const { sent, user } = await openFolder();
    await user.click(screen.getByRole('button', { name: /Palmwood/, expanded: false }));
    await user.click(editButton(item('inv-100.pdf')));
    await user.clear(dialog().getByLabelText('Total'));
    await user.type(dialog().getByLabelText('Total'), '1,000.00');
    await user.click(dialog().getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText('Saved. This changes the amounts in its bundle. Manila does not check the receipt amount again.'),
    ).toBeInTheDocument();
    expect(sentPatches(sent)[0]!.body).toStrictEqual({ totalCents: 100000 });
  });

  it('locks the vendor of a bundle member and says why', async () => {
    const { sent, user } = await openFolder();
    await user.click(screen.getByRole('button', { name: /Palmwood/, expanded: false }));
    await user.click(editButton(item('inv-100.pdf')));
    const vendor = dialog().getByLabelText('Vendor');
    expect(vendor).toHaveValue('Palmwood');
    expect(vendor).toHaveAttribute('readonly');
    expect(dialog().getByText('To change the vendor, unfile the bundle first.')).toBeInTheDocument();
    // Typing does nothing, and a save of another field never carries the vendor.
    await user.type(vendor, 'Marlowe');
    expect(vendor).toHaveValue('Palmwood');
    await user.type(dialog().getByLabelText('Invoice number'), '9');
    await user.click(dialog().getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sentPatches(sent)).toHaveLength(1));
    expect(sentPatches(sent)[0]!.body).toStrictEqual({ invoiceNumber: 'INV-1009' });
  });

  it('edits the no-payment reason of a document filed directly with a dollar amount', async () => {
    const { sent, user } = await openFolder();
    await user.click(editButton(item('INV-300')));
    expect(dialog().getByLabelText('A refund was issued to our credit card')).toBeChecked();
    await user.click(dialog().getByLabelText('Other'));
    await user.type(dialog().getByLabelText('Reason'), 'Vendor waived it');
    await user.click(dialog().getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sentPatches(sent)).toHaveLength(1));
    expect(sentPatches(sent)[0]!.body).toStrictEqual({ noPaymentReason: { code: 'other', text: 'Vendor waived it' } });
    expect(await screen.findByText('No payment: Vendor waived it')).toBeInTheDocument();
  });

  it('does not offer a reason for a document filed with no dollar amount or a bundle member', async () => {
    const { user } = await openFolder();
    await user.click(screen.getByRole('button', { name: /Palmwood/, expanded: false }));
    await user.click(editButton(item('inv-100.pdf')));
    expect(dialog().queryByLabelText('Other')).not.toBeInTheDocument();
  });

  it('hides Edit details from a viewer', async () => {
    await openFolder('viewer');
    expect(screen.queryByRole('button', { name: /Edit details/ })).not.toBeInTheDocument();
  });

  it('hides Edit details when the year is closed', async () => {
    const years: TestYear[] = [{ year: 2026, status: 'closed', folderCount: 2 }];
    await openFolder('admin', { years });
    expect(screen.queryByRole('button', { name: /Edit details/ })).not.toBeInTheDocument();
  });

  it('shows the server message when the year closed after the page was opened', async () => {
    const years: TestYear[] = [{ year: 2026, status: 'open', folderCount: 2 }];
    const { user } = await openFolder('filer', { years });
    await user.click(editButton(item('Lease')));
    years[0]!.status = 'closed';
    await user.type(dialog().getByLabelText('What is it?'), ' 2');
    await user.click(dialog().getByRole('button', { name: 'Save' }));
    expect(await dialog().findByRole('alert')).toHaveTextContent('2026 is closed. An admin has to reopen it before it can be changed.');
    // The window stays open so nothing typed is lost.
    expect(dialog().getByLabelText('What is it?')).toHaveValue('Lease 2');
  });
});

describe('the question is answered for the request it was about', () => {
  const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function mount(ui: (n: number) => ReactElement) {
    const qc = client();
    const wrap = (n: number) => <QueryClientProvider client={qc}>{ui(n)}</QueryClientProvider>;
    const view = render(wrap(0));
    return { change: () => view.rerender(wrap(1)) };
  }

  it('resends the original payload and document even if the props change while the question is open', async () => {
    const sent = useFakeApi({
      user: makeUser('filer'),
      folders: [],
      openBills: [
        { vendorName: 'Palmwood', invoiceNumber: 'INV-1', docDate: '2026-12-01', totalCents: 1000 },
        { vendorName: 'Palmwood', invoiceNumber: 'INV-2', docDate: '2026-12-02', totalCents: 2000 },
      ],
    });
    const [first, second] = sent.model.openBills as DocumentDto[];
    const user = userEvent.setup();
    const { change } = mount((n) => (
      <EditDetailsDialog document={n === 0 ? first! : second!} onSaved={() => undefined} onClose={() => undefined} />
    ));
    await user.clear(dialog().getByLabelText('Vendor'));
    await user.type(dialog().getByLabelText('Vendor'), 'Marlowe');
    await user.click(dialog().getByRole('button', { name: 'Save' }));
    await screen.findByRole('heading', { name: 'Which vendor?' });
    change();
    await user.click(dialog().getByRole('button', { name: 'Create new vendor' }));
    await waitFor(() => expect(sentPatches(sent)).toHaveLength(2));
    for (const p of sentPatches(sent)) expect(p.id).toBe(first!.id);
    expect(sentPatches(sent)[0]!.body).toStrictEqual({ vendorName: 'Marlowe' });
    expect(sentPatches(sent)[1]!.body).toStrictEqual({ vendorName: 'Marlowe', confirmNewVendor: true });
  });
});

describe('Edit details: amounts tidy themselves when the person leaves the box', () => {
  it('an invoice total typed as 4000.5 shows 4,000.50 after tabbing away, and 400050 cents is sent', async () => {
    const { sent, user } = await openBills();
    await user.click(editButton(bill('INV-100')));
    await user.clear(dialog().getByLabelText('Total'));
    await user.type(dialog().getByLabelText('Total'), '4000.5');
    expect(dialog().getByLabelText('Total')).toHaveValue('4000.5');
    await user.tab();
    expect(dialog().getByLabelText('Total')).toHaveValue('4,000.50');
    await user.click(dialog().getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sentPatches(sent)).toHaveLength(1));
    expect(sentPatches(sent)[0]!.body).toStrictEqual({ totalCents: 400050 });
  });

  it('a credit memo amount typed as 250 shows -250.00 and sends -25000 cents', async () => {
    const { sent, user } = await openBills();
    await user.click(editButton(bill('Credit memo')));
    await user.clear(dialog().getByLabelText('Amount'));
    await user.type(dialog().getByLabelText('Amount'), '250');
    await user.tab();
    expect(dialog().getByLabelText('Amount')).toHaveValue('-250.00');
    await user.click(dialog().getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sentPatches(sent)).toHaveLength(1));
    expect(sentPatches(sent)[0]!.body).toStrictEqual({ totalCents: -25000 });
  });

  it('a bad amount is left as typed and the usual message shows', async () => {
    const { sent, user } = await openBills();
    await user.click(editButton(bill('INV-100')));
    await user.clear(dialog().getByLabelText('Total'));
    await user.type(dialog().getByLabelText('Total'), '12.345');
    await user.tab();
    expect(dialog().getByLabelText('Total')).toHaveValue('12.345');
    await user.click(dialog().getByRole('button', { name: 'Save' }));
    expect(await dialog().findByText('Use at most two digits after the point, like 4,210.50.')).toBeInTheDocument();
    expect(sentPatches(sent)).toHaveLength(0);
  });

  it('a waiting receipt amount typed as 99 shows 99.00 and sends 9900 cents', async () => {
    const { sent, user } = await openBills();
    await user.click(editButton(within(await screen.findByRole('region', { name: 'Receipts waiting to be attached' }))));
    await user.clear(dialog().getByLabelText('Amount'));
    await user.type(dialog().getByLabelText('Amount'), '99');
    await user.tab();
    expect(dialog().getByLabelText('Amount')).toHaveValue('99.00');
    await user.click(dialog().getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sentPatches(sent)).toHaveLength(1));
    expect(sentPatches(sent)[0]!.body).toStrictEqual({ totalCents: 9900 });
  });
});

describe('Edit details: a receipt date in a bundle', () => {
  const bundleFolder = (): FakeFolder => ({
    id: 'pm-2027',
    year: 2027,
    title: 'Palmwood',
    vendorId: 'v-pm',
    items: [
      bundleItem({
        id: 'bundle-1',
        folderId: 'pm-2027',
        year: 2027,
        vendorId: 'v-pm',
        receiptDate: '2027-01-14',
        receipts: [{ id: 'r1', originalName: 'wire.pdf', docDate: '2027-01-14', totalCents: 10000, vendorId: 'v-pm' }],
        invoices: [
          { id: 'i1', originalName: 'inv-1.pdf', invoiceNumber: 'INV-1', docDate: '2027-01-03', totalCents: 10000, vendorId: 'v-pm' },
        ],
      }),
    ],
  });
  async function editReceiptDate(date: string) {
    const folder = bundleFolder();
    const years: TestYear[] = [
      { year: 2027, status: 'open', folderCount: 1 },
      { year: 2026, status: 'closed', folderCount: 0 },
    ];
    const sent = useFakeApi({ user: makeUser('filer'), folders: [folder], years, openBills: 0 });
    const user = userEvent.setup();
    renderApp('/folders/pm-2027');
    await screen.findByRole('heading', { level: 1, name: 'Palmwood' });
    await user.click(await screen.findByRole('button', { name: /Palmwood/, expanded: false }));
    const row = within(screen.getAllByRole('listitem').find((li) => li.className.includes('doc') && li.textContent?.includes('wire.pdf'))!);
    await user.click(editButton(row));
    fireEvent.change(dialog().getByLabelText('Payment date'), { target: { value: date } });
    await user.click(dialog().getByRole('button', { name: 'Save' }));
    return { sent, folder, user };
  }

  it('shows the closed-year message and changes nothing when the date is in a closed year', async () => {
    const { sent, folder } = await editReceiptDate('2026-12-30');
    expect(await dialog().findByRole('alert')).toHaveTextContent('2026 is closed. An admin has to reopen it before it can be changed.');
    expect(sentPatches(sent)).toHaveLength(1);
    expect((folder.items![0] as { bundle: { year: number } }).bundle.year).toBe(2027);
  });

  it('asks the folder question when the date is in an open year with no folder for the vendor', async () => {
    const { user } = await editReceiptDate('2025-12-30');
    await screen.findByRole('heading', { name: 'No folder yet' });
    await user.click(dialog().getByRole('button', { name: 'Create the folder' }));
    expect(await screen.findByText('Saved. Moved to the Palmwood folder for 2025.')).toBeInTheDocument();
  });
});
