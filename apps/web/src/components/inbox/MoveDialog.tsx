import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { plural, type MailActionResult, type MailFolder, type MailRef } from '@manila/shared';
import { api } from '../../api.ts';
import { refreshTray } from '../../inbox.ts';
import { Dialog } from '../Dialog.tsx';
import { orderFolders } from './FolderList.tsx';

type Props = {
  refs: MailRef[];
  folders: MailFolder[];
  /** The folder the emails are in now; they are not offered it. */
  from: string;
  /** How many of these emails still have attachments that are not dealt with. The person is warned and asked to go on. */
  unfinished: number;
  onClose: () => void;
  /** Told in plain words how many were moved and how many were not. */
  onDone: (message: string) => void;
};

/** Move to any mail folder (spec 6.5). The server checks the folder and says what it did. */
export function MoveDialog({ refs, folders, from, unfinished, onClose, onDone }: Props) {
  const client = useQueryClient();
  const choices = orderFolders(folders).filter((f) => f.path !== from);
  const [to, setTo] = useState(choices[0]?.path ?? '');
  const move = useMutation({
    mutationFn: () => api.post<MailActionResult>('/api/inbox/move', { refs, to }),
    onSuccess: async (result) => {
      const where = folders.find((f) => f.path === to)?.name ?? to;
      const notDone = result.notDone > 0 ? ` ${plural(result.notDone, 'email')} could not be moved.` : '';
      onDone(`${plural(result.done, 'email')} moved to ${where}.${notDone}`);
      await refreshTray(client);
      onClose();
    },
  });
  return (
    <Dialog title="Move to…" onClose={onClose} locked={move.isPending}>
      <label className="field">
        <span>Move to</span>
        <select value={to} onChange={(e) => setTo(e.target.value)}>
          {choices.map((f) => (
            <option key={f.path} value={f.path}>
              {f.name}
            </option>
          ))}
        </select>
      </label>
      {unfinished > 0 && (
        <p role="alert" className="message message--note">
          {refs.length === 1
            ? 'This email has attachments that are not filed yet. Move it anyway?'
            : `${unfinished} of these emails ${unfinished === 1 ? 'has' : 'have'} attachments that are not filed yet. Move ${unfinished === 1 ? 'it' : 'them'} anyway?`}
        </p>
      )}
      {move.error && (
        <p role="alert" className="message message--error">
          {move.error.message}
        </p>
      )}
      <div className="dialog__actions">
        <button type="button" className="button button--light" disabled={move.isPending} onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="button" disabled={move.isPending || to === ''} onClick={() => !move.isPending && move.mutate()}>
          {move.isPending ? 'Working…' : unfinished > 0 ? 'Move anyway' : 'Move'}
        </button>
      </div>
    </Dialog>
  );
}
