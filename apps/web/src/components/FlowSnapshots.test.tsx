import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import type { BundleDto, DocumentDto } from '@manila/shared';
import { bundleItem, type FakeFolder } from '../test/cabinet.ts';
import { makeUser, useFakeApi } from '../test/server.ts';
import { AddReceiptDialog } from './AddReceiptDialog.tsx';
import { AttachReceiptDialog } from './AttachReceiptDialog.tsx';
import { ReplaceReceiptDialog } from './ReplaceReceiptDialog.tsx';

/** A question is answered for exactly the request it was about, even if the screen behind passes different props meanwhile. */

const pdf = (name: string) => new File(['%PDF-1.4 test'], name, { type: 'application/pdf' });
const dialog = () => within(screen.getByRole('dialog'));
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
function mount(ui: (n: number) => ReactElement) {
  const qc = client();
  const wrap = (n: number) => <QueryClientProvider client={qc}>{ui(n)}</QueryClientProvider>;
  const view = render(wrap(0));
  return { change: () => view.rerender(wrap(1)) };
}
async function chooseReceipt(user: ReturnType<typeof userEvent.setup>, date: string, amount: string) {
  await user.upload(dialog().getByLabelText(/^Receipt file/), pdf('r.pdf'));
  fireEvent.change(dialog().getByLabelText('Payment date for r.pdf'), { target: { value: date } });
  await user.type(dialog().getByLabelText('Amount paid for r.pdf'), amount);
}

describe('Attach receipt', () => {
  it('answers the folder question for the bills it asked about, not the ones the props show now', async () => {
    const sent = useFakeApi({
      user: makeUser('filer'),
      folders: [],
      openBills: [
        { vendorName: 'Palmwood', invoiceNumber: 'INV-1', docDate: '2026-12-01', totalCents: 421000 },
        { vendorName: 'Palmwood', invoiceNumber: 'INV-2', docDate: '2026-12-02', totalCents: 1000 },
        { vendorName: 'Palmwood', invoiceNumber: 'CM-1', docDate: '2026-12-03', totalCents: -21000, type: 'credit_memo' },
        { vendorName: 'Palmwood', invoiceNumber: 'CM-2', docDate: '2026-12-04', totalCents: -500, type: 'credit_memo' },
      ],
    });
    // Read now: once filed, the bills leave Open Bills.
    const ids = Object.fromEntries(sent.model.openBills.map((d: DocumentDto) => [d.invoiceNumber, d.id]));
    const id = (n: string) => ids[n] as string;
    const user = userEvent.setup();
    const { change } = mount((n) => (
      <AttachReceiptDialog
        vendorName="Palmwood"
        invoiceIds={n === 0 ? [id('INV-1')] : [id('INV-2')]}
        creditMemoIds={n === 0 ? [id('CM-1')] : [id('CM-2')]}
        onClose={() => undefined}
        onFiled={() => undefined}
      />
    ));
    await chooseReceipt(user, '2027-01-14', '4,000.00');
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    await screen.findByRole('heading', { name: 'No folder yet' });
    change();
    await user.click(dialog().getByRole('button', { name: 'Create the folder' }));
    await waitFor(() => expect(sent.bills.bundleRequests).toHaveLength(2));
    const [first, second] = sent.bills.bundleRequests.map((r) => r.body);
    expect(first).toMatchObject({ invoiceIds: [id('INV-1')], creditMemoIds: [id('CM-1')] });
    expect(second).toMatchObject({ invoiceIds: [id('INV-1')], creditMemoIds: [id('CM-1')], confirmCreateFolder: true });
  });
});

const FOLDER_ID = 'folder-2027';
const BUNDLE_ID = 'bundle-1';
const bundleFolder = (): FakeFolder => ({
  id: FOLDER_ID,
  year: 2027,
  title: 'Palmwood',
  vendorId: 'v-pm',
  items: [
    bundleItem({
      id: BUNDLE_ID,
      vendorId: 'v-pm',
      folderId: FOLDER_ID,
      year: 2027,
      receiptDate: '2027-01-14',
      receipts: [{ id: 'r-old', vendorId: 'v-pm', originalName: 'wire.pdf', docDate: '2027-01-14', totalCents: 421000 }],
      invoices: [{ id: 'i-100', vendorId: 'v-pm', invoiceNumber: 'INV-100', docDate: '2026-12-18', totalCents: 421000 }],
    }),
  ],
});
const bundleOf = (folder: FakeFolder): BundleDto => (folder.items![0] as { bundle: BundleDto }).bundle;

describe('Replace receipt', () => {
  it('answers the folder question for the bundle and receipt it asked about', async () => {
    const folder = bundleFolder();
    const sent = useFakeApi({ user: makeUser('filer'), folders: [folder], openBills: 0 });
    const bundle = bundleOf(folder);
    const user = userEvent.setup();
    const { change } = mount((n) => (
      <ReplaceReceiptDialog
        bundle={n === 0 ? bundle : { ...bundle, id: 'another-bundle' }}
        receipt={n === 0 ? bundle.receipts[0]! : { ...bundle.receipts[0]!, id: 'another-receipt' }}
        onClose={() => undefined}
      />
    ));
    await chooseReceipt(user, '2026-12-30', '4,210.00');
    await user.click(dialog().getByRole('button', { name: 'Replace it' }));
    await screen.findByRole('heading', { name: 'No folder yet' });
    change();
    await user.click(dialog().getByRole('button', { name: 'Create the folder' }));
    await waitFor(() => expect(sent.bills.bundleRequests).toHaveLength(2));
    expect(sent.bills.bundleRequests.map((r) => r.path)).toEqual([
      `/api/bundles/${BUNDLE_ID}/receipts/r-old`,
      `/api/bundles/${BUNDLE_ID}/receipts/r-old`,
    ]);
  });
});

describe('Add another receipt', () => {
  it('answers the folder question for the bundle it asked about', async () => {
    const folder = bundleFolder();
    const sent = useFakeApi({ user: makeUser('filer'), folders: [folder], openBills: 0 });
    const bundle = bundleOf(folder);
    const user = userEvent.setup();
    const { change } = mount((n) => (
      <AddReceiptDialog bundle={n === 0 ? bundle : { ...bundle, id: 'another-bundle' }} onClose={() => undefined} />
    ));
    await chooseReceipt(user, '2026-12-30', '0.00');
    await user.click(dialog().getByRole('button', { name: 'Continue' }));
    await user.click(await dialog().findByRole('button', { name: 'Yes, include them' }));
    await user.click(await dialog().findByRole('button', { name: 'Add receipt' }));
    await screen.findByRole('heading', { name: 'No folder yet' });
    change();
    await user.click(dialog().getByRole('button', { name: 'Create the folder' }));
    await waitFor(() => expect(sent.bills.bundleRequests).toHaveLength(3));
    expect(new Set(sent.bills.bundleRequests.map((r) => r.path))).toEqual(new Set([`/api/bundles/${BUNDLE_ID}/receipts`]));
  });
});

describe('Receipt amounts tidy themselves when the person leaves the box', () => {
  it.each([
    ['Attach receipt', 'Attach and file'],
    ['Replace receipt', 'Replace it'],
  ])('%s: 4210.5 shows 4,210.50 after tabbing away and 421050 cents is sent', async (which, button) => {
    const folder = bundleFolder();
    const sent = useFakeApi({
      user: makeUser('filer'),
      folders: which === 'Replace receipt' ? [folder] : [],
      openBills:
        which === 'Replace receipt' ? 0 : [{ vendorName: 'Palmwood', invoiceNumber: 'INV-1', docDate: '2026-12-01', totalCents: 421050 }],
    });
    const bundle = bundleOf(folder);
    const ids = sent.model.openBills.map((d: DocumentDto) => d.id);
    const user = userEvent.setup();
    mount(() =>
      which === 'Replace receipt' ? (
        <ReplaceReceiptDialog bundle={bundle} receipt={bundle.receipts[0]!} onClose={() => undefined} />
      ) : (
        <AttachReceiptDialog
          vendorName="Palmwood"
          invoiceIds={ids}
          creditMemoIds={[]}
          onClose={() => undefined}
          onFiled={() => undefined}
        />
      ),
    );
    await user.upload(dialog().getByLabelText(/^Receipt file/), pdf('r.pdf'));
    fireEvent.change(dialog().getByLabelText('Payment date for r.pdf'), { target: { value: '2026-12-30' } });
    await user.type(dialog().getByLabelText('Amount paid for r.pdf'), '4210.5');
    expect(dialog().getByLabelText('Amount paid for r.pdf')).toHaveValue('4210.5');
    await user.tab();
    expect(dialog().getByLabelText('Amount paid for r.pdf')).toHaveValue('4,210.50');
    await user.click(dialog().getByRole('button', { name: button }));
    await waitFor(() => expect(sent.cabinet.uploads).toHaveLength(1));
    expect(sent.cabinet.uploads[0]!.meta).toMatchObject({ kind: 'receipt', totalCents: 421050 });
  });

  it('Add another receipt: .5 shows 0.50 after tabbing away and 50 cents is sent', async () => {
    const folder = bundleFolder();
    const sent = useFakeApi({ user: makeUser('filer'), folders: [folder], openBills: 0 });
    const bundle = bundleOf(folder);
    const user = userEvent.setup();
    mount(() => <AddReceiptDialog bundle={bundle} onClose={() => undefined} />);
    await user.upload(dialog().getByLabelText(/^Receipt file/), pdf('r.pdf'));
    fireEvent.change(dialog().getByLabelText('Payment date for r.pdf'), { target: { value: '2026-12-30' } });
    await user.type(dialog().getByLabelText('Amount paid for r.pdf'), '.5');
    await user.tab();
    expect(dialog().getByLabelText('Amount paid for r.pdf')).toHaveValue('0.50');
    await user.click(dialog().getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(sent.cabinet.uploads.length).toBeGreaterThan(0));
    expect(sent.cabinet.uploads[0]!.meta).toMatchObject({ kind: 'receipt', totalCents: 50 });
  });
});
