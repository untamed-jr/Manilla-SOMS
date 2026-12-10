import { useId } from 'react';
import { naturalCompare, OTHER_DOCUMENT_SUGGESTIONS, READ_TAG, type FolderListItem } from '@manila/shared';
import type { BoxName } from '../reading.ts';
import { parseDollars } from '../format.ts';
import { MoneyInput } from './MoneyInput.tsx';

export type DocType = 'invoice' | 'receipt' | 'credit_memo' | 'misc';

export const DOC_TYPES: { type: DocType; name: string }[] = [
  { type: 'invoice', name: 'Invoice' },
  { type: 'receipt', name: 'Receipt' },
  { type: 'credit_memo', name: 'Credit memo' },
  { type: 'misc', name: 'Other document' },
];

export type FolderRef = { id: string; title: string; year: number };

/** Everything typed in the dialog. Amounts and dates stay as typed; a date is never turned into a Date. */
export type Fields = {
  vendor: string;
  /** Invoice or credit memo number. */
  number: string;
  /** Invoice date, credit memo date or payment date, as YYYY-MM-DD. */
  date: string;
  po: string;
  /** What was typed, in dollars. */
  amount: string;
  /** "What is it?" for an other document. */
  label: string;
  destination: 'open_bills' | 'direct';
  /** True once the person has chosen a destination themselves; Manila then stops choosing for them. */
  chosen: boolean;
  /** The year picked for an other document; null until the person picks, then the newest open year is shown. */
  year: number | null;
  folder: FolderRef | null;
};

export const EMPTY_FIELDS: Fields = {
  vendor: '',
  number: '',
  date: '',
  po: '',
  amount: '',
  label: '',
  destination: 'open_bills',
  chosen: false,
  year: null,
  folder: null,
};

/** Sets the amount. A total of 0.00 on an invoice pre-selects File directly, until the person picks a destination. */
export function withAmount(fields: Fields, type: DocType | null, amount: string): Fields {
  const parsed = parseDollars(amount);
  const nothingToPay = type === 'invoice' && parsed.ok && parsed.cents === 0;
  return { ...fields, amount, destination: fields.chosen ? fields.destination : nothingToPay ? 'direct' : 'open_bills' };
}

type Props = {
  type: DocType;
  value: Fields;
  onChange: (next: Fields) => void;
  /** Vendors Manila already knows, offered as suggestions while typing. */
  vendors: string[];
  /** The folder an other document is going to when the dialog was opened from inside one. */
  fixedFolder?: FolderRef;
  /** The years that are open, newest first, and the one shown (the person's choice, or the newest). */
  openYears: number[];
  year: number | null;
  /** That year's folders, or null while they are being read. */
  folders: FolderListItem[] | null;
  disabled?: boolean;
  /** For a scan in parts: the longest "What is it?" that leaves room for the part number, and the line naming the parts. */
  parts?: { labelMaxLength: number; names: string | null };
  /** Boxes Manila filled and the person has not edited since; each shows the Read by Manila tag. */
  readBoxes?: ReadonlySet<BoxName>;
  /** Invoice numbers a receipt was read to pay. Shown only; never sent. */
  paidInvoices?: string[];
};

const NAMES = {
  invoice: { number: 'Invoice number', date: 'Invoice date', amount: 'Total' },
  credit_memo: { number: 'Credit memo number', date: 'Credit memo date', amount: 'Amount' },
} as const;

/** The details asked for the chosen type (spec 5.1). The server checks every one of them again. */
export function DocumentFields({
  type,
  value,
  onChange,
  vendors,
  fixedFolder,
  openYears,
  year,
  folders,
  disabled = false,
  parts,
  readBoxes,
  paidInvoices,
}: Props) {
  const ids = useId();
  const tag = (box: BoxName) => (readBoxes?.has(box) ? <span className="tag read-tag">{READ_TAG}</span> : null);
  const set = (change: Partial<Fields>) => onChange({ ...value, ...change });

  if (type === 'misc') {
    const sorted = (folders ?? []).slice().sort((a, b) => naturalCompare(a.title, b.title) || a.id.localeCompare(b.id));
    return (
      <>
        <label className="field">
          <span>What is it?</span>
          <input
            type="text"
            list={`${ids}-what`}
            required
            maxLength={parts?.labelMaxLength ?? 80}
            autoComplete="off"
            autoCapitalize="words"
            autoCorrect="off"
            value={value.label}
            disabled={disabled}
            onChange={(e) => set({ label: e.target.value })}
          />
          <datalist id={`${ids}-what`}>
            {OTHER_DOCUMENT_SUGGESTIONS.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        </label>
        {parts?.names && <p className="muted">{parts.names}</p>}
        {fixedFolder ? (
          <p className="fixed-folder">
            Folder:{' '}
            <strong>
              {fixedFolder.title} ({fixedFolder.year})
            </strong>
          </p>
        ) : (
          <>
            <label className="field">
              <span>Year</span>
              <select
                value={year ?? ''}
                disabled={disabled || openYears.length === 0}
                onChange={(e) => set({ year: Number(e.target.value), folder: null })}
              >
                {openYears.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </label>
            {year !== null && folders !== null && sorted.length === 0 ? (
              <p className="muted">There are no folders in {year} yet. Make one in the drawer first.</p>
            ) : (
              <label className="field">
                <span>Which folder?</span>
                <select
                  value={value.folder?.id ?? ''}
                  disabled={disabled || year === null}
                  onChange={(e) => {
                    const picked = sorted.find((f) => f.id === e.target.value);
                    set({ folder: picked && year !== null ? { id: picked.id, title: picked.title, year } : null });
                  }}
                >
                  <option value="">Choose a folder</option>
                  {sorted.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </>
        )}
      </>
    );
  }

  const names = type === 'receipt' ? null : NAMES[type];
  return (
    <>
      <label className="field">
        <span>Vendor</span>
        <input
          type="text"
          list={`${ids}-vendors`}
          autoComplete="off"
          autoCapitalize="words"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="next"
          value={value.vendor}
          disabled={disabled}
          onChange={(e) => set({ vendor: e.target.value })}
        />
        <datalist id={`${ids}-vendors`}>
          {vendors.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
      </label>
      {tag('vendor')}
      {names && (
        <label className="field">
          <span>{names.number}</span>
          <input
            type="text"
            className="mono"
            autoComplete="off"
            inputMode="text"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="next"
            value={value.number}
            disabled={disabled}
            onChange={(e) => set({ number: e.target.value })}
          />
        </label>
      )}
      {names && tag('number')}
      <label className="field">
        <span>{names ? names.date : 'Payment date'}</span>
        <input type="date" value={value.date} disabled={disabled} onChange={(e) => set({ date: e.target.value })} />
      </label>
      {tag('date')}
      {names && (
        <label className="field">
          <span>PO number (optional)</span>
          <input
            type="text"
            className="mono"
            autoComplete="off"
            inputMode="text"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="next"
            value={value.po}
            disabled={disabled}
            onChange={(e) => set({ po: e.target.value })}
          />
        </label>
      )}
      {names && tag('po')}
      <label className="field">
        <span>{names ? names.amount : 'Amount'}</span>
        <MoneyInput
          className="mono"
          creditMemo={type === 'credit_memo'}
          value={value.amount}
          disabled={disabled}
          onValueChange={(text) => onChange(withAmount(value, type, text))}
        />
      </label>
      {tag('amount')}
      {type === 'receipt' && paidInvoices && paidInvoices.length > 0 && (
        <p className="muted">Invoices it pays (read by Manila): {paidInvoices.join(', ')}</p>
      )}
      {names && (
        <fieldset className="choice">
          <legend>Where should it go?</legend>
          <label className="check">
            <input
              type="radio"
              name={`${ids}-destination`}
              checked={value.destination === 'open_bills'}
              disabled={disabled}
              onChange={() => set({ destination: 'open_bills', chosen: true })}
            />
            <span>Open Bills</span>
          </label>
          <label className="check">
            <input
              type="radio"
              name={`${ids}-destination`}
              checked={value.destination === 'direct'}
              disabled={disabled}
              onChange={() => set({ destination: 'direct', chosen: true })}
            />
            <span>File directly</span>
          </label>
          <p className="muted choice__hint">
            File directly is for documents with nothing to pay, such as $0.00 invoices and credit memos refunded to the card.
          </p>
        </fieldset>
      )}
    </>
  );
}
