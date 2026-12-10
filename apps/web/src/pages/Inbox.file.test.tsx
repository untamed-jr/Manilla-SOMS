import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import {
  EMAIL_ALREADY_FILED_MESSAGE,
  FILED_TAG,
  FORWARD_FAILED_MESSAGE,
  rehabPrompt,
  RECEIPT_WAITING_TAG,
  type BillHold,
  type ReadFields,
  type Reading,
  type ReadType,
  type Role,
} from '@manila/shared';
import type { FakeBill } from '../test/bills.ts';
import type { FakeFolder } from '../test/cabinet.ts';
import type { FakeOptions } from '../test/fakeApi.ts';
import type { FakeEmail } from '../test/inbox.ts';
import { renderApp } from '../test/render.tsx';
import { makeUser, useFakeApi } from '../test/server.ts';

/** File this and Attach to bills from the Inbox tray (plan 4, task 7; spec 6.2 to 6.4). */

const fields = (over: Partial<ReadFields> = {}): ReadFields => ({
  vendorName: 'Palmwood',
  number: '123456',
  date: '2027-01-05',
  poNumber: '12345PM',
  totalCents: 421000,
  paidInvoiceNumbers: [],
  ...over,
});
const read = (type: ReadType | null, over: Partial<ReadFields> = {}): Reading => ({
  status: 'read',
  type,
  fields: fields(over),
  fromPicture: false,
  parts: null,
});

const INVOICE_EMAIL: FakeEmail = {
  uid: 1,
  subject: 'Invoice 123456',
  attachments: [
    { part: '2', filename: 'inv-123456.pdf', mime: 'application/pdf', size: 52_000 },
    { part: '3', filename: 'terms.docx', mime: 'application/msword', size: 2048 },
  ],
};
/** A receipt with no attachment: its own text is the receipt (spec 6.3). */
const BODY_RECEIPT: FakeEmail = { uid: 2, subject: 'Payment received', label: 'receipt', text: 'Paid in full. Thank you.' };
const RECEIPT_WITH_FILE: FakeEmail = {
  uid: 3,
  subject: 'Your receipt',
  label: 'receipt',
  attachments: [{ part: '2', filename: 'receipt.pdf', mime: 'application/pdf', size: 9000 }],
};

const hold: BillHold = { askedBy: 'Dana', notes: null, byUserId: 'u1', byName: 'Dana', at: '2026-12-20T10:00:00.000Z' };
const bills = (): FakeBill[] => [
  { vendorName: 'Palmwood', invoiceNumber: 'INV-100', docDate: '2026-12-18', totalCents: 421000 },
  { vendorName: 'Palmwood', invoiceNumber: 'INV-HELD', docDate: '2026-12-19', totalCents: 421000, hold },
];
const folders = (): FakeFolder[] => [{ id: 'palmwood-2027', year: 2027, title: 'Palmwood', vendorId: 'vendor-palmwood' }];

async function openEmail(subject: string, role: Role = 'filer', extra: Partial<FakeOptions> = {}, emails: FakeEmail[] = [INVOICE_EMAIL]) {
  const { inbox, ...rest } = extra;
  const sent = useFakeApi({
    user: makeUser(role),
    openBills: bills(),
    folders: folders(),
    inbox: { emails, reading: read('invoice'), ...inbox },
    ...rest,
  });
  const user = userEvent.setup();
  renderApp('/inbox');
  await user.click(await screen.findByRole('button', { name: new RegExp(subject) }));
  const view = await screen.findByRole('region', { name: 'Open email' });
  await within(view).findByRole('heading', { name: subject });
  return { sent, user, view };
}
const dialog = () => within(screen.getByRole('dialog'));
const attachmentRow = (view: HTMLElement, name: string) =>
  within(view)
    .getAllByRole('listitem')
    .find((li) => li.querySelector('.mail-attachment__name')?.textContent === name)!;
const fileThis = (view: HTMLElement) => within(attachmentRow(view, 'inv-123456.pdf')).getByRole('button', { name: /File this/ });
const save = (user: ReturnType<typeof userEvent.setup>) => user.click(dialog().getByRole('button', { name: 'Save' }));
const vendorIs = (name: string) => waitFor(() => expect(dialog().getByLabelText('Vendor')).toHaveValue(name));

describe('File this: from an attachment', () => {
  it('is offered for a PDF or a picture and not for another kind of file', async () => {
    const { view } = await openEmail('Invoice 123456');
    expect(within(attachmentRow(view, 'inv-123456.pdf')).getByRole('button', { name: /File this/ })).toBeInTheDocument();
    expect(within(attachmentRow(view, 'terms.docx')).queryByRole('button', { name: /File this/ })).not.toBeInTheDocument();
  });

  it('reads through the tray route, shows the file instead of a picker, and fills the boxes', async () => {
    const { sent, user, view } = await openEmail('Invoice 123456');
    await user.click(fileThis(view));
    expect(await dialog().findByText('inv-123456.pdf')).toBeInTheDocument();
    expect(dialog().queryByLabelText('Choose a file')).not.toBeInTheDocument();
    await vendorIs('Palmwood');
    expect(dialog().getByRole('radio', { name: 'Invoice' })).toBeChecked();
    expect(dialog().getByLabelText('Invoice number')).toHaveValue('123456');
    expect(sent.inbox.reads).toEqual([{ ref: expect.objectContaining({ folder: 'INBOX', uid: 1 }), part: '2' }]);
    expect(sent.reads).toHaveLength(0);
  });

  it('saves through /api/inbox/file with the email and part, and no upload key or file upload', async () => {
    const { sent, user, view } = await openEmail('Invoice 123456');
    await user.click(fileThis(view));
    await vendorIs('Palmwood');
    await save(user);
    await waitFor(() => expect(sent.inbox.files).toHaveLength(1));
    const file = sent.inbox.files[0]!;
    expect(file.ref).toMatchObject({ folder: 'INBOX', uid: 1 });
    expect(file.part).toBe('2');
    expect(file.meta).toMatchObject({
      kind: 'invoice',
      vendorName: 'Palmwood',
      invoiceNumber: '123456',
      poNumber: '12345PM',
      totalCents: 421000,
    });
    expect(file.meta).not.toHaveProperty('uploadKey');
    expect(file.meta).not.toHaveProperty('source');
    expect(sent.cabinet.uploads).toHaveLength(0);
  });

  it('names the real filed folder for a Filer, who cannot read the settings page', async () => {
    const { user, view } = await openEmail('Invoice 123456', 'filer', {
      inbox: { afterFiling: 'moved', settings: { mail_filed_folder: 'Filed 2026' } },
    });
    await user.click(fileThis(view));
    await vendorIs('Palmwood');
    await save(user);
    expect(await screen.findByText('Saved. The email moved to Filed 2026.')).toBeInTheDocument();
  });

  it.each([
    ['moved', 'Saved. The email moved to RECEIVED.'],
    ['waiting_to_move', 'Saved. The email will move to RECEIVED when the mailbox answers.'],
    ['stays', 'Saved.'],
  ] as const)('says what happened to the email: %s', async (afterFiling, sentence) => {
    const { user, view } = await openEmail('Invoice 123456', 'filer', { inbox: { afterFiling } });
    await user.click(fileThis(view));
    await vendorIs('Palmwood');
    await save(user);
    expect(await screen.findByText(sentence)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it("names the filed folder by its real name when an Admin's setting is read", async () => {
    const { user, view } = await openEmail('Invoice 123456', 'admin', { inbox: { settings: { mail_filed_folder: 'Archive' } } });
    await user.click(fileThis(view));
    await vendorIs('Palmwood');
    await save(user);
    expect(await screen.findByText('Saved. The email moved to Archive.')).toBeInTheDocument();
  });

  it('asks the vendor question and repeats the same request with the answer', async () => {
    const { sent, user, view } = await openEmail('Invoice 123456', 'filer', {
      inbox: { reading: read('invoice', { vendorName: 'Zeta Parts' }) },
    });
    await user.click(fileThis(view));
    await vendorIs('Zeta Parts');
    await save(user);
    expect(await screen.findByRole('heading', { name: 'Which vendor?' })).toBeInTheDocument();
    expect(sent.inbox.files[0]!.meta).not.toHaveProperty('confirmNewVendor');
    await user.click(screen.getByRole('button', { name: 'Create new vendor' }));
    await waitFor(() => expect(sent.inbox.files).toHaveLength(2));
    expect(sent.inbox.files[1]).toMatchObject({ part: '2', meta: { vendorName: 'Zeta Parts', confirmNewVendor: true } });
  });

  it('asks the folder question and repeats the same request with the answer', async () => {
    const { sent, user, view } = await openEmail('Invoice 123456', 'filer', {
      folders: [],
      inbox: { reading: read('invoice', { totalCents: 0 }) },
    });
    await user.click(fileThis(view));
    await vendorIs('Palmwood');
    expect(dialog().getByRole('radio', { name: 'File directly' })).toBeChecked();
    await save(user);
    expect(await screen.findByRole('heading', { name: 'No folder yet' })).toBeInTheDocument();
    expect(sent.inbox.files[0]!.meta).not.toHaveProperty('confirmCreateFolder');
    await user.click(screen.getByRole('button', { name: 'Create the folder' }));
    await waitFor(() => expect(sent.inbox.files).toHaveLength(2));
    expect(sent.inbox.files[1]).toMatchObject({ part: '2', meta: { confirmCreateFolder: true } });
  });

  it('offers a split and saves part 1 then part 2 through the tray route', async () => {
    const two: Reading = {
      status: 'read',
      type: 'invoice',
      fields: fields(),
      fromPicture: false,
      parts: [
        { first: 1, last: 2, type: 'invoice', fields: fields({ number: '100' }) },
        { first: 3, last: 4, type: 'invoice', fields: fields({ number: '101' }) },
      ],
    };
    const { sent, user, view } = await openEmail('Invoice 123456', 'filer', { inbox: { reading: two } });
    await user.click(fileThis(view));
    await user.click(await dialog().findByRole('button', { name: 'Make 2 separate documents' }));
    await save(user);
    await screen.findByRole('heading', { name: 'Document 2 of 2: pages 3 to 4' });
    await save(user);
    await waitFor(() => expect(sent.inbox.files).toHaveLength(2));
    expect(sent.inbox.files.map((f) => f.meta.split)).toEqual([
      { first: 1, last: 2 },
      { first: 3, last: 4 },
    ]);
    expect(sent.inbox.files.every((f) => f.part === '2' && !('uploadKey' in f.meta))).toBe(true);
    expect(sent.cabinet.uploads).toHaveLength(0);
  });

  it('shows Filed instead of File this for an attachment that is filed', async () => {
    const { view } = await openEmail('Invoice 123456', 'filer', {}, [{ ...INVOICE_EMAIL, filedParts: [{ part: '2', split: null }] }]);
    const row = within(attachmentRow(view, 'inv-123456.pdf'));
    expect(row.getByText(FILED_TAG)).toBeInTheDocument();
    expect(row.queryByRole('button', { name: /File this/ })).not.toBeInTheDocument();
  });

  it('still offers File this and Done when only part 1 of a 2-part PDF is saved', async () => {
    const partly = { ...INVOICE_EMAIL, filedParts: [{ part: '2', split: { first: 1, last: 1 } }], filedAttachments: [] };
    const { view } = await openEmail('Invoice 123456', 'filer', {}, [partly]);
    const row = within(attachmentRow(view, 'inv-123456.pdf'));
    expect(row.queryByText(FILED_TAG)).not.toBeInTheDocument();
    expect(row.getByRole('button', { name: /File this/ })).toBeInTheDocument();
    expect(screen.getByText('0 of 2 attachments filed.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Done with this email' })).toBeInTheDocument();
  });

  it('shows the already-filed message and reads the tray again', async () => {
    const { sent, user, view } = await openEmail('Invoice 123456', 'filer', {
      inbox: { refusal: { code: 'EMAIL_ALREADY_FILED', message: EMAIL_ALREADY_FILED_MESSAGE, status: 409 } },
    });
    await user.click(fileThis(view));
    await vendorIs('Palmwood');
    const before = sent.inbox.listRequests.length;
    await save(user);
    expect(await dialog().findByRole('alert')).toHaveTextContent(EMAIL_ALREADY_FILED_MESSAGE);
    await waitFor(() => expect(sent.inbox.listRequests.length).toBeGreaterThan(before));
  });
});

describe('Forward to rehab (spec 6.4)', () => {
  const REHAB = { settings: { rehab_forward_address: 'rehab@example.com' } };
  type Inbox = NonNullable<FakeOptions['inbox']>;
  async function fileInvoice(inbox: Partial<Inbox> = {}, over: Partial<ReadFields> = {}, type: ReadType = 'invoice') {
    const opened = await openEmail('Invoice 123456', 'admin', { inbox: { ...REHAB, reading: read(type, over), ...inbox } });
    await opened.user.click(fileThis(opened.view));
    await vendorIs('Palmwood');
    await save(opened.user);
    return opened;
  }
  const rehabBox = () => dialog().findByRole('checkbox', { name: rehabPrompt('rehab@example.com') });

  it('is ticked for 12345PM, shows the subject without the PO, and sends only when Done is pressed', async () => {
    const { sent, user } = await fileInvoice();
    expect(await rehabBox()).toBeChecked();
    expect(dialog().getByText('PALMWOOD INVOICE # 123456')).toBeInTheDocument();
    expect(sent.inbox.rehabForwards).toHaveLength(0);
    await user.click(dialog().getByRole('button', { name: 'Done' }));
    expect(await dialog().findByText('Sent.')).toBeInTheDocument();
    expect(sent.inbox.rehabForwards).toEqual([{ documentId: expect.any(String) }]);
  });

  it('is not ticked for 4417-3, and Done then sends nothing', async () => {
    const { sent, user } = await fileInvoice({}, { poNumber: '4417-3' });
    expect(await rehabBox()).not.toBeChecked();
    await user.click(dialog().getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(sent.inbox.rehabForwards).toHaveLength(0);
  });

  it('can be ticked by the person even when the PO does not look like rehab', async () => {
    const { sent, user } = await fileInvoice({}, { poNumber: '4417-3' });
    await user.click(await rehabBox());
    await user.click(dialog().getByRole('button', { name: 'Done' }));
    await dialog().findByText('Sent.');
    expect(sent.inbox.rehabForwards).toHaveLength(1);
  });

  it('is shown to a Filer too, who cannot read the settings page', async () => {
    const opened = await openEmail('Invoice 123456', 'filer', { inbox: { ...REHAB, reading: read('invoice', {}) } });
    await opened.user.click(fileThis(opened.view));
    await vendorIs('Palmwood');
    await save(opened.user);
    expect(await rehabBox()).toBeChecked();
  });

  it('is not shown for a credit memo', async () => {
    await fileInvoice({}, { totalCents: -5000 }, 'credit_memo');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.queryByRole('checkbox', { name: /Forward to/ })).not.toBeInTheDocument();
  });

  it('is not shown when no address is set', async () => {
    await fileInvoice({ settings: { rehab_forward_address: null } });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.queryByRole('checkbox', { name: /Forward to/ })).not.toBeInTheDocument();
  });

  it('is not shown for an invoice added with Add document', async () => {
    useFakeApi({
      user: makeUser('admin'),
      openBills: bills(),
      folders: folders(),
      inbox: { emails: [], ...REHAB },
    });
    const user = userEvent.setup();
    renderApp('/open-bills');
    await screen.findByText(/Showing \d+ of \d+ open bills/);
    await user.click(screen.getByRole('button', { name: 'Add document' }));
    await user.upload(dialog().getByLabelText('Choose a file'), new File(['%PDF-1.4 x'], 'inv.pdf', { type: 'application/pdf' }));
    await user.click(dialog().getByRole('radio', { name: 'Invoice' }));
    await user.type(dialog().getByLabelText('Vendor'), 'Palmwood');
    await user.type(dialog().getByLabelText('Invoice number'), 'N-1');
    fireEvent.change(dialog().getByLabelText('Invoice date'), { target: { value: '2027-01-05' } });
    await user.type(dialog().getByLabelText('PO number (optional)'), '12345PM');
    await user.type(dialog().getByLabelText('Total'), '10.00');
    await user.click(dialog().getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.queryByRole('checkbox', { name: /Forward to/ })).not.toBeInTheDocument();
  });

  it('shows the failure with Try again, never says Sent., and sends again on Try again', async () => {
    const { sent, user } = await fileInvoice({ rehabFailures: 1 });
    await rehabBox();
    await user.click(dialog().getByRole('button', { name: 'Done' }));
    expect(await dialog().findByRole('alert')).toHaveTextContent(FORWARD_FAILED_MESSAGE);
    expect(dialog().queryByText('Sent.')).not.toBeInTheDocument();
    expect(dialog().getByRole('button', { name: 'Close without sending' })).toBeInTheDocument();
    await user.click(dialog().getByRole('button', { name: 'Try again' }));
    expect(await dialog().findByText('Sent.')).toBeInTheDocument();
    expect(sent.inbox.rehabForwards).toHaveLength(2);
  });

  it('closes without sending when asked, and then says what was saved', async () => {
    const { sent, user } = await fileInvoice({ rehabFailures: 1 });
    await rehabBox();
    await user.click(dialog().getByRole('button', { name: 'Done' }));
    await dialog().findByRole('alert');
    await user.click(dialog().getByRole('button', { name: 'Close without sending' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(sent.inbox.rehabForwards).toHaveLength(1);
    expect(screen.getByText('Saved. The email moved to RECEIVED.')).toBeInTheDocument();
  });
});

describe('Attach to bills (spec 6.3)', () => {
  const receipt = read('receipt', { number: null, poNumber: null, totalCents: 421000 });
  const openReceipt = (emails: FakeEmail[] = [BODY_RECEIPT], subject = 'Payment received') =>
    openEmail(subject, 'filer', { inbox: { reading: receipt } }, emails);
  const attachButton = (view: HTMLElement) => within(view).getByRole('button', { name: 'Attach to bills' });

  it('on an email with no attachment saves the email as a PDF receipt, then opens the attach window', async () => {
    const { sent, user, view } = await openReceipt();
    await user.click(attachButton(view));
    expect(await dialog().findByText('The email itself, saved as a PDF')).toBeInTheDocument();
    expect(dialog().getByRole('radio', { name: 'Receipt' })).toBeChecked();
    await vendorIs('Palmwood');
    expect(sent.inbox.reads).toEqual([{ ref: expect.objectContaining({ uid: 2 }), part: 'body' }]);
    await save(user);
    await waitFor(() => expect(sent.inbox.files).toHaveLength(1));
    expect(sent.inbox.files[0]).toMatchObject({ part: 'body', meta: { kind: 'receipt', vendorName: 'Palmwood', totalCents: 421000 } });
    expect(await dialog().findByText(/Receipt from Palmwood/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Attach to bills' })).toBeInTheDocument();
    expect(sent.inbox.moveNows).toHaveLength(0);
  });

  it('files the bundle, then moves the email now and refreshes the tray', async () => {
    const { sent, user, view } = await openReceipt();
    await user.click(attachButton(view));
    await vendorIs('Palmwood');
    await save(user);
    await user.click(await dialog().findByRole('checkbox', { name: /Invoice INV-100/ }));
    const before = sent.inbox.listRequests.length;
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    await waitFor(() => expect(sent.inbox.moveNows).toHaveLength(1));
    expect(sent.inbox.moveNows[0]).toMatchObject({ folder: 'INBOX', uid: 2 });
    await waitFor(() => expect(sent.inbox.listRequests.length).toBeGreaterThan(before));
    expect(await screen.findByText('Filed in the Palmwood folder for 2027.')).toBeInTheDocument();
  });

  it('leaves the receipt waiting and the email tagged when the attach is cancelled', async () => {
    const { sent, user, view } = await openReceipt();
    await user.click(attachButton(view));
    await vendorIs('Palmwood');
    await save(user);
    await dialog().findByText(/Receipt from Palmwood/);
    await user.click(dialog().getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(sent.inbox.moveNows).toHaveLength(0);
    expect((await screen.findAllByText(RECEIPT_WAITING_TAG)).length).toBeGreaterThan(0);
    expect(await screen.findByRole('region', { name: 'Receipts waiting to be attached' })).toBeInTheDocument();
  });

  it('does not offer a bill that is on hold', async () => {
    const { user, view } = await openReceipt();
    await user.click(attachButton(view));
    await vendorIs('Palmwood');
    await save(user);
    await dialog().findByRole('checkbox', { name: /Invoice INV-100/ });
    expect(dialog().queryByRole('checkbox', { name: /INV-HELD/ })).not.toBeInTheDocument();
  });

  it('is also on the attachment of a receipt email, and then there is none on the email itself', async () => {
    const { sent, user, view } = await openReceipt([RECEIPT_WITH_FILE], 'Your receipt');
    expect(within(view).queryByRole('button', { name: 'Attach to bills' })).not.toBeInTheDocument();
    await user.click(within(attachmentRow(view, 'receipt.pdf')).getByRole('button', { name: /Attach to bills/ }));
    expect(await dialog().findByText('receipt.pdf')).toBeInTheDocument();
    await waitFor(() => expect(sent.inbox.reads).toHaveLength(1));
    expect(sent.inbox.reads[0]!.part).toBe('2');
  });

  it('is not offered on an email that is not labelled a receipt', async () => {
    const { view } = await openEmail('Invoice 123456');
    expect(within(view).queryByRole('button', { name: /Attach to bills/ })).not.toBeInTheDocument();
  });
});
