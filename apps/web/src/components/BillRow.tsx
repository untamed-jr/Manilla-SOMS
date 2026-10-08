import { useState } from 'react';
import type { DocumentDto } from '@manila/shared';
import { api } from '../api.ts';
import { useRefreshCabinet } from '../folders.ts';
import { billName } from '../documentNames.ts';
import { formatCentsOrNote, formatDate } from '../format.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';

type Props = {
  bill: DocumentDto;
  /** Admins and filers. Decides whether the tick box and Move to Trash show; the server still decides what is allowed. */
  canFile: boolean;
  ticked: boolean;
  onTick: (ticked: boolean) => void;
};

/** One open bill or credit memo: its details, a tick box for bundling (invoices only, until credit memos can be bundled), the original, and (for a filer) Move to Trash. */
export function BillRow({ bill, canFile, ticked, onTick }: Props) {
  const refresh = useRefreshCabinet();
  const [asking, setAsking] = useState(false);
  const number = bill.invoiceNumber ?? '';
  const name = billName(bill);
  const credit = bill.type === 'credit_memo';
  return (
    <li className={canFile && !credit ? 'bill' : 'bill bill--plain'}>
      {canFile && !credit && (
        <label className="bill__tick">
          <input type="checkbox" aria-label={`Select ${name}`} checked={ticked} onChange={(e) => onTick(e.target.checked)} />
        </label>
      )}
      <div className="bill__main">
        {credit ? <span className="tag">Credit memo</span> : <span className="bill__number mono">{number}</span>}
        <dl className="facts">
          {credit && bill.invoiceNumber && (
            <div className="facts__item"><dt>Credit memo number</dt><dd className="mono">{bill.invoiceNumber}</dd></div>
          )}
          {bill.docDate && (
            <div className="facts__item"><dt>{credit ? 'Credit memo date' : 'Invoice date'}</dt><dd>{formatDate(bill.docDate)}</dd></div>
          )}
          {bill.poNumber && (
            <div className="facts__item"><dt>PO number</dt><dd className="mono">{bill.poNumber}</dd></div>
          )}
          {bill.totalCents !== null && (
            <div className="facts__item"><dt>Total</dt><dd className="mono">{formatCentsOrNote(bill.totalCents)}</dd></div>
          )}
        </dl>
      </div>
      <div className="bill__actions">
        <a href={`/api/documents/${bill.id}/file`} target="_blank" rel="noopener noreferrer" className="bill__link">
          Open original<span className="sr-only"> of {name} (opens in a new tab)</span>
        </a>
        {canFile && (
          <button type="button" className="button button--light" onClick={() => setAsking(true)}>
            Move to Trash<span className="sr-only"> {name}</span>
          </button>
        )}
      </div>
      {asking && (
        <ConfirmDialog
          title="Move to Trash"
          message={`Move ${name} to the Trash? You can restore it from the Trash.`}
          confirmLabel="Move to Trash"
          onConfirm={async () => {
            await api.del(`/api/documents/${bill.id}`);
            await refresh();
          }}
          onClose={() => setAsking(false)}
        />
      )}
    </li>
  );
}
