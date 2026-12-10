import { plural, type BundleDto } from '@manila/shared';
import { api, ApiError } from '../api.ts';
import { useRefreshCabinet } from '../folders.ts';
import { useReceiptsWaiting } from '../openBills.ts';
import { isConfirmQuestion, useConfirmFlow, type ConfirmFlags } from './ConfirmFlow.tsx';
import { Dialog } from './Dialog.tsx';
import { ReceiptFiles, useReceiptUploads, type ReceiptUploads } from './ReceiptFiles.tsx';

type Props = {
  vendorName: string;
  /** The ticked invoices, all from one vendor. */
  invoiceIds: string[];
  /** The ticked credit memos of the same vendor, used against those invoices. */
  creditMemoIds: string[];
  onClose: () => void;
  /** Called instead of onClose's silence when the person leaves after receipts were already saved. */
  onLeftSaved?: () => void;
  /** Called with the bundle the server made, after the lists have been refreshed. */
  onFiled: (bundle: BundleDto) => void;
};

/** The bills a request was about. A question is answered for exactly these, even if the list on screen changes meanwhile. */
type Bills = { invoiceIds: string[]; creditMemoIds: string[] };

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
export function AttachReceiptDialog({ vendorName, invoiceIds, creditMemoIds, onClose: close, onLeftSaved, onFiled }: Props) {
  const refresh = useRefreshCabinet();
  const uploads = useReceiptUploads(vendorName, true);
  const waitingHere = (useReceiptsWaiting(true).data?.receipts ?? []).filter((r) => r.vendorName === vendorName).length;
  const onClose = () => {
    if (uploads.savedCount > 0) {
      // The saved receipts are waiting now: show them under Receipts waiting without a reload (a question answered with
      // Go back refuses nothing, so nothing else has refreshed the lists since the receipts were saved).
      void refresh().catch(() => undefined);
      onLeftSaved?.();
    }
    close();
  };

  /** Receipts already saved are not uploaded again, so this is safe to call again after any failure. */
  async function file(flags: ConfirmFlags, bills: Bills): Promise<BundleDto> {
    const problem = uploads.check();
    if (problem) throw new Error(problem);
    const receiptIds = await uploads.saveAll();
    let bundle: BundleDto;
    try {
      ({ bundle } = await api.post<{ bundle: BundleDto }>('/api/bundles', { ...bills, receiptIds, ...flags }));
    } catch (e) {
      // A refusal can mean the list on screen is out of date (someone filed a bill meanwhile): read it again.
      // A question is not a refusal of that kind.
      if (!isConfirmQuestion(e) && !(e instanceof ApiError && e.status === 0)) await refresh().catch(() => undefined);
      throw e;
    }
    await refresh();
    return bundle;
  }

  // The ticked bills as they are when the person chooses Attach and file are the ones every question is answered for.
  const attach = useConfirmFlow(file, onFiled);
  if (attach.dialog) return attach.dialog;

  const failure = attach.error;
  const none = invoiceIds.length === 0;
  const note = failure ? savedNote(uploads) : null;
  const less = creditMemoIds.length > 0 ? `, less ${plural(creditMemoIds.length, 'credit memo')}` : '';
  return (
    <Dialog title="Attach receipt" onClose={onClose} locked={attach.busy}>
      <p>
        Receipt for {vendorName}, paying {plural(invoiceIds.length, 'bill')}
        {less}. Add one receipt file for each payment.
      </p>
      {waitingHere > 0 && (
        <p className="message message--note">
          {vendorName} has {plural(waitingHere, 'receipt')} waiting. To use {waitingHere === 1 ? 'it' : 'one'}, close this window and choose
          Attach to bills on it.
        </p>
      )}
      {none && <p className="muted">The bills you ticked are no longer in Open Bills. Close this window and tick the bills again.</p>}
      <ReceiptFiles uploads={uploads} busy={attach.busy} />
      {failure && (
        <p role="alert" className="message message--error">
          {failure.message}
          {note && <> {note}</>}
        </p>
      )}
      <div className="dialog__actions">
        <button type="button" className="button button--light" disabled={attach.busy} onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="button"
          disabled={none || uploads.entries.length === 0 || attach.busy}
          onClick={() => !attach.busy && attach.start({ invoiceIds, creditMemoIds })}
        >
          {attach.busy ? 'Working…' : 'Attach and file'}
        </button>
      </div>
    </Dialog>
  );
}
