import { useMutation } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { BundleDto } from '@manila/shared';
import { api, ApiError } from '../api.ts';
import { useRefreshCabinet } from '../folders.ts';
import { formatCentsOrNote, formatDate } from '../format.ts';
import { useOpenBills } from '../openBills.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { Dialog } from './Dialog.tsx';
import { ReceiptFiles, useReceiptUploads } from './ReceiptFiles.tsx';

type Step = 'receipt' | 'question' | 'invoices';

type Props = {
  bundle: BundleDto;
  onClose: () => void;
  /** Called when the person leaves after the receipt was already saved. */
  onLeftSaved?: () => void;
};

/**
 * Adds a later receipt to a bundle (spec 5.3). The server always asks for confirmation here, so the first request
 * carries only the receipt and is refused before anything changes; its question is shown. After the person agrees, the
 * invoice choice opens, and one final request carries the receipt, the extra invoices and the confirmation.
 */
export function AddReceiptDialog({ bundle, onClose: finish, onLeftSaved }: Props) {
  const refresh = useRefreshCabinet();
  const uploads = useReceiptUploads(bundle.vendorName, false);
  const [step, setStep] = useState<Step>('receipt');
  const [question, setQuestion] = useState('');
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const agreed = useRef(false);
  // Leaving by Cancel or Escape. Finishing (success) calls `finish` directly.
  const onClose = () => {
    if (uploads.entries[0]?.documentId) onLeftSaved?.();
    finish();
  };
  const path = `/api/bundles/${bundle.id}/receipts`;
  const receiptId = () => uploads.entries[0]?.documentId ?? null;

  const ask = useMutation({
    mutationFn: async () => {
      const problem = uploads.check();
      if (problem) throw new Error(problem);
      const [id] = await uploads.saveAll();
      try {
        await api.post(path, { receiptId: id, invoiceIds: [] });
      } catch (e) {
        if (e instanceof ApiError && e.code === 'MULTIPLE_RECEIPTS') {
          setQuestion(e.message);
          setStep('question');
          return;
        }
        throw e;
      }
      // The server took it without asking; nothing more to choose.
      await refresh();
      finish();
    },
  });
  const add = useMutation({
    mutationFn: async () => {
      try {
        await api.post(path, { receiptId: receiptId(), invoiceIds: [...ticked], confirmMultipleReceipts: true });
      } catch (e) {
        // A refusal can mean the open bills on screen are out of date: read them again.
        if (!(e instanceof ApiError && e.status === 0)) await refresh().catch(() => undefined);
        throw e;
      }
      await refresh();
    },
    onSuccess: finish,
  });

  if (step === 'question') {
    return (
      <ConfirmDialog
        title="Add a second receipt?"
        message={question}
        confirmLabel="Yes, include them"
        onConfirm={async () => {
          agreed.current = true;
        }}
        onClose={() => {
          if (agreed.current) setStep('invoices');
          else onClose();
        }}
      />
    );
  }
  if (step === 'invoices') {
    return (
      <Dialog title="Which invoices does this receipt pay?" onClose={onClose} locked={add.isPending}>
        <InvoiceChoice bundle={bundle} ticked={ticked} onTick={setTicked} disabled={add.isPending} />
        {add.error && <p role="alert" className="message message--error">{add.error.message}</p>}
        <div className="dialog__actions">
          <button type="button" className="button button--light" disabled={add.isPending} onClick={onClose}>Cancel</button>
          <button type="button" className="button" disabled={add.isPending} onClick={() => !add.isPending && add.mutate()}>
            {add.isPending ? 'Working…' : 'Add receipt'}
          </button>
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog title="Add another receipt" onClose={onClose} locked={ask.isPending}>
      <p>For the {bundle.vendorName} bundle paid on {formatDate(bundle.receiptDate)}.</p>
      <ReceiptFiles uploads={uploads} busy={ask.isPending} />
      {ask.error && (
        <p role="alert" className="message message--error">
          {ask.error.message}
          {uploads.savedCount > 0 && ' The receipt was saved but is not added to the bundle yet.'}
        </p>
      )}
      <div className="dialog__actions">
        <button type="button" className="button button--light" disabled={ask.isPending} onClick={onClose}>Cancel</button>
        <button type="button" className="button" disabled={uploads.entries.length === 0 || ask.isPending} onClick={() => !ask.isPending && ask.mutate()}>
          {ask.isPending ? 'Working…' : 'Continue'}
        </button>
      </div>
    </Dialog>
  );
}

type ChoiceProps = { bundle: BundleDto; ticked: Set<string>; onTick: (next: Set<string>) => void; disabled: boolean };

/** The bundle's own invoices as already included, and this vendor's open bills to add. None is ticked for the person. */
function InvoiceChoice({ bundle, ticked, onTick, disabled }: ChoiceProps) {
  const open = useOpenBills({ q: '', vendorId: bundle.vendorId });
  const bills = useMemo(() => open.data?.groups.flatMap((g) => g.bills) ?? [], [open.data]);
  // A bill that was filed meanwhile is no longer on offer, so a tick on it cannot be sent again.
  useEffect(() => {
    if (!open.data || open.isPlaceholderData) return;
    const here = new Set(bills.map((b) => b.id));
    if (Array.from(ticked).some((id) => !here.has(id))) onTick(new Set(Array.from(ticked).filter((id) => here.has(id))));
  }, [open.data, open.isPlaceholderData, bills, ticked, onTick]);
  const toggle = (id: string) => {
    const next = new Set(ticked);
    if (!next.delete(id)) next.add(id);
    onTick(next);
  };
  return (
    <>
      <p>Tick any more {bundle.vendorName} bills this receipt paid. You can also leave them all unticked.</p>
      <ul className="choice-list" aria-label="Invoices already in this bundle">
        {bundle.invoices.map((d) => (
          <li key={d.id} className="choice-list__item">
            <span className="mono">{d.invoiceNumber}</span>
            <span className="tag">Already included</span>
          </li>
        ))}
      </ul>
      {open.isPending && <p role="status">Loading open bills…</p>}
      {open.isError && <p role="alert" className="message message--error">{open.error.message}</p>}
      {open.data && bills.length === 0 && <p className="muted">There are no other open bills for {bundle.vendorName}.</p>}
      {bills.length > 0 && (
        <ul className="choice-list" aria-label={`Open bills from ${bundle.vendorName}`}>
          {bills.map((b) => (
            <li key={b.id} className="choice-list__item">
              <label className="check">
                <input
                  type="checkbox"
                  aria-label={`Select invoice ${b.invoiceNumber ?? ''} from ${b.vendorName ?? ''}`}
                  checked={ticked.has(b.id)}
                  disabled={disabled}
                  onChange={() => toggle(b.id)}
                />
                <span className="mono">{b.invoiceNumber}</span>
              </label>
              {b.docDate && <span>{formatDate(b.docDate)}</span>}
              {b.totalCents !== null && <span className="mono">{formatCentsOrNote(b.totalCents)}</span>}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
