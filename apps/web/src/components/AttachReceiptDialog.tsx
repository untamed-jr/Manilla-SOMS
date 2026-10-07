import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import type { BundleDto } from '@manila/shared';
import { api, ApiError } from '../api.ts';
import { useRefreshCabinet } from '../folders.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { Dialog } from './Dialog.tsx';
import { ReceiptFiles, useReceiptUploads, type ReceiptUploads } from './ReceiptFiles.tsx';

type Props = {
  vendorName: string;
  /** The ticked bills, all from one vendor. */
  invoiceIds: string[];
  onClose: () => void;
  /** Called instead of onClose's silence when the person leaves after receipts were already saved. */
  onLeftSaved?: () => void;
  /** Called with the bundle the server made, after the lists have been refreshed. */
  onFiled: (bundle: BundleDto) => void;
};

/** What to tell the person about receipts that were saved before something went wrong. */
function savedNote(uploads: ReceiptUploads): string | null {
  const saved = uploads.savedCount;
  if (saved === 0) return null;
  if (saved === uploads.entries.length) {
    return saved === 1 ? 'The receipt was saved but is not attached yet.' : 'The receipts were saved but are not attached yet.';
  }
  return `${saved} of ${uploads.entries.length} receipts were saved and will not be uploaded again.`;
}

/** Uploads the receipts, then bundles them with the ticked bills. The server decides every rule and its words are shown as sent. */
export function AttachReceiptDialog({ vendorName, invoiceIds, onClose: close, onLeftSaved, onFiled }: Props) {
  const refresh = useRefreshCabinet();
  const uploads = useReceiptUploads(vendorName, true);
  const onClose = () => {
    if (uploads.savedCount > 0) onLeftSaved?.();
    close();
  };
  // The server's own question when it sees more than one receipt; the dialog shows it until it is answered.
  const [question, setQuestion] = useState<string | null>(null);

  /** Receipts already saved are not uploaded again, so this is safe to call again after any failure. */
  async function file(confirmMultipleReceipts: boolean): Promise<BundleDto> {
    const problem = uploads.check();
    if (problem) throw new Error(problem);
    const receiptIds = await uploads.saveAll();
    let bundle: BundleDto;
    try {
      ({ bundle } = await api.post<{ bundle: BundleDto }>('/api/bundles', {
        invoiceIds,
        receiptIds,
        ...(confirmMultipleReceipts ? { confirmMultipleReceipts: true } : {}),
      }));
    } catch (e) {
      // A refusal can mean the list on screen is out of date (someone filed a bill meanwhile): read it again.
      const asking = e instanceof ApiError && e.code === 'MULTIPLE_RECEIPTS';
      if (!asking && !(e instanceof ApiError && e.status === 0)) await refresh().catch(() => undefined);
      throw e;
    }
    await refresh();
    return bundle;
  }

  const attach = useMutation({
    mutationFn: () => file(false),
    onSuccess: onFiled,
    onError: (e) => {
      if (e instanceof ApiError && e.code === 'MULTIPLE_RECEIPTS') setQuestion(e.message);
    },
  });

  if (question !== null) {
    return (
      <ConfirmDialog
        title="More than one receipt"
        message={question}
        confirmLabel="Yes, include them"
        onConfirm={async () => onFiled(await file(true))}
        onClose={() => {
          setQuestion(null);
          attach.reset();
        }}
      />
    );
  }
  const failure = attach.error;
  const none = invoiceIds.length === 0;
  const note = failure && !(failure instanceof ApiError && failure.code === 'MULTIPLE_RECEIPTS') ? savedNote(uploads) : null;
  return (
    <Dialog title="Attach receipt" onClose={onClose} locked={attach.isPending}>
      <p>
        Receipt for {vendorName}, paying {invoiceIds.length === 1 ? '1 bill' : `${invoiceIds.length} bills`}. Add one receipt file for each payment.
      </p>
      {none && <p className="muted">The bills you ticked are no longer in Open Bills. Close this window and tick the bills again.</p>}
      <ReceiptFiles uploads={uploads} busy={attach.isPending} />
      {failure && (
        <p role="alert" className="message message--error">
          {failure.message}
          {note && <> {note}</>}
        </p>
      )}
      <div className="dialog__actions">
        <button type="button" className="button button--light" disabled={attach.isPending} onClick={onClose}>Cancel</button>
        <button type="button" className="button" disabled={none || uploads.entries.length === 0 || attach.isPending} onClick={() => !attach.isPending && attach.mutate()}>
          {attach.isPending ? 'Working…' : 'Attach and file'}
        </button>
      </div>
    </Dialog>
  );
}
