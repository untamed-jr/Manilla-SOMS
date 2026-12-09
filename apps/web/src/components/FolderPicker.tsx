import { useQueries } from '@tanstack/react-query';
import { naturalCompare, type FolderListItem } from '@manila/shared';
import { api } from '../api.ts';
import { folderKeys } from '../folders.ts';
import { Dialog } from './Dialog.tsx';

export type HandMadeCandidate = { id: string; title: string; archived: boolean };

type Props = {
  year: number;
  /** The hand-made folders the server says match the vendor's name, offered first. */
  candidates: HandMadeCandidate[];
  pending: boolean;
  error: Error | null;
  onChoose: (folderId: string) => void;
  onBack: () => void;
};

const params = (archived: boolean) => ({ archived, q: '', letter: null });

/** That year's folders that belong to no vendor, for "Use an existing folder". The server checks the choice again. */
export function FolderPicker({ year, candidates, pending, error, onChoose, onBack }: Props) {
  const lists = useQueries({
    queries: [false, true].map((archived) => ({
      queryKey: folderKeys.list(year, params(archived)),
      queryFn: () => api.get<FolderListItem[]>(`/api/years/${year}/folders?archived=${archived}`),
    })),
  });
  const loading = lists.some((l) => l.isPending);
  const failed = lists.find((l) => l.isError)?.error ?? null;
  const loaded = lists
    .map((l) => l.data)
    .filter((d): d is FolderListItem[] => d !== undefined)
    .flat();

  const first = new Set(candidates.map((c) => c.id));
  const matching = candidates;
  const others = loaded
    .filter((f) => f.vendorId === null && !first.has(f.id))
    .sort((a, b) => naturalCompare(a.title, b.title) || a.id.localeCompare(b.id));

  const label = (title: string, archived: boolean) => (archived ? `${title} (archived)` : title);
  const choice = (id: string, title: string, archived: boolean) => (
    <li key={id}>
      <button type="button" className="button button--light" aria-disabled={pending || undefined} onClick={() => !pending && onChoose(id)}>
        {label(title, archived)}
      </button>
    </li>
  );
  return (
    <Dialog title="Use an existing folder" onClose={onBack} locked={pending}>
      {loading && <p role="status">Loading the folders…</p>}
      {failed && (
        <p role="alert" className="message message--error">
          {failed.message}
        </p>
      )}
      {!loading && matching.length > 0 && (
        <>
          <h3 className="dialog__subtitle">Matches the vendor's name</h3>
          <ul className="choice-list">{matching.map((c) => choice(c.id, c.title, c.archived))}</ul>
        </>
      )}
      {!loading && others.length > 0 && (
        <>
          {matching.length > 0 && <h3 className="dialog__subtitle">Other folders in {year}</h3>}
          <ul className="choice-list">{others.map((f) => choice(f.id, f.title, f.archived))}</ul>
        </>
      )}
      {!loading && !failed && matching.length === 0 && others.length === 0 && (
        <p className="muted">There are no folders in {year} that can be used.</p>
      )}
      {error && (
        <p role="alert" className="message message--error">
          {error.message}
        </p>
      )}
      <div className="dialog__actions">
        <button type="button" className="button button--light" aria-disabled={pending || undefined} onClick={() => !pending && onBack()}>
          Back
        </button>
      </div>
    </Dialog>
  );
}
