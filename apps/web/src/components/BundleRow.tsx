import { fileHref } from '../config.ts';
import { fileLinkNote, fileLinkTarget } from '../standalone.ts';
import { useId, useState } from 'react';
import { plural, type BundleDto, type DocumentDto } from '@manila/shared';
import { api } from '../api.ts';
import { formatCentsOrNote, formatDate } from '../format.ts';
import { useRefreshCabinet } from '../folders.ts';
import { AddReceiptDialog } from './AddReceiptDialog.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { DocumentRow } from './DocumentRow.tsx';
import { ReplaceReceiptDialog } from './ReplaceReceiptDialog.tsx';

type Props = {
  bundle: BundleDto;
  /** Admins and filers. Decides whether Unfile shows; the server still decides what is allowed. */
  canFile: boolean;
  /** Admins and filers, in a year that is open: members get Edit details. */
  canEdit: boolean;
  onSaved: (message: string) => void;
};

/**
 * A bundle: receipts clipped to the invoices they paid and any credit memos used against them. Closed it is one line;
 * opened it lists the files in the bundle's order: receipts, then credit memos, then invoices (spec 5.2).
 */
export function BundleRow({ bundle, canFile, canEdit, onSaved }: Props) {
  const panel = useId();
  const refresh = useRefreshCabinet();
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [adding, setAdding] = useState(false);
  const [left, setLeft] = useState(false);
  const [replacing, setReplacing] = useState<DocumentDto | null>(null);
  const credits = bundle.creditMemos.length;
  const contents = `${plural(bundle.invoices.length, 'invoice')}${credits > 0 ? `, ${plural(credits, 'credit memo')}` : ''}`;
  const pdf = `/api/bundles/${bundle.id}/pdf`;
  return (
    <li className="bundle">
      <button type="button" className="bundle__head" aria-expanded={open} aria-controls={panel} onClick={() => setOpen((v) => !v)}>
        <span className="bundle__chevron" aria-hidden="true">
          {open ? '▾' : '▸'}
        </span>
        <span className="bundle__vendor">{bundle.vendorName}</span>
        <span className="tag">Paid</span>
        <span className="bundle__meta">Receipt {formatDate(bundle.receiptDate)}</span>
        <span className="bundle__meta">{contents}</span>
        {bundle.totalCents !== null && <span className="mono">{formatCentsOrNote(bundle.totalCents)}</span>}
      </button>
      <div className="bundle__actions">
        <a href={fileHref(`${pdf}?download=1`)} className="button button--light" download>
          Download bundle
        </a>
        <a href={fileHref(pdf)} target={fileLinkTarget()} rel="noopener noreferrer" className="button button--light">
          Print or open<span className="sr-only"> {fileLinkNote()}</span>
        </a>
        {canFile && (
          <button
            type="button"
            className="button button--light"
            onClick={() => {
              setLeft(false);
              setAdding(true);
            }}
          >
            Add another receipt
          </button>
        )}
        {canFile && (
          <button type="button" className="button button--light" onClick={() => setAsking(true)}>
            Unfile
          </button>
        )}
      </div>
      {left && (
        <p role="status" className="message message--ok">
          The receipt was saved but is not attached to a bill yet.
        </p>
      )}
      {open && (
        <ul
          id={panel}
          className="bundle__files"
          aria-label={credits > 0 ? 'Receipts, credit memos and invoices in this bundle' : 'Receipts and invoices in this bundle'}
        >
          {[...bundle.receipts, ...bundle.creditMemos, ...bundle.invoices].map((d) => (
            <DocumentRow
              key={d.id}
              document={d}
              canFile={canFile}
              inBundle
              canEdit={canEdit}
              onSaved={onSaved}
              actions={
                canFile && d.type === 'receipt' ? (
                  <button type="button" className="button button--light" onClick={() => setReplacing(d)}>
                    Replace receipt<span className="sr-only"> {d.originalName}</span>
                  </button>
                ) : undefined
              }
            />
          ))}
        </ul>
      )}
      {adding && <AddReceiptDialog bundle={bundle} onLeftSaved={() => setLeft(true)} onClose={() => setAdding(false)} />}
      {replacing && <ReplaceReceiptDialog bundle={bundle} receipt={replacing} onClose={() => setReplacing(null)} />}
      {asking && (
        <ConfirmDialog
          title="Unfile bundle"
          // Spec 5.6: invoices and credit memos return to Open Bills, receipts go to Receipts waiting.
          message={`Unfile this bundle? Its invoices${credits > 0 ? ' and credit memos' : ''} go back to Open Bills and its ${
            bundle.receipts.length === 1 ? 'receipt goes' : 'receipts go'
          } to Receipts waiting.`}
          confirmLabel="Unfile bundle"
          onConfirm={async () => {
            await api.post(`/api/bundles/${bundle.id}/unfile`);
            await refresh();
          }}
          onClose={() => setAsking(false)}
        />
      )}
    </li>
  );
}
