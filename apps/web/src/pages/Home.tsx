import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { plural, type YearSummary } from '@manila/shared';
import { api, ApiError } from '../api.ts';
import { usePageTitle } from '../usePageTitle.ts';
import { useOpenBillsCount } from '../openBills.ts';

/** The newest this many years show as full drawers; the rest wait behind a button. */
const FULL_DRAWERS = 2;

function Drawer({ year }: { year: YearSummary }) {
  const folders = `${year.folderCount} ${year.folderCount === 1 ? 'folder' : 'folders'}`;
  return (
    <Link to={`/years/${year.year}`} className="drawer">
      <span className="drawer__year">{year.year}</span>
      <span className="drawer__count">{folders}</span>
      {year.status === 'closed' && <span className="tag">Closed</span>}
    </Link>
  );
}

function Cabinet({ years }: { years: YearSummary[] }) {
  const [showOlder, setShowOlder] = useState(false);
  const newest = years.slice(0, FULL_DRAWERS);
  const older = years.slice(FULL_DRAWERS);
  return (
    <section className="cabinet" aria-label="Filing cabinet">
      {newest.map((y) => <Drawer key={y.year} year={y} />)}
      {older.length > 0 && (
        <>
          <button
            type="button"
            className="button button--light"
            aria-expanded={showOlder}
            onClick={() => setShowOlder((v) => !v)}
          >
            {showOlder ? 'Hide older years' : `View older years (${older.length})`}
          </button>
          {showOlder && older.map((y) => <Drawer key={y.year} year={y} />)}
        </>
      )}
    </section>
  );
}

/** The Open Bills folder on the left of the cabinet (above it on a phone). The server decides who may see the count; a refusal just hides it. */
function OpenBillsFolder() {
  const { data, error, isPending } = useOpenBillsCount();
  // On a phone the folder sticks to the top; the stylesheet keeps keyboard focus clear of it, so it is told the real height.
  const [folder, setFolder] = useState<HTMLAnchorElement | null>(null);
  useEffect(() => {
    if (!folder || typeof ResizeObserver === 'undefined') return;
    const root = document.documentElement;
    const watch = new ResizeObserver(() => root.style.setProperty('--sticky-folder-height', `${folder.getBoundingClientRect().height}px`));
    watch.observe(folder);
    return () => {
      watch.disconnect();
      root.style.removeProperty('--sticky-folder-height');
    };
  }, [folder]);
  if (error instanceof ApiError && error.status === 403) return null;
  const count = isPending ? 'Counting open bills…' : error ? 'Count not available' : `${data.openBills} open`;
  const waiting = data?.receiptsWaiting ?? 0;
  return (
    <Link to="/open-bills" className="open-bills-folder" ref={setFolder}>
      <span className="open-bills-folder__tab">Open Bills</span>
      <span className="open-bills-folder__count">{count}</span>
      {waiting > 0 && <span className="open-bills-folder__waiting">{plural(waiting, 'receipt')} waiting</span>}
    </Link>
  );
}

export function Home() {
  usePageTitle('Home');
  const years = useQuery({ queryKey: ['years'], queryFn: () => api.get<YearSummary[]>('/api/years') });
  const { refetch } = years;

  return (
    <>
      <h1>Your filing cabinet</h1>
      <div className="home">
        <OpenBillsFolder />
        <div className="home__cabinet">
          {years.isPending && <p role="status">Loading the cabinet…</p>}
          {years.isError && (
            <div role="alert" className="message message--error">
              <p>{years.error.message}</p>
              <button type="button" className="button" onClick={() => void refetch()}>Try again</button>
            </div>
          )}
          {years.data && years.data.length === 0 && (
            <p className="card">No drawers yet. The first drawer appears when you file something.</p>
          )}
          {years.data && years.data.length > 0 && <Cabinet years={years.data} />}
        </div>
      </div>
    </>
  );
}
