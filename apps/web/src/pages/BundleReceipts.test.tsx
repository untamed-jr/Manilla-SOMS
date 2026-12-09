import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import type { Reading, Role } from '@manila/shared';
import { bundleItem, type FakeFolder } from '../test/cabinet.ts';
import { renderApp } from '../test/render.tsx';
import { errorBody, makeUser, server, useFakeApi } from '../test/server.ts';

const FOLDER_ID = '00000000-0000-4000-8000-0000000c0001';
const BUNDLE_ID = '00000000-0000-4000-8000-0000000d0001';

/** A Palmwood folder for 2027 holding one bundle: a receipt dated Jan 14 and the invoice it paid. */
const palmwood = (): FakeFolder => ({
  id: FOLDER_ID,
  year: 2027,
  title: 'Palmwood',
  vendorId: 'vendor-1',
  items: [
    bundleItem({
      id: BUNDLE_ID,
      vendorId: 'vendor-1',
      folderId: FOLDER_ID,
      year: 2027,
      receiptDate: '2027-01-14',
      receipts: [
        {
          id: '00000000-0000-4000-8000-0000000e0001',
          vendorId: 'vendor-1',
          originalName: 'wire.pdf',
          docDate: '2027-01-14',
          totalCents: 421000,
        },
      ],
      invoices: [
        {
          id: '00000000-0000-4000-8000-0000000e0002',
          vendorId: 'vendor-1',
          invoiceNumber: 'INV-100',
          docDate: '2026-12-18',
          totalCents: 421000,
        },
      ],
    }),
  ],
});

const openBills = () => [
  { vendorName: 'Palmwood', invoiceNumber: 'INV-400', docDate: '2026-12-20', totalCents: 1000 },
  { vendorName: 'Palmwood', invoiceNumber: 'INV-500', docDate: '2026-12-22', totalCents: 2000 },
  { vendorName: 'Ironbark', invoiceNumber: 'INV-900', docDate: '2026-12-22', totalCents: 3000 },
];

const pdf = (name: string) => new File(['%PDF-1.4 test'], name, { type: 'application/pdf' });
const dialog = () => within(screen.getByRole('dialog'));

async function openFolder(role: Role = 'filer', extra: Parameters<typeof useFakeApi>[0] = {}) {
  const sent = useFakeApi({ user: makeUser(role), folders: [palmwood()], openBills: openBills(), ...extra });
  const user = userEvent.setup();
  renderApp(`/folders/${FOLDER_ID}`);
  await screen.findByRole('heading', { level: 1, name: 'Palmwood' });
  await screen.findByText('Receipt Jan 14, 2027');
  return { sent, user };
}

/** Chooses one receipt. The amount is required; $0.00 keeps an added receipt from changing what the bundle adds up to. */
async function chooseReceipt(user: ReturnType<typeof userEvent.setup>, name: string, date: string, amount = '0.00') {
  await user.upload(dialog().getByLabelText(/^Receipt file/), pdf(name));
  fireEvent.change(dialog().getByLabelText(`Payment date for ${name}`), { target: { value: date } });
  if (amount) await user.type(dialog().getByLabelText(`Amount paid for ${name}`), amount);
}

describe('Adding another receipt to a bundle', () => {
  it('shows the server question first, then the invoice choice, then sends one request with everything', async () => {
    const { sent, user } = await openFolder();
    await user.click(screen.getByRole('button', { name: 'Add another receipt' }));
    // $20.00 pays INV-500 exactly, so the whole bundle still adds up.
    await chooseReceipt(user, 'second.pdf', '2027-02-03', '20.00');
    await user.click(dialog().getByRole('button', { name: 'Continue' }));

    // The first request is the question: no flag, no invoices, and the server changes nothing.
    expect(await screen.findByText('This bundle already has a receipt. Did you mean to include two?')).toBeInTheDocument();
    expect(sent.bills.bundleRequests).toHaveLength(1);
    expect(sent.bills.bundleRequests[0]).toMatchObject({ method: 'POST', body: { invoiceIds: [] } });
    expect(sent.bills.bundleRequests[0]!.body).not.toHaveProperty('confirmMultipleReceipts');

    await user.click(dialog().getByRole('button', { name: 'Yes, include them' }));
    // Nothing has been sent yet; the invoice choice comes first.
    expect(await dialog().findByRole('heading', { name: 'Which invoices does this receipt pay?' })).toBeInTheDocument();
    expect(sent.bills.bundleRequests).toHaveLength(1);
    // The bundle's own invoice is shown as included; only this vendor's open bills can be added; none is ticked.
    expect(dialog().getByText('INV-100')).toBeInTheDocument();
    expect(dialog().getByText('Already included')).toBeInTheDocument();
    const boxes = await dialog().findAllByRole('checkbox');
    expect(boxes.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Select invoice INV-400 from Palmwood',
      'Select invoice INV-500 from Palmwood',
    ]);
    expect(boxes.every((b) => !(b as HTMLInputElement).checked)).toBe(true);
    expect(sent.bills.listRequests.at(-1)).toMatch(/^\?vendorId=/);

    await user.click(boxes[1]!);
    await user.click(dialog().getByRole('button', { name: 'Add receipt' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    // Exactly one more request, carrying the receipt, the extra invoice and the flag.
    expect(sent.bills.bundleRequests).toHaveLength(2);
    const final = sent.bills.bundleRequests[1]!;
    expect(final.path).toBe(`/api/bundles/${BUNDLE_ID}/receipts`);
    expect(final.body.confirmMultipleReceipts).toBe(true);
    expect(final.body.invoiceIds).toHaveLength(1);
    expect(final.body.creditMemoIds).toEqual([]);
    expect(final.body).not.toHaveProperty('confirmAmountMismatch');
    expect(final.body.receiptId).toBe(sent.bills.bundleRequests[0]!.body.receiptId);
    expect(sent.cabinet.uploads).toHaveLength(1);
    expect(sent.cabinet.uploads[0]!.meta).toEqual({ kind: 'receipt', vendorName: 'Palmwood', paymentDate: '2027-02-03', totalCents: 2000 });

    // The folder shows the bundle with its new receipt and invoice; the open bill left Open Bills.
    await screen.findByText('2 invoices');
    await user.click(screen.getByRole('button', { name: /Palmwood/ }));
    expect(screen.getByRole('link', { name: /wire.pdf/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /second.pdf/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /INV-500|inv-500/ })).toBeInTheDocument();
  });

  it('adds the receipt with no extra invoices when none is ticked', async () => {
    const { sent, user } = await openFolder();
    await user.click(screen.getByRole('button', { name: 'Add another receipt' }));
    await chooseReceipt(user, 'second.pdf', '2027-02-03');
    await user.click(dialog().getByRole('button', { name: 'Continue' }));
    await user.click(await dialog().findByRole('button', { name: 'Yes, include them' }));
    await user.click(await dialog().findByRole('button', { name: 'Add receipt' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(sent.bills.bundleRequests[1]!.body).toMatchObject({ invoiceIds: [], confirmMultipleReceipts: true });
    await screen.findByText('Receipt Jan 14, 2027');
  });

  it('stops at the question when the person cancels, and the bundle is unchanged', async () => {
    const { sent, user } = await openFolder();
    await user.click(screen.getByRole('button', { name: 'Add another receipt' }));
    await chooseReceipt(user, 'second.pdf', '2027-02-03');
    await user.click(dialog().getByRole('button', { name: 'Continue' }));
    await screen.findByText('This bundle already has a receipt. Did you mean to include two?');
    await user.click(dialog().getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(sent.bills.bundleRequests).toHaveLength(1);
    expect(screen.getByText('1 invoice')).toBeInTheDocument();
  });

  it('tells the person when the dialog is closed after the receipt was saved', async () => {
    const { user } = await openFolder();
    await user.click(screen.getByRole('button', { name: 'Add another receipt' }));
    await user.click(dialog().getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('The receipt was saved but is not attached to a bill yet.')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add another receipt' }));
    await chooseReceipt(user, 'second.pdf', '2027-02-03');
    await user.click(dialog().getByRole('button', { name: 'Continue' }));
    await screen.findByText('This bundle already has a receipt. Did you mean to include two?');
    await user.click(dialog().getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByText('The receipt was saved but is not attached to a bill yet.')).toHaveAttribute('role', 'status');
    await user.click(screen.getByRole('button', { name: 'Add another receipt' }));
    expect(screen.queryByText('The receipt was saved but is not attached to a bill yet.')).not.toBeInTheDocument();
  });

  it('shows the server wording for a bundle that already has two receipts', async () => {
    const { user } = await openFolder();
    server.use(
      http.post(`/api/bundles/${BUNDLE_ID}/receipts`, () =>
        errorBody('MULTIPLE_RECEIPTS', 'This bundle already has 2 receipts. Did you mean to add another?', 409),
      ),
    );
    await user.click(screen.getByRole('button', { name: 'Add another receipt' }));
    await chooseReceipt(user, 'third.pdf', '2027-02-03');
    await user.click(dialog().getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('This bundle already has 2 receipts. Did you mean to add another?')).toBeInTheDocument();
  });

  it('shows a refusal in the dialog, keeps the saved receipt, and does not upload it again on retry', async () => {
    const { sent, user } = await openFolder();
    let refuse = true;
    server.use(
      http.post(`/api/bundles/${BUNDLE_ID}/receipts`, () => {
        if (!refuse) return undefined;
        refuse = false;
        return errorBody('MIXED_VENDORS', 'All invoices and receipts in a bundle must be from the same vendor.', 409);
      }),
    );
    await user.click(screen.getByRole('button', { name: 'Add another receipt' }));
    await chooseReceipt(user, 'second.pdf', '2027-02-03');
    await user.click(dialog().getByRole('button', { name: 'Continue' }));
    expect(await dialog().findByRole('alert')).toHaveTextContent('All invoices and receipts in a bundle must be from the same vendor.');
    await user.click(dialog().getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('This bundle already has a receipt. Did you mean to include two?')).toBeInTheDocument();
    expect(sent.cabinet.uploads).toHaveLength(1);
  });

  it('sends an upload key with each receipt file, and the same one again when the reply was lost', async () => {
    const { sent, user } = await openFolder('filer', { dropUploadReplies: 1 });
    await user.click(screen.getByRole('button', { name: 'Add another receipt' }));
    await chooseReceipt(user, 'second.pdf', '2027-02-03');
    await user.click(dialog().getByRole('button', { name: 'Continue' }));
    expect(await dialog().findByRole('alert')).toHaveTextContent('Manila could not reach the server. Check your connection and try again.');
    await user.click(dialog().getByRole('button', { name: 'Continue' }));
    await screen.findByText('This bundle already has a receipt. Did you mean to include two?');
    expect(sent.cabinet.origins).toHaveLength(2);
    expect(sent.cabinet.origins[0]!.uploadKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(sent.cabinet.origins[1]!.uploadKey).toBe(sent.cabinet.origins[0]!.uploadKey);
    expect(sent.cabinet.origins.every((o) => o.source === undefined)).toBe(true); // a receipt window has no scan
  });

  it('shows a refusal of the final request in the dialog and keeps it open', async () => {
    const { user } = await openFolder();
    await user.click(screen.getByRole('button', { name: 'Add another receipt' }));
    await chooseReceipt(user, 'second.pdf', '2027-02-03');
    await user.click(dialog().getByRole('button', { name: 'Continue' }));
    await user.click(await dialog().findByRole('button', { name: 'Yes, include them' }));
    const box = (await dialog().findAllByRole('checkbox'))[0]!;
    await user.click(box);
    server.use(
      http.post(`/api/bundles/${BUNDLE_ID}/receipts`, () =>
        errorBody(
          'INVOICE_NOT_OPEN',
          'One of these bills is no longer in Open Bills. Someone may have just filed it. Refresh and try again.',
          409,
        ),
      ),
    );
    await user.click(dialog().getByRole('button', { name: 'Add receipt' }));
    expect(await dialog().findByRole('alert')).toHaveTextContent('One of these bills is no longer in Open Bills.');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('drops a ticked bill that was filed behind the screen, and retries without it', async () => {
    const { sent, user } = await openFolder();
    await user.click(screen.getByRole('button', { name: 'Add another receipt' }));
    await chooseReceipt(user, 'second.pdf', '2027-02-03');
    await user.click(dialog().getByRole('button', { name: 'Continue' }));
    await user.click(await dialog().findByRole('button', { name: 'Yes, include them' }));
    await user.click((await dialog().findAllByRole('checkbox'))[0]!);
    const at = sent.model.openBills.findIndex((d) => d.invoiceNumber === 'INV-400');
    sent.model.openBills.splice(at, 1);
    await user.click(dialog().getByRole('button', { name: 'Add receipt' }));
    expect(await dialog().findByRole('alert')).toHaveTextContent('Refresh and try again.');
    await waitFor(() => expect(dialog().queryByRole('checkbox', { name: 'Select invoice INV-400 from Palmwood' })).not.toBeInTheDocument());
    await user.click(dialog().getByRole('button', { name: 'Add receipt' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(sent.bills.bundleRequests.at(-1)!.body.invoiceIds).toEqual([]);
    expect(sent.cabinet.uploads).toHaveLength(1);
  });

  it('lets credit memos be ticked with the extra invoices, and sends them apart', async () => {
    const { sent, user } = await openFolder('filer', {
      openBills: [
        ...openBills(),
        { vendorName: 'Palmwood', invoiceNumber: 'CM-7', type: 'credit_memo', docDate: '2026-12-21', totalCents: -500 },
      ],
    });
    await user.click(screen.getByRole('button', { name: 'Add another receipt' }));
    // INV-400 ($10.00) minus CM-7 ($5.00).
    await chooseReceipt(user, 'second.pdf', '2027-02-03', '5.00');
    await user.click(dialog().getByRole('button', { name: 'Continue' }));
    await user.click(await screen.findByRole('button', { name: 'Yes, include them' }));
    const boxes = await dialog().findAllByRole('checkbox');
    expect(boxes.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Select credit memo CM-7 from Palmwood',
      'Select invoice INV-400 from Palmwood',
      'Select invoice INV-500 from Palmwood',
    ]);
    // The credit memo's amount is read out as a credit, not a bare minus sign.
    expect(within(screen.getByRole('list', { name: 'Open bills from Palmwood' })).getByText('credit of $5.00')).toHaveClass('sr-only');
    await user.click(boxes[0]!);
    await user.click(boxes[1]!);
    await user.click(dialog().getByRole('button', { name: 'Add receipt' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const final = sent.bills.bundleRequests.at(-1)!.body;
    const id = (n: string) => sent.model.everyDocument().find((d) => d.invoiceNumber === n)!.id;
    expect(final).toMatchObject({ invoiceIds: [id('INV-400')], creditMemoIds: [id('CM-7')], confirmMultipleReceipts: true });
    expect(final).not.toHaveProperty('confirmAmountMismatch');
    await screen.findByText('2 invoices, 1 credit memo');
  });

  it('asks the amount question about the whole bundle after the second receipt, and adds only on Attach anyway', async () => {
    const { sent, user } = await openFolder();
    await user.click(screen.getByRole('button', { name: 'Add another receipt' }));
    await chooseReceipt(user, 'second.pdf', '2027-02-03', '10.00');
    await user.click(dialog().getByRole('button', { name: 'Continue' }));
    await user.click(await screen.findByRole('button', { name: 'Yes, include them' }));
    await user.click(await screen.findByRole('button', { name: 'Add receipt' }));
    const sentence = 'The receipts add up to $4,220.00, but the bills in this bundle come to $4,210.00. Attach anyway?';
    expect(await screen.findByRole('heading', { name: 'Amounts do not match' })).toBeInTheDocument();
    expect(dialog().getByText(sentence)).toBeInTheDocument();
    expect(sent.bills.bundleRequests).toHaveLength(2);
    // Go back returns to the invoice choice and sends nothing.
    await user.click(dialog().getByRole('button', { name: 'Go back' }));
    expect(await screen.findByRole('heading', { name: 'Which invoices does this receipt pay?' })).toBeInTheDocument();
    expect(sent.bills.bundleRequests).toHaveLength(2);
    await user.click(dialog().getByRole('button', { name: 'Add receipt' }));
    await screen.findByText(sentence);
    expect(sent.bills.bundleRequests[2]!.body).not.toHaveProperty('confirmAmountMismatch');
    await user.click(dialog().getByRole('button', { name: 'Attach anyway' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(sent.bills.bundleRequests).toHaveLength(4);
    expect(sent.bills.bundleRequests[3]!.body).toMatchObject({ confirmMultipleReceipts: true, confirmAmountMismatch: true });
    expect(sent.cabinet.uploads).toHaveLength(1);
  });

  it('hides Add another receipt and Replace receipt from a viewer', async () => {
    const { user } = await openFolder('viewer');
    expect(screen.queryByRole('button', { name: 'Add another receipt' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Palmwood/ }));
    expect(screen.queryByRole('button', { name: /Replace receipt/ })).not.toBeInTheDocument();
  });
});

describe('Replacing a receipt', () => {
  async function startReplace() {
    const page = await openFolder();
    await page.user.click(screen.getByRole('button', { name: /Palmwood/ }));
    await page.user.click(screen.getByRole('button', { name: /Replace receipt/ }));
    return page;
  }

  it('uploads the new receipt and swaps it in with one request', async () => {
    const { sent, user } = await startReplace();
    expect(dialog().getByRole('heading', { name: 'Replace receipt' })).toBeInTheDocument();
    await chooseReceipt(user, 'right.pdf', '2027-01-15', '4,210');
    await user.click(dialog().getByRole('button', { name: 'Replace it' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(sent.cabinet.uploads).toHaveLength(1);
    expect(sent.cabinet.uploads[0]!.meta).toEqual({
      kind: 'receipt',
      vendorName: 'Palmwood',
      paymentDate: '2027-01-15',
      totalCents: 421000,
    });
    expect(sent.bills.bundleRequests).toHaveLength(1);
    const call = sent.bills.bundleRequests[0]!;
    expect(call.method).toBe('PUT');
    expect(call.path).toBe(`/api/bundles/${BUNDLE_ID}/receipts/00000000-0000-4000-8000-0000000e0001`);
    expect(Object.keys(call.body)).toEqual(['newReceiptId']);

    await screen.findByText('Receipt Jan 15, 2027');
    expect(screen.queryByRole('link', { name: /wire.pdf/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /right.pdf/ })).toBeInTheDocument();
  });

  it('asks the amount question when the new receipt does not match, and replaces only on Attach anyway', async () => {
    const { sent, user } = await startReplace();
    await chooseReceipt(user, 'right.pdf', '2027-01-15', '4,000.00');
    await user.click(dialog().getByRole('button', { name: 'Replace it' }));
    const sentence = 'The receipt says $4,000.00, but the bills in this bundle come to $4,210.00. Attach anyway?';
    expect(await screen.findByText(sentence)).toBeInTheDocument();
    expect(sent.bills.bundleRequests[0]!.body).toEqual({ newReceiptId: expect.any(String) });
    await user.click(dialog().getByRole('button', { name: 'Go back' }));
    expect(await screen.findByRole('heading', { name: 'Replace receipt' })).toBeInTheDocument();
    expect(sent.bills.bundleRequests).toHaveLength(1);
    await user.click(dialog().getByRole('button', { name: 'Replace it' }));
    await user.click(await screen.findByRole('button', { name: 'Attach anyway' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(sent.bills.bundleRequests).toHaveLength(3);
    expect(sent.bills.bundleRequests[1]!.body).not.toHaveProperty('confirmAmountMismatch');
    expect(sent.bills.bundleRequests[2]!.body).toMatchObject({ confirmAmountMismatch: true });
    expect(sent.cabinet.uploads).toHaveLength(1);
    await screen.findByText('Receipt Jan 15, 2027');
  });

  it('shows the server refusal plainly, and a retry does not upload the receipt twice', async () => {
    const { sent, user } = await startReplace();
    let refuse = true;
    server.use(
      http.put(`/api/bundles/${BUNDLE_ID}/receipts/:receiptId`, () => {
        if (!refuse) return undefined;
        refuse = false;
        return errorBody('MIXED_VENDORS', 'All invoices and receipts in a bundle must be from the same vendor.', 409);
      }),
    );
    await chooseReceipt(user, 'right.pdf', '2027-01-15', '4,210.00');
    await user.click(dialog().getByRole('button', { name: 'Replace it' }));
    expect(await dialog().findByRole('alert')).toHaveTextContent('All invoices and receipts in a bundle must be from the same vendor.');
    expect(dialog().getByRole('alert')).toHaveTextContent('The receipt was saved but has not replaced the old one yet.');
    await user.click(dialog().getByRole('button', { name: 'Replace it' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(sent.cabinet.uploads).toHaveLength(1);
    // The refused try never reached the fake; the retry did, with the receipt that was already saved.
    expect(sent.bills.bundleRequests).toHaveLength(1);
  });

  it('keeps a saved receipt: the file box is switched off and says so', async () => {
    const { user } = await startReplace();
    server.use(
      http.put(`/api/bundles/${BUNDLE_ID}/receipts/:receiptId`, () =>
        errorBody('MIXED_VENDORS', 'All invoices and receipts in a bundle must be from the same vendor.', 409),
      ),
    );
    await chooseReceipt(user, 'right.pdf', '2027-01-15');
    await user.click(dialog().getByRole('button', { name: 'Replace it' }));
    await dialog().findByRole('alert');
    expect(dialog().getByLabelText('Receipt file')).toBeDisabled();
    expect(dialog().getByText(/This receipt is saved and will be used/)).toBeInTheDocument();
    expect(dialog().getByRole('button', { name: 'Remove right.pdf' })).toBeDisabled();
  });

  it('does nothing when the file picker is closed without a choice', async () => {
    await startReplace();
    fireEvent.change(dialog().getByLabelText('Receipt file'), { target: { files: [] } });
    expect(dialog().queryByLabelText(/^Payment date/)).not.toBeInTheDocument();
  });

  it('shows a receipt that is already on another bundle with the bundle named', async () => {
    const { user } = await startReplace();
    const message = 'This receipt is already attached to the Palmwood bundle paid on 2027-01-03. A receipt can belong to only one bundle.';
    server.use(
      http.put(`/api/bundles/${BUNDLE_ID}/receipts/:receiptId`, () => errorBody('RECEIPT_IN_USE', message, 409, { bundleId: 'x' })),
    );
    await chooseReceipt(user, 'right.pdf', '2027-01-15');
    await user.click(dialog().getByRole('button', { name: 'Replace it' }));
    expect(await dialog().findByRole('alert')).toHaveTextContent(message);
  });

  it('needs a payment date before anything is uploaded', async () => {
    const { sent, user } = await startReplace();
    await user.upload(dialog().getByLabelText(/^Receipt file/), pdf('right.pdf'));
    await user.click(dialog().getByRole('button', { name: 'Replace it' }));
    expect(await dialog().findByRole('alert')).toHaveTextContent('Enter the payment date for right.pdf.');
    expect(sent.cabinet.uploads).toHaveLength(0);
  });

  it('keeps only one receipt in the box when a different file is chosen', async () => {
    const { user } = await startReplace();
    await user.upload(dialog().getByLabelText(/^Receipt file/), pdf('one.pdf'));
    await user.upload(dialog().getByLabelText(/^Receipt file/), pdf('two.pdf'));
    expect(dialog().queryByLabelText('Payment date for one.pdf')).not.toBeInTheDocument();
    expect(dialog().getByLabelText('Payment date for two.pdf')).toBeInTheDocument();
  });
});

describe('Reading a receipt file in the receipt windows (plan 3)', () => {
  const receiptRead: Reading = {
    status: 'read',
    type: 'receipt',
    fromPicture: false,
    parts: null,
    fields: { vendorName: 'Palmwood', number: null, date: '2027-02-03', poNumber: null, totalCents: 2000, paidInvoiceNumbers: ['INV-500'] },
  };

  it('fills a blank payment date and amount with the Read by Manila tag, and the tag goes when the person edits the box', async () => {
    const { sent, user } = await openFolder('filer', { reader: { answer: receiptRead } });
    await user.click(screen.getByRole('button', { name: 'Add another receipt' }));
    await user.upload(dialog().getByLabelText(/^Receipt file/), pdf('second.pdf'));
    await waitFor(() => expect(dialog().getByLabelText('Payment date for second.pdf')).toHaveValue('2027-02-03'));
    expect(dialog().getByLabelText('Amount paid for second.pdf')).toHaveValue('20.00');
    expect(dialog().getAllByText('Read by Manila')).toHaveLength(2);
    expect(sent.reads).toEqual([{ name: 'second.pdf', source: 'upload' }]);
    await user.type(dialog().getByLabelText('Amount paid for second.pdf'), '5');
    expect(dialog().getAllByText('Read by Manila')).toHaveLength(1);
  });

  it('never changes a box the person filled before the reading arrived', async () => {
    let release!: () => void;
    const { user } = await openFolder('filer', { reader: { answer: receiptRead, hold: new Promise<void>((r) => (release = r)) } });
    await user.click(screen.getByRole('button', { name: 'Add another receipt' }));
    await user.upload(dialog().getByLabelText(/^Receipt file/), pdf('second.pdf'));
    fireEvent.change(dialog().getByLabelText('Payment date for second.pdf'), { target: { value: '2027-03-09' } });
    release();
    await waitFor(() => expect(dialog().getByLabelText('Amount paid for second.pdf')).toHaveValue('20.00'));
    expect(dialog().getByLabelText('Payment date for second.pdf')).toHaveValue('2027-03-09');
    expect(dialog().getAllByText('Read by Manila')).toHaveLength(1);
  });
});

describe('Suggested invoices in Add another receipt (spec 5.4)', () => {
  it('marks the suggested open bill in the invoice step and ticks it only on Accept suggestions', async () => {
    const bills = openBills().map((b, i) => ({ ...b, id: `bill-${i}` }));
    const { sent, user } = await openFolder('filer', {
      openBills: bills,
      reader: { suggestions: { '*': { invoiceIds: ['bill-1'], creditMemoIds: [] } } },
    });
    await user.click(screen.getByRole('button', { name: 'Add another receipt' }));
    await chooseReceipt(user, 'second.pdf', '2027-02-03', '20.00');
    await user.click(dialog().getByRole('button', { name: 'Continue' }));
    await user.click(await dialog().findByRole('button', { name: 'Yes, include them' }));
    await dialog().findByRole('heading', { name: 'Which invoices does this receipt pay?' });
    expect(await dialog().findByText('Suggested')).toBeInTheDocument();
    const boxes = dialog().getAllByRole('checkbox');
    expect(boxes[0]).toHaveAccessibleName(/INV-500/);
    expect(boxes.every((b) => !(b as HTMLInputElement).checked)).toBe(true);
    await user.click(dialog().getByRole('button', { name: 'Accept suggestions' }));
    expect(dialog().getByRole('checkbox', { name: /INV-500/ })).toBeChecked();
    expect(dialog().getByRole('checkbox', { name: /INV-400/ })).not.toBeChecked();
    expect(sent.bills.bundleRequests).toHaveLength(1); // only the first question, nothing new from accepting
  });
});
