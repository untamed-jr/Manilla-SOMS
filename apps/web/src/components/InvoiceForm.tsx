import { useId } from 'react';
import { parseDollars } from '../format.ts';

export type InvoiceFields = {
  vendor: string;
  number: string;
  /** YYYY-MM-DD as the date box gives it. It is never turned into a Date. */
  date: string;
  po: string;
  /** What was typed, in dollars. */
  total: string;
  destination: 'open_bills' | 'direct';
  /** True once the person has chosen a destination themselves; Manila then stops choosing for them. */
  chosen: boolean;
};

export const EMPTY_INVOICE: InvoiceFields = { vendor: '', number: '', date: '', po: '', total: '', destination: 'open_bills', chosen: false };

type Props = {
  value: InvoiceFields;
  onChange: (next: InvoiceFields) => void;
  /** Vendors Manila already knows, offered as suggestions while typing. */
  vendors: string[];
  disabled?: boolean;
};

/** The details of one invoice. A total of 0.00 pre-selects File directly, until the person picks a route themselves. */
export function InvoiceForm({ value, onChange, vendors, disabled = false }: Props) {
  const list = useId();
  const set = (change: Partial<InvoiceFields>) => onChange({ ...value, ...change });
  const setTotal = (total: string) => {
    const amount = parseDollars(total);
    // Nothing to pay: file it directly, unless the person has already said otherwise.
    const destination = amount.ok && amount.cents === 0 ? 'direct' : 'open_bills';
    onChange({ ...value, total, destination: value.chosen ? value.destination : destination });
  };
  const choose = (destination: InvoiceFields['destination']) => set({ destination, chosen: true });
  return (
    <>
      <label className="field">
        <span>Vendor</span>
        <input type="text" list={list} autoComplete="off" value={value.vendor} disabled={disabled} onChange={(e) => set({ vendor: e.target.value })} />
        <datalist id={list}>
          {vendors.map((name) => <option key={name} value={name} />)}
        </datalist>
      </label>
      <label className="field">
        <span>Invoice number</span>
        <input type="text" className="mono" autoComplete="off" value={value.number} disabled={disabled} onChange={(e) => set({ number: e.target.value })} />
      </label>
      <label className="field">
        <span>Invoice date</span>
        <input type="date" value={value.date} disabled={disabled} onChange={(e) => set({ date: e.target.value })} />
      </label>
      <label className="field">
        <span>PO number (optional)</span>
        <input type="text" className="mono" autoComplete="off" value={value.po} disabled={disabled} onChange={(e) => set({ po: e.target.value })} />
      </label>
      <label className="field">
        <span>Total (optional)</span>
        <input type="text" className="mono" inputMode="decimal" autoComplete="off" value={value.total} disabled={disabled} onChange={(e) => setTotal(e.target.value)} />
      </label>
      <fieldset className="choice">
        <legend>Where should it go?</legend>
        <label className="check">
          <input type="radio" name="destination" checked={value.destination === 'open_bills'} disabled={disabled} onChange={() => choose('open_bills')} />
          <span>Open Bills</span>
        </label>
        <label className="check">
          <input type="radio" name="destination" checked={value.destination === 'direct'} disabled={disabled} onChange={() => choose('direct')} />
          <span>File directly</span>
        </label>
        <p className="muted choice__hint">File directly is for invoices with nothing to pay, such as $0.00 invoices and credit memos.</p>
      </fieldset>
    </>
  );
}
