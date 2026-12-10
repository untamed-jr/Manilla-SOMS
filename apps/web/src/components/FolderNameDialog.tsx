import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Dialog } from './Dialog.tsx';

type Props = {
  title: string;
  submitLabel: string;
  initialName?: string;
  /** Does the work. If the server refuses, its message is shown here and the dialog stays open. */
  onSubmit: (name: string) => Promise<unknown>;
  onClose: () => void;
};

/** Asks for a folder name: used to make a new folder and to rename one. */
export function FolderNameDialog({ title, submitLabel, initialName = '', onSubmit, onClose }: Props) {
  const [name, setName] = useState(initialName);
  const run = useMutation({ mutationFn: onSubmit, onSuccess: onClose });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!run.isPending) run.mutate(name);
  };
  return (
    <Dialog title={title} onClose={onClose} locked={run.isPending}>
      <form onSubmit={submit}>
        <label className="field">
          <span>Folder name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" autoCapitalize="words" />
        </label>
        {run.error && (
          <p role="alert" className="message message--error">
            {run.error.message}
          </p>
        )}
        <div className="dialog__actions">
          <button type="button" className="button button--light" disabled={run.isPending} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="button" disabled={run.isPending}>
            {run.isPending ? 'Saving…' : submitLabel}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
