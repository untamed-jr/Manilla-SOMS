import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { BillHold } from '@manila/shared';
import { trashItem } from '../test/admin.ts';
import type { FakeBill } from '../test/bills.ts';
import type { FakeFolder } from '../test/cabinet.ts';
import { renderApp } from '../test/render.tsx';
import { makeUser, useFakeApi, type FakeOptions } from '../test/server.ts';
import { actionLabel } from '../auditActions.ts';

const hold: BillHold = {
  askedBy: 'Maria in purchasing',
  notes: 'Credit expected',
  byUserId: 'id-admin',
  byName: 'Ada Admin',
  at: '2026-12-10T15:30:00.000Z',
};
const bills = (held = false): FakeBill[] => [
  { vendorName: 'Palmwood', invoiceNumber: 'INV-100', docDate: '2026-12-18', totalCents: 421000, ...(held ? { hold } : {}) },
  { vendorName: 'Palmwood', invoiceNumber: 'INV-200', docDate: '2026-12-29', totalCents: 100050 },
  { vendorName: 'Palmwood', invoiceNumber: 'INV-ZERO', docDate: '2026-12-30', totalCents: 0, ...(held ? { hold } : {}) },
];
const folders = (): FakeFolder[] => [
  { id: 'palmwood-2026', year: 2026, title: 'Palmwood', vendorId: 'vendor-palmwood' },
  { id: 'palmwood-2027', year: 2027, title: 'Palmwood', vendorId: 'vendor-palmwood' },
];

async function openPage(role: 'admin' | 'filer' | 'viewer' = 'filer', held = false, extra: FakeOptions = {}) {
  const sent = useFakeApi({ user: makeUser(role), openBills: bills(held), folders: folders(), ...extra });
  const user = userEvent.setup();
  renderApp('/open-bills');
  await screen.findByRole('heading', { level: 1, name: 'Open Bills' });
  await screen.findByText(/Showing \d+ of \d+ open bills/);
  return { sent, user };
}
const dialog = () => within(screen.getByRole('dialog'));
const row = (invoice: string) => within(screen.getByText(invoice).closest('li')!);
const posts = (sent: Awaited<ReturnType<typeof openPage>>['sent'], suffix: string) =>
  sent.bills.bundleRequests.filter((r) => r.path.endsWith(suffix));

describe('DO NOT PAY hold on Open Bills', () => {
  it('sends who asked and the notes, then shows the tag with the details', async () => {
    const { user, sent } = await openPage('filer');
    await user.click(row('INV-100').getByRole('button', { name: /^DO NOT PAY/ }));
    await user.type(dialog().getByLabelText('Who asked for this?'), 'Maria in purchasing');
    await user.type(dialog().getByLabelText('Notes (optional)'), 'Credit expected');
    await user.click(dialog().getByRole('button', { name: 'Mark DO NOT PAY' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(posts(sent, '/hold')).toHaveLength(1);
    expect(posts(sent, '/hold')[0]!.body).toEqual({ askedBy: 'Maria in purchasing', notes: 'Credit expected' });
    const r = row('INV-100');
    expect(await r.findByText('DO NOT PAY')).toBeInTheDocument();
    expect(r.getByText('Asked for by Maria in purchasing')).toBeInTheDocument();
    expect(r.getByText('Notes: Credit expected')).toBeInTheDocument();
    expect(r.getByText(/Marked by Test filer on Dec \d+, 2026|Marked by Test filer on/)).toBeInTheDocument();
    expect(r.getByRole('button', { name: /^Clear hold/ })).toBeInTheDocument();
    expect(screen.getByText('invoice INV-100 from Palmwood is marked DO NOT PAY.')).toBeInTheDocument();
  });

  it('leaves Notes out when blank', async () => {
    const { user, sent } = await openPage('admin');
    await user.click(row('INV-200').getByRole('button', { name: /^DO NOT PAY/ }));
    await user.type(dialog().getByLabelText('Who asked for this?'), 'The vendor');
    await user.click(dialog().getByRole('button', { name: 'Mark DO NOT PAY' }));
    await waitFor(() => expect(posts(sent, '/hold')).toHaveLength(1));
    expect(posts(sent, '/hold')[0]!.body).toEqual({ askedBy: 'The vendor' });
  });

  it('requires who asked: nothing is sent while it is empty', async () => {
    const { user, sent } = await openPage('filer');
    await user.click(row('INV-100').getByRole('button', { name: /^DO NOT PAY/ }));
    await user.type(dialog().getByLabelText('Who asked for this?'), '   ');
    await user.click(dialog().getByRole('button', { name: 'Mark DO NOT PAY' }));
    expect(await dialog().findByRole('alert')).toHaveTextContent('Say who asked for the hold.');
    expect(posts(sent, '/hold')).toHaveLength(0);
    expect(dialog().getByText('For example Maria in purchasing, or the vendor.')).toBeInTheDocument();
  });

  it('disables the tick box of a held bill with a visible reason, and a tap on its details does not tick it', async () => {
    const { user } = await openPage('filer', true);
    const box = screen.getByRole('checkbox', { name: 'Select invoice INV-100 from Palmwood' });
    expect(box).toBeDisabled();
    expect(row('INV-100').getByText(/On hold: DO NOT PAY/)).toBeVisible();
    expect(box).toHaveAccessibleDescription(/On hold: DO NOT PAY/);
    await user.click(row('INV-100').getByText('Asked for by Maria in purchasing'));
    await user.click(row('INV-100').getByText('Total'));
    expect(box).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Attach receipt' })).toBeDisabled();
    expect(screen.getByText('Tick the bills a receipt paid, then choose Attach receipt.')).toBeInTheDocument();
    // The bill that is not held still ticks.
    await user.click(screen.getByRole('checkbox', { name: 'Select invoice INV-200 from Palmwood' }));
    expect(screen.getByRole('button', { name: 'Attach receipt' })).toBeEnabled();
  });

  it('clears a hold after asking how it was settled, then the bill ticks again', async () => {
    const { user, sent } = await openPage('filer', true);
    await user.click(row('INV-100').getByRole('button', { name: /^Clear hold/ }));
    await user.click(dialog().getByRole('button', { name: 'Clear hold' }));
    expect(await dialog().findByRole('alert')).toHaveTextContent('Say how it was settled.');
    expect(posts(sent, '/clear-hold')).toHaveLength(0);
    await user.type(dialog().getByLabelText('How was it settled?'), 'Credit memo received');
    await user.click(dialog().getByRole('button', { name: 'Clear hold' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(posts(sent, '/clear-hold')[0]!.body).toEqual({ howSettled: 'Credit memo received' });
    await waitFor(() => expect(row('INV-100').queryByRole('button', { name: /^Clear hold/ })).not.toBeInTheDocument());
    expect(row('INV-100').queryByText(/Asked for by/)).not.toBeInTheDocument();
    const box = screen.getByRole('checkbox', { name: 'Select invoice INV-100 from Palmwood' });
    expect(box).toBeEnabled();
    await user.click(box);
    expect(box).toBeChecked();
  });

  it('shows a viewer the tag and details but no buttons or tick boxes', async () => {
    await openPage('viewer', true, { viewersSeeOpenBills: true } as FakeOptions);
    const r = row('INV-100');
    expect(r.getByText('DO NOT PAY')).toBeInTheDocument();
    expect(r.getByText('Asked for by Maria in purchasing')).toBeInTheDocument();
    expect(r.queryByRole('button', { name: /Clear hold|DO NOT PAY/ })).not.toBeInTheDocument();
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  });

  it("shows the server's message when it still refuses a bill held a moment ago", async () => {
    const { user, sent } = await openPage('filer', false, {
      receiptsWaiting: [{ vendorName: 'Palmwood', docDate: '2027-01-14', totalCents: 100050 }],
    });
    await user.click(await screen.findByRole('button', { name: /^Attach to bills/ }));
    const list = await screen.findByRole('list', { name: 'Open bills from Palmwood' });
    await user.click(within(list).getByRole('checkbox', { name: /INV-200/ }));
    // Someone else puts the bill on hold on the server while this dialog still shows it free.
    const bill = sent.model.openBills.find((b) => b.invoiceNumber === 'INV-200')!;
    bill.hold = hold;
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    expect(await dialog().findByRole('alert')).toHaveTextContent('This bill is on hold (DO NOT PAY). Clear the hold first.');
  });
});

describe('File directly on a held bill', () => {
  it('asks how the hold was settled, says the hold ends, and sends it', async () => {
    const { user, sent } = await openPage('filer', true);
    await user.click(row('INV-ZERO').getByRole('button', { name: /^File directly/ }));
    expect(dialog().getByText(/Filing it directly, with no payment, ends the DO NOT PAY hold/)).toBeInTheDocument();
    await user.click(dialog().getByRole('button', { name: 'File directly' }));
    expect(await dialog().findByRole('alert')).toHaveTextContent('Say how it was settled.');
    expect(posts(sent, '/file-directly')).toHaveLength(0);
    await user.type(dialog().getByLabelText('How was the hold settled?'), 'Vendor confirmed it is a duplicate');
    await user.click(dialog().getByRole('button', { name: 'File directly' }));
    await waitFor(() => expect(posts(sent, '/file-directly')).toHaveLength(1));
    expect(posts(sent, '/file-directly')[0]!.body).toMatchObject({ howSettled: 'Vendor confirmed it is a duplicate' });
    expect(await screen.findByText('Filed in the Palmwood folder for 2026, marked No payment.')).toBeInTheDocument();
  });

  it('does not ask howSettled for a bill that is not held', async () => {
    const { user, sent } = await openPage('filer', false);
    await user.click(row('INV-ZERO').getByRole('button', { name: /^File directly/ }));
    expect(dialog().queryByLabelText('How was the hold settled?')).not.toBeInTheDocument();
    await user.click(dialog().getByRole('button', { name: 'File directly' }));
    await waitFor(() => expect(posts(sent, '/file-directly')).toHaveLength(1));
    expect(posts(sent, '/file-directly')[0]!.body).not.toHaveProperty('howSettled');
  });
});

describe('Attach to bills and the Trash', () => {
  it('never offers a held bill in Attach to bills', async () => {
    const { user } = await openPage('filer', true, {
      receiptsWaiting: [{ vendorName: 'Palmwood', docDate: '2027-01-14', totalCents: 100050 }],
    });
    await user.click(await screen.findByRole('button', { name: /^Attach to bills/ }));
    const list = await screen.findByRole('list', { name: 'Open bills from Palmwood' });
    expect(within(list).getAllByRole('checkbox')).toHaveLength(1);
    expect(within(list).getByText(/INV-200/)).toBeInTheDocument();
    expect(within(list).queryByText(/INV-100/)).not.toBeInTheDocument();
  });

  it('shows the DO NOT PAY tag on a held item in the Trash', async () => {
    useFakeApi({
      user: makeUser('filer'),
      openBills: 0,
      admin: {
        trash: { items: [trashItem({ id: 'held', hold }), trashItem({ id: 'plain', invoiceNumber: 'INV-5', originalName: 'plain.pdf' })] },
      },
    });
    renderApp('/trash');
    await screen.findByRole('list', { name: 'Items in the Trash' });
    const held = within(screen.getByRole('list', { name: 'Items in the Trash' })).getAllByRole('listitem');
    expect(within(held[0]!).getByText('DO NOT PAY')).toBeInTheDocument();
    expect(within(held[0]!).getByText('Asked for by Maria in purchasing')).toBeInTheDocument();
    expect(within(held[1]!).queryByText('DO NOT PAY')).not.toBeInTheDocument();
  });
});

describe('Audit labels', () => {
  it('names the hold actions in plain English', () => {
    expect(actionLabel('document.hold_on')).toBe('Marked a bill DO NOT PAY');
    expect(actionLabel('document.hold_off')).toBe('Cleared a DO NOT PAY hold');
  });
});
