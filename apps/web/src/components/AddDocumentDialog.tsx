import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { DocumentDto, FolderListItem, YearSummary } from '@manila/shared';
import { api } from '../api.ts';
import { useRefreshCabinet } from '../folders.ts';
import { parseCreditMemoAmount, parseDollars } from '../format.ts';
import { useConfirmFlow, type ConfirmFlags } from './ConfirmFlow.tsx';
import { Dialog } from './Dialog.tsx';
import { DOC_TYPES, DocumentFields, EMPTY_FIELDS, withAmount, type DocType, type Fields, type FolderRef } from './DocumentFields.tsx';
import { FileDrop } from './FileDrop.tsx';

export type AddDocumentStart = {
  type?: DocType;
  /** Opened from inside a folder: an other document goes there, and the folder is not asked. */
  folder?: FolderRef;
  /** A file already dropped on the page. Nothing is sent until the person chooses Save. */
  file?: File;
};

type Props = {
  initial?: AddDocumentStart;
  onClose: () => void;
  /** Called with a plain sentence about what happened, once the document is saved. */
  onAdded?: (message: string) => void;
};

/** What a request is about: kept and resent unchanged for every answer the person gives. */
type Snapshot = { file: File; type: DocType; fields: Fields };

const need = (text: string, message: string): string => {
  if (text === '') throw new Error(message);
  return text;
};

/**
 * The details to send for the chosen type, or a plain message about what is missing. Only the questions of the form
 * are asked here (is it filled in, is the amount a number); every rule is the server's and is checked there again.
 */
function metaFor(type: DocType, f: Fields, vendorName: string | undefined, fixed: FolderRef | undefined): Record<string, unknown> {
  if (type === 'misc') {
    const folder = fixed ?? f.folder;
    if (!folder) throw new Error('Choose a folder.');
    return { kind: 'misc', folderId: folder.id, label: need(f.label.trim(), 'Say what it is.') };
  }
  const vendor = vendorName ?? need(f.vendor.trim(), 'Enter the vendor.');
  if (type === 'receipt') {
    const date = need(f.date, 'Enter the payment date.');
    const amount = parseDollars(f.amount);
    if (!amount.ok) throw new Error(amount.message);
    if (amount.cents === null) throw new Error('Enter the receipt amount.');
    return { kind: 'receipt', vendorName: vendor, paymentDate: date, totalCents: amount.cents };
  }
  const credit = type === 'credit_memo';
  const word = credit ? 'credit memo' : 'invoice';
  const number = need(f.number.trim(), `Enter the ${word} number.`);
  const date = need(f.date, `Enter the ${word} date.`);
  const amount = credit ? parseCreditMemoAmount(f.amount) : parseDollars(f.amount);
  if (!amount.ok) throw new Error(amount.message);
  if (amount.cents === null) throw new Error('Enter the invoice total.');
  return {
    kind: type,
    vendorName: vendor,
    [credit ? 'creditMemoNumber' : 'invoiceNumber']: number,
    [credit ? 'creditMemoDate' : 'invoiceDate']: date,
    ...(f.po.trim() ? { poNumber: f.po.trim() } : {}),
    totalCents: amount.cents,
    destination: f.destination,
  };
}

/** Adds one document of any type (spec 5.1). The server decides; this asks for the details and shows what it says. */
export function AddDocumentDialog({ initial = {}, onClose, onAdded }: Props) {
  const refresh = useRefreshCabinet();
  const [file, setFile] = useState<File | null>(initial.file ?? null);
  const [type, setType] = useState<DocType | null>(initial.type ?? null);
  const [fields, setFields] = useState<Fields>(EMPTY_FIELDS);

  const vendors = useQuery({ queryKey: ['vendors'], queryFn: async () => (await api.get<{ vendors: { id: string; name: string }[] }>('/api/vendors')).vendors });
  const years = useQuery({ queryKey: ['years'], queryFn: () => api.get<YearSummary[]>('/api/years'), enabled: type === 'misc' && !initial.folder });
  const openYears = (years.data ?? []).filter((y) => y.status === 'open').map((y) => y.year).sort((a, b) => b - a);
  const year = fields.year ?? openYears[0] ?? null;
  const folders = useQuery({
    queryKey: ['folders', 'add-document', year],
    queryFn: () => api.get<FolderListItem[]>(`/api/years/${year}/folders?archived=false`),
    enabled: type === 'misc' && !initial.folder && year !== null,
  });

  /** Sends the document with the answers given so far. A question the server asks is the flow's business; any other refusal is thrown. */
  async function send({ vendorName: suggested, ...answers }: ConfirmFlags, snap: Snapshot): Promise<string> {
    const meta = metaFor(snap.type, snap.fields, suggested, initial.folder);
    const form = new FormData();
    form.append('file', snap.file);
    form.append('meta', JSON.stringify({ ...meta, ...answers }));
    const { document } = await api.postForm<{ document: DocumentDto }>('/api/documents', form);
    await refresh();
    return saidAbout(snap, document, initial.folder);
  }
  const save = useConfirmFlow(send, (message) => {
    onAdded?.(message);
    onClose();
  }, {
    messages: type === 'invoice' ? { DUPLICATE_INVOICE: `This vendor already has invoice # ${fields.number.trim()}. File it anyway?` } : {},
  });

  const choose = (next: DocType) => {
    setType(next);
    // The amount is read again for the new type, so File directly is pre-selected only for an invoice of 0.00.
    // Leaving Credit memo drops the minus it showed; going to Credit memo leaves the text alone (it is tidied on leaving the box).
    const leavingCredit = type === 'credit_memo' && next !== 'credit_memo';
    setFields((now) => withAmount(now, next, leavingCredit ? now.amount.replace(/^\s*-\s*/, '') : now.amount));
  };
  const ready = file !== null && type !== null && !save.busy && (type !== 'misc' || (fields.label.trim() !== '' && (initial.folder !== undefined || fields.folder !== null)));

  if (save.dialog) return save.dialog;
  return (
    <Dialog title="Add document" onClose={onClose} locked={save.busy} onFileDrop={(dropped) => !save.busy && setFile(dropped)}>
      {/* A form only so a phone's keyboard offers Next between the boxes; Enter does nothing, and Save stays a plain button. */}
      <form onSubmit={(e) => e.preventDefault()} noValidate>
        <FileDrop file={file} onFile={setFile} disabled={save.busy} />
        <fieldset className="choice">
          <legend>What are you adding?</legend>
          {DOC_TYPES.map(({ type: t, name }) => (
            <label key={t} className="check">
              <input type="radio" name="document-type" checked={type === t} disabled={save.busy} onChange={() => choose(t)} />
              <span>{name}</span>
            </label>
          ))}
        </fieldset>
        {type && (
          <DocumentFields
            type={type}
            value={fields}
            onChange={setFields}
            vendors={(vendors.data ?? []).map((v) => v.name)}
            fixedFolder={initial.folder}
            openYears={openYears}
            year={year}
            folders={folders.data ?? null}
            disabled={save.busy}
          />
        )}
      </form>
      {save.error && <p role="alert" className="message message--error">{save.error.message}</p>}
      <div className="dialog__actions">
        <button type="button" className="button button--light" disabled={save.busy} onClick={onClose}>Cancel</button>
        <button type="button" className="button" disabled={!ready} onClick={() => file && type && ready && save.start({ file, type, fields })}>
          {save.busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    </Dialog>
  );
}

/** One plain sentence about where the document went, from what the server returned. */
function saidAbout({ type, fields }: Snapshot, document: DocumentDto, fixed: FolderRef | undefined): string {
  if (type === 'receipt') return 'The receipt was saved. It is listed under Receipts waiting to be attached.';
  if (type === 'misc') {
    const folder = fixed ?? fields.folder;
    return folder ? `Added to the ${folder.title} folder for ${folder.year}.` : 'Added to the folder.';
  }
  if (document.location === 'folder') return `Filed in the ${document.vendorName} folder for ${Number((document.docDate ?? '').slice(0, 4))}, marked No payment.`;
  return 'Added to Open Bills.';
}
