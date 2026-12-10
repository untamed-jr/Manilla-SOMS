import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import type { DocumentDto, NoPaymentReason, PatchDocumentResult } from '@manila/shared';
import { api } from '../api.ts';
import { useRefreshCabinet } from '../folders.ts';
import { formatCents, parseCreditMemoAmount, parseDollars } from '../format.ts';
import { useConfirmFlow, type ConfirmFlags } from './ConfirmFlow.tsx';
import { Dialog } from './Dialog.tsx';
import { MoneyInput } from './MoneyInput.tsx';
import { SplitFrom } from './SplitFrom.tsx';

type Props = {
  document: DocumentDto;
  onClose: () => void;
  /** Told in plain words what happened, once the change is saved. The row may be gone by then, so the page shows it. */
  onSaved: (message: string) => void;
};

/** What a request is about: kept and resent unchanged for every answer the person gives, whatever the props become. */
type Snapshot = { id: string; changes: Record<string, unknown> };

type Fields = {
  vendor: string;
  number: string;
  date: string;
  po: string;
  amount: string;
  label: string;
  reason: 'card_refund' | 'other' | null;
  reasonText: string;
};

/** An amount for the box: "4,210.00", or "-500.00" for a credit memo. Nothing for a document with no total yet. */
const amountText = (cents: number | null) => (cents === null ? '' : formatCents(cents).replace('$', ''));

const fieldsOf = (d: DocumentDto): Fields => ({
  vendor: d.vendorName ?? '',
  number: d.invoiceNumber ?? '',
  date: d.docDate ?? '',
  po: d.poNumber ?? '',
  amount: amountText(d.totalCents),
  label: d.label ?? '',
  reason: d.noPaymentReason?.code ?? null,
  reasonText: d.noPaymentReason?.code === 'other' ? d.noPaymentReason.text : '',
});

/** A document filed directly with a dollar amount is the only kind with a reason to correct (spec 5.5). */
const hasReason = (d: DocumentDto) =>
  d.noPayment &&
  d.location === 'folder' &&
  (d.type === 'invoice' || d.type === 'credit_memo') &&
  d.totalCents !== null &&
  d.totalCents !== 0;

/**
 * Only the fields that differ from the document, or a plain message about what is wrong. Only the form's own questions
 * are asked here (is it filled in, is the amount a number); every rule is the server's and is checked there again.
 */
function changesOf(d: DocumentDto, f: Fields): Record<string, unknown> {
  const was = fieldsOf(d);
  const out: Record<string, unknown> = {};
  if (d.type === 'misc') {
    const label = f.label.trim();
    if (label === '') throw new Error('Say what it is.');
    if (label !== was.label) out.label = label;
  } else {
    const credit = d.type === 'credit_memo';
    const word = credit ? 'credit memo' : d.type;
    const inBundle = d.bundleId !== null;
    const vendor = f.vendor.trim();
    if (!inBundle) {
      if (vendor === '') throw new Error('Enter the vendor.');
      if (vendor !== was.vendor) out.vendorName = vendor;
    }
    if (d.type !== 'receipt') {
      const number = f.number.trim();
      if (number === '') throw new Error(`Enter the ${word} number.`);
      if (number !== was.number) out.invoiceNumber = number;
    }
    if (f.date === '') throw new Error(`Enter the ${d.type === 'receipt' ? 'payment' : word} date.`);
    if (f.date !== was.date) out.docDate = f.date;
    if (d.type !== 'receipt') {
      const po = f.po.trim();
      if (po !== was.po) out.poNumber = po === '' ? null : po;
    }
    // A document from before totals were required may have none; leaving the box empty then changes nothing.
    if (f.amount.trim() !== '' || d.totalCents !== null) {
      const amount = credit ? parseCreditMemoAmount(f.amount) : parseDollars(f.amount);
      if (!amount.ok) throw new Error(amount.message);
      if (amount.cents === null)
        throw new Error(
          d.type === 'receipt' ? 'Enter the receipt amount.' : `Enter the ${credit ? 'credit memo amount' : 'invoice total'}.`,
        );
      if (amount.cents !== d.totalCents) out.totalCents = amount.cents;
    }
    if (hasReason(d) && f.reason !== null) {
      const text = f.reasonText.trim();
      if (f.reason === 'other' && text === '') throw new Error('Say why it is filed without a payment.');
      if (f.reason !== was.reason || (f.reason === 'other' && text !== was.reasonText)) {
        const reason: NoPaymentReason = f.reason === 'card_refund' ? { code: 'card_refund' } : { code: 'other', text };
        out.noPaymentReason = reason;
      }
    }
  }
  if (Object.keys(out).length === 0) throw new Error('Nothing has changed.');
  return out;
}

/** The sentence shown after saving: where the document went, and whether a bundle's amounts changed without a new check. */
export function savedMessage({ moved, bundleAmountsChanged }: Pick<PatchDocumentResult, 'moved' | 'bundleAmountsChanged'>): string {
  const parts = ['Saved.'];
  if (moved) parts[0] = `Saved. Moved to the ${moved.title} folder for ${moved.year}.`;
  if (bundleAmountsChanged) parts.push('This changes the amounts in its bundle. Manila does not check the receipt amount again.');
  return parts.join(' ');
}

const LABELS = {
  invoice: { number: 'Invoice number', date: 'Invoice date', amount: 'Total' },
  credit_memo: { number: 'Credit memo number', date: 'Credit memo date', amount: 'Amount' },
  receipt: { number: '', date: 'Payment date', amount: 'Amount' },
} as const;

/**
 * Edit details (spec 5.6): the fields of the document's type, filled in. It sends only what changed and shows what the
 * server says; a question it asks is answered by sending the same request again.
 */
export function EditDetailsDialog({ document: d, onClose, onSaved }: Props) {
  const refresh = useRefreshCabinet();
  const ids = useId();
  const [fields, setFields] = useState<Fields>(() => fieldsOf(d));
  const [problem, setProblem] = useState<string | null>(null);
  const set = (change: Partial<Fields>) => {
    setProblem(null);
    setFields((now) => ({ ...now, ...change }));
  };
  const vendors = useQuery({
    queryKey: ['vendors'],
    queryFn: async () => (await api.get<{ vendors: { id: string; name: string }[] }>('/api/vendors')).vendors,
  });

  /** The same changes for every answer; an answer adds only its own flag (or the vendor the person chose). */
  const save = useConfirmFlow(
    (flags: ConfirmFlags, snap: Snapshot) => api.patch<PatchDocumentResult>(`/api/documents/${snap.id}`, { ...snap.changes, ...flags }),
    (result) => {
      onSaved(savedMessage(result));
      onClose();
      void refresh();
    },
  );

  const inBundle = d.bundleId !== null;
  const names = d.type === 'misc' ? null : LABELS[d.type];
  function submit() {
    try {
      setProblem(null);
      save.start({ id: d.id, changes: changesOf(d, fields) });
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
    }
  }

  if (save.dialog) return save.dialog;
  const shown = problem ?? save.error?.message ?? null;
  return (
    <Dialog title="Edit details" onClose={onClose} locked={save.busy}>
      <SplitFrom document={d} canOpen />
      {/* A form only so a phone's keyboard offers Next between the boxes; Enter does nothing, and Save stays a plain button. */}
      <form onSubmit={(e) => e.preventDefault()} noValidate>
        {d.type === 'misc' ? (
          <label className="field">
            <span>What is it?</span>
            <input
              type="text"
              required
              maxLength={80}
              autoComplete="off"
              autoCapitalize="words"
              autoCorrect="off"
              value={fields.label}
              disabled={save.busy}
              onChange={(e) => set({ label: e.target.value })}
            />
          </label>
        ) : (
          names && (
            <>
              <label className="field">
                <span>Vendor</span>
                <input
                  type="text"
                  list={`${ids}-vendors`}
                  autoComplete="off"
                  autoCapitalize="words"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint="next"
                  value={fields.vendor}
                  readOnly={inBundle}
                  aria-describedby={inBundle ? `${ids}-locked` : undefined}
                  disabled={save.busy}
                  onChange={(e) => !inBundle && set({ vendor: e.target.value })}
                />
                <datalist id={`${ids}-vendors`}>
                  {(vendors.data ?? []).map((v) => (
                    <option key={v.id} value={v.name} />
                  ))}
                </datalist>
              </label>
              {inBundle && (
                <p id={`${ids}-locked`} className="muted">
                  To change the vendor, unfile the bundle first.
                </p>
              )}
              {d.type !== 'receipt' && (
                <label className="field">
                  <span>{names.number}</span>
                  <input
                    type="text"
                    className="mono"
                    autoComplete="off"
                    inputMode="text"
                    autoCapitalize="characters"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="next"
                    value={fields.number}
                    disabled={save.busy}
                    onChange={(e) => set({ number: e.target.value })}
                  />
                </label>
              )}
              <label className="field">
                <span>{names.date}</span>
                <input type="date" value={fields.date} disabled={save.busy} onChange={(e) => set({ date: e.target.value })} />
              </label>
              {d.type !== 'receipt' && (
                <label className="field">
                  <span>PO number (optional)</span>
                  <input
                    type="text"
                    className="mono"
                    autoComplete="off"
                    inputMode="text"
                    autoCapitalize="characters"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="next"
                    value={fields.po}
                    disabled={save.busy}
                    onChange={(e) => set({ po: e.target.value })}
                  />
                </label>
              )}
              <label className="field">
                <span>{names.amount}</span>
                <MoneyInput
                  className="mono"
                  creditMemo={d.type === 'credit_memo'}
                  value={fields.amount}
                  disabled={save.busy}
                  onValueChange={(text) => set({ amount: text })}
                />
              </label>
              {hasReason(d) && (
                <fieldset className="choice">
                  <legend>Why is there no payment?</legend>
                  <label className="check">
                    <input
                      type="radio"
                      name={`${ids}-reason`}
                      checked={fields.reason === 'card_refund'}
                      disabled={save.busy}
                      onChange={() => set({ reason: 'card_refund' })}
                    />
                    <span>A refund was issued to our credit card</span>
                  </label>
                  <label className="check">
                    <input
                      type="radio"
                      name={`${ids}-reason`}
                      checked={fields.reason === 'other'}
                      disabled={save.busy}
                      onChange={() => set({ reason: 'other' })}
                    />
                    <span>Other</span>
                  </label>
                  {fields.reason === 'other' && (
                    <label className="field">
                      <span>Reason</span>
                      <input
                        type="text"
                        maxLength={120}
                        autoComplete="off"
                        autoCapitalize="sentences"
                        value={fields.reasonText}
                        disabled={save.busy}
                        onChange={(e) => set({ reasonText: e.target.value })}
                      />
                    </label>
                  )}
                </fieldset>
              )}
            </>
          )
        )}
      </form>
      {shown && (
        <p role="alert" className="message message--error">
          {shown}
        </p>
      )}
      <div className="dialog__actions">
        <button type="button" className="button button--light" disabled={save.busy} onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="button" disabled={save.busy} onClick={submit}>
          {save.busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    </Dialog>
  );
}

/** The Edit details button of a row, with its window. `name` completes the button's name for a screen reader. */
export function EditDetailsButton({
  document: d,
  name,
  onSaved,
  light = true,
}: {
  document: DocumentDto;
  name: string;
  onSaved: (message: string) => void;
  light?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={light ? 'button button--light' : 'button'} onClick={() => setOpen(true)}>
        Edit details<span className="sr-only"> {name}</span>
      </button>
      {open && <EditDetailsDialog document={d} onSaved={onSaved} onClose={() => setOpen(false)} />}
    </>
  );
}
