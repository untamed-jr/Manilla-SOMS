import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { MailFolder } from '@manila/shared';
import { api } from '../../api.ts';
import { Dialog } from '../Dialog.tsx';
import { orderFolders } from './FolderList.tsx';

type Settings = { mail_auto_move: boolean; mail_filed_folder: string; rehab_forward_address: string | null };

type Props = { folders: MailFolder[]; onClose: () => void; onSaved: (message: string) => void };

/** The Admin's small panel for the tray (question 11): auto-move, where filed emails go, and the rehab address. Plan 5 moves it into Settings. */
export function InboxSettings({ folders, onClose, onSaved }: Props) {
  const client = useQueryClient();
  const loaded = useQuery({
    queryKey: ['settings'],
    queryFn: async () => (await api.get<{ settings: Settings }>('/api/settings')).settings,
  });
  const [auto, setAuto] = useState(true);
  const [folder, setFolder] = useState('RECEIVED');
  const [address, setAddress] = useState('');
  // The form takes the saved values once, when they arrive.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!loaded.data || ready) return;
    setAuto(loaded.data.mail_auto_move);
    setFolder(loaded.data.mail_filed_folder);
    setAddress(loaded.data.rehab_forward_address ?? '');
    setReady(true);
  }, [loaded.data, ready]);

  const save = useMutation({
    mutationFn: async () => {
      // One setting at a time: the server checks each one on its own.
      await api.put('/api/settings/mail_auto_move', { value: auto });
      await api.put('/api/settings/mail_filed_folder', { value: folder });
      await api.put('/api/settings/rehab_forward_address', { value: address.trim() === '' ? null : address.trim() });
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['settings'] });
      onSaved('Inbox settings saved.');
      onClose();
    },
  });

  const choices = orderFolders(folders);
  const hasFolder = choices.some((f) => f.path === folder);
  return (
    <Dialog title="Inbox settings" onClose={onClose} locked={save.isPending}>
      {loaded.isPending && <p role="status">Loading the settings…</p>}
      {loaded.isError && (
        <p role="alert" className="message message--error">
          {loaded.error.message}
        </p>
      )}
      {ready && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!save.isPending) save.mutate();
          }}
        >
          <label className="check">
            <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
            <span>Move filed emails automatically</span>
          </label>
          <label className="field">
            <span>Move them to</span>
            <select value={folder} onChange={(e) => setFolder(e.target.value)}>
              {!hasFolder && <option value={folder}>{folder}</option>}
              {choices.map((f) => (
                <option key={f.path} value={f.path}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Rehab forwarding address</span>
            <input
              type="email"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
            />
          </label>
          <p className="muted">Until an address is set, the forward to rehab is not offered.</p>
          {save.error && (
            <p role="alert" className="message message--error">
              {save.error.message}
            </p>
          )}
          <div className="dialog__actions">
            <button type="button" className="button button--light" disabled={save.isPending} onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="button" disabled={save.isPending}>
              {save.isPending ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
