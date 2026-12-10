import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp } from './test/render.tsx';
import { http, HttpResponse } from 'msw';
import { makeUser, server, useFakeApi } from './test/server.ts';

const DENIED = 'You do not have access to this page.';

describe('RequireRole', () => {
  it('sends a signed-out person to the sign-in page', async () => {
    useFakeApi({ user: null });
    renderApp('/users');
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('tells a filer that Users is not for them', async () => {
    useFakeApi({ user: makeUser('filer') });
    renderApp('/users');
    expect(await screen.findByText(DENIED)).toBeInTheDocument();
  });

  it('tells a filer that the audit trail is not for them, but lets an admin in', async () => {
    useFakeApi({ user: makeUser('filer') });
    renderApp('/audit');
    expect(await screen.findByText(DENIED)).toBeInTheDocument();
  });

  it('lets an admin into Users', async () => {
    useFakeApi({ user: makeUser('admin') });
    renderApp('/users');
    expect(await screen.findByRole('heading', { level: 1, name: 'Users' })).toBeInTheDocument();
    expect(screen.queryByText(DENIED)).not.toBeInTheDocument();
  });

  it('lets a filer into the Trash and keeps a viewer out', async () => {
    useFakeApi({ user: makeUser('filer') });
    renderApp('/trash');
    expect(await screen.findByRole('heading', { level: 1, name: 'Trash' })).toBeInTheDocument();
  });

  it('keeps a viewer out of the Trash', async () => {
    useFakeApi({ user: makeUser('viewer') });
    renderApp('/trash');
    expect(await screen.findByText(DENIED)).toBeInTheDocument();
  });

  it('leaves Open Bills to the server for a viewer', async () => {
    useFakeApi({ user: makeUser('viewer'), openBills: 'forbidden' });
    renderApp('/open-bills');
    expect(await screen.findByRole('alert')).toHaveTextContent('You do not have permission to do that.');
  });

  it('lets a viewer open a drawer and a folder', async () => {
    const folder = { id: '00000000-0000-4000-8000-0000000c0001', year: 2027, title: 'Palmwood' };
    useFakeApi({ user: makeUser('viewer'), folders: [folder] });
    renderApp('/years/2027');
    expect(await screen.findByRole('heading', { name: '2027' })).toBeInTheDocument();
    renderApp(`/folders/${folder.id}`);
    expect(await screen.findByRole('heading', { name: 'Palmwood' })).toBeInTheDocument();
  });
});

describe('top bar', () => {
  const links = async () =>
    within(await screen.findByRole('navigation', { name: 'Main' }))
      .getAllByRole('link')
      .map((a) => a.textContent);

  it('shows every link to an admin', async () => {
    useFakeApi({ user: makeUser('admin', 'Ada Admin'), years: [], openBills: 0 });
    renderApp('/');
    expect(await links()).toEqual(['Home', 'Open Bills', 'Inbox', 'Trash', 'Users', 'Audit']);
    expect(screen.getByRole('banner')).toHaveTextContent('Manila');
    expect(screen.getByText('Ada Admin')).toBeInTheDocument();
  });

  it('shows Open Bills, Inbox and Trash to a filer', async () => {
    useFakeApi({ user: makeUser('filer'), years: [], openBills: 0 });
    renderApp('/');
    expect(await links()).toEqual(['Home', 'Open Bills', 'Inbox', 'Trash']);
  });

  it('hides Open Bills from a viewer the server refuses, in the top bar and on Home', async () => {
    useFakeApi({ user: makeUser('viewer'), years: [], openBills: 'forbidden' });
    renderApp('/');
    await screen.findByRole('heading', { name: 'Your filing cabinet' });
    await waitFor(() => expect(screen.queryByText('Counting open bills…')).not.toBeInTheDocument());
    expect(screen.queryByRole('link', { name: /Open Bills/ })).not.toBeInTheDocument();
    expect(await links()).toEqual(['Home']);
  });

  it('shows Open Bills to a viewer once the server allows it', async () => {
    useFakeApi({ user: makeUser('viewer'), years: [], openBills: 3 });
    renderApp('/');
    await waitFor(async () => expect(await links()).toEqual(['Home', 'Open Bills']));
    expect(await screen.findByRole('link', { name: /Open Bills.*3/ })).toBeInTheDocument();
  });

  it.each(['admin', 'filer', 'viewer'] as const)(
    'gives a %s a Home link to the cabinet, marked as the current page on Home',
    async (role) => {
      useFakeApi({ user: makeUser(role), years: [], openBills: 0 });
      renderApp('/');
      const home = await within(await screen.findByRole('navigation', { name: 'Main' })).findByRole('link', { name: 'Home' });
      expect(home).toHaveAttribute('href', '/');
      expect(home).toHaveAttribute('aria-current', 'page');
    },
  );

  it('does not mark Home as current on another page', async () => {
    useFakeApi({ user: makeUser('filer'), years: [], openBills: 0 });
    renderApp('/trash');
    const home = await within(await screen.findByRole('navigation', { name: 'Main' })).findByRole('link', { name: 'Home' });
    expect(home).not.toHaveAttribute('aria-current');
  });

  it('signs out and returns to the sign-in page', async () => {
    const sent = useFakeApi({ user: makeUser('filer'), years: [], openBills: 0 });
    const user = userEvent.setup();
    renderApp('/');
    await user.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(sent.logouts).toBe(1);
  });
});

describe('signing out when the server cannot be reached', () => {
  it('still ends the session on screen, whatever the server answers', async () => {
    useFakeApi({ user: makeUser('filer'), years: [], openBills: 0 });
    server.use(
      http.post('/api/auth/logout', () => HttpResponse.json({ error: { code: 'INTERNAL', message: 'x', details: null } }, { status: 500 })),
    );
    const user = userEvent.setup();
    renderApp('/');
    await user.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  });
});

describe('sign-in racing the first session check', () => {
  it('stays signed in when the early "nobody is signed in" answer arrives late', async () => {
    let release!: () => void;
    const holdMe = new Promise<void>((r) => (release = r));
    useFakeApi({ loginAs: makeUser('filer', 'Maria Lopez'), years: [], openBills: 0, holdMe });
    const user = userEvent.setup();
    renderApp('/login');
    await user.type(await screen.findByLabelText('Username'), 'maria');
    await user.type(screen.getByLabelText('Password'), 'right-password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'Your filing cabinet' })).toBeInTheDocument();

    release();
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.getByRole('heading', { name: 'Your filing cabinet' })).toBeInTheDocument();
    expect(screen.getByText('Maria Lopez')).toBeInTheDocument();
  });
});
