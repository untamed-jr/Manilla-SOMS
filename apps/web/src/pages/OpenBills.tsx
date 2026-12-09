import { useEffect, useId, useMemo, useState } from 'react';
import { plural, type BundleDto, type DocumentDto } from '@manila/shared';
import { useSession } from '../auth.tsx';
import { AddDocumentDialog } from '../components/AddDocumentDialog.tsx';
import { AttachWaitingReceiptDialog } from '../components/AttachWaitingReceiptDialog.tsx';
import { AttachReceiptDialog } from '../components/AttachReceiptDialog.tsx';
import { useStripScroll } from '../components/strip.ts';
import { BillRow } from '../components/BillRow.tsx';
import { ReceiptsWaiting } from '../components/ReceiptsWaiting.tsx';
import { useOpenBills, useReceiptsWaiting } from '../openBills.ts';
import { useDebouncedValue } from '../useDebouncedValue.ts';
import { usePageTitle } from '../usePageTitle.ts';

/** How long typing must pause before the server is asked. */
const TYPING_PAUSE_MS = 150;

/** Which dialog is open. Attach keeps the vendor it was opened for, because the ticked bills change under it once they are filed. */
type Dialog = { kind: 'add' } | { kind: 'attach'; vendorName: string } | { kind: 'attachWaiting'; receipt: DocumentDto } | null;

/** Every invoice and credit memo waiting in Open Bills: search, vendor buttons, tick boxes, and bundling with a receipt. The server decides; this shows its answers. */
export function OpenBills() {
  usePageTitle('Open Bills');
  const { user } = useSession();
  const canFile = user?.role === 'admin' || user?.role === 'filer';
  const headings = useId();

  const [text, setText] = useState('');
  const q = useDebouncedValue(text.trim(), TYPING_PAUSE_MS);
  const [vendorId, setVendorId] = useState<string | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [dialog, setDialog] = useState<Dialog>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // The bar of ticked bills is fixed to the bottom on a phone, so the page keeps room under the last row for it.
  const [barElement, setBarElement] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!barElement || typeof ResizeObserver === 'undefined') return;
    const root = document.documentElement;
    const watch = new ResizeObserver(() => root.style.setProperty('--attach-bar-room', `${barElement.getBoundingClientRect().height}px`));
    watch.observe(barElement);
    return () => {
      watch.disconnect();
      root.style.removeProperty('--attach-bar-room');
    };
  }, [barElement]);
  const vendorRow = useStripScroll<HTMLDivElement>(vendorId);

  const list = useOpenBills({ q, vendorId });
  // Only admins and filers ask: the server refuses a viewer, and a viewer is never told about waiting receipts.
  const waiting = useReceiptsWaiting(canFile).data?.receipts ?? [];
  const data = list.data;
  const refreshing = list.isPlaceholderData;
  const bills = useMemo(() => (data ? data.groups.flatMap((g) => g.bills) : []), [data]);

  // A vendor with no bills left (all filed, say) cannot stay chosen.
  useEffect(() => {
    if (vendorId && data && !refreshing && !data.vendors.some((v) => v.vendorId === vendorId)) setVendorId(null);
  }, [vendorId, data, refreshing]);

  // Only bills on screen stay ticked, so what is attached is what the person can see.
  useEffect(() => {
    if (!data || refreshing) return;
    const visible = new Set(bills.map((b) => b.id));
    setTicked((now) => (Array.from(now).every((id) => visible.has(id)) ? now : new Set(Array.from(now).filter((id) => visible.has(id)))));
  }, [bills, data, refreshing]);

  // A bill on hold (DO NOT PAY) is never picked, even if it was ticked a moment before the hold was made.
  const picked = bills.filter((b) => ticked.has(b.id) && !b.hold);
  const pickedVendors = new Set(picked.map((b) => b.vendorId));
  // Credit memos are attached together with invoices: a bundle needs at least one invoice (spec 5.2).
  const pickedInvoices = picked.filter((b) => b.type === 'invoice');
  const pickedCredits = picked.filter((b) => b.type === 'credit_memo');
  const canAttach = pickedInvoices.length > 0 && pickedVendors.size === 1;
  const attachHint =
    picked.length === 0
      ? 'Tick the bills a receipt paid, then choose Attach receipt.'
      : pickedVendors.size > 1
        ? 'Tick bills from one vendor to attach a receipt.'
        : pickedInvoices.length === 0
          ? 'Tick at least one invoice. Credit memos are attached together with invoices.'
          : `${picked.length} ${picked.length === 1 ? 'bill' : 'bills'} ticked`;

  const toggle = (id: string, on: boolean) =>
    setTicked((now) => {
      const next = new Set(now);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const open = (which: Dialog) => {
    setNotice(null);
    setDialog(which);
  };
  const openAttach = () => open({ kind: 'attach', vendorName: picked[0]?.vendorName ?? '' });
  // A dialog closes only itself: an answer that arrives late must not close a different dialog opened since.
  const closeIf = (mine: Dialog) => setDialog((now) => (now === mine ? null : now));
  const filed = (bundle: BundleDto, mine: Dialog) => {
    closeIf(mine);
    // Attach receipt used the page's ticks, so they are done with. Attach to bills used its own, so the page's stay.
    if (mine?.kind === 'attach') setTicked(new Set());
    setNotice(`Filed in the ${bundle.vendorName} folder for ${bundle.year}.`);
  };

  if (list.isError && !data) {
    return (
      <>
        <h1>Open Bills</h1>
        <div role="alert" className="message message--error">
          <p>{list.error.message}</p>
          <button type="button" className="button" onClick={() => void list.refetch()}>
            Try again
          </button>
        </div>
      </>
    );
  }
  return (
    <>
      <div className="page-head">
        <h1>Open Bills</h1>
        {canFile && (
          <>
            <button type="button" className="button page-head__action" onClick={() => open({ kind: 'add' })}>
              Add document
            </button>
            {/* Below 720 px this is the bar fixed to the bottom of the screen while bills are ticked; above, it sits in the page head. */}
            <div ref={setBarElement} className="attach-bar" data-ticked={picked.length > 0}>
              <p id={`${headings}-hint`} className="muted attach-bar__text" role="status">
                {attachHint}
              </p>
              <button type="button" className="button" disabled={!canAttach} aria-describedby={`${headings}-hint`} onClick={openAttach}>
                Attach receipt
              </button>
            </div>
          </>
        )}
      </div>
      {notice && (
        <p role="status" className="message message--ok">
          {notice}
        </p>
      )}
      {list.isError && (
        <p role="alert" className="message message--error">
          {list.error.message}
        </p>
      )}
      {canFile && waiting.length > 0 && (
        <>
          <p className="message message--note" role="status">
            {waiting.length === 1
              ? 'There is 1 receipt waiting to be attached.'
              : `There are ${plural(waiting.length, 'receipt')} waiting to be attached.`}
          </p>
          <ReceiptsWaiting receipts={waiting} onAttach={(receipt) => open({ kind: 'attachWaiting', receipt })} onSaved={setNotice} />
        </>
      )}

      <label className="field">
        <span>Find an open bill</span>
        <input
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          autoComplete="off"
          enterKeyHint="search"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
        />
      </label>

      {!data && <p role="status">Loading open bills…</p>}
      {data && (
        <>
          <div ref={vendorRow} role="group" aria-label="Vendors" className="vendor-buttons strip">
            <button type="button" className="vendor-button" aria-pressed={vendorId === null} onClick={() => setVendorId(null)}>
              All vendors
            </button>
            {data.vendors.map((v) => (
              <button
                key={v.vendorId}
                type="button"
                className="vendor-button"
                aria-pressed={vendorId === v.vendorId}
                onClick={() => setVendorId(v.vendorId)}
              >
                {v.vendorName} <span className="vendor-button__count">{v.count}</span>
              </button>
            ))}
          </div>

          {data.total > 0 && !refreshing && (
            <p className="muted" role="status">
              Showing {data.shown} of {data.total} open bills
            </p>
          )}
          {refreshing && <p role="status">Loading open bills…</p>}
          {data.total === 0 && <p className="card">There are no open bills.{canFile && ' Use Add document to add one.'}</p>}
          {data.total > 0 && data.shown === 0 && !refreshing && (
            <p className="card">No open bills match. Try fewer letters, or choose All vendors.</p>
          )}

          {data.groups.map((g) => (
            <section key={g.vendorId} className="bill-group" aria-labelledby={`${headings}-${g.vendorId}`}>
              <h2 id={`${headings}-${g.vendorId}`}>{g.vendorName}</h2>
              <ul className="bills">
                {g.bills.map((b) => (
                  <BillRow
                    key={b.id}
                    bill={b}
                    canFile={canFile}
                    ticked={ticked.has(b.id)}
                    onTick={(on) => toggle(b.id, on)}
                    onFiled={setNotice}
                    onSaved={setNotice}
                  />
                ))}
              </ul>
            </section>
          ))}
        </>
      )}

      {dialog?.kind === 'add' && <AddDocumentDialog onClose={() => closeIf(dialog)} onAdded={setNotice} />}
      {dialog?.kind === 'attachWaiting' && (
        <AttachWaitingReceiptDialog
          receipt={dialog.receipt}
          waiting={waiting}
          onClose={() => closeIf(dialog)}
          onFiled={(bundle) => filed(bundle, dialog)}
        />
      )}
      {dialog?.kind === 'attach' && (
        <AttachReceiptDialog
          vendorName={dialog.vendorName}
          invoiceIds={pickedInvoices.map((b) => b.id)}
          creditMemoIds={pickedCredits.map((b) => b.id)}
          onClose={() => closeIf(dialog)}
          onLeftSaved={() => setNotice('The receipt was saved but is not attached to a bill yet.')}
          onFiled={(bundle) => filed(bundle, dialog)}
        />
      )}
    </>
  );
}
