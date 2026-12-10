import { useState } from 'react';
import { FORWARD_FAILED_MESSAGE, isRehabPo, rehabPrompt, rehabSubject, type DocumentDto } from '@manila/shared';
import { api } from '../../api.ts';
import { Dialog } from '../Dialog.tsx';

type Props = {
  /** The invoice that was just saved from the tray. */
  document: DocumentDto;
  /** The Admin's rehab forwarding address. */
  address: string;
  onClose: () => void;
};

/**
 * Forward to rehab (spec 6.4): offered after an invoice is filed from the tray. The box is ticked when the PO looks like
 * a rehab PO and the person can change it; nothing is sent until Done, and "Sent." only appears once the server says the
 * mail server accepted it. The server builds the message; the screen names only the invoice.
 */
export function RehabForward({ document, address, onClose }: Props) {
  const [ticked, setTicked] = useState(isRehabPo(document.poNumber));
  const [state, setState] = useState<'ask' | 'sending' | 'sent' | 'failed'>('ask');
  const subject = rehabSubject(document.vendorName ?? '', document.invoiceNumber ?? '');

  async function send() {
    setState('sending');
    try {
      await api.post('/api/inbox/forward-rehab', { documentId: document.id });
      setState('sent');
    } catch {
      setState('failed');
    }
  }

  if (state === 'sent') {
    return (
      <Dialog title="Forward to rehab" onClose={onClose}>
        <p role="status">Sent.</p>
        <div className="dialog__actions">
          <button type="button" className="button" onClick={onClose}>
            Close
          </button>
        </div>
      </Dialog>
    );
  }
  const busy = state === 'sending';
  return (
    <Dialog title="Forward to rehab" onClose={onClose} locked={busy}>
      <label className="check">
        <input type="checkbox" checked={ticked} disabled={busy} onChange={(e) => setTicked(e.target.checked)} />
        <span>{rehabPrompt(address)}</span>
      </label>
      <p className="muted">
        Subject: <strong>{subject}</strong>
      </p>
      {state === 'failed' && (
        <p role="alert" className="message message--error">
          {FORWARD_FAILED_MESSAGE}
        </p>
      )}
      <div className="dialog__actions">
        {state === 'failed' ? (
          <>
            <button type="button" className="button button--light" onClick={onClose}>
              Close without sending
            </button>
            <button type="button" className="button" onClick={() => void send()}>
              Try again
            </button>
          </>
        ) : (
          <button type="button" className="button" disabled={busy} onClick={() => (ticked ? void send() : onClose())}>
            {busy ? 'Sending…' : 'Done'}
          </button>
        )}
      </div>
    </Dialog>
  );
}
