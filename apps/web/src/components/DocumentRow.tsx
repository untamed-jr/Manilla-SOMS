import { fileHref } from '../config.ts';
import { fileLinkNote, fileLinkTarget } from '../standalone.ts';
import { useMutation } from '@tanstack/react-query';
import { useRef, useState, type ReactNode } from 'react';
import type { DocumentDto } from '@manila/shared';
import { api } from '../api.ts';
import { displayName, noPaymentText, TYPE_NAMES } from '../documentNames.ts';
import { formatDate } from '../format.ts';
import { Amount } from './Amount.tsx';
import { useRefreshCabinet } from '../folders.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { Dialog } from './Dialog.tsx';
import { EditDetailsButton } from './EditDetailsDialog.tsx';
import { SplitFrom } from './SplitFrom.tsx';

type Fact = { label: string; value: ReactNode; mono?: boolean };

function factsOf(d: DocumentDto): Fact[] {
  const facts: Fact[] = [{ label: 'Type', value: TYPE_NAMES[d.type] }];
  if (d.vendorName) facts.push({ label: 'Vendor', value: d.vendorName });
  const credit = d.type === 'credit_memo';
  if (d.invoiceNumber) facts.push({ label: credit ? 'Credit memo number' : 'Invoice number', value: d.invoiceNumber, mono: true });
  if (d.docDate) facts.push({ label: credit ? 'Credit memo date' : 'Date', value: formatDate(d.docDate) });
  if (d.poNumber) facts.push({ label: 'PO number', value: d.poNumber, mono: true });
  if (d.totalCents !== null) facts.push({ label: 'Amount', value: <Amount cents={d.totalCents} />, mono: true });
  return facts;
}

type Props = {
  document: DocumentDto;
  /** Admins and filers. Decides which buttons show; the server still decides what is allowed. */
  canFile: boolean;
  /** A document inside a bundle belongs to the bundle, so it has no buttons of its own. */
  inBundle?: boolean;
  /** Extra buttons from the bundle that holds this document (Replace receipt). */
  actions?: ReactNode;
  /** Admins and filers, in a year that is open: shows Edit details. Bundle members have it too. */
  canEdit?: boolean;
  /** Told in plain words what an edit did, for the page to show. */
  onSaved?: (message: string) => void;
};

/** One document: its name opens the original (in a new tab, or the same window in the iPhone app), with its details, tags and (for a filer) its actions. */
export function DocumentRow({ document: d, canFile, inBundle = false, actions, canEdit = false, onSaved }: Props) {
  const refresh = useRefreshCabinet();
  const [asking, setAsking] = useState(false);
  // Removing the Permanent tag asks twice (spec 5.1a): nothing is sent until the second yes.
  const [removing, setRemoving] = useState<'first' | 'sure' | null>(null);
  const firstNo = useRef<HTMLButtonElement>(null);
  const permanent = useMutation({
    // Tagging asks nothing. The removal's flag is added only by the second question, never here.
    mutationFn: (body: { permanent: boolean; confirmRemovePermanent?: true }) => api.post(`/api/documents/${d.id}/permanent`, body),
    onSuccess: refresh,
  });
  // Closing a question forgets its refusal, so it does not reappear under the row.
  const closeRemoval = () => {
    setRemoving(null);
    permanent.reset();
  };
  const mayAct = canFile && !inBundle;
  const edit = canEdit && onSaved ? <EditDetailsButton document={d} name={displayName(d)} onSaved={onSaved} /> : null;
  return (
    <li className="doc">
      <div className="doc__head">
        <a href={fileHref(`/api/documents/${d.id}/file`)} target={fileLinkTarget()} rel="noopener noreferrer" className="doc__name">
          {displayName(d)}
          <span className="sr-only"> {fileLinkNote()}</span>
        </a>
        {d.permanent && <span className="tag">Permanent</span>}
        {d.noPayment && <span className="tag">{noPaymentText(d)}</span>}
      </div>
      <dl className="facts">
        {factsOf(d).map((f) => (
          <div key={f.label} className="facts__item">
            <dt>{f.label}</dt>
            <dd className={f.mono ? 'mono' : undefined}>{f.value}</dd>
          </div>
        ))}
      </dl>
      <SplitFrom document={d} canOpen={canFile} />
      {mayAct && (
        <div className="doc__actions">
          {d.type === 'misc' && (
            <label className="check">
              <input
                type="checkbox"
                checked={d.permanent}
                disabled={permanent.isPending}
                onChange={(e) => (e.target.checked ? permanent.mutate({ permanent: true }) : setRemoving('first'))}
              />
              <span>Permanent</span>
            </label>
          )}
          {edit}
          <button type="button" className="button button--light" onClick={() => setAsking(true)}>
            Move to Trash
          </button>
        </div>
      )}
      {(actions || (inBundle && edit)) && (
        <div className="doc__actions">
          {inBundle && edit}
          {actions}
        </div>
      )}
      {/* While the removal question is open it shows the refusal itself, so the row stays quiet. */}
      {permanent.error && removing === null && (
        <p role="alert" className="message message--error">
          {permanent.error.message}
        </p>
      )}
      {removing === 'first' && (
        <Dialog title="Remove the Permanent tag?" onClose={closeRemoval} initialFocus={firstNo}>
          <p>This document will stop appearing in later years.</p>
          <div className="dialog__actions">
            <button ref={firstNo} type="button" className="button button--light" onClick={() => setRemoving(null)}>
              Cancel
            </button>
            <button type="button" className="button" onClick={() => setRemoving('sure')}>
              Continue
            </button>
          </div>
        </Dialog>
      )}
      {removing === 'sure' && (
        <ConfirmDialog
          title="Are you sure?"
          message={`Remove the Permanent tag from "${displayName(d)}"?`}
          confirmLabel="Remove the tag"
          onConfirm={async () => {
            await permanent.mutateAsync({ permanent: false, confirmRemovePermanent: true });
          }}
          onClose={closeRemoval}
        />
      )}
      {asking && (
        <ConfirmDialog
          title="Move to Trash"
          message={`Move "${displayName(d)}" to the Trash? You can restore it from the Trash.`}
          confirmLabel="Move to Trash"
          onConfirm={async () => {
            await api.del(`/api/documents/${d.id}`);
            await refresh();
          }}
          onClose={() => setAsking(false)}
        />
      )}
    </li>
  );
}
