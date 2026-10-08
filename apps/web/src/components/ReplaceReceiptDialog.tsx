import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import type { BundleDto, DocumentDto } from '@manila/shared';
import { api } from '../api.ts';
import { useRefreshCabinet } from '../folders.ts';
import { formatDate } from '../format.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { Dialog } from './Dialog.tsx';
import { AMOUNT_QUESTION, isAmountQuestion, ReceiptFiles, useReceiptUploads } from './ReceiptFiles.tsx';

type Props = {
  bundle: BundleDto;
  /** The receipt being swapped out. */
  receipt: DocumentDto;
  onClose: () => void;
};

/**
 * Swaps a wrongly attached receipt for the right one. The server records the swap and says why if it refuses. If the
 * bundle would not add up with the new receipt, the server asks; only Attach anyway sends the swap again with that answer.
 */
export function ReplaceReceiptDialog({ bundle, receipt, onClose }: Props) {
  const refresh = useRefreshCabinet();
  const uploads = useReceiptUploads(bundle.vendorName, false);
  const [question, setQuestion] = useState<string | null>(null);
  async function put(amounts: boolean) {
    const problem = uploads.check();
    if (problem) throw new Error(problem);
    const [newReceiptId] = await uploads.saveAll();
    await api.put(`/api/bundles/${bundle.id}/receipts/${receipt.id}`, { newReceiptId, ...(amounts ? { confirmAmountMismatch: true } : {}) });
    await refresh();
  }
  const swap = useMutation({
    mutationFn: () => put(false),
    onSuccess: onClose,
    onError: (e) => {
      if (isAmountQuestion(e)) setQuestion(e.message);
    },
  });
  if (question !== null) {
    return (
      <ConfirmDialog
        title={AMOUNT_QUESTION.title}
        message={question}
        confirmLabel={AMOUNT_QUESTION.confirmLabel}
        cancelLabel={AMOUNT_QUESTION.cancelLabel}
        onConfirm={async () => {
          await put(true);
          onClose();
        }}
        onClose={() => {
          // Go back: the window as it was, with the new receipt saved, and nothing more sent.
          swap.reset();
          setQuestion(null);
        }}
      />
    );
  }
  const when = receipt.docDate ? ` paid on ${formatDate(receipt.docDate)}` : '';
  const failure = swap.error && !isAmountQuestion(swap.error) ? swap.error : null;
  return (
    <Dialog title="Replace receipt" onClose={onClose} locked={swap.isPending}>
      <p>Choose the right receipt to take the place of {receipt.originalName}{when}. The old one is kept, but no longer attached.</p>
      <ReceiptFiles uploads={uploads} busy={swap.isPending} />
      {failure && (
        <p role="alert" className="message message--error">
          {failure.message}
          {uploads.savedCount > 0 && ' The receipt was saved but has not replaced the old one yet.'}
        </p>
      )}
      <div className="dialog__actions">
        <button type="button" className="button button--light" disabled={swap.isPending} onClick={onClose}>Cancel</button>
        <button type="button" className="button" disabled={uploads.entries.length === 0 || swap.isPending} onClick={() => !swap.isPending && swap.mutate()}>
          {swap.isPending ? 'Working…' : 'Replace it'}
        </button>
      </div>
    </Dialog>
  );
}
