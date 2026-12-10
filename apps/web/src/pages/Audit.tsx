import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { api } from '../api.ts';
import { actionLabel } from '../auditActions.ts';
import { formatCentsOrNote, formatMoment } from '../format.ts';
import { usePageTitle } from '../usePageTitle.ts';

type Entry = {
  id: string;
  at: string;
  userName: string;
  action: string;
  summary: string;
  before: unknown;
  after: unknown;
  vendorName: string | null;
};
type Filters = { users: { id: string; name: string }[]; vendors: { id: string; name: string }[]; actions: string[] };
type Chosen = { userId: string; action: string; vendorId: string; from: string; to: string };

const NONE: Chosen = { userId: '', action: '', vendorId: '', from: '', to: '' };
const LIMIT = 200;

function queryText(c: Chosen): string {
  const q = new URLSearchParams();
  for (const key of ['userId', 'action', 'vendorId', 'from', 'to'] as const) if (c[key]) q.set(key, c[key]);
  const text = q.toString();
  return text ? `?${text}` : '';
}

/** "invoiceIds" becomes "Invoice ids"; a key that ends in "Cents" is shown without it, as dollars. */
function labelOf(key: string): string {
  const base = key.endsWith('Cents') && key.length > 5 ? key.slice(0, -5) : key;
  const words = base
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function scalar(key: string, v: unknown): string {
  if (v === null || v === undefined) return 'none';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number' && key.endsWith('Cents')) return formatCentsOrNote(v);
  return String(v);
}

function Values({ value }: { value: Record<string, unknown> }): ReactNode {
  return (
    <dl className="facts facts--stack">
      {Object.entries(value).map(([key, v]) => (
        <div key={key} className="facts__item">
          <dt>{labelOf(key)}</dt>
          <dd className="overflow">
            {Array.isArray(v) && v.every((x) => x === null || typeof x !== 'object') ? (
              v.length === 0 ? (
                'none'
              ) : (
                v.map((x) => scalar(key, x)).join(', ')
              )
            ) : v !== null && typeof v === 'object' ? (
              <Values value={Array.isArray(v) ? Object.fromEntries(v.map((x, i) => [String(i + 1), x])) : (v as Record<string, unknown>)} />
            ) : (
              scalar(key, v)
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Side({ title, value }: { title: string; value: unknown }) {
  return (
    <div className="audit__side">
      <h3>{title}</h3>
      {value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length > 0 ? (
        <Values value={value as Record<string, unknown>} />
      ) : (
        <p className="muted">Nothing recorded</p>
      )}
    </div>
  );
}

/** The record of everything done in Manila. Entries can be looked at and filtered, never changed. */
export function Audit() {
  usePageTitle('Audit trail');
  const [chosen, setChosen] = useState<Chosen>(NONE);
  const set = (key: keyof Chosen) => (value: string) => setChosen((c) => ({ ...c, [key]: value }));

  const filters = useQuery({ queryKey: ['audit', 'filters'], queryFn: () => api.get<Filters>('/api/audit/filters') });
  const list = useQuery({
    queryKey: ['audit', 'list', chosen],
    queryFn: async () => (await api.get<{ entries: Entry[] }>(`/api/audit${queryText(chosen)}`)).entries,
  });
  const entries = list.data ?? [];

  return (
    <>
      <h1>Audit trail</h1>
      <p className="muted">Everything done in Manila, newest first. Entries cannot be changed or removed.</p>

      <form className="audit__filters" onSubmit={(e) => e.preventDefault()} aria-label="Filter the audit trail">
        <label className="field">
          <span>Who</span>
          <select value={chosen.userId} onChange={(e) => set('userId')(e.target.value)}>
            <option value="">Any</option>
            {filters.data?.users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>What happened</span>
          <select value={chosen.action} onChange={(e) => set('action')(e.target.value)}>
            <option value="">Any</option>
            {filters.data?.actions.map((a) => (
              <option key={a} value={a}>
                {actionLabel(a)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Vendor</span>
          <select value={chosen.vendorId} onChange={(e) => set('vendorId')(e.target.value)}>
            <option value="">Any</option>
            {filters.data?.vendors.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>From</span>
          <input type="date" value={chosen.from} onChange={(e) => set('from')(e.target.value)} />
        </label>
        <label className="field">
          <span>To</span>
          <input type="date" value={chosen.to} onChange={(e) => set('to')(e.target.value)} />
        </label>
      </form>
      {filters.isError && (
        <p role="alert" className="message message--error">
          {filters.error.message}
        </p>
      )}
      {list.isError && (
        <p role="alert" className="message message--error">
          {list.error.message}
        </p>
      )}
      {list.isPending && <p role="status">Loading the audit trail…</p>}
      {list.data && entries.length === 0 && <p className="card">Nothing matches. Try different filters.</p>}
      {entries.length >= LIMIT && (
        <p className="muted" role="status">
          Showing the newest {LIMIT} entries. Use the filters to narrow the list.
        </p>
      )}

      {entries.length > 0 && (
        <table className="audit" aria-label="Audit trail">
          <thead>
            <tr>
              <th scope="col">When</th>
              <th scope="col">Who</th>
              <th scope="col">What happened</th>
              <th scope="col">Summary</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((e) => (
              <tr key={e.id}>
                <td data-label="When">{formatMoment(e.at, true)}</td>
                <td data-label="Who">{e.userName}</td>
                <td data-label="What happened">{actionLabel(e.action)}</td>
                <td data-label="Summary">
                  <p className="audit__summary">{e.summary}</p>
                  {e.vendorName && <p className="muted audit__vendor">Vendor: {e.vendorName}</p>}
                  <details>
                    <summary>Details</summary>
                    <div className="audit__sides">
                      <Side title="Before" value={e.before} />
                      <Side title="After" value={e.after} />
                    </div>
                  </details>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
