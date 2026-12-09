import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Role } from '@manila/shared';
import { trashItem, type FakeTrashItem } from '../test/admin.ts';
import { renderApp } from '../test/render.tsx';
import { makeUser, useFakeApi } from '../test/server.ts';

const A = trashItem({
  id: 'a',
  originalName: 'inv-100.pdf',
  invoiceNumber: 'INV-100',
  trashedAt: '2027-01-05T12:00:00.000Z',
  trashedByName: 'Fran Filer',
});
const B = trashItem({
  id: 'b',
  originalName: 'receipt.pdf',
  type: 'receipt',
  invoiceNumber: null,
  vendorName: 'Other Co',
  docDate: '2027-01-14',
  totalCents: null,
  trashedByName: null,
  trashedBy: null,
});

async function openTrash(
  role: Role,
  items: FakeTrashItem[] = [A, B],
  extra: { promptToClear?: boolean; restoreRefusal?: Record<string, { code: string; message: string; status: number }> } = {},
) {
  const sent = useFakeApi({ user: makeUser(role), openBills: 0, admin: { trash: { items: [...items], ...extra } } });
  const user = userEvent.setup();
  renderApp('/trash');
  await screen.findByRole('heading', { level: 1, name: 'Trash' });
  return { sent, user };
}
const list = () => screen.getByRole('list', { name: 'Items in the Trash' });
const rows = () => within(list()).getAllByRole('listitem');

describe('Trash page', () => {
  it('lists what is in the Trash with its details and who moved it', async () => {
    await openTrash('filer');
    await waitFor(() => expect(rows()).toHaveLength(2));
    const first = within(rows()[0]!);
    expect(first.getByText('Invoice')).toBeInTheDocument();
    expect(first.getByText('Palmwood')).toBeInTheDocument();
    expect(first.getByText('INV-100')).toHaveClass('mono');
    expect(first.getByText('Dec 18, 2026')).toBeInTheDocument();
    expect(first.getByText('$1,234.56')).toBeInTheDocument();
    expect(first.getByText(/Moved to the Trash by Fran Filer on/)).toBeInTheDocument();
    // An item whose mover is unknown still reads sensibly.
    expect(within(rows()[1]!).getByText(/Moved to the Trash on/)).toBeInTheDocument();
    expect(document.title).toBe('Trash - Manila');
  });

  it('names a credit memo, an other document and an invoice by their kind and label', async () => {
    const credit = trashItem({ id: 'c', type: 'credit_memo', originalName: 'cm.pdf', invoiceNumber: 'CM-7', totalCents: -25000 });
    const other = trashItem({
      id: 'o',
      type: 'misc',
      label: 'W-9',
      originalName: 'scan1.pdf',
      invoiceNumber: null,
      vendorId: null,
      vendorName: null,
      totalCents: null,
    });
    await openTrash('filer', [credit, other, A]);
    await waitFor(() => expect(rows()).toHaveLength(3));
    const c = within(rows()[0]!);
    expect(c.getByText('Credit memo')).toBeInTheDocument();
    expect(c.getByText('-$250.00')).toBeInTheDocument();
    const o = within(rows()[1]!);
    expect(o.getByText('Other document')).toBeInTheDocument();
    expect(o.getByText('W-9')).toBeInTheDocument();
    expect(o.queryByText('scan1.pdf')).not.toBeInTheDocument();
    expect(o.getByRole('button', { name: 'Restore W-9' })).toBeInTheDocument();
    expect(within(rows()[2]!).getByRole('button', { name: 'Restore inv-100.pdf' })).toBeInTheDocument();
  });

  it('says so when the Trash is empty', async () => {
    await openTrash('admin', []);
    expect(await screen.findByText('The Trash is empty.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Empty Trash' })).not.toBeInTheDocument();
  });

  it('restores an item: the row goes and the server was asked', async () => {
    const { sent, user } = await openTrash('filer');
    await waitFor(() => expect(rows()).toHaveLength(2));
    await user.click(within(rows()[0]!).getByRole('button', { name: /Restore/ }));
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(sent.admin.restored).toEqual(['a']);
    expect(within(rows()[0]!).getByText('receipt.pdf')).toBeInTheDocument();
  });

  it("shows the server's refusal when an item cannot be restored", async () => {
    const message = 'The year 2026 is closed, so nothing can be changed in it.';
    const { user } = await openTrash('admin', [A], { restoreRefusal: { a: { code: 'YEAR_CLOSED', message, status: 409 } } });
    await waitFor(() => expect(rows()).toHaveLength(1));
    await user.click(screen.getByRole('button', { name: /Restore/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(rows()).toHaveLength(1);
  });

  it('gives a filer Restore only: no permanent delete and no Empty Trash', async () => {
    await openTrash('filer');
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(screen.getAllByRole('button', { name: /Restore/ })).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /Delete permanently/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Empty Trash' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Clear it now/)).not.toBeInTheDocument();
  });

  it('lets an admin delete one item for good after a warning that names it', async () => {
    const { sent, user } = await openTrash('admin');
    await waitFor(() => expect(rows()).toHaveLength(2));
    await user.click(within(rows()[0]!).getByRole('button', { name: /Delete permanently/ }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('inv-100.pdf');
    expect(dialog).toHaveTextContent('This cannot be undone.');
    expect(sent.admin.deleted).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: 'Delete permanently' }));
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(sent.admin.deleted).toEqual(['a']);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('cancelling the warning deletes nothing', async () => {
    const { sent, user } = await openTrash('admin');
    await waitFor(() => expect(rows()).toHaveLength(2));
    await user.click(within(rows()[0]!).getByRole('button', { name: /Delete permanently/ }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(sent.admin.deleted).toEqual([]);
    expect(rows()).toHaveLength(2);
  });

  it('Empty Trash asks with the count, then empties and refreshes', async () => {
    const { sent, user } = await openTrash('admin');
    await waitFor(() => expect(rows()).toHaveLength(2));
    await user.click(screen.getByRole('button', { name: 'Empty Trash' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('2 items');
    expect(dialog).toHaveTextContent('This cannot be undone.');
    await user.click(within(dialog).getByRole('button', { name: 'Empty Trash' }));
    expect(await screen.findByText('The Trash is empty.')).toBeInTheDocument();
    expect(sent.admin.emptied).toBe(1);
  });

  it('shows the 90-day question only when the server says so, and Not now records the answer', async () => {
    const { sent, user } = await openTrash('admin', [A, B], { promptToClear: true });
    const notice = await screen.findByRole('region', { name: 'Trash reminder' });
    expect(notice).toHaveTextContent('The Trash has 2 items. Clear it now?');
    await user.click(within(notice).getByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Trash reminder' })).not.toBeInTheDocument());
    expect(sent.admin.promptAnswered).toBe(1);
    expect(rows()).toHaveLength(2);
  });

  it('does not show the question when the server does not ask', async () => {
    await openTrash('admin');
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(screen.queryByRole('region', { name: 'Trash reminder' })).not.toBeInTheDocument();
  });

  it('Clear it now opens the Empty Trash question', async () => {
    const { user } = await openTrash('admin', [A], { promptToClear: true });
    const notice = await screen.findByRole('region', { name: 'Trash reminder' });
    expect(notice).toHaveTextContent('The Trash has 1 item. Clear it now?');
    await user.click(within(notice).getByRole('button', { name: 'Clear it now' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('1 item');
  });

  it('is closed to viewers', async () => {
    useFakeApi({ user: makeUser('viewer'), openBills: 'forbidden' });
    renderApp('/trash');
    expect(await screen.findByRole('alert')).toHaveTextContent('You do not have access to this page.');
  });
});
