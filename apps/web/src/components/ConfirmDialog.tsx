import { useMutation } from '@tanstack/react-query';
import { useRef } from 'react';
import { Dialog } from './Dialog.tsx';

type Props = {
  title: string;
  message: string;
  confirmLabel: string;
  /** The button that leaves without doing anything. "Cancel" unless a question says "Go back". */
  cancelLabel?: string;
  /** Does the work. If the server refuses, its message is shown here and the dialog stays open. */
  onConfirm: () => Promise<unknown>;
  onClose: () => void;
};

/** Asks before something that is hard to take back. Focus starts on Cancel. */
export function ConfirmDialog({ title, message, confirmLabel, cancelLabel = 'Cancel', onConfirm, onClose }: Props) {
  const cancel = useRef<HTMLButtonElement>(null);
  const run = useMutation({ mutationFn: onConfirm, onSuccess: onClose });
  return (
    <Dialog title={title} onClose={onClose} initialFocus={cancel} locked={run.isPending}>
      <p>{message}</p>
      {run.error && (
        <p role="alert" className="message message--error">
          {run.error.message}
        </p>
      )}
      <div className="dialog__actions">
        <button ref={cancel} type="button" className="button button--light" disabled={run.isPending} onClick={onClose}>
          {cancelLabel}
        </button>
        <button type="button" className="button" disabled={run.isPending} onClick={() => !run.isPending && run.mutate()}>
          {run.isPending ? 'Working…' : confirmLabel}
        </button>
      </div>
    </Dialog>
  );
}
