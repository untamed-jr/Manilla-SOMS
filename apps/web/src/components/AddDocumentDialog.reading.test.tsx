import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  READ_FILLED_MESSAGE,
  READ_FROM_PICTURE_MESSAGE,
  READ_NOTHING_MESSAGE,
  READ_TAG,
  READING_MESSAGE,
  type ReadFields,
  type Reading,
  type ReadType,
} from '@manila/shared';
import { setTouchFirst } from '../touch.ts';
import { dialog, fillInvoice, openAddDocument, pdf, saveDocument, scanPages } from '../test/addDocument.ts';
import type { FakeBill } from '../test/bills.ts';
import type { FakeFolder } from '../test/cabinet.ts';
import { renderApp } from '../test/render.tsx';
import { makeUser, useFakeApi, type FakeOptions } from '../test/server.ts';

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

/** Reading in the Add document window (plan 3, task 5): the server reads, the screen fills only boxes the person has not touched. */

const fields = (over: Partial<ReadFields> = {}): ReadFields => ({
  vendorName: 'Palmwood',
  number: 'INV-500',
  date: '2026-12-18',
  poNumber: 'PO-7',
  totalCents: 421050,
  paidInvoiceNumbers: [],
  ...over,
});
const read = (type: ReadType | null, over: Partial<ReadFields> = {}, fromPicture = false): Reading => ({
  status: 'read',
  type,
  fields: fields(over),
  fromPicture,
  parts: null,
});

const bills = (): FakeBill[] => [{ vendorName: 'Palmwood', invoiceNumber: 'INV-100', docDate: '2026-12-18', totalCents: 421000 }];
const folders = (): FakeFolder[] => [{ id: 'f-w2', year: 2027, title: 'Folder 2' }];
const hold = () => {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => (release = resolve));
  return { promise, release };
};

async function open(extra: FakeOptions = {}) {
  const sent = useFakeApi({ user: makeUser('filer'), openBills: bills(), folders: folders(), ...extra });
  const user = userEvent.setup();
  renderApp('/open-bills');
  await screen.findByText(/Showing \d+ of \d+ open bills/);
  await openAddDocument(user);
  return { sent, user };
}
const choose = (user: ReturnType<typeof userEvent.setup>, file = pdf('bill.pdf')) =>
  user.upload(dialog().getByLabelText('Choose a file'), file);

describe('Add document: Manila reads the chosen file', () => {
  it('fills the type and the boxes, tags each one, and shows the banner', async () => {
    const { sent, user } = await open({ reader: { answer: read('invoice') } });
    await choose(user);
    expect(await dialog().findByText(READ_FILLED_MESSAGE)).toBeInTheDocument();
    expect(dialog().getByRole('radio', { name: 'Invoice' })).toBeChecked();
    expect(dialog().getByLabelText('Vendor')).toHaveValue('Palmwood');
    expect(dialog().getByLabelText('Invoice number')).toHaveValue('INV-500');
    expect(dialog().getByLabelText('Invoice date')).toHaveValue('2026-12-18');
    expect(dialog().getByLabelText('PO number (optional)')).toHaveValue('PO-7');
    expect(dialog().getByLabelText('Total')).toHaveValue('4,210.50');
    expect(dialog().getAllByText(READ_TAG)).toHaveLength(5);
    expect(sent.reads).toEqual([{ name: 'bill.pdf', source: 'upload' }]);
    // The tag goes when the person edits that box.
    await user.type(dialog().getByLabelText('PO number (optional)'), 'X');
    expect(dialog().getAllByText(READ_TAG)).toHaveLength(4);
  });

  it('says so when it was read from a picture', async () => {
    await open({ reader: { answer: read('invoice', {}, true) } }).then(({ user }) => choose(user, pdf('scan.pdf')));
    expect(await dialog().findByText(READ_FROM_PICTURE_MESSAGE)).toBeInTheDocument();
  });

  it('shows the reading message at first, keeps every box usable, and never changes a box the person typed', async () => {
    const gate = hold();
    const { user } = await open({ reader: { answer: read('invoice'), hold: gate.promise } });
    await choose(user);
    expect(await dialog().findByText(READING_MESSAGE)).toBeInTheDocument();
    await user.click(dialog().getByRole('radio', { name: 'Credit memo' }));
    await user.type(dialog().getByLabelText('Vendor'), 'My Vendor');
    gate.release();
    expect(await dialog().findByText(READ_FILLED_MESSAGE)).toBeInTheDocument();
    expect(dialog().getByLabelText('Vendor')).toHaveValue('My Vendor');
    expect(dialog().getByRole('radio', { name: 'Credit memo' })).toBeChecked();
    expect(dialog().getByLabelText('Credit memo number')).toHaveValue('INV-500');
    expect(dialog().getAllByText(READ_TAG)).toHaveLength(4);
  });

  it('pre-selects File directly for a read total of $0.00, and the person can switch back', async () => {
    const { user } = await open({ reader: { answer: read('invoice', { totalCents: 0 }) } });
    await choose(user);
    await dialog().findByText(READ_FILLED_MESSAGE);
    expect(dialog().getByRole('radio', { name: 'File directly' })).toBeChecked();
    await user.click(dialog().getByRole('radio', { name: 'Open Bills' }));
    expect(dialog().getByRole('radio', { name: 'Open Bills' })).toBeChecked();
  });

  it('leaves every box blank and says so when nothing could be read', async () => {
    const { user } = await open();
    await choose(user);
    expect(await dialog().findByText(READ_NOTHING_MESSAGE)).toBeInTheDocument();
    expect(dialog().queryByRole('radio', { name: 'Invoice', checked: true })).not.toBeInTheDocument();
    expect(dialog().queryByText(READ_TAG)).not.toBeInTheDocument();
  });

  it('keeps Save working while reading: it sends what is on screen and the late reading is ignored', async () => {
    const gate = hold();
    const { sent, user } = await open({
      reader: { answer: read('invoice', { vendorName: 'Other Name', number: 'READ-1' }), hold: gate.promise },
    });
    await fillInvoice(user, { vendor: 'Palmwood', number: 'INV-400', date: '2026-12-31', total: '10.00' });
    await saveDocument(user);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    gate.release();
    expect(sent.cabinet.uploads).toHaveLength(1);
    expect(sent.cabinet.uploads[0]!.meta).toMatchObject({ vendorName: 'Palmwood', invoiceNumber: 'INV-400' });
    // The first request carries no answer to a question, as before.
    expect(Object.keys(sent.cabinet.uploads[0]!.meta)).not.toContain('confirmNewVendor');
  });

  it('shows the invoices a receipt pays, and does not send them', async () => {
    const { sent, user } = await open({
      reader: { answer: read('receipt', { paidInvoiceNumbers: ['HM-0315', 'HM-0322'], number: null, poNumber: null }) },
    });
    await choose(user);
    expect(await dialog().findByText('Invoices it pays (read by Manila): HM-0315, HM-0322')).toBeInTheDocument();
    expect(dialog().getByLabelText('Payment date')).toHaveValue('2026-12-18');
    await saveDocument(user);
    await waitFor(() => expect(sent.cabinet.uploads).toHaveLength(1));
    expect(JSON.stringify(sent.cabinet.uploads[0]!.meta)).not.toContain('HM-0315');
  });

  it('reads a phone scan with source scan', async () => {
    setTouchFirst(true);
    const { sent, user } = await open({ reader: { answer: read('invoice', {}, true) } });
    await scanPages(user, 1);
    await dialog().findByText(READ_FILLED_MESSAGE);
    expect(sent.reads).toHaveLength(1);
    expect(sent.reads[0]!.source).toBe('scan');
  });

  it('sends no read request for a scan in two parts', async () => {
    setTouchFirst(true);
    const { sent, user } = await open({ reader: { answer: read('invoice') } });
    await scanPages(user, 51);
    expect(dialog().queryByText(READING_MESSAGE)).not.toBeInTheDocument();
    expect(sent.reads).toHaveLength(0);
  });

  it('sends no read request for an Other document opened from a folder', async () => {
    const sent = useFakeApi({ user: makeUser('filer'), folders: folders(), openBills: 0, reader: { answer: read('invoice') } });
    const user = userEvent.setup();
    renderApp('/folders/f-w2');
    await screen.findByRole('heading', { name: 'Folder 2' });
    await openAddDocument(user);
    await choose(user, pdf('lease.pdf'));
    expect(dialog().queryByText(READING_MESSAGE)).not.toBeInTheDocument();
    expect(sent.reads).toHaveLength(0);
  });

  it('cancels the running read when another file is chosen, when Save is chosen, and when the window is closed', async () => {
    const gate = hold();
    const { sent, user } = await open({ reader: { answer: read('invoice'), hold: gate.promise } });
    await choose(user, pdf('first.pdf'));
    await choose(user, pdf('second.pdf'));
    await waitFor(() => expect(sent.cancelled).toEqual(['first.pdf']));
    await fillInvoice(user, { vendor: 'Palmwood', number: 'INV-400', date: '2026-12-31', file: null });
    await saveDocument(user);
    await waitFor(() => expect(sent.cancelled).toEqual(['first.pdf', 'second.pdf']));
    gate.release();
  });

  it('cancels the running read when the window is closed', async () => {
    const gate = hold();
    const { sent, user } = await open({ reader: { answer: read('invoice'), hold: gate.promise } });
    await choose(user, pdf('first.pdf'));
    await user.click(dialog().getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(sent.cancelled).toEqual(['first.pdf']));
    gate.release();
  });

  it('drops the tags of the first file when a second file is chosen and reads as nothing', async () => {
    const { user } = await open({ reader: { answer: (name) => (name === 'first.pdf' ? read('invoice') : { status: 'nothing' }) } });
    await choose(user, pdf('first.pdf'));
    await waitFor(() => expect(dialog().getAllByText(READ_TAG)).toHaveLength(5));
    await choose(user, pdf('second.pdf'));
    expect(await dialog().findByText(READ_NOTHING_MESSAGE)).toBeInTheDocument();
    expect(dialog().queryByText(READ_TAG)).not.toBeInTheDocument();
  });

  it('forgets what file A filled, including the type it chose, when another file is chosen that reads as nothing', async () => {
    const { user } = await open({
      reader: { answer: (name) => (name === 'a.pdf' ? read('credit_memo', { poNumber: '4417-3' }) : { status: 'nothing' }) },
    });
    await choose(user, pdf('a.pdf'));
    await waitFor(() => expect(dialog().getByRole('radio', { name: 'Credit memo' })).toBeChecked());
    expect(dialog().getByLabelText('PO number (optional)')).toHaveValue('4417-3');
    await choose(user, pdf('b.pdf'));
    expect(await dialog().findByText(READ_NOTHING_MESSAGE)).toBeInTheDocument();
    // Nothing of A's reading is left behind: no type chosen for the person, and every box is blank.
    expect(dialog().getByRole('radio', { name: 'Credit memo' })).not.toBeChecked();
    await user.click(dialog().getByRole('radio', { name: 'Invoice' }));
    expect(dialog().getByLabelText('PO number (optional)')).toHaveValue('');
    expect(dialog().getByLabelText('Vendor')).toHaveValue('');
    expect(dialog().getByLabelText('Invoice number')).toHaveValue('');
  });

  it('keeps a type and a box the person chose or typed when another file is chosen', async () => {
    const { user } = await open({ reader: { answer: { status: 'nothing' } } });
    await choose(user, pdf('a.pdf'));
    await user.click(dialog().getByRole('radio', { name: 'Invoice' }));
    await user.type(dialog().getByLabelText('Vendor'), 'Mine');
    await choose(user, pdf('b.pdf'));
    expect(dialog().getByRole('radio', { name: 'Invoice' })).toBeChecked();
    expect(dialog().getByLabelText('Vendor')).toHaveValue('Mine');
  });

  it('does not say it filled anything for an Other document, where nothing is filled', async () => {
    const { user } = await open({ reader: { answer: read('invoice') } });
    await user.click(dialog().getByRole('radio', { name: 'Other document' }));
    await choose(user);
    await waitFor(() => expect(screen.queryByText(READING_MESSAGE)).not.toBeInTheDocument());
    expect(dialog().queryByText(READ_FILLED_MESSAGE)).not.toBeInTheDocument();
    expect(dialog().getByRole('radio', { name: 'Other document' })).toBeChecked();
  });

  it('keeps the details when it is unsure of the type: no type is chosen, and they appear once the person picks one', async () => {
    const { user } = await open({ reader: { answer: read(null) } });
    await choose(user);
    expect(await dialog().findByText(READ_FILLED_MESSAGE)).toBeInTheDocument();
    expect(dialog().queryByRole('radio', { checked: true })).not.toBeInTheDocument();
    await user.click(dialog().getByRole('radio', { name: 'Invoice' }));
    expect(dialog().getByLabelText('Vendor')).toHaveValue('Palmwood');
    expect(dialog().getAllByText(READ_TAG).length).toBeGreaterThan(0);
  });
});
