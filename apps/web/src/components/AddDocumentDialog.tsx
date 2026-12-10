import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  MAX_PART_LABEL_LENGTH,
  partLabel,
  SCAN_PARTS_OTHER_ONLY_MESSAGE,
  splitHeading,
  splitStoppedMessage,
  type DocumentDto,
  type EmailAfterFiling,
  type FileFromEmailResult,
  type FolderListItem,
  type MailRef,
  type ReadPart,
  type Reading,
  type SplitPages,
  type UploadResult,
  type YearSummary,
} from '@manila/shared';
import { api, ApiError } from '../api.ts';
import { canScanWithCamera } from '../config.ts';
import type { ScanPage } from '../scan/makePdf.ts';
import { newUploadKey } from '../uploadKey.ts';
import { useRefreshCabinet } from '../folders.ts';
import { readFilingSettings, refreshTray } from '../inbox.ts';
import { BOXES, fillFrom, useReading, type BoxName, type ReadUpload } from '../reading.ts';
import { parseCreditMemoAmount, parseDollars } from '../format.ts';
import { useConfirmFlow, type ConfirmFlags } from './ConfirmFlow.tsx';
import { Dialog } from './Dialog.tsx';
import { DOC_TYPES, DocumentFields, EMPTY_FIELDS, withAmount, type DocType, type Fields, type FolderRef } from './DocumentFields.tsx';
import { FileDrop } from './FileDrop.tsx';
import { RehabForward } from './inbox/RehabForward.tsx';
import { ReadBanner } from './ReadBanner.tsx';
import { sendScanParts, type UploadPart } from './sendScanParts.ts';
import type { ScanUpload } from './ScanPages.tsx';

// The scan screen (and, through it, the scanner and pdf-lib) is fetched only when Scan with camera is chosen.
const ScanPages = lazy(() => import('./ScanPages.tsx').then((m) => ({ default: m.ScanPages })));

const ALREADY_SAVED = 'This was already saved before the connection dropped. Nothing was added twice.';

export type AddDocumentStart = {
  type?: DocType;
  /** Opened from inside a folder: an other document goes there, and the folder is not asked. */
  folder?: FolderRef;
  /** A file already dropped on the page. Nothing is sent until the person chooses Save. */
  file?: File;
};

/** An attachment in the mailbox, filed from the Inbox tray (spec 6.2). Part `body` is the email itself, saved as a PDF (spec 6.3). */
export type FromEmail = { kind: 'email'; ref: MailRef; part: string; fileName: string };

type Props = {
  initial?: AddDocumentStart;
  /** Opened from the Inbox tray: the file is named instead of chosen, and Manila fetches it from the mailbox. */
  from?: FromEmail;
  onClose: () => void;
  /** Called with a plain sentence about what happened, once the document is saved. */
  onAdded?: (message: string) => void;
  /** Called with the document that was saved (the last one, when a PDF was split), before the window closes. */
  onSaved?: (document: DocumentDto) => void;
};

/** What a request is about: kept and resent unchanged for every answer the person gives. `split`: the pages of a part. */
type Snapshot = { uploads: UploadPart[]; scanned: boolean; type: DocType; fields: Fields; split?: SplitPages };

/**
 * A PDF Manila read as several documents, once the person chose Make separate documents: its parts, one upload key per
 * part (made at that moment, so a repeated Save of a part never saves it twice), and which part is being checked.
 */
type Splitting = { parts: ReadPart[]; keys: string[]; index: number; fromPicture: boolean };

/** What a save answers: the document, and for a filing from an email what became of the email. */
type SaveResult = UploadResult & { email?: EmailAfterFiling };
/** What the window says and does once a save is accepted. `rehab` is set for an invoice filed from the tray when an address is set. */
type Saved = { message: string; document: DocumentDto | null; rehab: { document: DocumentDto; address: string } | null };

/**
 * Where the file comes from and where it goes: the whole difference between Add document and File this. It is chosen
 * once, when the window opens; nothing else in the window asks which one it is.
 */
type Source = {
  /** What the reader should read, or null when there is nothing yet. */
  read: (file: File | null, scanned: boolean) => ReadUpload | null;
  /** Sends one document with every detail and answer so far. A part of a scan or split carries its own upload key. */
  save: (body: Record<string, unknown>, part: UploadPart | undefined, scanned: boolean) => Promise<SaveResult>;
  /** The sentence for a saved document, and the forward to rehab it may owe. */
  saved: (result: SaveResult, snap: Snapshot) => Promise<Saved>;
};

const uploadSource = (fixed: FolderRef | undefined): Source => ({
  read: (file, scanned) => (file ? { file, source: scanned ? 'scan' : 'upload' } : null),
  save: async (body, part, scanned) => {
    if (!part) throw new Error('Choose a file to upload.');
    const form = new FormData();
    form.append('file', part.file);
    form.append(
      'meta',
      JSON.stringify({
        ...body,
        ...(scanned ? { source: 'scan' } : {}),
        uploadKey: part.uploadKey,
        ...(part.scanPart ? { scanPart: part.scanPart } : {}),
      }),
    );
    return api.postForm<UploadResult>('/api/documents', form);
  },
  saved: async (result, snap) => ({
    message: result.alreadySaved ? ALREADY_SAVED : saidAbout(snap, result.document, fixed),
    document: result.document,
    rehab: null,
  }),
});

const emailSource = (from: FromEmail, client: QueryClient): Source => ({
  read: () => ({ email: { ref: from.ref, part: from.part } }),
  save: async (body) => {
    try {
      return await api.post<FileFromEmailResult>('/api/inbox/file', { ref: from.ref, part: from.part, meta: body });
    } catch (e) {
      // Someone filed it first: the tray is out of date, so read it again.
      if (e instanceof ApiError && e.code === 'EMAIL_ALREADY_FILED') await refreshTray(client);
      throw e;
    }
  },
  saved: async (result, { type }) => {
    const { filedFolder, rehabAddress } = await readFilingSettings(client);
    const message =
      result.email === 'moved'
        ? `Saved. The email moved to ${filedFolder}.`
        : result.email === 'waiting_to_move'
          ? `Saved. The email will move to ${filedFolder} when the mailbox answers.`
          : 'Saved.';
    return {
      message,
      document: result.document,
      rehab: type === 'invoice' && rehabAddress ? { document: result.document, address: rehabAddress } : null,
    };
  },
});

const megabytes = (bytes: number) => `${Math.max(0.1, Number((bytes / (1024 * 1024)).toFixed(1)))} MB`;
const pagesOf = (n: number) => `${n} ${n === 1 ? 'page' : 'pages'}`;

/** "Scan, 3 pages (2.4 MB)", or "Scan in two parts: Part 1, 50 pages (38 MB); Part 2, 12 pages (9 MB)". */
function scanSummary(uploads: ScanUpload[]): string {
  if (uploads.length === 1) return `Scan, ${pagesOf(uploads[0]!.pages)} (${megabytes(uploads[0]!.file.size)})`;
  return `Scan in two parts: ${uploads.map((u, i) => `Part ${i + 1}, ${pagesOf(u.pages)} (${megabytes(u.file.size)})`).join('; ')}`;
}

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
export function AddDocumentDialog({ initial = {}, from, onClose, onAdded, onSaved }: Props) {
  const refresh = useRefreshCabinet();
  const client = useQueryClient();
  const [source] = useState(() => (from ? emailSource(from, client) : uploadSource(initial.folder)));
  // What will be sent: a chosen file, or the PDFs made from scanned pages. Each has its own upload key, made when it was
  // chosen or made (never at Save), so every Save and every answer to a question sends the same bytes with the same key.
  const [uploads, setUploads] = useState<(UploadPart & { pages?: number })[]>(() =>
    initial.file ? [{ file: initial.file, uploadKey: newUploadKey() }] : [],
  );
  const [scanned, setScanned] = useState(false);
  const [pages, setPages] = useState<ScanPage[]>([]);
  const [step, setStep] = useState<'details' | 'scan'>('details');
  // Keys the server has confirmed saved, so a part that was saved is not sent again.
  const savedKeys = useRef(new Set<string>());
  const file = uploads[0]?.file ?? null;
  const inParts = uploads.length > 1;
  const [type, setType] = useState<DocType | null>(initial.type ?? null);
  const [fields, setFields] = useState<Fields>(EMPTY_FIELDS);
  // True while the type on screen is the one Manila chose from a reading, not one the person picked.
  const [typeFromReading, setTypeFromReading] = useState(false);
  /**
   * Another file or scan replaces the one that was read: what Manila filled from the old reading (the boxes the person
   * has not edited, and a type Manila chose) goes with it, so nothing of it is left behind untagged.
   */
  const forgetReading = () => {
    setFields((now) => {
      const next = { ...now };
      for (const box of readBoxes) next[box] = EMPTY_FIELDS[box];
      if (readBoxes.has('amount') && !now.chosen) next.destination = 'open_bills';
      return next;
    });
    if (typeFromReading) {
      setType(null);
      setTypeFromReading(false);
    }
    setReadBoxes(new Set());
    setReadFilled(false);
  };
  const chooseFile = (chosen: File) => {
    setUploads([{ file: chosen, uploadKey: newUploadKey() }]);
    setSplit(null);
    setScanned(false);
    setPages([]);
    setReadStopped(false);
    forgetReading();
  };
  // Reading (plan 3): Manila fills only boxes the person has not touched, and tags them until the person edits them.
  const [touched, setTouched] = useState<ReadonlySet<BoxName>>(new Set());
  const [readBoxes, setReadBoxes] = useState<ReadonlySet<BoxName>>(new Set());
  // Set when Save is chosen, so a reading still on its way is cancelled and never changes what was sent.
  const [readStopped, setReadStopped] = useState(false);
  // Whether the reading put anything on screen, so the banner never claims more than it did.
  const [readFilled, setReadFilled] = useState(false);
  const reader = useReading(inParts || initial.folder !== undefined || readStopped ? null : source.read(file, scanned));
  const reading = reader.reading;
  // A PDF holding several documents (spec 5.1): null until the person answers the offer, then kept as one or split.
  const [split, setSplit] = useState<'kept' | Splitting | null>(null);
  const parting = split !== null && split !== 'kept' ? split : null;
  const offered = split === null && reading?.status === 'read' && reading.parts !== null && reading.parts.length > 1;
  // While a part is checked, its own reading fills the boxes; while the offer is open, nothing is filled.
  const partReading = useMemo<Reading | null>(
    () =>
      parting
        ? {
            status: 'read',
            type: parting.parts[parting.index]!.type,
            fields: parting.parts[parting.index]!.fields,
            fromPicture: parting.fromPicture,
            parts: null,
          }
        : null,
    [parting],
  );
  const applied = parting ? partReading : offered ? null : reading;
  const lastApplied = useRef<unknown>(null);
  useEffect(() => {
    if (applied?.status !== 'read' || lastApplied.current === applied) return;
    lastApplied.current = applied;
    const chosen = type ?? applied.type;
    if (type === null && applied.type !== null) {
      setType(applied.type);
      setTypeFromReading(true);
    }
    const filled = fillFrom(fields, chosen, applied.fields, touched);
    // A read total of 0.00 on an invoice pre-selects File directly, as typing it would.
    setFields(
      filled.filled.includes('amount')
        ? withAmount(filled.fields, chosen === 'invoice' ? 'invoice' : null, filled.fields.amount)
        : filled.fields,
    );
    setReadBoxes(new Set(filled.filled));
    setReadFilled(filled.filled.length > 0 || (type === null && applied.type !== null));
    // fields, type and touched are read as they are when the reading arrives, which is what "not touched yet" means.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applied]);
  /** Every change the person makes marks those boxes as touched: Manila never overwrites them, and their tag goes. */
  const edit = (next: Fields) => {
    const changed = BOXES.filter((box) => next[box] !== fields[box]);
    setFields(next);
    if (changed.length === 0) return;
    setTouched((now) => new Set([...now, ...changed]));
    setReadBoxes((now) => new Set([...now].filter((box) => !changed.includes(box))));
  };

  const vendors = useQuery({
    queryKey: ['vendors'],
    queryFn: async () => (await api.get<{ vendors: { id: string; name: string }[] }>('/api/vendors')).vendors,
  });
  const years = useQuery({
    queryKey: ['years'],
    queryFn: () => api.get<YearSummary[]>('/api/years'),
    enabled: type === 'misc' && !initial.folder,
  });
  const openYears = (years.data ?? [])
    .filter((y) => y.status === 'open')
    .map((y) => y.year)
    .sort((a, b) => b - a);
  const year = fields.year ?? openYears[0] ?? null;
  const folders = useQuery({
    queryKey: ['folders', 'add-document', year],
    queryFn: () => api.get<FolderListItem[]>(`/api/years/${year}/folders?archived=false`),
    enabled: type === 'misc' && !initial.folder && year !== null,
  });

  /** Sends the document with the answers given so far. A question the server asks is the flow's business; any other refusal is thrown. */
  async function send({ vendorName: suggested, ...answers }: ConfirmFlags, snap: Snapshot): Promise<Saved> {
    const meta = metaFor(snap.type, snap.fields, suggested, initial.folder);
    const sendOne = async (part: UploadPart | undefined): Promise<SaveResult> => {
      const result = await source.save({ ...meta, ...answers, ...(snap.split ? { split: snap.split } : {}) }, part, snap.scanned);
      await refresh();
      return result;
    };
    if (snap.uploads.length > 1) {
      const { alreadySaved } = await sendScanParts(snap.uploads, savedKeys.current, sendOne);
      return { message: alreadySaved ? ALREADY_SAVED : 'Saved as Part 1 and Part 2.', document: null, rehab: null };
    }
    return source.saved(await sendOne(snap.uploads[0]), snap);
  }
  /** Closing part way through a split says which pages were left unsaved; they stay in the original. */
  const close = () => {
    if (parting && parting.index > 0) onAdded?.(splitStoppedMessage(parting.index, parting.parts));
    onClose();
  };
  // What each part of a split said when it was saved, so the closing sentence tells where every document went.
  const partSaid = useRef<string[]>([]);
  // Invoices saved from the tray that still owe their Forward to rehab question, asked one after another once all are saved.
  const owed = useRef<NonNullable<Saved['rehab']>[]>([]);
  const [asking, setAsking] = useState<{ queue: NonNullable<Saved['rehab']>[]; said: string; last: DocumentDto | null } | null>(null);
  const finish = (said: string, last: DocumentDto | null) => {
    onAdded?.(said);
    if (last) onSaved?.(last);
    onClose();
  };
  const save = useConfirmFlow(
    send,
    ({ message, document, rehab }) => {
      if (rehab) owed.current.push(rehab);
      // A part that is not the last moves on to the next part, which starts empty and is filled from its own reading.
      if (parting && parting.index < parting.parts.length - 1) {
        partSaid.current.push(message);
        setSplit({ ...parting, index: parting.index + 1 });
        setType(null);
        setTypeFromReading(false);
        setFields(EMPTY_FIELDS);
        setTouched(new Set());
        setReadBoxes(new Set());
        setReadFilled(false);
        return;
      }
      const said = parting
        ? `Saved as ${parting.parts.length} separate documents. ${[...partSaid.current, message].map((m, i) => `Document ${i + 1} of ${parting.parts.length}: ${m}`).join(' ')}`
        : message;
      if (owed.current.length > 0) setAsking({ queue: owed.current, said, last: document });
      else finish(said, document);
    },
    {
      messages:
        type === 'invoice' ? { DUPLICATE_INVOICE: `This vendor already has invoice # ${fields.number.trim()}. File it anyway?` } : {},
    },
  );

  const choose = (next: DocType) => {
    setType(next);
    setTypeFromReading(false);
    // The amount is read again for the new type, so File directly is pre-selected only for an invoice of 0.00.
    // Leaving Credit memo drops the minus it showed; going to Credit memo leaves the text alone (it is tidied on leaving the box).
    const leavingCredit = type === 'credit_memo' && next !== 'credit_memo';
    setFields((now) => withAmount(now, next, leavingCredit ? now.amount.replace(/^\s*-\s*/, '') : now.amount));
  };
  const ready =
    (from !== undefined || file !== null) &&
    type !== null &&
    !save.busy &&
    !(inParts && type !== 'misc') &&
    (type !== 'misc' || (fields.label.trim() !== '' && (initial.folder !== undefined || fields.folder !== null)));

  if (save.dialog) return save.dialog;
  if (asking) {
    const [next, ...rest] = asking.queue;
    return (
      <RehabForward
        key={next!.document.id}
        document={next!.document}
        address={next!.address}
        onClose={() => (rest.length > 0 ? setAsking({ ...asking, queue: rest }) : finish(asking.said, asking.last))}
      />
    );
  }
  if (step === 'scan') {
    return (
      <Dialog title="Scan pages" onClose={onClose}>
        <Suspense fallback={<p role="status">Getting the scanner ready…</p>}>
          <ScanPages
            pages={pages}
            onBack={(kept) => {
              setPages(kept);
              setStep('details');
            }}
            onUse={(kept, made) => {
              setPages(kept);
              setUploads(made);
              setScanned(true);
              setSplit(null);
              setReadStopped(false);
              forgetReading();
              setStep('details');
            }}
          />
        </Suspense>
      </Dialog>
    );
  }
  const names =
    inParts && type === 'misc' && fields.label.trim() !== ''
      ? [1, 2].map((index) => `"${partLabel(fields.label, { index, of: 2 })}"`).join(' and ')
      : null;
  return (
    <Dialog
      title={parting ? splitHeading(parting.index, parting.parts) : 'Add document'}
      onClose={close}
      locked={save.busy}
      onFileDrop={from ? undefined : (dropped) => !save.busy && !parting && chooseFile(dropped)}
    >
      {/* A form only so a phone's keyboard offers Next between the boxes; Enter does nothing, and Save stays a plain button. */}
      <form onSubmit={(e) => e.preventDefault()} noValidate>
        {from ? (
          <p>
            File: <strong>{from.fileName}</strong>
          </p>
        ) : (
          <FileDrop
            file={file}
            onFile={chooseFile}
            disabled={save.busy || parting !== null}
            scan={{
              offered: canScanWithCamera(),
              summary: scanned ? scanSummary(uploads as ScanUpload[]) : null,
              onScan: () => setStep('scan'),
            }}
          />
        )}
        <fieldset className="choice">
          <legend>What are you adding?</legend>
          {DOC_TYPES.map(({ type: t, name }) => (
            <label key={t} className="check">
              <input type="radio" name="document-type" checked={type === t} disabled={save.busy} onChange={() => choose(t)} />
              <span>{name}</span>
            </label>
          ))}
        </fieldset>
        <ReadBanner
          {...(parting ? { state: 'done' as const, reading: partReading } : reader)}
          filled={readFilled}
          offer={
            offered && reading?.status === 'read' && reading.parts
              ? {
                  onKeep: () => setSplit('kept'),
                  onSplit: () =>
                    setSplit({
                      parts: reading.parts!,
                      keys: reading.parts!.map(() => newUploadKey()),
                      index: 0,
                      fromPicture: reading.fromPicture,
                    }),
                }
              : undefined
          }
        />
        {inParts && type !== null && type !== 'misc' && (
          <p role="alert" className="message message--error">
            {SCAN_PARTS_OTHER_ONLY_MESSAGE}
          </p>
        )}
        {type && (
          <DocumentFields
            type={type}
            value={fields}
            onChange={edit}
            vendors={(vendors.data ?? []).map((v) => v.name)}
            fixedFolder={initial.folder}
            openYears={openYears}
            year={year}
            folders={folders.data ?? null}
            disabled={save.busy}
            parts={inParts ? { labelMaxLength: MAX_PART_LABEL_LENGTH, names: names && `Saved as ${names}.` } : undefined}
            readBoxes={readBoxes}
            paidInvoices={type === 'receipt' && applied?.status === 'read' ? applied.fields.paidInvoiceNumbers : undefined}
          />
        )}
      </form>
      {save.error && (
        <p role="alert" className="message message--error">
          {save.error.message}
        </p>
      )}
      {/* Nothing is saved yet, so a refused split still has a way out: add the file as one document. */}
      {save.error && parting && parting.index === 0 && (
        <p>
          <button
            type="button"
            className="button button--light"
            disabled={save.busy}
            onClick={() => {
              save.clearError();
              setSplit('kept');
            }}
          >
            Keep as one document
          </button>
        </p>
      )}
      <div className="dialog__actions">
        <button type="button" className="button button--light" disabled={save.busy} onClick={close}>
          Cancel
        </button>
        <button
          type="button"
          className="button"
          disabled={!ready}
          onClick={() => {
            if (!type || !ready) return;
            if (parting) {
              // The reading is already done and its parts are kept; each part goes with its own pages and key.
              const { first, last } = parting.parts[parting.index]!;
              save.start({
                uploads: file ? [{ file, uploadKey: parting.keys[parting.index]! }] : [],
                scanned,
                type,
                fields,
                split: { first, last },
              });
              return;
            }
            setReadStopped(true);
            save.start({ uploads, scanned, type, fields });
          }}
        >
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
  if (document.location === 'folder')
    return `Filed in the ${document.vendorName} folder for ${Number((document.docDate ?? '').slice(0, 4))}, marked No payment.`;
  return 'Added to Open Bills.';
}
