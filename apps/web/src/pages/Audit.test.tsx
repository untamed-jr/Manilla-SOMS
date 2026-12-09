import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { FakeAuditEntry } from '../test/admin.ts';
import { renderApp } from '../test/render.tsx';
import { makeUser, useFakeApi } from '../test/server.ts';

const entry = (o: Partial<FakeAuditEntry> & { id: string }): FakeAuditEntry => ({
  at: '2027-01-14T12:00:00.000Z',
  userId: 'u-fran',
  userName: 'Fran Filer',
  action: 'folder.rename',
  entityType: 'folder',
  entityId: 'f1',
  summary: 'Fran Filer renamed the folder A to B',
  before: { title: 'A', archived: false },
  after: { title: 'B', archived: false },
  vendorId: null,
  vendorName: null,
  ...o,
});
const ENTRIES = [
  entry({
    id: '1',
    action: 'bundle.create',
    summary: 'Fran Filer bundled 2 invoices from Palmwood',
    vendorId: 'v-perm',
    vendorName: 'Palmwood',
    before: null,
    after: { year: 2027, totalCents: 123456, invoiceIds: ['x', 'y'] },
  }),
  entry({ id: '2', action: 'folder.rename' }),
  entry({ id: '3', action: 'something.new', summary: 'A future thing happened', before: null, after: null }),
];
const FILTERS = {
  users: [
    { id: 'u-fran', name: 'Fran Filer' },
    { id: 'u-bea', name: 'Bea Boss' },
  ],
  vendors: [
    { id: 'v-perm', name: 'Palmwood' },
    { id: 'v-other', name: 'Other Co' },
  ],
};

async function openAudit(entries: FakeAuditEntry[] = ENTRIES) {
  const sent = useFakeApi({ user: makeUser('admin'), openBills: 0, admin: { audit: { entries, ...FILTERS } } });
  const user = userEvent.setup();
  renderApp('/audit');
  await screen.findByRole('heading', { level: 1, name: 'Audit trail' });
  return { sent, user };
}
const rows = () =>
  within(screen.getByRole('table', { name: 'Audit trail' }))
    .getAllByRole('row')
    .slice(1);

describe('Audit page', () => {
  it('lists entries newest first with when, who, plain-English action and summary', async () => {
    await openAudit();
    await waitFor(() => expect(rows()).toHaveLength(3));
    const first = within(rows()[0]!);
    expect(first.getByText('Bundled invoices with a receipt')).toBeInTheDocument();
    expect(first.getByText('Fran Filer bundled 2 invoices from Palmwood')).toBeInTheDocument();
    expect(first.getByText(/Jan 1[34], 2027/)).toBeInTheDocument();
    expect(within(rows()[1]!).getByText('Renamed a folder')).toBeInTheDocument();
    expect(document.title).toBe('Audit trail - Manila');
  });

  it('shows an unknown action code as it is', async () => {
    await openAudit();
    await waitFor(() => expect(rows()).toHaveLength(3));
    expect(within(rows()[2]!).getByText('something.new')).toBeInTheDocument();
  });

  it('builds the request from the filters, with Any meaning no filter', async () => {
    const { sent, user } = await openAudit();
    await waitFor(() => expect(rows()).toHaveLength(3));
    expect(sent.admin.auditQueries.at(-1)).toBe('');
    await screen.findByRole('option', { name: 'Palmwood' });
    await user.selectOptions(screen.getByLabelText('Vendor'), 'Palmwood');
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(sent.admin.auditQueries.at(-1)).toBe('?vendorId=v-perm');
    await user.selectOptions(screen.getByLabelText('Who'), 'Fran Filer');
    await user.selectOptions(screen.getByLabelText('What happened'), 'Bundled invoices with a receipt');
    await waitFor(() => expect(sent.admin.auditQueries.at(-1)).toBe('?userId=u-fran&action=bundle.create&vendorId=v-perm'));
    await user.type(screen.getByLabelText('From'), '2027-01-01');
    await user.type(screen.getByLabelText('To'), '2027-01-31');
    await waitFor(() =>
      expect(sent.admin.auditQueries.at(-1)).toBe('?userId=u-fran&action=bundle.create&vendorId=v-perm&from=2027-01-01&to=2027-01-31'),
    );
    await user.selectOptions(screen.getByLabelText('Vendor'), 'Any');
    await waitFor(() => expect(sent.admin.auditQueries.at(-1)).not.toContain('vendorId'));
  });

  it('offers actions by their plain-English names, with the raw code as the fallback', async () => {
    await openAudit();
    await screen.findByRole('option', { name: 'Renamed a folder' });
    expect(screen.getByRole('option', { name: 'something.new' })).toBeInTheDocument();
  });

  it('opens Details to show before and after as a readable list, with amounts as dollars', async () => {
    const { user } = await openAudit();
    await waitFor(() => expect(rows()).toHaveLength(3));
    const first = within(rows()[0]!);
    expect(first.getByText('Year')).not.toBeVisible();
    await user.click(first.getByText('Details'));
    expect(first.getByText('Year')).toBeVisible();
    expect(first.getByText('2027')).toBeVisible();
    expect(first.getByText('Total')).toBeVisible();
    expect(first.getByText('$1,234.56')).toBeVisible();
    expect(first.getByText('x, y')).toBeVisible();
    expect(first.getByText('Before')).toBeVisible();
    expect(first.getByText('After')).toBeVisible();
    expect(first.getByText('Nothing recorded')).toBeVisible(); // the entry had no "before"
  });

  it('says so when nothing matches', async () => {
    const { user } = await openAudit();
    await waitFor(() => expect(rows()).toHaveLength(3));
    await user.type(screen.getByLabelText('To'), '2000-01-01');
    expect(await screen.findByText('Nothing matches. Try different filters.')).toBeInTheDocument();
  });

  it('has no way to edit or delete an entry', async () => {
    await openAudit();
    await waitFor(() => expect(rows()).toHaveLength(3));
    expect(screen.queryByRole('button', { name: /edit|delete|remove/i })).not.toBeInTheDocument();
  });

  it('is closed to filers', async () => {
    useFakeApi({ user: makeUser('filer'), openBills: 0 });
    renderApp('/audit');
    expect(await screen.findByRole('alert')).toHaveTextContent('You do not have access to this page.');
  });
});
