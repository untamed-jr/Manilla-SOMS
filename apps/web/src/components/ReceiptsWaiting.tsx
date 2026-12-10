import { fileHref } from '../config.ts';
import { fileLinkNote, fileLinkTarget } from '../standalone.ts';
import { useId, useState } from 'react';
import type { DocumentDto } from '@manila/shared';
import { api } from '../api.ts';
import { useRefreshCabinet } from '../folders.ts';
import { formatDate } from '../format.ts';
import { Amount } from './Amount.tsx';
import { SplitFrom } from './SplitFrom.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { EditDetailsButton } from './EditDetailsDialog.tsx';

type Props = {
  receipts: DocumentDto[];
  /** Opens the attach window for this receipt. */
  onAttach: (receipt: DocumentDto) => void;
  /** Told in plain words what an edit did (Edit details). */
  onSaved: (message: string) => void;
};

const nameOf = (r: DocumentDto) => `receipt from ${r.vendorName ?? 'this vendor'}${r.docDate ? ` paid on ${formatDate(r.docDate)}` : ''}`;

/** The section at the top of Open Bills for receipts that were saved but not attached (spec 4.1). Shown to admins and filers only. */
export function ReceiptsWaiting({ receipts, onAttach, onSaved }: Props) {
  const refresh = useRefreshCabinet();
  const heading = useId();
  const [trashing, setTrashing] = useState<DocumentDto | null>(null);
  return (
    <section className="waiting" aria-labelledby={heading}>
      <h2 id={heading}>Receipts waiting to be attached</h2>
      <ul className="bills">
        {receipts.map((r) => (
          <li key={r.id} className="bill bill--plain">
            <div className="bill__main">
              <span className="bill__number">{r.vendorName}</span>
              <dl className="facts">
                {r.docDate && (
                  <div className="facts__item">
                    <dt>Payment date</dt>
                    <dd>{formatDate(r.docDate)}</dd>
                  </div>
                )}
                {r.totalCents !== null && (
                  <div className="facts__item">
                    <dt>Amount</dt>
                    <dd className="mono">
                      <Amount cents={r.totalCents} />
                    </dd>
                  </div>
                )}
              </dl>
            </div>
            <SplitFrom document={r} canOpen />
            <div className="bill__actions">
              <a href={fileHref(`/api/documents/${r.id}/file`)} target={fileLinkTarget()} rel="noopener noreferrer" className="bill__link">
                Open original
                <span className="sr-only">
                  {' '}
                  of {nameOf(r)} {fileLinkNote()}
                </span>
              </a>
              <button type="button" className="button" onClick={() => onAttach(r)}>
                Attach to bills<span className="sr-only"> {nameOf(r)}</span>
              </button>
              <EditDetailsButton document={r} name={nameOf(r)} onSaved={onSaved} />
              <button type="button" className="button button--light" onClick={() => setTrashing(r)}>
                Move to Trash<span className="sr-only"> {nameOf(r)}</span>
              </button>
            </div>
          </li>
        ))}
      </ul>
      {trashing && (
        <ConfirmDialog
          title="Move to Trash"
          message={`Move the ${nameOf(trashing)} to the Trash? You can restore it from the Trash.`}
          confirmLabel="Move to Trash"
          onConfirm={async () => {
            await api.del(`/api/documents/${trashing.id}`);
            await refresh();
          }}
          onClose={() => setTrashing(null)}
        />
      )}
    </section>
  );
}
