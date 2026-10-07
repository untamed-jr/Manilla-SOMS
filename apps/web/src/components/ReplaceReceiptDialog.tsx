import { useMutation } from '@tanstack/react-query';
import type { BundleDto, DocumentDto } from '@manila/shared';
import { api } from '../api.ts';
import { useRefreshCabinet } from '../folders.ts';
import { formatDate } from '../format.ts';
import { Dialog } from './Dialog.tsx';
import { ReceiptFiles, useReceiptUploads } from './ReceiptFiles.tsx';

type Props = {
  bundle: BundleDto;
  /** The receipt being swapped out. */
  receipt: DocumentDto;
  onClose: () => void;
};

/** Swaps a wrongly attached receipt for the right one. The server records the swap and says why if it refuses. */
export function ReplaceReceiptDialog({ bundle, receipt, onClose }: Props) {
  const refresh = useRefreshCabinet();
  const uploads = useReceiptUploads(bundle.vendorName, false);
  const swap = useMutation({
    mutationFn: async () => {
      const problem = uploads.check();
      if (problem) throw new Error(problem);
      const [newReceiptId] = await uploads.saveAll();
      await api.put(`/api/bundles/${bundle.id}/receipts/${receipt.id}`, { newReceiptId });
      await refresh();
    },
    onSuccess: onClose,
  });
  const when = receipt.docDate ? ` paid on ${formatDate(receipt.docDate)}` : '';
  return (
    <Dialog title="Replace receipt" onClose={onClose} locked={swap.isPending}>
      <p>Choose the right receipt to take the place of {receipt.originalName}{when}. The old one is kept, but no longer attached.</p>
      <ReceiptFiles uploads={uploads} busy={swap.isPending} />
      {swap.error && (
        <p role="alert" className="message message--error">
          {swap.error.message}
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
