import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { plural, type BundleDto } from '@manila/shared';
import { api, ApiError } from '../api.ts';
import { useRefreshCabinet } from '../folders.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { Dialog } from './Dialog.tsx';
import { AMOUNT_QUESTION, ReceiptFiles, useReceiptUploads, type ReceiptUploads } from './ReceiptFiles.tsx';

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

/** The answers the person has given so far. The first request never carries one; each is added only after a yes. */
type Flags = { confirmMultipleReceipts?: true; confirmAmountMismatch?: true };

/** The server's questions this window can answer, in the order the server asks them, and the answer each one adds. */
const QUESTIONS = {
  MULTIPLE_RECEIPTS: { title: 'More than one receipt', confirmLabel: 'Yes, include them', cancelLabel: 'Cancel', flag: 'confirmMultipleReceipts' },
  AMOUNT_MISMATCH: { ...AMOUNT_QUESTION, flag: 'confirmAmountMismatch' },
} as const;
/** The bills a request was about. A question is answered for exactly these, even if the list on screen changes meanwhile. */
type Bills = { invoiceIds: string[]; creditMemoIds: string[] };
type Question = { code: keyof typeof QUESTIONS; message: string; flags: Flags; bills: Bills };

const questionCode = (e: unknown): Question['code'] | null =>
  e instanceof ApiError && (e.code === 'MULTIPLE_RECEIPTS' || e.code === 'AMOUNT_MISMATCH') ? e.code : null;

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
  const onClose = () => {
    if (uploads.savedCount > 0) onLeftSaved?.();
    close();
  };
  // The server's question, shown until it is answered, with the answers given before it.
  const [question, setQuestion] = useState<Question | null>(null);

  /** Receipts already saved are not uploaded again, so this is safe to call again after any failure. */
  async function file(bills: Bills, flags: Flags): Promise<BundleDto> {
    const problem = uploads.check();
    if (problem) throw new Error(problem);
    const receiptIds = await uploads.saveAll();
    let bundle: BundleDto;
    try {
      ({ bundle } = await api.post<{ bundle: BundleDto }>('/api/bundles', { ...bills, receiptIds, ...flags }));
    } catch (e) {
      // A refusal can mean the list on screen is out of date (someone filed a bill meanwhile): read it again.
      // A question is not a refusal of that kind.
      if (!questionCode(e) && !(e instanceof ApiError && e.status === 0)) await refresh().catch(() => undefined);
      throw e;
    }
    await refresh();
    return bundle;
  }

  const attach = useMutation({
    // The ticked bills as they are when the person chooses Attach and file.
    mutationFn: (bills: Bills) => file(bills, {}),
    onSuccess: onFiled,
    onError: (e, bills) => {
      const code = questionCode(e);
      if (code) setQuestion({ code, message: e.message, flags: {}, bills });
    },
  });

  if (question !== null) {
    const q = QUESTIONS[question.code];
    return (
      <ConfirmDialog
        key={question.code}
        title={q.title}
        message={question.message}
        confirmLabel={q.confirmLabel}
        cancelLabel={q.cancelLabel}
        onConfirm={async () => {
          // A yes keeps the earlier answers and adds this one; the server checks everything again.
          const flags: Flags = { ...question.flags, [q.flag]: true };
          try {
            onFiled(await file(question.bills, flags));
          } catch (e) {
            const code = questionCode(e);
            if (code && code !== question.code) {
              setQuestion({ code, message: (e as Error).message, flags, bills: question.bills });
              return;
            }
            throw e;
          }
        }}
        onClose={() => {
          // Go back or Cancel ends the questions and sends nothing more. A next question replaces this one instead.
          setQuestion((now) => (now === question ? null : now));
          attach.reset();
        }}
      />
    );
  }
  const failure = attach.error;
  const none = invoiceIds.length === 0;
  const note = failure && !questionCode(failure) ? savedNote(uploads) : null;
  const less = creditMemoIds.length > 0 ? `, less ${plural(creditMemoIds.length, 'credit memo')}` : '';
  return (
    <Dialog title="Attach receipt" onClose={onClose} locked={attach.isPending}>
      <p>
        Receipt for {vendorName}, paying {plural(invoiceIds.length, 'bill')}{less}. Add one receipt file for each payment.
      </p>
      {none && <p className="muted">The bills you ticked are no longer in Open Bills. Close this window and tick the bills again.</p>}
      <ReceiptFiles uploads={uploads} busy={attach.isPending} />
      {failure && !questionCode(failure) && (
        <p role="alert" className="message message--error">
          {failure.message}
          {note && <> {note}</>}
        </p>
      )}
      <div className="dialog__actions">
        <button type="button" className="button button--light" disabled={attach.isPending} onClick={onClose}>Cancel</button>
        <button type="button" className="button" disabled={none || uploads.entries.length === 0 || attach.isPending} onClick={() => !attach.isPending && attach.mutate({ invoiceIds, creditMemoIds })}>
          {attach.isPending ? 'Working…' : 'Attach and file'}
        </button>
      </div>
    </Dialog>
  );
}
