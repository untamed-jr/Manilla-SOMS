import type { BundleDto, DocumentDto } from '@manila/shared';
import { api } from '../api.ts';
import { useRefreshCabinet } from '../folders.ts';
import { formatDate } from '../format.ts';
import { useConfirmFlow, type ConfirmFlags } from './ConfirmFlow.tsx';
import { Dialog } from './Dialog.tsx';
import { ReceiptFiles, useReceiptUploads } from './ReceiptFiles.tsx';

type Props = {
  bundle: BundleDto;
  /** The receipt being swapped out. */
  receipt: DocumentDto;
  onClose: () => void;
};

/**
 * Swaps a wrongly attached receipt for the right one. The server records the swap and says why if it refuses. If the
 * bundle would not add up with the new receipt, or the new date needs another folder, the server asks; each yes sends the
 * swap again with that answer added.
 */
export function ReplaceReceiptDialog({ bundle, receipt, onClose }: Props) {
  const refresh = useRefreshCabinet();
  const uploads = useReceiptUploads(bundle.vendorName, false);
  /** A receipt already saved is not uploaded again, so every answer replaces with the same receipt. */
  async function put(flags: ConfirmFlags, which: { bundleId: string; receiptId: string }) {
    const problem = uploads.check();
    if (problem) throw new Error(problem);
    const [newReceiptId] = await uploads.saveAll();
    await api.put(`/api/bundles/${which.bundleId}/receipts/${which.receiptId}`, { newReceiptId, ...flags });
    await refresh();
  }
  const swap = useConfirmFlow(put, onClose);
  if (swap.dialog) return swap.dialog;
  const when = receipt.docDate ? ` paid on ${formatDate(receipt.docDate)}` : '';
  const failure = swap.error;
  return (
    <Dialog title="Replace receipt" onClose={onClose} locked={swap.busy}>
      <p>
        Choose the right receipt to take the place of {receipt.originalName}
        {when}. The old one is kept, but no longer attached.
      </p>
      <ReceiptFiles uploads={uploads} busy={swap.busy} />
      {failure && (
        <p role="alert" className="message message--error">
          {failure.message}
          {uploads.savedCount > 0 && ' The receipt was saved but has not replaced the old one yet.'}
        </p>
      )}
      <div className="dialog__actions">
        <button type="button" className="button button--light" disabled={swap.busy} onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="button"
          disabled={uploads.entries.length === 0 || swap.busy}
          onClick={() => !swap.busy && swap.start({ bundleId: bundle.id, receiptId: receipt.id })}
        >
          {swap.busy ? 'Working…' : 'Replace it'}
        </button>
      </div>
    </Dialog>
  );
}
