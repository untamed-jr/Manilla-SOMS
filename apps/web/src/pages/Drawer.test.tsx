import { delay, http } from 'msw';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp } from '../test/render.tsx';
import { documentItem, type FakeFolder } from '../test/cabinet.ts';
import { errorBody, makeUser, server, useFakeApi, type TestYear } from '../test/server.ts';
import type { Role } from '@manila/shared';

let n = 0;
const folder = (title: string, over: Partial<FakeFolder> = {}): FakeFolder => ({
  id: `00000000-0000-4000-8000-0000000f${String(++n).padStart(4, '0')}`,
  year: 2026,
  title,
  ...over,
});
const one = (docDate = '2026-03-05') => documentItem({ docDate });
const VENDORS = () => [
  folder('Alpha Co', { items: [one('2026-03-05'), one('2026-04-01'), one('2026-05-09')] }),
  folder('Apex Supply'),
  folder('Beta Medical', { items: [one('2026-01-15')] }),
  folder('Zeta Parts'),
];

/** Opens the 2026 drawer once the folder list has loaded. */
async function openDrawer(role: Role, folders: FakeFolder[], extra: Parameters<typeof useFakeApi>[0] = {}) {
  const sent = useFakeApi({ user: makeUser(role), folders, openBills: 0, ...extra });
  const user = userEvent.setup();
  renderApp('/years/2026');
  await screen.findByRole('heading', { name: '2026' });
  await waitFor(() => expect(screen.queryByText('Loading the folders…')).not.toBeInTheDocument());
  return { sent, user };
}
const list = () => screen.getByRole('list', { name: 'Folders' });
const titles = () =>
  within(list())
    .getAllByRole('link')
    .map((a) => a.textContent ?? '');
const dialog = () => screen.findByRole('dialog');

describe('Drawer page', () => {
  it('shows the year, the folders A to Z as links to their folders, and the count', async () => {
    const folders = VENDORS();
    await openDrawer('filer', folders);
    expect(document.title).toBe('2026 drawer - Manila');
    const alpha = await screen.findByRole('link', { name: /Alpha Co/ });
    expect(alpha).toHaveAttribute('href', `/folders/${folders[0]!.id}`);
    expect(titles().map((t) => t.split(/\d|Empty/)[0]!.trim())).toEqual(['Alpha Co', 'Apex Supply', 'Beta Medical', 'Zeta Parts']);
    expect(screen.getByText('Showing 4 of 4 folders')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Back to the cabinet/ })).toHaveAttribute('href', '/');
  });

  it('shows how much is in each folder, when it was last filed, and an Archived tag in words', async () => {
    const folders = [...VENDORS(), folder('Old Vendor', { archived: true, items: [one()] })];
    const { user } = await openDrawer('filer', folders);
    const alpha = within(await screen.findByRole('link', { name: /Alpha Co/ }));
    expect(alpha.getByText('3 items')).toBeInTheDocument();
    expect(alpha.getByText(/Last filed May 9, 2026/)).toBeInTheDocument();
    expect(within(screen.getByRole('link', { name: /Beta Medical/ })).getByText('1 item')).toBeInTheDocument();
    expect(within(screen.getByRole('link', { name: /Zeta Parts/ })).getByText('Empty')).toBeInTheDocument();
    expect(screen.queryByText('Archived')).not.toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Show archived folders' }));
    expect(await within(await screen.findByRole('link', { name: /Old Vendor/ })).findByText('Archived')).toBeInTheDocument();
  });

  it('puts a plain "Closed" tag beside the heading of a closed year', async () => {
    const years: TestYear[] = [{ year: 2026, status: 'closed', folderCount: 4 }];
    await openDrawer('admin', VENDORS(), { years });
    expect(await screen.findByText('Closed')).toBeInTheDocument();
  });

  it('filters folders by typing, once the typing pauses, and reports the count', async () => {
    const { sent, user } = await openDrawer('filer', VENDORS());
    await screen.findByText('Showing 4 of 4 folders');
    const before = sent.cabinet.listRequests.length;
    await user.type(screen.getByRole('searchbox', { name: 'Find a vendor folder' }), 'ALPH');
    expect(await screen.findByText('Showing 1 of 4 folders')).toBeInTheDocument();
    expect(titles()).toHaveLength(1);
    expect(titles()[0]).toContain('Alpha Co');
    // Four quick keystrokes made one request, with the text the person typed, as the server's q.
    expect(sent.cabinet.listRequests.slice(before).filter((r) => r.includes('q='))).toEqual(['?q=ALPH&archived=false']);
  });

  it('filters by letter, and All brings everything back', async () => {
    const { sent, user } = await openDrawer('filer', VENDORS());
    await screen.findByText('Showing 4 of 4 folders');
    const strip = within(screen.getByRole('group', { name: 'Filter by first letter' }));
    expect(strip.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(strip.getByRole('button', { name: 'A' }));
    expect(await screen.findByText('Showing 2 of 4 folders')).toBeInTheDocument();
    expect(strip.getByRole('button', { name: 'A' })).toHaveAttribute('aria-pressed', 'true');
    expect(titles()).toHaveLength(2);
    expect(sent.cabinet.listRequests.at(-1)).toBe('?letter=A&archived=false');
    await user.click(strip.getByRole('button', { name: 'All' }));
    expect(await screen.findByText('Showing 4 of 4 folders')).toBeInTheDocument();
  });

  it('disables letters that have no folders, even while a search narrows the list', async () => {
    const { user } = await openDrawer('filer', VENDORS());
    const strip = within(screen.getByRole('group', { name: 'Filter by first letter' }));
    await screen.findByText('Showing 4 of 4 folders');
    for (const letter of ['A', 'B', 'Z']) expect(strip.getByRole('button', { name: letter })).toBeEnabled();
    for (const letter of ['C', 'M', 'Y']) expect(strip.getByRole('button', { name: letter })).toBeDisabled();
    expect(strip.getByRole('button', { name: 'All' })).toBeEnabled();
    expect(strip.getAllByRole('button')).toHaveLength(27);
    await user.type(screen.getByRole('searchbox', { name: 'Find a vendor folder' }), 'zeta');
    await screen.findByText('Showing 1 of 4 folders');
    expect(strip.getByRole('button', { name: 'B' })).toBeEnabled();
  });

  it('shows that it is loading, not "Showing 0", while the first narrowed list is on its way', async () => {
    const { user } = await openDrawer('filer', VENDORS());
    await screen.findByText('Showing 4 of 4 folders');
    server.use(
      http.get('/api/years/:year/folders', async ({ request }) => {
        // Answering nothing hands the request on to the fake server's own route.
        if (new URL(request.url).searchParams.has('q')) await delay(300);
        return undefined;
      }),
    );
    await user.type(screen.getByRole('searchbox', { name: 'Find a vendor folder' }), 'zeta');
    expect(await screen.findByText('Loading the folders…')).toBeInTheDocument();
    expect(screen.queryByText(/Showing 0 of/)).not.toBeInTheDocument();
    expect(await screen.findByText('Showing 1 of 4 folders')).toBeInTheDocument();
  });

  it('shows the server message when a narrowed list cannot be read', async () => {
    const { user } = await openDrawer('filer', VENDORS());
    await screen.findByText('Showing 4 of 4 folders');
    server.use(
      http.get('/api/years/:year/folders', ({ request }) =>
        new URL(request.url).searchParams.has('q') ? errorBody('INTERNAL', 'Something went wrong on the server.', 500) : undefined,
      ),
    );
    await user.type(screen.getByRole('searchbox', { name: 'Find a vendor folder' }), 'zeta');
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong on the server.');
    expect(screen.queryByText(/No folders match/)).not.toBeInTheDocument();
  });

  it('closes the folder menu when focus moves out of it', async () => {
    const { user } = await openDrawer('filer', VENDORS());
    const button = await screen.findByRole('button', { name: 'Options for Alpha Co' });
    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(button).toHaveAttribute('aria-controls');
    expect(button).not.toHaveAttribute('aria-haspopup');
    await user.tab(); // Rename
    await user.tab(); // Archive
    expect(button).toHaveAttribute('aria-expanded', 'true');
    await user.tab(); // out of the menu
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: 'Archive' })).not.toBeInTheDocument();
  });

  it('says so plainly when nothing matches', async () => {
    const { user } = await openDrawer('filer', VENDORS());
    await screen.findByText('Showing 4 of 4 folders');
    await user.type(screen.getByRole('searchbox', { name: 'Find a vendor folder' }), 'nothing like it');
    expect(await screen.findByText('No folders match. Try fewer letters, or choose All.')).toBeInTheDocument();
    expect(screen.getByText('Showing 0 of 4 folders')).toBeInTheDocument();
  });

  it('says so plainly when the drawer has no folders', async () => {
    await openDrawer('filer', [], { years: [{ year: 2026, status: 'open', folderCount: 0 }] });
    expect(await screen.findByText('This drawer has no folders yet. Use + New folder to add one.')).toBeInTheDocument();
  });

  it('tells a viewer there are no folders without pointing at a button they cannot use', async () => {
    await openDrawer('viewer', [], { years: [{ year: 2026, status: 'open', folderCount: 0 }] });
    expect(await screen.findByText('This drawer has no folders yet.')).toBeInTheDocument();
  });

  it('says there is no drawer for a year that does not exist', async () => {
    useFakeApi({ user: makeUser('filer'), folders: VENDORS(), openBills: 0 });
    renderApp('/years/2031');
    expect(await screen.findByText('There is no drawer for 2031 yet.')).toBeInTheDocument();
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
  });

  it('shows the server message when the folders cannot be read', async () => {
    useFakeApi({ user: makeUser('filer'), years: 'error', folders: [] });
    renderApp('/years/2026');
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong on the server.');
  });

  describe('who may do what', () => {
    it('gives a viewer no new-folder button and no folder menu', async () => {
      await openDrawer('viewer', VENDORS());
      await screen.findByRole('link', { name: /Alpha Co/ });
      expect(screen.queryByRole('button', { name: '+ New folder' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Options for/ })).not.toBeInTheDocument();
    });

    it('gives a filer Rename and Archive but never Delete', async () => {
      const { user } = await openDrawer('filer', VENDORS());
      await user.click(await screen.findByRole('button', { name: 'Options for Zeta Parts' }));
      expect(screen.getByRole('button', { name: 'Rename' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Archive' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    });

    it('offers Delete only to an admin, and only on an empty folder', async () => {
      const { user } = await openDrawer('admin', VENDORS());
      await user.click(await screen.findByRole('button', { name: 'Options for Zeta Parts' }));
      expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
      await user.keyboard('{Escape}');
      await user.click(screen.getByRole('button', { name: 'Options for Alpha Co' }));
      expect(screen.getByRole('button', { name: 'Rename' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    });
  });

  it('counts a Permanent document carried from an earlier year, so no Delete is offered', async () => {
    // The server lists a folder's carried Permanent documents as its items and counts them in itemCount.
    const carried = documentItem({
      permanent: true,
      vendorId: 'v1',
      vendorName: 'Palmwood',
      docDate: '2025-02-01',
      folderId: 'earlier-folder',
    });
    const { user } = await openDrawer('admin', [folder('Palmwood', { vendorId: 'v1', items: [carried] }), folder('Empty One')]);
    expect(within(await screen.findByRole('link', { name: /Palmwood/ })).getByText('1 item')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Options for Palmwood' }));
    expect(screen.getByRole('button', { name: 'Rename' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Options for Empty One' }));
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
  });

  it('deletes an empty folder after asking, and Cancel leaves it', async () => {
    const folders = VENDORS();
    const zetaId = folders[3]!.id;
    const { sent, user } = await openDrawer('admin', folders);
    await user.click(await screen.findByRole('button', { name: 'Options for Zeta Parts' }));
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    let box = within(await dialog());
    expect(box.getByText(/Delete the folder "Zeta Parts" for good\?/)).toBeInTheDocument();
    await user.click(box.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(sent.cabinet.deleted).toEqual([]);

    await user.click(screen.getByRole('button', { name: 'Options for Zeta Parts' }));
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    box = within(await dialog());
    await user.click(box.getByRole('button', { name: 'Delete folder' }));
    await waitFor(() => expect(screen.queryByRole('link', { name: /Zeta Parts/ })).not.toBeInTheDocument());
    expect(sent.cabinet.deleted).toEqual([zetaId]);
    expect(screen.getByText('Showing 3 of 3 folders')).toBeInTheDocument();
  });

  it('shows the server reason when a delete is refused', async () => {
    const folders = VENDORS();
    const { sent, user } = await openDrawer('admin', folders);
    await screen.findByRole('link', { name: /Zeta Parts/ });
    // Someone files into the folder after this screen loaded, so the screen still thinks it is empty.
    folders[3]!.items!.push(one());
    await user.click(screen.getByRole('button', { name: 'Options for Zeta Parts' }));
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await user.click(within(await dialog()).getByRole('button', { name: 'Delete folder' }));
    expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent(
      'This folder has documents in it, or items in the Trash that came from it. Archive it instead.',
    );
    expect(sent.cabinet.deleted).toEqual([folders[3]!.id]);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('creates a folder in this year and shows it in the list', async () => {
    const { sent, user } = await openDrawer('filer', VENDORS());
    await screen.findByText('Showing 4 of 4 folders');
    await user.click(screen.getByRole('button', { name: '+ New folder' }));
    const box = within(await dialog());
    await user.type(box.getByRole('textbox', { name: 'Folder name' }), 'Contracts');
    await user.click(box.getByRole('button', { name: 'Create folder' }));
    expect(await screen.findByRole('link', { name: /Contracts/ })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(sent.cabinet.created).toEqual([{ year: 2026, title: 'Contracts' }]);
    expect(screen.getByText('Showing 5 of 5 folders')).toBeInTheDocument();
  });

  it('shows the server refusal when a folder title is already used, and keeps the dialog open', async () => {
    const { user } = await openDrawer('filer', VENDORS());
    await user.click(await screen.findByRole('button', { name: '+ New folder' }));
    const box = within(await dialog());
    await user.type(box.getByRole('textbox', { name: 'Folder name' }), 'alpha co');
    await user.click(box.getByRole('button', { name: 'Create folder' }));
    expect(await box.findByRole('alert')).toHaveTextContent('A folder called "alpha co" already exists in 2026.');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('renames a folder, starting from its current name', async () => {
    const { sent, user } = await openDrawer('filer', VENDORS());
    await user.click(await screen.findByRole('button', { name: 'Options for Zeta Parts' }));
    await user.click(screen.getByRole('button', { name: 'Rename' }));
    const box = within(await dialog());
    const field = box.getByRole('textbox', { name: 'Folder name' });
    expect(field).toHaveValue('Zeta Parts');
    await user.clear(field);
    await user.type(field, 'Alpha Co');
    await user.click(box.getByRole('button', { name: 'Save' }));
    expect(await box.findByRole('alert')).toHaveTextContent('A folder called "Alpha Co" already exists in 2026.');
    await user.clear(field);
    await user.type(field, 'Omega Parts');
    await user.click(box.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('link', { name: /Omega Parts/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Zeta Parts/ })).not.toBeInTheDocument();
    expect(sent.cabinet.patched.at(-1)?.body).toEqual({ title: 'Omega Parts' });
  });

  it('asks before archiving, archives only on yes, shows it under "Show archived folders", and restores without asking', async () => {
    const { sent, user } = await openDrawer('filer', VENDORS());
    await user.click(await screen.findByRole('button', { name: 'Options for Beta Medical' }));
    await user.click(screen.getByRole('button', { name: 'Archive' }));
    const box = within(await screen.findByRole('dialog', { name: 'Are you sure?' }));
    expect(
      box.getByText(
        'Archive the folder "Beta Medical"? It will be hidden from the drawer. You can bring it back from Show archived folders.',
      ),
    ).toBeInTheDocument();
    expect(sent.cabinet.patched).toEqual([]);
    await user.click(box.getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(screen.queryByRole('link', { name: /Beta Medical/ })).not.toBeInTheDocument());
    expect(sent.cabinet.patched).toEqual([{ id: expect.any(String), body: { archived: true } }]);
    expect(screen.getByText('Showing 3 of 3 folders')).toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: 'Show archived folders' }));
    const archived = await screen.findByRole('link', { name: /Beta Medical/ });
    expect(archived).toHaveTextContent('Archived');
    expect(screen.queryByRole('link', { name: /Alpha Co/ })).not.toBeInTheDocument();
    expect(sent.cabinet.listRequests.at(-1)).toBe('?archived=true');

    await user.click(screen.getByRole('button', { name: 'Options for Beta Medical' }));
    expect(screen.queryByRole('button', { name: 'Archive' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Restore' }));
    expect(await screen.findByText('There are no archived folders.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(sent.cabinet.patched.at(-1)?.body).toEqual({ archived: false });
    expect(sent.cabinet.patched).toHaveLength(2);

    await user.click(screen.getByRole('checkbox', { name: 'Show archived folders' }));
    expect(await screen.findByRole('link', { name: /Beta Medical/ })).toBeInTheDocument();
  });

  it('sends nothing when the archive question is cancelled', async () => {
    const { sent, user } = await openDrawer('filer', VENDORS());
    await user.click(await screen.findByRole('button', { name: 'Options for Beta Medical' }));
    await user.click(screen.getByRole('button', { name: 'Archive' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Are you sure?' })).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(sent.cabinet.patched).toEqual([]);
    expect(screen.getByRole('link', { name: /Beta Medical/ })).toBeInTheDocument();
  });

  it('shows the server message inside the question when archiving is refused', async () => {
    const { sent, user } = await openDrawer('filer', VENDORS());
    await user.click(await screen.findByRole('button', { name: 'Options for Beta Medical' }));
    await user.click(screen.getByRole('button', { name: 'Archive' }));
    sent.cabinet.patched.length = 0;
    server.use(http.patch('/api/folders/:id', () => errorBody('FORBIDDEN', 'You do not have permission to do that.', 403)));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Archive' }));
    expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent('You do not have permission to do that.');
  });

  it('lists folders in natural order, ignoring capitals', async () => {
    await openDrawer('filer', [folder('vendor 10'), folder('Vendor 2'), folder('Apex')]);
    expect(titles().map((t) => t.replace(/Empty$/, ''))).toEqual(['Apex', 'Vendor 2', 'vendor 10']);
  });

  it('offers no New folder, Rename or Delete until the year is known to be open', async () => {
    server.use(http.get('/api/years', () => new Promise(() => {})));
    useFakeApi({ user: makeUser('admin'), folders: VENDORS(), openBills: 0 });
    server.use(http.get('/api/years', () => new Promise(() => {})));
    renderApp('/years/2026');
    await screen.findByRole('heading', { name: '2026' });
    expect(screen.queryByRole('button', { name: '+ New folder' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Options for/ })).not.toBeInTheDocument();
  });

  it('clears an earlier red message when the archive question opens', async () => {
    const { user } = await openDrawer('filer', [folder('Old Vendor', { archived: true }), folder('Beta Medical')]);
    server.use(http.patch('/api/folders/:id', () => errorBody('FORBIDDEN', 'You do not have permission to do that.', 403)));
    await user.click(screen.getByRole('checkbox', { name: 'Show archived folders' }));
    await user.click(await screen.findByRole('button', { name: 'Options for Old Vendor' }));
    await user.click(screen.getByRole('button', { name: 'Restore' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('You do not have permission');
    await user.click(screen.getByRole('checkbox', { name: 'Show archived folders' }));
    await user.click(await screen.findByRole('button', { name: 'Options for Beta Medical' }));
    await user.click(screen.getByRole('button', { name: 'Archive' }));
    await screen.findByRole('dialog', { name: 'Are you sure?' });
    expect(screen.queryByText('You do not have permission to do that.')).not.toBeInTheDocument();
  });

  describe('in a closed year', () => {
    const years: TestYear[] = [{ year: 2026, status: 'closed', folderCount: 4 }];

    it('offers only Archive or Restore, and no New folder', async () => {
      const { user } = await openDrawer('admin', [...VENDORS(), folder('Old Vendor', { archived: true })], { years });
      expect(screen.queryByRole('button', { name: '+ New folder' })).not.toBeInTheDocument();
      await user.click(await screen.findByRole('button', { name: 'Options for Zeta Parts' }));
      expect(screen.getByRole('button', { name: 'Archive' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Rename' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
      await user.keyboard('{Escape}');
      await user.click(screen.getByRole('checkbox', { name: 'Show archived folders' }));
      await user.click(await screen.findByRole('button', { name: 'Options for Old Vendor' }));
      expect(screen.getByRole('button', { name: 'Restore' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Rename' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    });

    it('archives after the question and restores without one', async () => {
      const { sent, user } = await openDrawer('filer', VENDORS(), { years });
      await user.click(await screen.findByRole('button', { name: 'Options for Beta Medical' }));
      await user.click(screen.getByRole('button', { name: 'Archive' }));
      await user.click(within(await screen.findByRole('dialog', { name: 'Are you sure?' })).getByRole('button', { name: 'Archive' }));
      await waitFor(() => expect(screen.queryByRole('link', { name: /Beta Medical/ })).not.toBeInTheDocument());
      expect(sent.cabinet.patched).toEqual([{ id: expect.any(String), body: { archived: true } }]);
      await user.click(screen.getByRole('checkbox', { name: 'Show archived folders' }));
      await user.click(await screen.findByRole('button', { name: 'Options for Beta Medical' }));
      await user.click(screen.getByRole('button', { name: 'Restore' }));
      await waitFor(() => expect(sent.cabinet.patched).toHaveLength(2));
      expect(sent.cabinet.patched[1]!.body).toEqual({ archived: false });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  describe('dialogs', () => {
    it('opens with focus in the name box, and Escape closes it and gives focus back to the button that opened it', async () => {
      const { user } = await openDrawer('filer', VENDORS());
      const opener = await screen.findByRole('button', { name: '+ New folder' });
      await user.click(opener);
      const box = await screen.findByRole('dialog', { name: 'New folder' });
      expect(box).toHaveAttribute('aria-modal', 'true');
      expect(within(box).getByRole('textbox', { name: 'Folder name' })).toHaveFocus();
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(opener).toHaveFocus();
    });

    it('gives focus back to the folder menu button after a dialog opened from the menu is cancelled', async () => {
      const { user } = await openDrawer('filer', VENDORS());
      const menuButton = await screen.findByRole('button', { name: 'Options for Zeta Parts' });
      await user.click(menuButton);
      await user.click(screen.getByRole('button', { name: 'Rename' }));
      await screen.findByRole('dialog', { name: 'Rename folder' });
      await user.keyboard('{Escape}');
      expect(menuButton).toHaveFocus();
    });

    it('closes the folder menu with Escape and returns focus to its button', async () => {
      const { user } = await openDrawer('filer', VENDORS());
      const menuButton = await screen.findByRole('button', { name: 'Options for Zeta Parts' });
      await user.click(menuButton);
      expect(menuButton).toHaveAttribute('aria-expanded', 'true');
      await user.keyboard('{Escape}');
      expect(menuButton).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByRole('button', { name: 'Rename' })).not.toBeInTheDocument();
      expect(menuButton).toHaveFocus();
    });
  });
});
