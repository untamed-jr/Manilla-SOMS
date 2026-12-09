import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { READ_FILLED_MESSAGE, SPLIT_UNREADABLE_MESSAGE, type ReadFields, type Reading } from '@manila/shared';
import { dialog, openAddDocument, pdf, saveDocument } from '../test/addDocument.ts';
import type { FakeBill } from '../test/bills.ts';
import { renderApp } from '../test/render.tsx';
import { errorBody, makeUser, server, useFakeApi, type FakeOptions } from '../test/server.ts';

/** A PDF that holds more than one document (plan 3, task 8): Manila offers to make separate documents from its pages. */

const fields = (over: Partial<ReadFields>): ReadFields => ({
  vendorName: 'Palmwood',
  number: null,
  date: null,
  poNumber: null,
  totalCents: null,
  paidInvoiceNumbers: [],
  ...over,
});
const twoParts: Reading = {
  status: 'read',
  type: 'credit_memo',
  fields: fields({ number: 'CM-7', date: '2027-01-14', totalCents: -2500 }),
  fromPicture: false,
  parts: [
    { first: 1, last: 2, type: 'credit_memo', fields: fields({ number: 'CM-7', date: '2027-01-14', totalCents: -2500 }) },
    { first: 3, last: 4, type: 'invoice', fields: fields({ number: '100', date: '2027-01-15', poNumber: 'PO-9', totalCents: 5000 }) },
  ],
};
const OFFER = 'This PDF seems to hold 2 documents: pages 1 to 2 (credit memo CM-7) and pages 3 to 4 (invoice 100).';

const bills = (): FakeBill[] => [{ vendorName: 'Palmwood', invoiceNumber: 'INV-100', docDate: '2026-12-18', totalCents: 421000 }];

async function open(extra: FakeOptions = {}) {
  const sent = useFakeApi({ user: makeUser('filer'), openBills: bills(), reader: { answer: twoParts }, ...extra });
  const user = userEvent.setup();
  renderApp('/open-bills');
  await screen.findByText(/Showing \d+ of \d+ open bills/);
  await openAddDocument(user);
  await user.upload(dialog().getByLabelText('Choose a file'), pdf('bills.pdf'));
  await dialog().findByText(OFFER);
  return { sent, user };
}

describe('Add document: a PDF that holds more than one document', () => {
  it('offers the split and fills nothing until the person chooses; Keep as one document fills from the whole file', async () => {
    const { sent, user } = await open();
    expect(dialog().getByRole('button', { name: 'Make 2 separate documents' })).toBeInTheDocument();
    expect(dialog().queryByRole('radio', { name: 'Credit memo', checked: true })).not.toBeInTheDocument();
    await user.click(dialog().getByRole('button', { name: 'Keep as one document' }));
    expect(dialog().queryByText(OFFER)).not.toBeInTheDocument();
    expect(await dialog().findByText(READ_FILLED_MESSAGE)).toBeInTheDocument();
    expect(dialog().getByRole('radio', { name: 'Credit memo' })).toBeChecked();
    expect(dialog().getByLabelText('Credit memo number')).toHaveValue('CM-7');
    await saveDocument(user);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(sent.cabinet.origins).toHaveLength(1);
    expect(sent.cabinet.origins[0]).not.toHaveProperty('split');
  });

  it('saves each part on its own, with its pages, its own reading and its own upload key', async () => {
    const { sent, user } = await open();
    await user.click(dialog().getByRole('button', { name: 'Make 2 separate documents' }));
    expect(screen.getByRole('heading', { name: 'Document 1 of 2: pages 1 to 2' })).toBeInTheDocument();
    expect(dialog().getByRole('radio', { name: 'Credit memo' })).toBeChecked();
    expect(dialog().getByLabelText('Credit memo number')).toHaveValue('CM-7');
    expect(dialog().getByLabelText('Amount')).toHaveValue('-25.00');
    await saveDocument(user);

    expect(await screen.findByRole('heading', { name: 'Document 2 of 2: pages 3 to 4' })).toBeInTheDocument();
    expect(dialog().getByRole('radio', { name: 'Invoice' })).toBeChecked();
    expect(dialog().getByLabelText('Invoice number')).toHaveValue('100');
    expect(dialog().getByLabelText('PO number (optional)')).toHaveValue('PO-9');
    expect(dialog().getByLabelText('Total')).toHaveValue('50.00');
    expect(dialog().getByText(READ_FILLED_MESSAGE)).toBeInTheDocument();
    await saveDocument(user);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText(/Saved as 2 separate documents\./)).toBeInTheDocument();
    // Each document's own sentence is kept, so the person still hears where each one went.
    expect(screen.getByText(/Document 1 of 2: .+ Document 2 of 2: /)).toBeInTheDocument();

    expect(sent.cabinet.uploads.map((u) => [u.name, u.meta.kind])).toEqual([
      ['bills.pdf', 'credit_memo'],
      ['bills.pdf', 'invoice'],
    ]);
    expect(sent.cabinet.uploads[1]!.meta).toMatchObject({ invoiceNumber: '100', poNumber: 'PO-9', totalCents: 5000 });
    const [one, two] = sent.cabinet.origins;
    expect(one!.split).toEqual({ first: 1, last: 2 });
    expect(two!.split).toEqual({ first: 3, last: 4 });
    expect(one!.uploadKey).toBeDefined();
    expect(two!.uploadKey).toBeDefined();
    expect(one!.uploadKey).not.toBe(two!.uploadKey);
    // Manila read the file once; the parts use that reading.
    expect(sent.reads).toHaveLength(1);
  });

  it('says what was left when the window is closed after the first document', async () => {
    const { sent, user } = await open();
    await user.click(dialog().getByRole('button', { name: 'Make 2 separate documents' }));
    await saveDocument(user);
    await screen.findByRole('heading', { name: 'Document 2 of 2: pages 3 to 4' });
    await user.click(dialog().getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'Document 1 of 2 was saved. Pages 3 to 4 were not saved as a document; they stay in the original, which you can open from document 1.',
      ),
    ).toBeInTheDocument();
    expect(sent.cabinet.uploads).toHaveLength(1);
  });

  it('offers a way back to Keep as one document when the server cannot split the file', async () => {
    const { sent, user } = await open();
    // The first request (a part) is refused; the whole file, sent without split, is saved as usual.
    server.use(
      http.post('/api/documents', async ({ request }) => {
        const form = await request.clone().formData();
        return JSON.parse(String(form.get('meta'))).split ? errorBody('VALIDATION', SPLIT_UNREADABLE_MESSAGE, 400) : undefined;
      }),
    );
    await user.click(dialog().getByRole('button', { name: 'Make 2 separate documents' }));
    await saveDocument(user);
    expect(await dialog().findByText(SPLIT_UNREADABLE_MESSAGE)).toBeInTheDocument();
    await user.click(dialog().getByRole('button', { name: 'Keep as one document' }));
    expect(screen.getByRole('heading', { name: 'Add document' })).toBeInTheDocument();
    expect(dialog().queryByText(SPLIT_UNREADABLE_MESSAGE)).not.toBeInTheDocument();
    expect(dialog().getByLabelText('Choose a file')).toBeEnabled();
    await saveDocument(user);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(sent.cabinet.origins).toHaveLength(1);
    expect(sent.cabinet.origins[0]).not.toHaveProperty('split');
  });
});
