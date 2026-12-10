import { fileHref } from '../config.ts';
import { fileLinkNote, fileLinkTarget } from '../standalone.ts';
import { useState, type MouseEvent } from 'react';
import type { DocumentDto } from '@manila/shared';
import { api, ApiError } from '../api.ts';
import { useRefreshCabinet } from '../folders.ts';
import { billName } from '../documentNames.ts';
import { formatDate } from '../format.ts';
import { Amount } from './Amount.tsx';
import { SplitFrom } from './SplitFrom.tsx';
import { useConfirmFlow, type ConfirmFlags } from './ConfirmFlow.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { EditDetailsButton } from './EditDetailsDialog.tsx';
import { HowSettledDialog, SetHoldDialog } from './HoldDialogs.tsx';
import { HoldNotice } from './HoldNotice.tsx';

type Props = {
  bill: DocumentDto;
  /** Admins and filers. Decides whether the tick box and Move to Trash show; the server still decides what is allowed. */
  canFile: boolean;
  ticked: boolean;
  onTick: (ticked: boolean) => void;
  /** Told in plain words where the bill was filed. The row is gone from the list by then, so the page shows it. */
  onFiled: (message: string) => void;
  /** Told in plain words what an edit did (Edit details). */
  onSaved: (message: string) => void;
};

/** One open bill or credit memo: its details, a tick box for bundling, the original, and (for a filer) Move to Trash. */
export function BillRow({ bill, canFile, ticked, onTick, onFiled, onSaved }: Props) {
  const refresh = useRefreshCabinet();
  const [asking, setAsking] = useState<'trash' | 'direct' | 'hold' | 'clear' | null>(null);
  // One click files the bill straight into its folder; the server asks every question that applies, in its own order.
  const direct = useConfirmFlow(
    async (flags: ConfirmFlags, answer: { howSettled?: string }) => {
      try {
        return await api.post<{ document: DocumentDto; folder: { title: string; year: number } }>(
          `/api/documents/${bill.id}/file-directly`,
          { ...flags, ...answer },
        );
      } catch (e) {
        // Someone may have just put a hold on it: read the list again so the row shows it.
        if (e instanceof ApiError && e.code === 'BILL_ON_HOLD') await refresh().catch(() => undefined);
        throw e;
      }
    },
    (filed) => {
      onFiled(`Filed in the ${filed.folder.title} folder for ${filed.folder.year}, marked No payment.`);
      void refresh();
    },
  );
  const number = bill.invoiceNumber ?? '';
  const name = billName(bill);
  const credit = bill.type === 'credit_memo';
  const hold = bill.hold;
  const holdId = `hold-${bill.id}`;
  // A tap anywhere on the details ticks the bill, as a bigger target on a phone. The row's own link and buttons keep their
  // own jobs, and selecting text to copy it does not tick. The tick box stays the way a keyboard and a screen reader tick it.
  const tapDetails = (e: MouseEvent) => {
    if (hold) return;
    if ((e.target as HTMLElement).closest('a, button, input, label, select, textarea')) return;
    if (window.getSelection()?.toString()) return;
    onTick(!ticked);
  };
  return (
    <li className={canFile ? 'bill' : 'bill bill--plain'}>
      {canFile && (
        <label className="bill__tick">
          <input
            type="checkbox"
            aria-label={`Select ${name}`}
            aria-describedby={hold ? holdId : undefined}
            disabled={hold !== null}
            checked={ticked && !hold}
            onChange={(e) => onTick(e.target.checked)}
          />
        </label>
      )}
      {/* A click handler for convenience only: the tick box beside it does the same for keyboards and screen readers. */}
      <div className={canFile ? 'bill__main bill__main--tick' : 'bill__main'} onClick={canFile ? tapDetails : undefined}>
        {credit ? <span className="tag">Credit memo</span> : <span className="bill__number mono">{number}</span>}
        <dl className="facts">
          {credit && bill.invoiceNumber && (
            <div className="facts__item">
              <dt>Credit memo number</dt>
              <dd className="mono">{bill.invoiceNumber}</dd>
            </div>
          )}
          {bill.docDate && (
            <div className="facts__item">
              <dt>{credit ? 'Credit memo date' : 'Invoice date'}</dt>
              <dd>{formatDate(bill.docDate)}</dd>
            </div>
          )}
          {bill.poNumber && (
            <div className="facts__item">
              <dt>PO number</dt>
              <dd className="mono">{bill.poNumber}</dd>
            </div>
          )}
          {bill.totalCents !== null && (
            <div className="facts__item">
              <dt>Total</dt>
              <dd className="mono">
                <Amount cents={bill.totalCents} />
              </dd>
            </div>
          )}
        </dl>
        <SplitFrom document={bill} canOpen={canFile} />
        {hold && <HoldNotice hold={hold} id={holdId} canFile={canFile} />}
      </div>
      <div className="bill__actions">
        <a href={fileHref(`/api/documents/${bill.id}/file`)} target={fileLinkTarget()} rel="noopener noreferrer" className="bill__link">
          Open original
          <span className="sr-only">
            {' '}
            of {name} {fileLinkNote()}
          </span>
        </a>
        {canFile && (
          <>
            <button
              type="button"
              className="button button--light"
              disabled={direct.busy}
              // A $0.00 bill has nothing to pay, so one plain question is enough; any other amount goes to the server, which asks.
              // A held bill first asks how the hold was settled; the hold ends when it is filed.
              onClick={() => (hold ? setAsking('direct') : bill.totalCents === 0 ? setAsking('direct') : direct.start({}))}
            >
              File directly<span className="sr-only"> {name}</span>
            </button>
            <EditDetailsButton document={bill} name={name} onSaved={onSaved} />
            {hold ? (
              <button type="button" className="button button--light" onClick={() => setAsking('clear')}>
                Clear hold<span className="sr-only"> on {name}</span>
              </button>
            ) : (
              <button type="button" className="button button--light" onClick={() => setAsking('hold')}>
                DO NOT PAY<span className="sr-only"> {name}</span>
              </button>
            )}
            <button type="button" className="button button--light" onClick={() => setAsking('trash')}>
              Move to Trash<span className="sr-only"> {name}</span>
            </button>
          </>
        )}
      </div>
      {direct.error && (
        <p role="alert" className="message message--error">
          {direct.error.message}
        </p>
      )}
      {direct.dialog}
      {asking === 'direct' && hold && (
        <HowSettledDialog
          title="File directly?"
          intro={`${name} is on hold (DO NOT PAY). Filing it directly, with no payment, ends the DO NOT PAY hold.`}
          label="How was the hold settled?"
          confirmLabel="File directly"
          onSubmit={async (howSettled) => direct.start({ howSettled })}
          onClose={() => setAsking(null)}
        />
      )}
      {asking === 'hold' && <SetHoldDialog document={bill} name={name} onSaved={onSaved} onClose={() => setAsking(null)} />}
      {asking === 'clear' && (
        <HowSettledDialog
          title="Clear hold"
          intro={`Clear the DO NOT PAY hold on ${name}? It becomes a normal open bill again.`}
          label="How was it settled?"
          confirmLabel="Clear hold"
          onSubmit={async (howSettled) => {
            await api.post(`/api/documents/${bill.id}/clear-hold`, { howSettled });
            await refresh();
            onSaved(`The DO NOT PAY hold on ${name} is cleared.`);
          }}
          onClose={() => setAsking(null)}
        />
      )}
      {asking === 'direct' && !hold && (
        <ConfirmDialog
          title="File directly?"
          message={`File ${name} directly, with no payment?`}
          confirmLabel="File directly"
          onConfirm={async () => direct.start({})}
          onClose={() => setAsking(null)}
        />
      )}
      {asking === 'trash' && (
        <ConfirmDialog
          title="Move to Trash"
          message={`Move ${name} to the Trash? You can restore it from the Trash.`}
          confirmLabel="Move to Trash"
          onConfirm={async () => {
            await api.del(`/api/documents/${bill.id}`);
            await refresh();
          }}
          onClose={() => setAsking(null)}
        />
      )}
    </li>
  );
}
