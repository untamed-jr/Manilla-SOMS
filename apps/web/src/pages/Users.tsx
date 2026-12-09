import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import type { Role } from '@manila/shared';
import { api } from '../api.ts';
import { useSession } from '../auth.tsx';
import { Dialog } from '../components/Dialog.tsx';
import { refusalText } from '../refusal.ts';
import { usePageTitle } from '../usePageTitle.ts';

type UserRow = { id: string; username: string; displayName: string; role: Role; active: boolean; signInPausedUntil: string | null };

const ROLES: { role: Role; name: string; description: string }[] = [
  { role: 'admin', name: 'Admin', description: 'Can do everything, including managing users and seeing the audit trail.' },
  { role: 'filer', name: 'Filer', description: 'Can add and file documents, make bundles and restore from the Trash.' },
  { role: 'viewer', name: 'Viewer', description: 'Can look through the Cabinet but cannot change anything.' },
];
const roleName = (role: Role) => ROLES.find((r) => r.role === role)?.name ?? role;

/** Add a user, or change one. The password is held only while the dialog is open and is never shown back. */
function UserDialog({ person, onClose }: { person: UserRow | null; onClose: () => void }) {
  const client = useQueryClient();
  const { user: me } = useSession();
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState(person?.displayName ?? '');
  const [role, setRole] = useState<Role>(person?.role ?? 'filer');
  const [active, setActive] = useState(person?.active ?? true);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const save = useMutation({
    mutationFn: () =>
      person
        ? api.patch(`/api/users/${person.id}`, { displayName, role, active, ...(password ? { password } : {}) })
        : api.post('/api/users', { username, displayName, role, password }),
    onSuccess: async () => {
      setPassword('');
      await client.invalidateQueries({ queryKey: ['users'] });
      // Changing yourself changes what you may do: read who you are from the server again.
      if (person && me && person.id === me.id) await client.invalidateQueries({ queryKey: ['session'] });
      onClose();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!save.isPending) save.mutate();
  };
  const title = person ? `Edit ${person.displayName}` : 'Add user';

  return (
    <Dialog title={title} onClose={onClose} locked={save.isPending}>
      <form onSubmit={submit}>
        <label className="field">
          <span>Username</span>
          <input
            value={person ? person.username : username}
            onChange={(e) => setUsername(e.target.value)}
            disabled={person !== null}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
          />
        </label>
        <label className="field">
          <span>Display name</span>
          <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} autoComplete="off" />
        </label>
        <fieldset className="choice">
          <legend>Role</legend>
          {ROLES.map((r) => (
            <label key={r.role} className="check check--stacked">
              <input type="radio" name="role" value={r.role} checked={role === r.role} onChange={() => setRole(r.role)} />
              <span>
                <strong>{r.name}</strong>
                <span className="choice__hint">{r.description}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {person && (
          <label className="check">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
            <span>Active (an inactive person cannot sign in)</span>
          </label>
        )}
        <label className="field">
          <span>{person ? 'New password (leave empty to keep the current one)' : 'Password'}</span>
          <input
            type={showPassword ? 'text' : 'password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            aria-describedby="password-rule"
          />
        </label>
        <p id="password-rule" className="choice__hint">
          A password needs at least 12 characters. A few ordinary words strung together work well.
        </p>
        <button type="button" className="button button--light" aria-pressed={showPassword} onClick={() => setShowPassword((v) => !v)}>
          {showPassword ? 'Hide password' : 'Show password'}
        </button>
        {save.error && (
          <p role="alert" className="message message--error">
            {refusalText(save.error)}
          </p>
        )}
        <div className="dialog__actions">
          <button type="button" className="button button--light" disabled={save.isPending} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="button" disabled={save.isPending}>
            {save.isPending ? 'Saving…' : person ? 'Save' : 'Add user'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** Everyone who can sign in, for the admin to add and change. The server decides what is allowed. */
export function Users() {
  usePageTitle('Users');
  const client = useQueryClient();
  const [dialog, setDialog] = useState<{ person: UserRow | null } | null>(null);
  const [resetDone, setResetDone] = useState<string | null>(null);
  const reset = useMutation({
    mutationFn: (person: UserRow) => api.post(`/api/users/${person.id}/reset-sign-in`, {}),
    onSuccess: async (_data, person) => {
      setResetDone(`Sign-in attempts reset for ${person.displayName}.`);
      await client.invalidateQueries({ queryKey: ['users'] });
    },
    onError: () => setResetDone(null),
  });
  const resetAll = useMutation({
    mutationFn: () => api.post('/api/users/reset-all-sign-in', {}),
    onSuccess: async () => {
      setResetDone('Every sign-in wait is cleared.');
      await client.invalidateQueries({ queryKey: ['users'] });
    },
    onError: () => setResetDone(null),
  });
  const list = useQuery({
    queryKey: ['users'],
    queryFn: () => api.get<{ users: UserRow[]; addressesPaused: boolean }>('/api/users'),
    // While anyone is waiting, look again now and then so the tag goes away by itself when the wait ends.
    refetchInterval: (query) =>
      query.state.data?.addressesPaused || query.state.data?.users.some((u) => u.signInPausedUntil) ? 10_000 : false,
  });

  return (
    <>
      <div className="page-head">
        <h1>Users</h1>
        <button type="button" className="button page-head__action" onClick={() => setDialog({ person: null })}>
          Add user
        </button>
      </div>
      {list.isError && (
        <p role="alert" className="message message--error">
          {list.error.message}
        </p>
      )}
      {list.data?.addressesPaused && (
        <p className="message">
          Sign-ins from an address are paused.{' '}
          <button type="button" className="button button--light" disabled={resetAll.isPending} onClick={() => resetAll.mutate()}>
            Reset all sign-in waits
          </button>
        </p>
      )}
      {(reset.error ?? resetAll.error) && (
        <p role="alert" className="message message--error">
          {refusalText((reset.error ?? resetAll.error)!)}
        </p>
      )}
      {resetDone && !reset.error && !resetAll.error && (
        <p role="status" className="message">
          {resetDone}
        </p>
      )}
      {list.isPending && <p role="status">Loading users…</p>}
      {list.data && (
        <ul className="items" aria-label="Users">
          {list.data.users.map((u) => (
            <li key={u.id} className="doc">
              <div className="doc__head">
                <span className="doc__name">{u.displayName}</span>
                <span className="tag">{roleName(u.role)}</span>
                <span className="tag">{u.active ? 'Active' : 'Inactive'}</span>
                {u.signInPausedUntil && <span className="tag">Sign-in paused</span>}
              </div>
              <p className="muted">
                Username: <span className="mono">{u.username}</span>
              </p>
              <div className="doc__actions">
                <button
                  type="button"
                  className="button button--light"
                  aria-label={`Edit ${u.displayName}`}
                  onClick={() => setDialog({ person: u })}
                >
                  Edit
                </button>
                <button
                  type="button"
                  className="button button--light"
                  aria-label={`Reset sign-in attempts for ${u.displayName}`}
                  disabled={reset.isPending}
                  onClick={() => reset.mutate(u)}
                >
                  Reset sign-in attempts
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {dialog && <UserDialog key={dialog.person?.id ?? 'new'} person={dialog.person} onClose={() => setDialog(null)} />}
    </>
  );
}
