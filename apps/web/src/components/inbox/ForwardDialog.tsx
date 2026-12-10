import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import type { MailRef } from '@manila/shared';
import { api } from '../../api.ts';
import { Dialog } from '../Dialog.tsx';

type Props = {
  email: { ref: MailRef; subject: string };
  onClose: () => void;
  /** Called only after the server says the mail server accepted it. */
  onSent: (message: string) => void;
};

/** Forward one email to any address (spec 6.5). It counts as sent only when the server says so (spec 6.4). */
export function ForwardDialog({ email, onClose, onSent }: Props) {
  const [to, setTo] = useState('');
  const send = useMutation({
    mutationFn: () => api.post('/api/inbox/forward', { ref: email.ref, to: to.trim() }),
    onSuccess: () => {
      onSent(`Forwarded to ${to.trim()}.`);
      onClose();
    },
  });
  return (
    <Dialog title="Forward email" onClose={onClose} locked={send.isPending}>
      <p className="muted">{email.subject}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!send.isPending && to.trim()) send.mutate();
        }}
      >
        <label className="field">
          <span>Send it to</span>
          <input
            type="email"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
        </label>
        {send.error && (
          <p role="alert" className="message message--error">
            {send.error.message}
          </p>
        )}
        <div className="dialog__actions">
          <button type="button" className="button button--light" disabled={send.isPending} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="button" disabled={send.isPending || to.trim() === ''}>
            {send.isPending ? 'Sending…' : 'Send'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
