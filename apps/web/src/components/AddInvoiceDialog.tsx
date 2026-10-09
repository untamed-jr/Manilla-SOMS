import { useState } from 'react';
import type { DocumentDto } from '@manila/shared';
import { api } from '../api.ts';
import { PICKER_HINT } from '../fileTypes.ts';
import { useRefreshCabinet } from '../folders.ts';
import { parseDollars } from '../format.ts';
import { useConfirmFlow, type ConfirmFlags } from './ConfirmFlow.tsx';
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

  /** Sends the invoice with the answers given so far. A question the server asks is the flow's business; any other refusal is thrown. */
  async function send({ vendorName: suggested, ...answers }: ConfirmFlags, chosen: File): Promise<void> {
    const vendorName = suggested ?? fields.vendor.trim();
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
        ...answers,
      }),
    );
    await api.postForm<{ document: DocumentDto }>('/api/documents', form);
    await refresh();
  }

  const save = useConfirmFlow(send, onClose, {
    messages: { DUPLICATE_INVOICE: `This vendor already has invoice # ${fields.number.trim()}. File it anyway?` },
  });

  if (save.dialog) return save.dialog;
  return (
    <Dialog title="Add invoice" onClose={onClose} locked={save.busy}>
      <label className="field">
        <span>Invoice file</span>
        <input type="file" accept={PICKER_HINT} disabled={save.busy} onChange={(e) => setFile(e.target.files?.[0] ?? file)} />
      </label>
      {file && <p className="muted chosen-file">Chosen file: <strong>{file.name}</strong></p>}
      <InvoiceForm value={fields} onChange={setFields} vendors={vendors} disabled={save.busy} />
      {save.error && <p role="alert" className="message message--error">{save.error.message}</p>}
      <div className="dialog__actions">
        <button type="button" className="button button--light" disabled={save.busy} onClick={onClose}>Cancel</button>
        <button type="button" className="button" disabled={!file || save.busy} onClick={() => file && !save.busy && save.start(file)}>
          {save.busy ? 'Saving…' : 'Save invoice'}
        </button>
      </div>
    </Dialog>
  );
}
