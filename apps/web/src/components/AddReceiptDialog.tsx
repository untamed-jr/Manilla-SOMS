import { useMutation } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { BundleDto, DocumentDto } from '@manila/shared';
import { api, ApiError } from '../api.ts';
import { billName } from '../documentNames.ts';
import { useRefreshCabinet } from '../folders.ts';
import { formatDate } from '../format.ts';
import { Amount } from './Amount.tsx';
import { useOpenBills } from '../openBills.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { Dialog } from './Dialog.tsx';
import { AMOUNT_QUESTION, isAmountQuestion, ReceiptFiles, useReceiptUploads } from './ReceiptFiles.tsx';

type Step = 'receipt' | 'question' | 'invoices' | 'amounts';

type Props = {
  bundle: BundleDto;
  onClose: () => void;
  /** Called when the person leaves after the receipt was already saved. */
  onLeftSaved?: () => void;
};

/**
 * Adds a later receipt to a bundle (spec 5.3). The server always asks for confirmation here, so the first request
 * carries only the receipt and is refused before anything changes; its question is shown. After the person agrees, the
 * invoice choice opens (invoices and credit memos), and one final request carries the receipt, the extra bills and the
 * confirmation. If the whole bundle then does not add up, the server asks the amount question; only Attach anyway sends
 * the same request again with that answer added.
 */
export function AddReceiptDialog({ bundle, onClose: finish, onLeftSaved }: Props) {
  const refresh = useRefreshCabinet();
  const uploads = useReceiptUploads(bundle.vendorName, false);
  const [step, setStep] = useState<Step>('receipt');
  const [question, setQuestion] = useState('');
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  // The open bills on offer, so the ticks can be sent as invoices and credit memos apart.
  const [offered, setOffered] = useState<DocumentDto[]>([]);
  const [amountQuestion, setAmountQuestion] = useState('');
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
  /** The final request. `amounts` is true only after the person chose Attach anyway. */
  async function send(amounts: boolean) {
    const chosen = offered.filter((b) => ticked.has(b.id));
    try {
      await api.post(path, {
        receiptId: receiptId(),
        invoiceIds: chosen.filter((b) => b.type === 'invoice').map((b) => b.id),
        creditMemoIds: chosen.filter((b) => b.type === 'credit_memo').map((b) => b.id),
        confirmMultipleReceipts: true,
        ...(amounts ? { confirmAmountMismatch: true } : {}),
      });
    } catch (e) {
      // A refusal can mean the open bills on screen are out of date: read them again. A question is not one.
      if (!isAmountQuestion(e) && !(e instanceof ApiError && e.status === 0)) await refresh().catch(() => undefined);
      throw e;
    }
    await refresh();
  }
  const add = useMutation({
    mutationFn: () => send(false),
    onSuccess: finish,
    onError: (e) => {
      if (isAmountQuestion(e)) {
        setAmountQuestion(e.message);
        setStep('amounts');
      }
    },
  });

  if (step === 'amounts') {
    return (
      <ConfirmDialog
        title={AMOUNT_QUESTION.title}
        message={amountQuestion}
        confirmLabel={AMOUNT_QUESTION.confirmLabel}
        cancelLabel={AMOUNT_QUESTION.cancelLabel}
        onConfirm={async () => {
          await send(true);
          finish();
        }}
        onClose={() => {
          // Go back: the invoice choice as it was, nothing more sent.
          add.reset();
          setStep((now) => (now === 'amounts' ? 'invoices' : now));
        }}
      />
    );
  }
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
        <InvoiceChoice bundle={bundle} ticked={ticked} onTick={setTicked} onOffer={setOffered} disabled={add.isPending} />
        {add.error && !isAmountQuestion(add.error) && <p role="alert" className="message message--error">{add.error.message}</p>}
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

type ChoiceProps = {
  bundle: BundleDto;
  ticked: Set<string>;
  onTick: (next: Set<string>) => void;
  /** Told which open bills are on offer, so the ticks can be sorted into invoices and credit memos. */
  onOffer: (bills: DocumentDto[]) => void;
  disabled: boolean;
};

/** The bundle's own credit memos and invoices as already included, and this vendor's open bills to add. None is ticked for the person. */
function InvoiceChoice({ bundle, ticked, onTick, onOffer, disabled }: ChoiceProps) {
  const open = useOpenBills({ q: '', vendorId: bundle.vendorId });
  const bills = useMemo(() => open.data?.groups.flatMap((g) => g.bills) ?? [], [open.data]);
  useEffect(() => onOffer(bills), [bills, onOffer]);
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
      <p>Tick any more {bundle.vendorName} bills and credit memos this receipt paid. You can also leave them all unticked.</p>
      <ul className="choice-list" aria-label="Invoices and credit memos already in this bundle">
        {[...bundle.creditMemos, ...bundle.invoices].map((d) => (
          <li key={d.id} className="choice-list__item">
            {d.type === 'credit_memo' && <span className="tag">Credit memo</span>}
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
                  aria-label={`Select ${billName(b)}`}
                  checked={ticked.has(b.id)}
                  disabled={disabled}
                  onChange={() => toggle(b.id)}
                />
                {b.type === 'credit_memo' && <span className="tag">Credit memo</span>}
                <span className="mono">{b.invoiceNumber}</span>
              </label>
              {b.docDate && <span>{formatDate(b.docDate)}</span>}
              {b.totalCents !== null && <span className="mono"><Amount cents={b.totalCents} /></span>}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
