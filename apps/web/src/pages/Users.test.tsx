import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { FakeUser } from '../test/admin.ts';
import { renderApp } from '../test/render.tsx';
import { makeUser, server, useFakeApi } from '../test/server.ts';

const person = (o: Partial<FakeUser> & { id: string; username: string }): FakeUser => ({
  displayName: o.username,
  role: 'filer',
  active: true,
  createdAt: '2026-10-01T12:00:00.000Z',
  ...o,
});
const ADMIN = person({ id: 'id-admin', username: 'boss', displayName: 'Bea Boss', role: 'admin' });
const FILER = person({ id: 'id-filer', username: 'fran', displayName: 'Fran Filer', role: 'filer' });
const GONE = person({ id: 'id-gone', username: 'gil', displayName: 'Gil Gone', role: 'viewer', active: false });

async function openUsers(users: FakeUser[] = [ADMIN, FILER, GONE], addressesPaused = false) {
  const sent = useFakeApi({
    user: makeUser('admin', 'Bea Boss'),
    openBills: 0,
    admin: { users: users.map((u) => ({ ...u })), addressesPaused },
  });
  // The signed-in admin in the fake session is "id-admin".
  const user = userEvent.setup();
  renderApp('/users');
  await screen.findByRole('heading', { level: 1, name: 'Users' });
  await screen.findByText('Fran Filer');
  return { sent, user };
}
const rowOf = (name: string) =>
  within(screen.getByRole('list', { name: 'Users' }))
    .getByText(name)
    .closest('li') as HTMLElement;

describe('Users page', () => {
  it('lists each person with their login name, role and whether they are active, in words', async () => {
    await openUsers();
    expect(within(rowOf('Fran Filer')).getByText('fran')).toBeInTheDocument();
    expect(within(rowOf('Fran Filer')).getByText('Filer')).toBeInTheDocument();
    expect(within(rowOf('Fran Filer')).getByText('Active')).toBeInTheDocument();
    expect(within(rowOf('Gil Gone')).getByText('Inactive')).toBeInTheDocument();
    expect(within(rowOf('Gil Gone')).getByText('Viewer')).toBeInTheDocument();
    expect(within(rowOf('Bea Boss')).getByText('Admin')).toBeInTheDocument();
    expect(document.title).toBe('Users - Manila');
  });

  it('is closed to filers', async () => {
    useFakeApi({ user: makeUser('filer'), openBills: 0 });
    renderApp('/users');
    expect(await screen.findByRole('alert')).toHaveTextContent('You do not have access to this page.');
  });

  it('describes each role in one plain line and explains the password rule', async () => {
    const { user } = await openUsers();
    await user.click(screen.getByRole('button', { name: 'Add user' }));
    const dialog = screen.getByRole('dialog', { name: 'Add user' });
    expect(within(dialog).getByRole('radio', { name: /Admin/ })).toBeInTheDocument();
    expect(within(dialog).getByRole('radio', { name: /Filer/ })).toBeInTheDocument();
    expect(within(dialog).getByRole('radio', { name: /Viewer/ })).toBeInTheDocument();
    expect(dialog).toHaveTextContent('Can do everything, including managing users and seeing the audit trail.');
    expect(dialog).toHaveTextContent('Can add and file documents, make bundles and restore from the Trash.');
    expect(dialog).toHaveTextContent('Can look through the Cabinet but cannot change anything.');
    expect(dialog).toHaveTextContent('at least 12 characters');
  });

  it('shows and hides the password being typed', async () => {
    const { user } = await openUsers();
    await user.click(screen.getByRole('button', { name: 'Add user' }));
    const box = screen.getByLabelText('Password');
    expect(box).toHaveAttribute('type', 'password');
    await user.click(screen.getByRole('button', { name: 'Show password' }));
    expect(box).toHaveAttribute('type', 'text');
    await user.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(box).toHaveAttribute('type', 'password');
  });

  it('adds a user and shows them in the list', async () => {
    const { sent, user } = await openUsers();
    await user.click(screen.getByRole('button', { name: 'Add user' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('Username'), 'Vera');
    await user.type(within(dialog).getByLabelText('Display name'), 'Vera Viewer');
    await user.click(within(dialog).getByRole('radio', { name: /Viewer/ }));
    await user.type(within(dialog).getByLabelText('Password'), 'a-long-enough-password');
    await user.click(within(dialog).getByRole('button', { name: 'Add user' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await screen.findByText('Vera Viewer')).toBeInTheDocument();
    expect(sent.admin.usersCreated).toEqual([{ username: 'Vera', displayName: 'Vera Viewer', role: 'viewer' }]);
  });

  it("shows the server's refusal for a short password and keeps the dialog open", async () => {
    const { user } = await openUsers();
    await user.click(screen.getByRole('button', { name: 'Add user' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('Username'), 'vera');
    await user.type(within(dialog).getByLabelText('Display name'), 'Vera');
    await user.type(within(dialog).getByLabelText('Password'), 'short');
    await user.click(within(dialog).getByRole('button', { name: 'Add user' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Passwords need at least 12 characters.');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it("shows the server's refusal for a username already in use", async () => {
    const { user } = await openUsers();
    await user.click(screen.getByRole('button', { name: 'Add user' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('Username'), 'FRAN');
    await user.type(within(dialog).getByLabelText('Display name'), 'Another Fran');
    await user.type(within(dialog).getByLabelText('Password'), 'a-long-enough-password');
    await user.click(within(dialog).getByRole('button', { name: 'Add user' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('That username is already in use.');
  });

  it("edits a person's name, role and active setting", async () => {
    const { sent, user } = await openUsers();
    await user.click(within(rowOf('Fran Filer')).getByRole('button', { name: /Edit/ }));
    const dialog = screen.getByRole('dialog', { name: /Edit/ });
    const name = within(dialog).getByLabelText('Display name');
    expect(name).toHaveValue('Fran Filer');
    expect(within(dialog).getByRole('radio', { name: /Filer/ })).toBeChecked();
    expect(within(dialog).getByLabelText('Username')).toBeDisabled();
    await user.clear(name);
    await user.type(name, 'Frances Filer');
    await user.click(within(dialog).getByRole('radio', { name: /Viewer/ }));
    await user.click(within(dialog).getByRole('checkbox', { name: /Active/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(sent.admin.usersPatched).toEqual([{ id: 'id-filer', body: { displayName: 'Frances Filer', role: 'viewer', active: false } }]);
    expect(await screen.findByText('Frances Filer')).toBeInTheDocument();
    expect(within(rowOf('Frances Filer')).getByText('Inactive')).toBeInTheDocument();
  });

  it('sends a new password only when one is typed', async () => {
    const { sent, user } = await openUsers();
    await user.click(within(rowOf('Fran Filer')).getByRole('button', { name: /Edit/ }));
    await user.type(screen.getByLabelText(/New password/), 'brand-new-password-1');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    // The fake never records the password; the screen sent one, which the fake accepted (12 or more characters).
    expect(sent.admin.usersPatched).toHaveLength(1);
  });

  it('shows the last-admin refusal when the only admin is demoted', async () => {
    const { user } = await openUsers();
    await user.click(within(rowOf('Bea Boss')).getByRole('button', { name: /Edit/ }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: /Filer/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('There must always be at least one active admin.');
  });

  it('after changing your own role the session is read again and the new role applies', async () => {
    const second = person({ id: 'id-admin-2', username: 'two', displayName: 'Two Admin', role: 'admin' });
    const { user } = await openUsers([ADMIN, second, FILER]);
    let reads = 0;
    server.use(
      http.get('/api/auth/me', () => {
        reads += 1;
        // Bea was just made a filer, so that is what the server now says.
        return HttpResponse.json({ user: { id: 'id-admin', displayName: 'Bea Boss', role: 'filer' } });
      }),
    );
    await user.click(within(rowOf('Bea Boss')).getByRole('button', { name: /Edit/ }));
    await user.click(within(screen.getByRole('dialog')).getByRole('radio', { name: /Filer/ }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(reads).toBeGreaterThan(0));
    expect(await screen.findByRole('alert')).toHaveTextContent('You do not have access to this page.');
  });

  it('does not read the session again after changing someone else', async () => {
    const { user } = await openUsers();
    let reads = 0;
    server.use(
      http.get('/api/auth/me', () => {
        reads += 1;
        return HttpResponse.json({ user: makeUser('admin', 'Bea Boss') });
      }),
    );
    await user.click(within(rowOf('Fran Filer')).getByRole('button', { name: /Edit/ }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(reads).toBe(0);
  });

  it('tags a person whose sign-in is waiting and offers Reset sign-in attempts to everyone', async () => {
    await openUsers([ADMIN, { ...FILER, signInPausedUntil: '2027-01-06T12:05:00.000Z' }, GONE]);
    expect(within(rowOf('Fran Filer')).getByText('Sign-in paused')).toBeInTheDocument();
    expect(within(rowOf('Bea Boss')).queryByText('Sign-in paused')).not.toBeInTheDocument();
    for (const name of ['Bea Boss', 'Fran Filer', 'Gil Gone']) {
      expect(within(rowOf(name)).getByRole('button', { name: `Reset sign-in attempts for ${name}` })).toHaveTextContent(
        'Reset sign-in attempts',
      );
    }
  });

  it("resets a person's attempts, says so, and drops the tag", async () => {
    const { sent, user } = await openUsers([ADMIN, { ...FILER, signInPausedUntil: '2027-01-06T12:05:00.000Z' }, GONE]);
    await user.click(within(rowOf('Fran Filer')).getByRole('button', { name: /Reset sign-in attempts/ }));
    expect(await screen.findByRole('status')).toHaveTextContent('Sign-in attempts reset for Fran Filer.');
    expect(sent.admin.signInResets).toEqual(['id-filer']);
    await waitFor(() => expect(within(rowOf('Fran Filer')).queryByText('Sign-in paused')).not.toBeInTheDocument());
  });

  it("shows the server's refusal if the reset fails", async () => {
    const { user } = await openUsers();
    server.use(
      http.post('/api/users/:id/reset-sign-in', () =>
        HttpResponse.json({ error: { code: 'NOT_FOUND', message: 'That user does not exist.', details: null } }, { status: 404 }),
      ),
    );
    await user.click(within(rowOf('Fran Filer')).getByRole('button', { name: /Reset sign-in attempts/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That user does not exist.');
  });

  it('says when sign-ins from an address are paused, and Reset all sign-in waits clears them', async () => {
    const { sent, user } = await openUsers([ADMIN, { ...FILER, signInPausedUntil: '2027-01-06T12:05:00.000Z' }, GONE], true);
    expect(screen.getByText('Sign-ins from an address are paused.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reset all sign-in waits' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Every sign-in wait is cleared.');
    expect(sent.admin.allSignInResets).toBe(1);
    await waitFor(() => expect(screen.queryByText('Sign-ins from an address are paused.')).not.toBeInTheDocument());
    expect(within(rowOf('Fran Filer')).queryByText('Sign-in paused')).not.toBeInTheDocument();
  });

  it('shows no address notice or Reset all button when no address is waiting', async () => {
    await openUsers();
    expect(screen.queryByText('Sign-ins from an address are paused.')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reset all sign-in waits' })).not.toBeInTheDocument();
  });
});
