import { useMutation } from '@tanstack/react-query';
import { useId, useState } from 'react';
import type { DocumentDto } from '@manila/shared';
import { api } from '../api.ts';
import { useRefreshCabinet } from '../folders.ts';
import { Dialog } from './Dialog.tsx';

const MAX_WHO = 80;
const MAX_NOTES = 500;
const MAX_SETTLED = 500;

/** DO NOT PAY: who asked (required) and notes (optional). The server checks the same rules again. */
export function SetHoldDialog({
  document: d,
  name,
  onClose,
  onSaved,
}: {
  document: DocumentDto;
  name: string;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const refresh = useRefreshCabinet();
  const ids = useId();
  const [askedBy, setAskedBy] = useState('');
  const [notes, setNotes] = useState('');
  const save = useMutation({
    mutationFn: async () => {
      const who = askedBy.trim();
      if (who === '') throw new Error('Say who asked for the hold.');
      const extra = notes.trim();
      await api.post(`/api/documents/${d.id}/hold`, { askedBy: who, ...(extra === '' ? {} : { notes: extra }) });
      await refresh();
    },
    onSuccess: () => {
      onSaved(`${name} is marked DO NOT PAY.`);
      onClose();
    },
  });
  const shown = save.error?.message ?? null;
  return (
    <Dialog title="DO NOT PAY" onClose={onClose} locked={save.isPending}>
      <p>Mark {name} DO NOT PAY. It stays in Open Bills and cannot be bundled with a receipt until the hold is cleared.</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!save.isPending) save.mutate();
        }}
        noValidate
      >
        <div className="field">
          <label htmlFor={`${ids}-who-box`}>
            <span>Who asked for this?</span>
          </label>
          <input
            id={`${ids}-who-box`}
            type="text"
            required
            maxLength={MAX_WHO}
            autoComplete="off"
            autoCapitalize="words"
            aria-describedby={`${ids}-who`}
            value={askedBy}
            disabled={save.isPending}
            onChange={(e) => {
              save.reset();
              setAskedBy(e.target.value);
            }}
          />
          <small id={`${ids}-who`} className="muted">
            For example Maria in purchasing, or the vendor.
          </small>
        </div>
        <div className="field">
          <label htmlFor={`${ids}-notes-box`}>
            <span>Notes (optional)</span>
          </label>
          <textarea
            id={`${ids}-notes-box`}
            rows={3}
            maxLength={MAX_NOTES}
            autoComplete="off"
            aria-describedby={`${ids}-notes`}
            value={notes}
            disabled={save.isPending}
            onChange={(e) => setNotes(e.target.value)}
          />
          <small id={`${ids}-notes`} className="muted">
            The reason, or a credit or refund expected.
          </small>
        </div>
        {shown && (
          <p role="alert" className="message message--error">
            {shown}
          </p>
        )}
        <div className="dialog__actions">
          <button type="button" className="button button--light" disabled={save.isPending} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="button" disabled={save.isPending}>
            {save.isPending ? 'Working…' : 'Mark DO NOT PAY'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

type SettledProps = {
  title: string;
  intro: string;
  label: string;
  confirmLabel: string;
  /** Does the work with what was typed. A refusal is shown inside the dialog, which stays open. */
  onSubmit: (howSettled: string) => Promise<unknown>;
  onClose: () => void;
};

/** Asks how a DO NOT PAY hold was settled (required): for Clear hold, and for File directly on a held bill. */
export function HowSettledDialog({ title, intro, label, confirmLabel, onSubmit, onClose }: SettledProps) {
  const [text, setText] = useState('');
  const save = useMutation({
    mutationFn: async () => {
      const how = text.trim();
      if (how === '') throw new Error('Say how it was settled.');
      await onSubmit(how);
    },
    onSuccess: onClose,
  });
  const shown = save.error?.message ?? null;
  return (
    <Dialog title={title} onClose={onClose} locked={save.isPending}>
      <p>{intro}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!save.isPending) save.mutate();
        }}
        noValidate
      >
        <label className="field">
          <span>{label}</span>
          <input
            type="text"
            required
            maxLength={MAX_SETTLED}
            autoComplete="off"
            autoCapitalize="sentences"
            value={text}
            disabled={save.isPending}
            onChange={(e) => {
              save.reset();
              setText(e.target.value);
            }}
          />
        </label>
        {shown && (
          <p role="alert" className="message message--error">
            {shown}
          </p>
        )}
        <div className="dialog__actions">
          <button type="button" className="button button--light" disabled={save.isPending} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="button" disabled={save.isPending}>
            {save.isPending ? 'Working…' : confirmLabel}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
