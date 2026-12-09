import { useState, type FormEvent } from 'react';
import { api } from '../api.ts';
import { useRefreshCabinet } from '../folders.ts';
import { useConfirmFlow, type ConfirmFlags } from './ConfirmFlow.tsx';
import { Dialog } from './Dialog.tsx';

type Props = {
  year: number;
  onClose: () => void;
};

/**
 * Makes a new folder in a year. If the name is an archived folder's, the server asks to bring that folder back instead;
 * Go back returns here with the name as typed. Every other rule is the server's and its words are shown as sent.
 */
export function NewFolderDialog({ year, onClose }: Props) {
  const refresh = useRefreshCabinet();
  const [name, setName] = useState('');
  const create = useConfirmFlow(async (flags: ConfirmFlags, title: string) => {
    await api.post('/api/folders', { year, title, ...flags });
    await refresh();
  }, onClose);
  if (create.dialog) return create.dialog;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.start(name);
  };
  return (
    <Dialog title="New folder" onClose={onClose} locked={create.busy}>
      <form onSubmit={submit}>
        <label className="field">
          <span>Folder name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" autoCapitalize="words" />
        </label>
        {create.error && (
          <p role="alert" className="message message--error">
            {create.error.message}
          </p>
        )}
        <div className="dialog__actions">
          <button type="button" className="button button--light" disabled={create.busy} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="button" disabled={create.busy}>
            {create.busy ? 'Saving…' : 'Create folder'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
