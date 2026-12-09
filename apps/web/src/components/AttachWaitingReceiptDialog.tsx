import { useState } from 'react';
import { formatCents, SUGGESTED_TAG, sumCents, type BundleDto, type DocumentDto } from '@manila/shared';
import { api, ApiError } from '../api.ts';
import { useRefreshCabinet } from '../folders.ts';
import { formatDate } from '../format.ts';
import { useOpenBills } from '../openBills.ts';
import { suggestedFirst, useSuggestions } from '../suggestions.ts';
import { AcceptSuggestions } from './AcceptSuggestions.tsx';
import { isConfirmQuestion, useConfirmFlow, type ConfirmFlags } from './ConfirmFlow.tsx';
import { Dialog } from './Dialog.tsx';

type Props = {
  receipt: DocumentDto;
  /** Every receipt waiting, so the vendor's others can be offered. */
  waiting: DocumentDto[];
  onClose: () => void;
  /** Called with the bundle the server made, after the lists have been refreshed. */
  onFiled: (bundle: BundleDto) => void;
};

/** What a request was about. A question is answered for exactly this, even if the ticks change meanwhile. */
type Request = { invoiceIds: string[]; creditMemoIds: string[]; receiptIds: string[] };

/**
 * Attach to bills (spec 5.3): a receipt that is already saved, with its vendor's open credit memos and invoices to tick.
 * Sends the same request as Attach receipt, through the same questions; the server decides every rule.
 */
export function AttachWaitingReceiptDialog({ receipt, waiting, onClose, onFiled }: Props) {
  const refresh = useRefreshCabinet();
  const vendorName = receipt.vendorName ?? 'this vendor';
  const open = useOpenBills({ q: '', vendorId: receipt.vendorId });
  // A bill on hold (DO NOT PAY) is never offered.
  const bills = open.data?.groups.flatMap((g) => g.bills).filter((b) => !b.hold) ?? [];
  const credits = bills.filter((b) => b.type === 'credit_memo');
  const invoices = bills.filter((b) => b.type === 'invoice');
  const suggested = useSuggestions(receipt.id);
  const others = waiting.filter((r) => r.id !== receipt.id && r.vendorId === receipt.vendorId);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const accept = (ids: string[]) => setTicked((now) => new Set([...now, ...ids]));
  const toggle = (id: string, on: boolean) =>
    setTicked((now) => {
      const next = new Set(now);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  async function file(flags: ConfirmFlags, request: Request): Promise<BundleDto> {
    let bundle: BundleDto;
    try {
      ({ bundle } = await api.post<{ bundle: BundleDto }>('/api/bundles', { ...request, ...flags }));
    } catch (e) {
      // A refusal can mean the list on screen is out of date (someone filed a bill meanwhile): read it again.
      if (!isConfirmQuestion(e) && !(e instanceof ApiError && e.status === 0)) await refresh().catch(() => undefined);
      throw e;
    }
    await refresh();
    return bundle;
  }
  const attach = useConfirmFlow(file, onFiled);
  if (attach.dialog) return attach.dialog;

  const pickedInvoices = invoices.filter((b) => ticked.has(b.id));
  const pickedCredits = credits.filter((b) => ticked.has(b.id));
  const pickedReceipts = others.filter((r) => ticked.has(r.id));
  // Display only: the server makes the real comparison. A missing total shows as $0.00 here and is refused there.
  const invoiceCents = sumCents(pickedInvoices.map((b) => b.totalCents ?? 0));
  const creditCents = sumCents(pickedCredits.map((b) => Math.abs(b.totalCents ?? 0)));
  const label = (b: DocumentDto) =>
    `${b.type === 'credit_memo' ? 'Credit memo' : 'Invoice'} ${b.invoiceNumber ?? ''}${b.docDate ? `, ${formatDate(b.docDate)}` : ''}${b.totalCents !== null ? `, ${formatCents(b.totalCents)}` : ''}`;
  const failure = attach.error;

  return (
    <Dialog title="Attach to bills" onClose={onClose} locked={attach.busy}>
      <p>
        Receipt from {vendorName} paid on {receipt.docDate ? formatDate(receipt.docDate) : 'an unknown date'} for{' '}
        {receipt.totalCents !== null ? formatCents(receipt.totalCents) : 'an unknown amount'}. Tick the bills it paid.
      </p>
      {open.isPending && <p role="status">Loading {vendorName}&apos;s open bills…</p>}
      {open.isError && (
        <p role="alert" className="message message--error">
          {open.error.message}
        </p>
      )}
      {open.data && bills.length === 0 && <p className="muted">{vendorName} has no open bills.</p>}
      <AcceptSuggestions ids={bills.filter((b) => suggested.has(b.id)).map((b) => b.id)} onAccept={accept} disabled={attach.busy} />
      {bills.length > 0 && (
        <ul className="attach-list" aria-label={`Open bills from ${vendorName}`}>
          {suggestedFirst([...credits, ...invoices], suggested).map((b) => (
            <li key={b.id}>
              <label className="check">
                <input type="checkbox" checked={ticked.has(b.id)} disabled={attach.busy} onChange={(e) => toggle(b.id, e.target.checked)} />
                <span>{label(b)}</span>
                {suggested.has(b.id) && <span className="tag">{SUGGESTED_TAG}</span>}
              </label>
            </li>
          ))}
        </ul>
      )}
      {others.length > 0 && (
        <>
          <h3 className="attach-list__heading">Other receipts waiting from {vendorName}</h3>
          <ul className="attach-list">
            {others.map((r) => (
              <li key={r.id}>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={ticked.has(r.id)}
                    disabled={attach.busy}
                    onChange={(e) => toggle(r.id, e.target.checked)}
                  />
                  <span>
                    {r.originalName}
                    {r.docDate ? `, paid ${formatDate(r.docDate)}` : ''}
                    {r.totalCents !== null ? `, ${formatCents(r.totalCents)}` : ''}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
      <p role="status" className="muted">
        {pickedInvoices.length + pickedCredits.length === 0
          ? pickedReceipts.length === 0
            ? 'Nothing ticked yet.'
            : `Ticked: ${pickedReceipts.length} more ${pickedReceipts.length === 1 ? 'receipt' : 'receipts'}. Now tick the bills they paid.`
          : `Ticked: invoices ${formatCents(invoiceCents)} minus credits ${formatCents(creditCents)} = ${formatCents(invoiceCents - creditCents)}.`}
      </p>
      {failure && (
        <p role="alert" className="message message--error">
          {failure.message}
        </p>
      )}
      <div className="dialog__actions">
        <button type="button" className="button button--light" disabled={attach.busy} onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="button"
          disabled={pickedInvoices.length === 0 || attach.busy}
          onClick={() =>
            !attach.busy &&
            attach.start({
              invoiceIds: pickedInvoices.map((b) => b.id),
              creditMemoIds: pickedCredits.map((b) => b.id),
              receiptIds: [receipt.id, ...pickedReceipts.map((r) => r.id)],
            })
          }
        >
          {attach.busy ? 'Working…' : 'Attach and file'}
        </button>
      </div>
    </Dialog>
  );
}
