import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import type { DocumentDto } from '@manila/shared';
import { api, ApiError } from '../api.ts';
import { PICKER_HINT } from '../fileTypes.ts';
import { useRefreshCabinet } from '../folders.ts';
import { parseDollars } from '../format.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { Dialog } from './Dialog.tsx';
import { EMPTY_INVOICE, InvoiceForm, type InvoiceFields } from './InvoiceForm.tsx';

type Props = {
  vendors: string[];
  onClose: () => void;
};

/** Adds one invoice, to Open Bills or straight into its folder. The server decides; this shows what it says. */
export function AddInvoiceDialog({ vendors, onClose }: Props) {
  const refresh = useRefreshCabinet();
  const [file, setFile] = useState<File | null>(null);
  const [fields, setFields] = useState<InvoiceFields>(EMPTY_INVOICE);
  // The invoice number the person typed, while the duplicate question is open.
  const [duplicateOf, setDuplicateOf] = useState<string | null>(null);

  /** Sends the invoice. Returns 'duplicate' when the server wants a yes first; any other refusal is thrown. */
  async function send(chosen: File, confirmDuplicate: boolean): Promise<'done' | 'duplicate'> {
    const vendorName = fields.vendor.trim();
    const invoiceNumber = fields.number.trim();
    if (!vendorName) throw new Error('Enter the vendor.');
    if (!invoiceNumber) throw new Error('Enter the invoice number.');
    if (!fields.date) throw new Error('Enter the invoice date.');
    const total = parseDollars(fields.total);
    if (!total.ok) throw new Error(total.message);
    if (total.cents === null) throw new Error('Enter the invoice total.');
    const form = new FormData();
    form.append('file', chosen);
    form.append(
      'meta',
      JSON.stringify({
        kind: 'invoice',
        vendorName,
        invoiceNumber,
        invoiceDate: fields.date,
        ...(fields.po.trim() ? { poNumber: fields.po.trim() } : {}),
        totalCents: total.cents,
        destination: fields.destination,
        ...(confirmDuplicate ? { confirmDuplicate: true } : {}),
      }),
    );
    try {
      await api.postForm<{ document: DocumentDto }>('/api/documents', form);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'DUPLICATE_INVOICE') {
        setDuplicateOf(invoiceNumber);
        return 'duplicate';
      }
      throw e;
    }
    await refresh();
    return 'done';
  }

  const save = useMutation({
    mutationFn: (chosen: File) => send(chosen, false),
    onSuccess: (result) => {
      if (result === 'done') onClose();
    },
  });

  if (duplicateOf !== null && file) {
    return (
      <ConfirmDialog
        title="Possible duplicate"
        message={`This vendor already has invoice # ${duplicateOf}. File it anyway?`}
        confirmLabel="File it anyway"
        onConfirm={async () => {
          if ((await send(file, true)) === 'done') onClose();
        }}
        onClose={() => setDuplicateOf(null)}
      />
    );
  }
  return (
    <Dialog title="Add invoice" onClose={onClose} locked={save.isPending}>
      <label className="field">
        <span>Invoice file</span>
        <input type="file" accept={PICKER_HINT} disabled={save.isPending} onChange={(e) => setFile(e.target.files?.[0] ?? file)} />
      </label>
      {file && <p className="muted chosen-file">Chosen file: <strong>{file.name}</strong></p>}
      <InvoiceForm value={fields} onChange={setFields} vendors={vendors} disabled={save.isPending} />
      {save.error && <p role="alert" className="message message--error">{save.error.message}</p>}
      <div className="dialog__actions">
        <button type="button" className="button button--light" disabled={save.isPending} onClick={onClose}>Cancel</button>
        <button type="button" className="button" disabled={!file || save.isPending} onClick={() => file && !save.isPending && save.mutate(file)}>
          {save.isPending ? 'Saving…' : 'Save invoice'}
        </button>
      </div>
    </Dialog>
  );
}
