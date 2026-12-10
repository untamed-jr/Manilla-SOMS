import { focusManager } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp } from '../test/render.tsx';
import { makeUser, useFakeApi, type FakeOptions } from '../test/server.ts';
import type { FakeBill, FakeReceipt } from '../test/bills.ts';
import type { FakeFolder } from '../test/cabinet.ts';

const bills = (): FakeBill[] => [
  { vendorName: 'Palmwood', invoiceNumber: 'INV-100', docDate: '2026-12-18', totalCents: 421000 },
  { vendorName: 'Palmwood', invoiceNumber: 'INV-200', docDate: '2026-12-29', totalCents: 100050 },
  { vendorName: 'Palmwood', invoiceNumber: 'CM-1', type: 'credit_memo', docDate: '2026-12-20', totalCents: -50000 },
  { vendorName: 'Ironbark', invoiceNumber: 'INV-300', docDate: '2026-12-20', totalCents: 25000 },
];
const receipts = (): FakeReceipt[] => [
  { id: 'r-palmwood', vendorName: 'Palmwood', docDate: '2027-01-14', totalCents: 421000, originalName: 'palmwood-receipt.pdf' },
];
const folders = (): FakeFolder[] => [
  { id: 'palmwood-2027', year: 2027, title: 'Palmwood', vendorId: 'vendor-palmwood' },
  { id: 'ironbark-2027', year: 2027, title: 'Ironbark', vendorId: 'vendor-ironbark' },
];

async function openPage(role: 'admin' | 'filer' | 'viewer' = 'filer', extra: FakeOptions = {}) {
  const sent = useFakeApi({ user: makeUser(role), openBills: bills(), receiptsWaiting: receipts(), folders: folders(), ...extra });
  const user = userEvent.setup();
  renderApp('/open-bills');
  await screen.findByRole('heading', { level: 1, name: 'Open Bills' });
  await screen.findByText(/Showing \d+ of \d+ open bills/);
  return { sent, user };
}
const section = () => screen.findByRole('region', { name: 'Receipts waiting to be attached' });
const dialog = () => within(screen.getByRole('dialog'));

describe('Receipts waiting on Home', () => {
  it('shows "2 receipts waiting" on the Open Bills folder', async () => {
    useFakeApi({
      user: makeUser('filer'),
      years: [{ year: 2027, status: 'open', folderCount: 1 }],
      openBills: 7,
      receiptsWaiting: [...receipts(), ...receipts()],
    });
    renderApp('/');
    const folder = await within(await screen.findByRole('main')).findByRole('link', { name: /Open Bills/ });
    await waitFor(() => expect(folder).toHaveTextContent('7 open'));
    expect(folder).toHaveTextContent('2 receipts waiting');
  });

  it('says "1 receipt waiting" for one, and nothing for none', async () => {
    useFakeApi({
      user: makeUser('admin'),
      years: [{ year: 2027, status: 'open', folderCount: 1 }],
      openBills: 3,
      receiptsWaiting: receipts(),
    });
    const view = renderApp('/');
    expect(await within(await screen.findByRole('main')).findByRole('link', { name: /Open Bills.*1 receipt waiting/ })).toBeInTheDocument();
    view.unmount();
    useFakeApi({ user: makeUser('admin'), years: [{ year: 2027, status: 'open', folderCount: 1 }], openBills: 3 });
    renderApp('/');
    const folder = await within(await screen.findByRole('main')).findByRole('link', { name: /Open Bills/ });
    await waitFor(() => expect(folder).toHaveTextContent('3 open'));
    expect(folder).not.toHaveTextContent('waiting');
  });

  it('does not tell a viewer about waiting receipts', async () => {
    useFakeApi({
      user: makeUser('viewer'),
      years: [{ year: 2027, status: 'open', folderCount: 1 }],
      openBills: bills(),
      receiptsWaiting: receipts(),
      viewersSeeOpenBills: true,
    });
    renderApp('/');
    const folder = await within(await screen.findByRole('main')).findByRole('link', { name: /Open Bills/ });
    await waitFor(() => expect(folder).toHaveTextContent('4 open'));
    expect(folder).not.toHaveTextContent('waiting');
  });
});

describe('Receipts waiting on Open Bills', () => {
  it('shows the banner and the section only when receipts are waiting', async () => {
    await openPage('filer', { receiptsWaiting: [...receipts(), { vendorName: 'Ironbark', docDate: '2027-01-02', totalCents: 25000 }] });
    expect(await screen.findByText('There are 2 receipts waiting to be attached.')).toBeInTheDocument();
    expect(within(await section()).getAllByRole('listitem')).toHaveLength(2);
  });

  it('says "There is 1 receipt waiting to be attached."', async () => {
    await openPage();
    expect(await screen.findByText('There is 1 receipt waiting to be attached.')).toBeInTheDocument();
  });

  it('shows neither when nothing waits', async () => {
    await openPage('filer', { receiptsWaiting: [] });
    expect(screen.queryByText(/waiting to be attached\./)).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Receipts waiting to be attached' })).not.toBeInTheDocument();
  });

  it('lists each receipt by vendor A to Z then payment date, with its amount and actions', async () => {
    await openPage('admin', {
      receiptsWaiting: [
        { id: 'p2', vendorName: 'Banana', docDate: '2027-02-01', totalCents: 200 },
        { id: 'p1', vendorName: 'Banana', docDate: '2027-01-14', totalCents: 421000, originalName: 'p1.pdf' },
        { id: 'i1', vendorName: 'apple', docDate: '2027-03-01', totalCents: 25000 },
      ],
    });
    const rows = within(await section()).getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining('apple'),
      expect.stringMatching(/Banana.*Jan 14, 2027.*\$4,210\.00/),
      expect.stringMatching(/Banana.*Feb 1, 2027/),
    ]);
    const row = within(rows[1]!);
    expect(row.getByRole('link', { name: /Open original/ })).toHaveAttribute('href', '/api/documents/p1/file');
    expect(row.getByRole('button', { name: /^Attach to bills/ })).toBeInTheDocument();
    expect(row.getByRole('button', { name: /^Move to Trash/ })).toBeInTheDocument();
  });

  it('hides the section and asks the server nothing about waiting receipts for a viewer', async () => {
    const { sent } = await openPage('viewer', { viewersSeeOpenBills: true });
    expect(screen.queryByRole('region', { name: 'Receipts waiting to be attached' })).not.toBeInTheDocument();
    expect(screen.queryByText(/waiting to be attached\./)).not.toBeInTheDocument();
    expect(sent.bills.waitingRequests).toBe(0);
  });

  it('moves a waiting receipt to the Trash after asking', async () => {
    const { sent, user } = await openPage();
    await user.click(within(await section()).getByRole('button', { name: /^Move to Trash/ }));
    await user.click(dialog().getByRole('button', { name: 'Move to Trash' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Receipts waiting to be attached' })).not.toBeInTheDocument());
    expect(sent.cabinet.trashed).toEqual(['r-palmwood']);
    expect(screen.queryByText(/waiting to be attached\./)).not.toBeInTheDocument();
  });
});

describe('Attach to bills', () => {
  async function openAttach(extra: FakeOptions = {}, row = 0) {
    const page = await openPage('filer', extra);
    await page.user.click(within(await section()).getAllByRole('button', { name: /^Attach to bills/ })[row]!);
    await dialog().findByText('INV-100', { exact: false });
    return page;
  }
  const tick = (user: ReturnType<typeof userEvent.setup>, name: RegExp | string) => user.click(dialog().getByRole('checkbox', { name }));

  it("names the receipt and lists only that vendor's open credit memos (on top) and invoices, unticked", async () => {
    await openAttach();
    expect(screen.getByRole('heading', { name: 'Attach to bills' })).toBeInTheDocument();
    expect(dialog().getByText('Receipt from Palmwood paid on Jan 14, 2027 for $4,210.00. Tick the bills it paid.')).toBeInTheDocument();
    const boxes = dialog().getAllByRole('checkbox');
    expect(boxes.map((b) => b.getAttribute('aria-label') ?? b.closest('label')?.textContent)).toEqual([
      expect.stringContaining('CM-1'),
      expect.stringContaining('INV-100'),
      expect.stringContaining('INV-200'),
    ]);
    expect(boxes.every((b) => !(b as HTMLInputElement).checked)).toBe(true);
    expect(dialog().queryByText(/INV-300/)).not.toBeInTheDocument();
  });

  it('attaches to the ticked bills and credit memos, with no confirm flag on the first request', async () => {
    const { sent, user } = await openAttach();
    await tick(user, /INV-100/);
    await tick(user, /INV-200/);
    await tick(user, /CM-1/);
    expect(await dialog().findByText('Ticked: invoices $5,210.50 minus credits $500.00 = $4,710.50.')).toBeInTheDocument();
    await tick(user, /INV-200/);
    expect(await dialog().findByText('Ticked: invoices $4,210.00 minus credits $500.00 = $3,710.00.')).toBeInTheDocument();
    await tick(user, /CM-1/);
    expect(await dialog().findByText('Ticked: invoices $4,210.00 minus credits $0.00 = $4,210.00.')).toBeInTheDocument();
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    await screen.findByText('Filed in the Palmwood folder for 2027.');
    expect(sent.bills.bundleRequests).toHaveLength(1);
    expect(sent.bills.bundleRequests[0]).toMatchObject({ method: 'POST', path: '/api/bundles' });
    expect(sent.bills.bundleRequests[0]!.body).toEqual({
      invoiceIds: [expect.any(String)],
      creditMemoIds: [],
      receiptIds: ['r-palmwood'],
    });
    // The receipt is no longer waiting and the bill is no longer open.
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Receipts waiting to be attached' })).not.toBeInTheDocument());
    expect(screen.queryByText('INV-100')).not.toBeInTheDocument();
  });

  it('sends credit memos together with the invoices', async () => {
    const { sent, user } = await openAttach({
      receiptsWaiting: [{ id: 'r1', vendorName: 'Palmwood', docDate: '2027-01-14', totalCents: 371000 }],
    });
    await tick(user, /INV-100/);
    await tick(user, /CM-1/);
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    await screen.findByText('Filed in the Palmwood folder for 2027.');
    const body = sent.bills.bundleRequests[0]!.body as { invoiceIds: string[]; creditMemoIds: string[] };
    expect(body.invoiceIds).toHaveLength(1);
    expect(body.creditMemoIds).toHaveLength(1);
  });

  it('does not say "Nothing ticked yet." once another waiting receipt is ticked', async () => {
    const { user } = await openAttach({
      receiptsWaiting: [
        { id: 'r-palmwood', vendorName: 'Palmwood', docDate: '2027-01-14', totalCents: 200000 },
        { id: 'r-second', vendorName: 'Palmwood', docDate: '2027-01-20', totalCents: 221000, originalName: 'second.pdf' },
      ],
    });
    expect(dialog().getByText('Nothing ticked yet.')).toBeInTheDocument();
    await user.click(dialog().getByRole('checkbox', { name: /second\.pdf/ }));
    expect(dialog().queryByText('Nothing ticked yet.')).not.toBeInTheDocument();
    expect(dialog().getByText('Ticked: 1 more receipt. Now tick the bills they paid.')).toBeInTheDocument();
  });

  it('needs at least one invoice ticked before it can attach', async () => {
    const { user } = await openAttach();
    expect(dialog().getByRole('button', { name: 'Attach and file' })).toBeDisabled();
    await tick(user, /CM-1/);
    expect(dialog().getByRole('button', { name: 'Attach and file' })).toBeDisabled();
    await tick(user, /INV-100/);
    expect(dialog().getByRole('button', { name: 'Attach and file' })).toBeEnabled();
  });

  it('asks the amount question when the ticked bills do not add up, and resends exactly the first request with the answer', async () => {
    const { sent, user } = await openAttach();
    await tick(user, /INV-200/);
    await tick(user, /CM-1/);
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    expect(await screen.findByRole('heading', { name: 'Amounts do not match' })).toBeInTheDocument();
    expect(
      screen.getByText(
        'The receipt says $4,210.00, but the bills you ticked come to $500.50 (invoices $1,000.50 minus credits $500.00). Attach anyway?',
      ),
    ).toBeInTheDocument();
    expect(sent.bills.bundleRequests).toHaveLength(1);
    expect(sent.bills.bundleRequests[0]!.body).not.toHaveProperty('confirmAmountMismatch');
    await user.click(screen.getByRole('button', { name: 'Attach anyway' }));
    await screen.findByText('Filed in the Palmwood folder for 2027.');
    expect(sent.bills.bundleRequests).toHaveLength(2);
    expect(sent.bills.bundleRequests[1]!.body).toEqual({ ...sent.bills.bundleRequests[0]!.body, confirmAmountMismatch: true });
  });

  it('Go back from a question sends nothing more and keeps the ticks', async () => {
    const { sent, user } = await openAttach();
    await tick(user, /INV-200/);
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    await user.click(await screen.findByRole('button', { name: 'Go back' }));
    expect(sent.bills.bundleRequests).toHaveLength(1);
    expect(dialog().getByRole('checkbox', { name: /INV-200/ })).toBeChecked();
  });

  it("offers the vendor's other waiting receipts, unticked, and asks the receipts question when one is ticked", async () => {
    const { sent, user } = await openAttach(
      {
        receiptsWaiting: [
          { id: 'r-palmwood', vendorName: 'Palmwood', docDate: '2027-01-14', totalCents: 200000 },
          { id: 'r-second', vendorName: 'Palmwood', docDate: '2027-01-20', totalCents: 221000, originalName: 'second.pdf' },
          { id: 'r-other', vendorName: 'Ironbark', docDate: '2027-01-21', totalCents: 5, originalName: 'other-vendor.pdf' },
        ],
      },
      1,
    );
    const others = dialog().getByRole('checkbox', { name: /second\.pdf/ });
    expect(others).not.toBeChecked();
    expect(dialog().queryByText(/other-vendor/)).not.toBeInTheDocument();
    await user.click(others);
    await tick(user, /INV-100/);
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    expect(await screen.findByText("You've selected two receipts for this bundle. Did you mean to include both?")).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Yes, include them' }));
    await screen.findByText('Filed in the Palmwood folder for 2027.');
    const [first, second] = sent.bills.bundleRequests.map((r) => r.body);
    expect(first).toMatchObject({ receiptIds: ['r-palmwood', 'r-second'] });
    expect(first).not.toHaveProperty('confirmMultipleReceipts');
    expect(second).toEqual({ ...first, confirmMultipleReceipts: true });
  });

  it('answers a question for the first request even when the lists are read again meanwhile', async () => {
    const { sent, user } = await openAttach({
      receiptsWaiting: [
        { id: 'r-palmwood', vendorName: 'Palmwood', docDate: '2027-01-14', totalCents: 200000 },
        { id: 'r-second', vendorName: 'Palmwood', docDate: '2027-01-20', totalCents: 221000, originalName: 'second.pdf' },
      ],
    });
    await user.click(dialog().getByRole('checkbox', { name: /second\.pdf/ }));
    await tick(user, /INV-100/);
    await tick(user, /CM-1/);
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    await screen.findByRole('button', { name: 'Yes, include them' });
    const first = sent.bills.bundleRequests[0]!.body;
    expect(first).toMatchObject({ receiptIds: ['r-palmwood', 'r-second'] });

    // Someone else uses the other receipt and the credit memo while the question is open, and both lists are read again.
    sent.model.unattached.splice(
      sent.model.unattached.findIndex((d) => d.id === 'r-second'),
      1,
    );
    sent.model.openBills.splice(
      sent.model.openBills.findIndex((d) => d.invoiceNumber === 'CM-1'),
      1,
    );
    const reads = sent.bills.waitingRequests;
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    await waitFor(() => expect(sent.bills.waitingRequests).toBeGreaterThan(reads));
    await waitFor(() => expect(sent.bills.listRequests.length).toBeGreaterThan(1));

    await user.click(screen.getByRole('button', { name: 'Yes, include them' }));
    await waitFor(() => expect(sent.bills.bundleRequests).toHaveLength(2));
    expect(sent.bills.bundleRequests[1]!.body).toEqual({ ...first, confirmMultipleReceipts: true });
    act(() => focusManager.setFocused(undefined));
  });

  it('keeps ticks on other bills of the page after a waiting receipt is attached', async () => {
    const { user } = await openPage();
    await user.click(screen.getByRole('checkbox', { name: 'Select invoice INV-300 from Ironbark' }));
    await user.click(within(await section()).getByRole('button', { name: /^Attach to bills/ }));
    await dialog().findByText('INV-100', { exact: false });
    await tick(user, /INV-100/);
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    await screen.findByText('Filed in the Palmwood folder for 2027.');
    expect(screen.getByRole('checkbox', { name: 'Select invoice INV-300 from Ironbark' })).toBeChecked();
  });

  it('Cancel closes the window and sends nothing', async () => {
    const { sent, user } = await openAttach();
    await tick(user, /INV-100/);
    await user.click(dialog().getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(sent.bills.bundleRequests).toEqual([]);
  });
});

describe('Attach receipt notes the receipts waiting', () => {
  it('tells the person that Palmwood has 1 receipt waiting', async () => {
    const { user } = await openPage();
    await user.click(screen.getByRole('checkbox', { name: 'Select invoice INV-100 from Palmwood' }));
    await user.click(screen.getByRole('button', { name: 'Attach receipt' }));
    expect(
      await dialog().findByText('Palmwood has 1 receipt waiting. To use it, close this window and choose Attach to bills on it.'),
    ).toBeInTheDocument();
  });

  it('says nothing for a vendor with no receipt waiting', async () => {
    const { user } = await openPage();
    await user.click(screen.getByRole('checkbox', { name: 'Select invoice INV-300 from Ironbark' }));
    await user.click(screen.getByRole('button', { name: 'Attach receipt' }));
    await dialog().findByText(/Receipt for Ironbark/);
    expect(dialog().queryByText(/receipts? waiting/)).not.toBeInTheDocument();
  });
});

describe('Home is not stale after a change on Open Bills', () => {
  const home = () => within(screen.getByRole('main')).getByRole('link', { name: /Open Bills/ });
  async function startAtHome(extra: FakeOptions = {}) {
    const sent = useFakeApi({
      user: makeUser('filer'),
      years: [{ year: 2027, status: 'open', folderCount: 1 }],
      openBills: bills(),
      receiptsWaiting: receipts(),
      folders: folders(),
      ...extra,
    });
    const user = userEvent.setup();
    // Answers are trusted for 30 seconds, as in the real app, so only an invalidation can refresh Home.
    renderApp('/', { staleTime: 30_000 });
    await waitFor(() => expect(home()).toHaveTextContent('1 receipt waiting'));
    expect(home()).toHaveTextContent('4 open');
    await user.click(home());
    await screen.findByRole('heading', { level: 1, name: 'Open Bills' });
    await section();
    return { sent, user };
  }

  it('shows the new counts after a waiting receipt is attached', async () => {
    const { user } = await startAtHome();
    await user.click(within(await section()).getByRole('button', { name: /^Attach to bills/ }));
    await dialog().findByText('INV-100', { exact: false });
    await user.click(dialog().getByRole('checkbox', { name: /INV-100/ }));
    await user.click(dialog().getByRole('button', { name: 'Attach and file' }));
    await screen.findByText('Filed in the Palmwood folder for 2027.');
    await user.click(screen.getByRole('link', { name: 'Manila' }));
    await waitFor(() => expect(home()).toHaveTextContent('3 open'));
    expect(home()).not.toHaveTextContent('waiting');
  });

  it('shows the new counts after a waiting receipt is moved to the Trash', async () => {
    const { user } = await startAtHome();
    await user.click(within(await section()).getByRole('button', { name: /^Move to Trash/ }));
    await user.click(dialog().getByRole('button', { name: 'Move to Trash' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Receipts waiting to be attached' })).not.toBeInTheDocument());
    await user.click(screen.getByRole('link', { name: 'Manila' }));
    await waitFor(() => expect(home()).toHaveTextContent('4 open'));
    expect(home()).not.toHaveTextContent('waiting');
  });
});

describe('Suggested bills in Attach to bills (spec 5.4)', () => {
  const withIds = (): FakeBill[] => [
    { id: 'b-100', vendorName: 'Palmwood', invoiceNumber: 'INV-100', docDate: '2026-12-18', totalCents: 421000 },
    { id: 'b-200', vendorName: 'Palmwood', invoiceNumber: 'INV-200', docDate: '2026-12-29', totalCents: 100050 },
    { id: 'b-cm', vendorName: 'Palmwood', invoiceNumber: 'CM-1', type: 'credit_memo', docDate: '2026-12-20', totalCents: -50000 },
  ];
  async function open(extra: FakeOptions = {}) {
    const page = await openPage('filer', { openBills: withIds(), ...extra });
    await page.user.click(within(await section()).getByRole('button', { name: /^Attach to bills/ }));
    await dialog().findByText('INV-100', { exact: false });
    return page;
  }
  const names = () =>
    dialog()
      .getAllByRole('checkbox')
      .map((b) => b.closest('label')?.textContent ?? '');

  it('puts the suggested bill on top with the Suggested tag, ticks nothing, and Accept suggestions ticks only the suggested ones', async () => {
    const { sent, user } = await open({ reader: { suggestions: { 'r-palmwood': { invoiceIds: ['b-200'], creditMemoIds: [] } } } });
    await dialog().findByText('Suggested');
    expect(names()[0]).toContain('INV-200');
    expect(names()[0]).toContain('Suggested');
    expect(dialog().getAllByText('Suggested')).toHaveLength(1);
    expect(
      dialog()
        .getAllByRole('checkbox')
        .every((b) => !(b as HTMLInputElement).checked),
    ).toBe(true);
    expect(dialog().getByText('Nothing ticked yet.')).toBeInTheDocument();
    await user.click(dialog().getByRole('button', { name: 'Accept suggestions' }));
    expect(dialog().getByRole('checkbox', { name: /INV-200/ })).toBeChecked();
    expect(dialog().getByRole('checkbox', { name: /INV-100/ })).not.toBeChecked();
    expect(dialog().getByRole('checkbox', { name: /CM-1/ })).not.toBeChecked();
    // Accepting changes nothing on the server: the person still chooses Attach and file.
    expect(sent.bills.bundleRequests).toHaveLength(0);
  });

  it('shows nothing extra when nothing is suggested, or when the suggestions cannot be fetched', async () => {
    await open();
    expect(dialog().queryByText('Suggested')).not.toBeInTheDocument();
    expect(dialog().queryByRole('button', { name: 'Accept suggestions' })).not.toBeInTheDocument();
  });

  it('works as before when the suggestions request fails', async () => {
    const { user } = await open({ reader: { suggestions: 'fail' } });
    expect(dialog().queryByRole('button', { name: 'Accept suggestions' })).not.toBeInTheDocument();
    await user.click(dialog().getByRole('checkbox', { name: /INV-100/ }));
    expect(dialog().getByRole('checkbox', { name: /INV-100/ })).toBeChecked();
  });
});

describe('A receipt that was split from a PDF', () => {
  it('says which pages of which file it was made from, with a link to the original', async () => {
    await openPage('filer', {
      receiptsWaiting: [
        {
          id: 'r-split',
          vendorName: 'Palmwood',
          docDate: '2027-01-14',
          totalCents: 1000,
          originalName: 'part.pdf',
          splitFrom: { first: 2, last: 3, originalName: 'bundle.pdf' },
        },
      ],
    });
    expect(await screen.findByText('Made from pages 2 to 3 of bundle.pdf')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Open the original/ })).toHaveAttribute('href', '/api/documents/r-split/original');
  });
});
