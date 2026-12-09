import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import type { DocumentDto } from '@manila/shared';
import { api } from '../api.ts';
import { useSession } from '../auth.tsx';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { useConfirmFlow, type ConfirmFlags } from '../components/ConfirmFlow.tsx';
import { HoldNotice } from '../components/HoldNotice.tsx';
import { displayName, TYPE_NAMES } from '../documentNames.ts';
import { useRefreshCabinet } from '../folders.ts';
import { formatCentsOrNote, formatDate, formatMoment } from '../format.ts';
import { usePageTitle } from '../usePageTitle.ts';

type TrashItem = DocumentDto & { trashedAt: string | null; trashedBy: string | null; trashedByName: string | null };
type TrashAnswer = { items: TrashItem[]; promptToClear: boolean };

const countText = (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`;

function movedText(item: TrashItem): string {
  const day = item.trashedAt ? ` on ${formatMoment(item.trashedAt)}` : '';
  return item.trashedByName ? `Moved to the Trash by ${item.trashedByName}${day}` : `Moved to the Trash${day}`;
}

/** What was put in the Trash. Admins and filers can restore; only admins can delete for good. The server decides every one of these. */
export function Trash() {
  usePageTitle('Trash');
  const { user } = useSession();
  const isAdmin = user?.role === 'admin';
  const client = useQueryClient();
  const refreshCabinet = useRefreshCabinet();
  const headings = useId();
  const [dialog, setDialog] = useState<{ kind: 'one'; item: TrashItem } | { kind: 'all'; count: number } | null>(null);
  const [notNow, setNotNow] = useState(false);
  const refreshTrash = () => client.invalidateQueries({ queryKey: ['trash'] });

  const trash = useQuery({ queryKey: ['trash'], queryFn: () => api.get<TrashAnswer>('/api/trash') });
  // A restore can need the same answers as filing: a folder to make or use, or an archived one to bring back.
  const restore = useConfirmFlow((flags: ConfirmFlags, id: string) => api.post(`/api/trash/${id}/restore`, flags), refreshCabinet);
  const answered = useMutation({
    mutationFn: () => api.post('/api/trash/prompt-answered'),
    onSuccess: () => setNotNow(true),
  });

  const items = trash.data?.items ?? [];
  const showPrompt = isAdmin && trash.data?.promptToClear === true && !notNow && items.length > 0;

  return (
    <>
      <div className="page-head">
        <h1>Trash</h1>
        {isAdmin && items.length > 0 && (
          <button type="button" className="button page-head__action" onClick={() => setDialog({ kind: 'all', count: items.length })}>
            Empty Trash
          </button>
        )}
      </div>
      <p className="muted">Documents moved here can be restored to where they came from.</p>

      {showPrompt && (
        <section className="message message--note" role="region" aria-label="Trash reminder">
          <p>The Trash has {countText(items.length)}. Clear it now?</p>
          <div className="doc__actions">
            <button type="button" className="button" onClick={() => setDialog({ kind: 'all', count: items.length })}>
              Clear it now
            </button>
            <button
              type="button"
              className="button button--light"
              disabled={answered.isPending}
              onClick={() => !answered.isPending && answered.mutate()}
            >
              Not now
            </button>
          </div>
          {answered.error && (
            <p role="alert" className="message message--error">
              {answered.error.message}
            </p>
          )}
        </section>
      )}

      {restore.dialog}
      {restore.error && (
        <p role="alert" className="message message--error">
          {restore.error.message}
        </p>
      )}
      {trash.isError && (
        <p role="alert" className="message message--error">
          {trash.error.message}
        </p>
      )}
      {trash.isPending && <p role="status">Loading the Trash…</p>}
      {trash.data && items.length === 0 && <p className="card">The Trash is empty.</p>}

      {items.length > 0 && (
        <ul className="items" aria-label="Items in the Trash">
          {items.map((item) => (
            <li key={item.id} className="doc" aria-labelledby={`${headings}-${item.id}`}>
              <div className="doc__head">
                <span id={`${headings}-${item.id}`} className="doc__name">
                  {displayName(item)}
                </span>
              </div>
              <dl className="facts">
                <div className="facts__item">
                  <dt>Type</dt>
                  <dd>{TYPE_NAMES[item.type]}</dd>
                </div>
                {item.vendorName && (
                  <div className="facts__item">
                    <dt>Vendor</dt>
                    <dd>{item.vendorName}</dd>
                  </div>
                )}
                {item.invoiceNumber && (
                  <div className="facts__item">
                    <dt>{item.type === 'credit_memo' ? 'Credit memo number' : 'Invoice number'}</dt>
                    <dd className="mono">{item.invoiceNumber}</dd>
                  </div>
                )}
                {item.docDate && (
                  <div className="facts__item">
                    <dt>Date</dt>
                    <dd>{formatDate(item.docDate)}</dd>
                  </div>
                )}
                {item.totalCents !== null && (
                  <div className="facts__item">
                    <dt>Amount</dt>
                    <dd className="mono">{formatCentsOrNote(item.totalCents)}</dd>
                  </div>
                )}
              </dl>
              {item.hold && <HoldNotice hold={item.hold} />}
              <p className="muted">{movedText(item)}</p>
              <div className="doc__actions">
                <button
                  type="button"
                  className="button button--light"
                  disabled={restore.busy}
                  aria-label={`Restore ${displayName(item)}`}
                  onClick={() => !restore.busy && restore.start(item.id)}
                >
                  Restore
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    className="button button--light"
                    aria-label={`Delete permanently ${displayName(item)}`}
                    onClick={() => setDialog({ kind: 'one', item })}
                  >
                    Delete permanently
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {dialog?.kind === 'one' && (
        <ConfirmDialog
          title="Delete permanently"
          message={`Permanently delete "${displayName(dialog.item)}" from the Trash? This cannot be undone.`}
          confirmLabel="Delete permanently"
          onConfirm={async () => {
            await api.del(`/api/trash/${dialog.item.id}`);
            await refreshTrash();
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'all' && (
        <ConfirmDialog
          title="Empty Trash"
          message={`Permanently delete all ${countText(dialog.count)} in the Trash? This cannot be undone.`}
          confirmLabel="Empty Trash"
          onConfirm={async () => {
            await api.del('/api/trash');
            await refreshTrash();
          }}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
}
