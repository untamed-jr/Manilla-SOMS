import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { READ_TAG, type DocumentDto } from '@manila/shared';
import { api, ApiError } from '../api.ts';
import { PICKER_HINT } from '../fileTypes.ts';
import { newUploadKey } from '../uploadKey.ts';
import { parseDollars } from '../format.ts';
import { amountText, readFile } from '../reading.ts';
import { MoneyInput } from './MoneyInput.tsx';

export type ReceiptEntry = {
  key: number;
  file: File;
  /** Made when the file was chosen and sent with every attempt, so a repeat never files the receipt twice. */
  uploadKey: string;
  /** YYYY-MM-DD as the date box gives it. It is never turned into a Date. */
  paymentDate: string;
  /** What was typed, in dollars. Required: every receipt has its amount. */
  amountText: string;
  /** The server's id once this receipt has been uploaded, so it is never uploaded twice. */
  documentId: string | null;
  /** Which boxes Manila filled from reading the file and the person has not edited since (they show the Read by Manila tag). */
  read: { paymentDate: boolean; amountText: boolean };
};

export type ReceiptUploads = {
  entries: ReceiptEntry[];
  multiple: boolean;
  savedCount: number;
  add(files: File[]): void;
  remove(key: number): void;
  update(key: number, change: Partial<Pick<ReceiptEntry, 'paymentDate' | 'amountText'>>): void;
  /** A plain message about what is missing or wrong before anything is sent, or null when all is well. */
  check(): string | null;
  /**
   * Uploads every receipt that is not saved yet, one after another, and returns the ids of all of them. A receipt
   * that has been saved keeps its id here, so trying again after a failure never uploads it a second time. The first
   * failure is thrown with the server's message; receipts saved before it stay saved.
   */
  saveAll(): Promise<string[]>;
};

let nextKey = 0;

/**
 * The one place that holds "receipt files with a payment date each, upload once, remember the ids". Attach receipt,
 * Add another receipt and Replace receipt all use it.
 */
export function useReceiptUploads(vendorName: string, multiple: boolean): ReceiptUploads {
  const [entries, setEntries] = useState<ReceiptEntry[]>([]);
  // The list as of right now, for the upload loop, which outlives a render.
  const latest = useRef<ReceiptEntry[]>([]);
  const commit = (next: ReceiptEntry[]) => {
    latest.current = next;
    setEntries(next);
  };
  const change = (key: number, edit: Partial<ReceiptEntry>) => commit(latest.current.map((e) => (e.key === key ? { ...e, ...edit } : e)));
  // The reading of each chosen file, cancelled when the receipt is removed or the window closes.
  const readers = useRef(new Map<number, AbortController>());
  useEffect(() => () => readers.current.forEach((stop) => stop.abort()), []);
  /** Reads a chosen file and fills the payment date and amount that are still blank; nothing is saved. */
  const readReceipt = (entry: ReceiptEntry) => {
    const stop = new AbortController();
    readers.current.set(entry.key, stop);
    void readFile({ file: entry.file, source: 'upload' }, stop.signal).then((reading) => {
      readers.current.delete(entry.key);
      const now = latest.current.find((e) => e.key === entry.key);
      if (stop.signal.aborted || !now || now.documentId || reading?.status !== 'read') return;
      const date = now.paymentDate === '' ? reading.fields.date : null;
      const amount = now.amountText === '' && reading.fields.totalCents !== null ? amountText(reading.fields.totalCents) : null;
      if (date === null && amount === null) return;
      change(entry.key, {
        ...(date !== null ? { paymentDate: date } : {}),
        ...(amount !== null ? { amountText: amount } : {}),
        read: { paymentDate: date !== null, amountText: amount !== null },
      });
    });
  };

  return {
    entries,
    multiple,
    savedCount: entries.filter((e) => e.documentId !== null).length,
    add(files) {
      // Closing the file picker without choosing anything changes nothing.
      if (files.length === 0) return;
      // A saved receipt in a one-receipt box stays: it is the receipt that will be used.
      if (!multiple && latest.current[0]?.documentId) return;
      const fresh = files.map((file): ReceiptEntry => ({
        key: ++nextKey,
        file,
        uploadKey: newUploadKey(),
        paymentDate: '',
        amountText: '',
        documentId: null,
        read: { paymentDate: false, amountText: false },
      }));
      const kept = multiple ? [...latest.current, ...fresh] : fresh.slice(0, 1);
      readers.current.forEach((stop, key) => kept.some((e) => e.key === key) || stop.abort());
      commit(kept);
      fresh.filter((e) => kept.includes(e)).forEach(readReceipt);
    },
    remove(key) {
      readers.current.get(key)?.abort();
      commit(latest.current.filter((e) => e.key !== key));
    },
    // An edit takes that box's tag away: it is the person's now.
    update(key, edit) {
      const entry = latest.current.find((e) => e.key === key);
      if (!entry) return;
      change(key, {
        ...edit,
        read: {
          paymentDate: entry.read.paymentDate && edit.paymentDate === undefined,
          amountText: entry.read.amountText && edit.amountText === undefined,
        },
      });
    },
    check() {
      if (latest.current.length === 0) return multiple ? 'Choose at least one receipt file.' : 'Choose the receipt file.';
      for (const e of latest.current) {
        if (e.documentId) continue;
        if (!e.paymentDate) return `Enter the payment date for ${e.file.name}.`;
        const amount = parseDollars(e.amountText);
        if (!amount.ok) return `${e.file.name}: ${amount.message}`;
        if (amount.cents === null) return `Enter the amount paid for ${e.file.name}.`;
      }
      return null;
    },
    async saveAll() {
      for (const e of latest.current) {
        if (e.documentId) continue;
        const amount = parseDollars(e.amountText);
        const form = new FormData();
        form.append('file', e.file);
        form.append(
          'meta',
          JSON.stringify({
            kind: 'receipt',
            vendorName,
            paymentDate: e.paymentDate,
            // check() has made sure every receipt not yet saved has an amount; the server refuses one without.
            totalCents: amount.ok ? amount.cents : null,
            uploadKey: e.uploadKey,
          }),
        );
        const { document } = await api.postForm<{ document: DocumentDto }>('/api/documents', form);
        change(e.key, { documentId: document.id });
      }
      return latest.current.map((e) => e.documentId!);
    },
  };
}

type Props = { uploads: ReceiptUploads; busy: boolean };

/** The file chooser and, for each chosen receipt, its payment date and amount paid. */
export function ReceiptFiles({ uploads, busy }: Props) {
  const { entries, multiple } = uploads;
  const kept = !multiple && entries[0]?.documentId != null;
  const onPick = (e: ChangeEvent<HTMLInputElement>) => {
    uploads.add(Array.from(e.target.files ?? []));
    // So the same file can be chosen again after it was removed.
    e.target.value = '';
  };
  return (
    <>
      <label className="field">
        <span>{multiple ? 'Receipt files' : 'Receipt file'}</span>
        <input type="file" multiple={multiple} accept={PICKER_HINT} disabled={busy || kept} onChange={onPick} />
      </label>
      {kept && <p className="muted">This receipt is saved and will be used. To use a different file, close this window and start again.</p>}
      {entries.length > 0 && (
        <ul className="receipts" aria-label="Chosen receipts">
          {entries.map((e) => {
            const saved = e.documentId !== null;
            return (
              <li key={e.key} className="receipt">
                <div className="receipt__head">
                  <span className="receipt__name">{e.file.name}</span>
                  {saved && <span className="tag">Saved</span>}
                  <button type="button" className="button button--light" disabled={busy || saved} onClick={() => uploads.remove(e.key)}>
                    Remove<span className="sr-only"> {e.file.name}</span>
                  </button>
                </div>
                <div className="receipt__fields">
                  <div>
                    <label className="field">
                      <span>
                        Payment date<span className="sr-only"> for {e.file.name}</span>
                      </span>
                      <input
                        type="date"
                        value={e.paymentDate}
                        disabled={saved || busy}
                        onChange={(ev) => uploads.update(e.key, { paymentDate: ev.target.value })}
                      />
                    </label>
                    {e.read.paymentDate && <span className="tag read-tag">{READ_TAG}</span>}
                  </div>
                  <div>
                    <label className="field">
                      <span>
                        Amount paid<span className="sr-only"> for {e.file.name}</span>
                      </span>
                      <MoneyInput
                        required
                        value={e.amountText}
                        disabled={saved || busy}
                        onValueChange={(text) => uploads.update(e.key, { amountText: text })}
                      />
                    </label>
                    {e.read.amountText && <span className="tag read-tag">{READ_TAG}</span>}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
