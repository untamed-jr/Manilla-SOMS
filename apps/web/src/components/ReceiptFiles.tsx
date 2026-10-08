import { useRef, useState, type ChangeEvent } from 'react';
import type { DocumentDto } from '@manila/shared';
import { api, ApiError } from '../api.ts';
import { PICKER_HINT } from '../fileTypes.ts';
import { parseDollars } from '../format.ts';

export type ReceiptEntry = {
  key: number;
  file: File;
  /** YYYY-MM-DD as the date box gives it. It is never turned into a Date. */
  paymentDate: string;
  /** What was typed, in dollars. Required: every receipt has its amount. */
  amountText: string;
  /** The server's id once this receipt has been uploaded, so it is never uploaded twice. */
  documentId: string | null;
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
  const change = (key: number, edit: Partial<ReceiptEntry>) =>
    commit(latest.current.map((e) => (e.key === key ? { ...e, ...edit } : e)));

  return {
    entries,
    multiple,
    savedCount: entries.filter((e) => e.documentId !== null).length,
    add(files) {
      // Closing the file picker without choosing anything changes nothing.
      if (files.length === 0) return;
      // A saved receipt in a one-receipt box stays: it is the receipt that will be used.
      if (!multiple && latest.current[0]?.documentId) return;
      const fresh = files.map((file): ReceiptEntry => ({ key: ++nextKey, file, paymentDate: '', amountText: '', documentId: null }));
      commit(multiple ? [...latest.current, ...fresh] : fresh.slice(0, 1));
    },
    remove: (key) => commit(latest.current.filter((e) => e.key !== key)),
    update: (key, edit) => change(key, edit),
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
                  <label className="field">
                    <span>Payment date<span className="sr-only"> for {e.file.name}</span></span>
                    <input
                      type="date"
                      value={e.paymentDate}
                      disabled={saved || busy}
                      onChange={(ev) => uploads.update(e.key, { paymentDate: ev.target.value })}
                    />
                  </label>
                  <label className="field">
                    <span>Amount paid<span className="sr-only"> for {e.file.name}</span></span>
                    <input
                      type="text"
                      inputMode="decimal"
                      required
                      autoComplete="off"
                      value={e.amountText}
                      disabled={saved || busy}
                      onChange={(ev) => uploads.update(e.key, { amountText: ev.target.value })}
                    />
                  </label>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

/** The amount question (spec 5.3), the same on every screen that attaches a receipt. Its sentence is the server's. */
export const AMOUNT_QUESTION = { title: 'Amounts do not match', confirmLabel: 'Attach anyway', cancelLabel: 'Go back' } as const;

/** True when the server asks whether to attach although the receipts and the bills do not add up. */
export const isAmountQuestion = (e: unknown): e is ApiError => e instanceof ApiError && e.code === 'AMOUNT_MISMATCH';
