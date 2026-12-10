import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { FolderListItem, YearSummary } from '@manila/shared';
import { api } from '../api.ts';
import { useSession } from '../auth.tsx';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { FolderNameDialog } from '../components/FolderNameDialog.tsx';
import { NewFolderDialog } from '../components/NewFolderDialog.tsx';
import { FolderTab } from '../components/FolderTab.tsx';
import { LetterStrip } from '../components/LetterStrip.tsx';
import { folderKeys, useRefreshCabinet } from '../folders.ts';
import { useDebouncedValue } from '../useDebouncedValue.ts';
import { usePageTitle } from '../usePageTitle.ts';

/** How long typing must pause before the server is asked. */
const TYPING_PAUSE_MS = 150;

type DialogState =
  | { kind: 'new' }
  | { kind: 'archive'; folder: FolderListItem }
  | { kind: 'rename'; folder: FolderListItem }
  | { kind: 'delete'; folder: FolderListItem }
  | null;

function listPath(year: number, p: { archived: boolean; q: string; letter: string | null }): string {
  const query = new URLSearchParams();
  if (p.q) query.set('q', p.q);
  if (p.letter) query.set('letter', p.letter);
  query.set('archived', String(p.archived));
  return `/api/years/${year}/folders?${query}`;
}

function Message({ error, retry }: { error: Error; retry: () => void }) {
  return (
    <div role="alert" className="message message--error">
      <p>{error.message}</p>
      <button type="button" className="button" onClick={retry}>
        Try again
      </button>
    </div>
  );
}

/** One year's folders, A to Z, with a way to find one. The server decides what is allowed; this shows its answers. */
export function Drawer() {
  const { year: yearText = '' } = useParams();
  const year = /^\d{4}$/.test(yearText) ? Number(yearText) : null;
  usePageTitle(`${yearText} drawer`);
  const { user } = useSession();
  const canEdit = user?.role === 'admin' || user?.role === 'filer';
  const isAdmin = user?.role === 'admin';
  const refresh = useRefreshCabinet();

  const [text, setText] = useState('');
  const q = useDebouncedValue(text.trim(), TYPING_PAUSE_MS);
  const [letter, setLetter] = useState<string | null>(null);
  const [archived, setArchived] = useState(false);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const years = useQuery({ queryKey: ['years'], queryFn: () => api.get<YearSummary[]>('/api/years') });
  // The whole drawer, which gives M in "N of M" and decides which letters are switched off; the narrowed list is separate.
  const everything = { archived, q: '', letter: null };
  const all = useQuery({
    queryKey: folderKeys.list(year ?? 0, everything),
    queryFn: () => api.get<FolderListItem[]>(listPath(year!, everything)),
    enabled: year !== null,
  });
  const narrowed = q !== '' || letter !== null;
  const narrow = { archived, q, letter };
  const found = useQuery({
    queryKey: folderKeys.list(year ?? 0, narrow),
    queryFn: () => api.get<FolderListItem[]>(listPath(year!, narrow)),
    enabled: year !== null && narrowed,
    placeholderData: keepPreviousData,
  });
  const shown = narrowed ? found.data : all.data;
  // The answer to the newest search is not here yet (the list on screen, if any, is the one before it).
  const refreshing = narrowed && (found.isPending || found.isPlaceholderData);

  const available = useMemo(() => new Set((all.data ?? []).map((f) => f.title.trim().charAt(0).toUpperCase())), [all.data]);
  // A letter that no longer has a folder (after an archive, say) cannot stay chosen.
  useEffect(() => {
    if (letter && all.data && !available.has(letter)) setLetter(null);
  }, [letter, all.data, available]);

  // Restoring asks nothing. Archiving asks first (the dialog below) and then does the same request.
  const patchArchived = (f: FolderListItem, value: boolean) => api.patch(`/api/folders/${f.id}`, { archived: value });
  const restore = useMutation({
    mutationFn: (f: FolderListItem) => patchArchived(f, false),
    onMutate: () => setNotice(null),
    onSuccess: refresh,
    onError: (e) => setNotice(e.message),
  });

  const yearInfo = years.data?.find((y) => y.year === year);
  if (year === null || (years.data && !yearInfo)) {
    return (
      <>
        <h1>{yearText}</h1>
        <p className="card">There is no drawer for {yearText} yet.</p>
        <p>
          <Link to="/">Back to the cabinet</Link>
        </p>
      </>
    );
  }

  // A closed year still allows Archive and Restore, but not New folder, Rename or Delete (spec 4.4).
  const open = yearInfo !== undefined && yearInfo.status !== 'closed';
  const total = all.data?.length ?? 0;
  return (
    <>
      <p className="crumb">
        <Link to="/">Back to the cabinet</Link>
      </p>
      <div className="page-head">
        <h1>{year}</h1>
        {yearInfo?.status === 'closed' && <span className="tag">Closed</span>}
        {canEdit && open && (
          <button type="button" className="button page-head__action" onClick={() => setDialog({ kind: 'new' })}>
            + New folder
          </button>
        )}
      </div>

      {years.isError && <Message error={years.error} retry={() => void years.refetch()} />}
      {notice && (
        <p role="alert" className="message message--error">
          {notice}
        </p>
      )}

      {yearInfo && (
        <>
          <label className="field">
            <span>Find a vendor folder</span>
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
          <LetterStrip available={available} selected={letter} onSelect={setLetter} />
          <label className="check">
            <input
              type="checkbox"
              checked={archived}
              onChange={(e) => {
                setArchived(e.target.checked);
                setLetter(null);
              }}
            />
            <span>Show archived folders</span>
          </label>

          {all.isPending && <p role="status">Loading the folders…</p>}
          {all.isError && <Message error={all.error} retry={() => void all.refetch()} />}
          {refreshing && <p role="status">Loading the folders…</p>}
          {narrowed && found.isError && <Message error={found.error} retry={() => void found.refetch()} />}
          {all.data && total > 0 && shown && !refreshing && (
            <p className="muted" role="status">
              Showing {shown.length} of {total} folders
            </p>
          )}
          {all.data && total === 0 && (
            <p className="card">
              {archived
                ? 'There are no archived folders.'
                : `This drawer has no folders yet.${canEdit ? ' Use + New folder to add one.' : ''}`}
            </p>
          )}
          {total > 0 && shown?.length === 0 && !refreshing && !found.isError && (
            <p className="card">No folders match. Try fewer letters, or choose All.</p>
          )}
          {shown && shown.length > 0 && (
            <ul className="folders" aria-label="Folders">
              {shown.map((f) => (
                <FolderTab
                  key={f.id}
                  folder={f}
                  canEdit={canEdit}
                  canRename={open}
                  canDelete={isAdmin && open}
                  onRename={() => setDialog({ kind: 'rename', folder: f })}
                  onToggleArchive={() => {
                    setNotice(null);
                    if (f.archived) restore.mutate(f);
                    else setDialog({ kind: 'archive', folder: f });
                  }}
                  onDelete={() => setDialog({ kind: 'delete', folder: f })}
                />
              ))}
            </ul>
          )}
        </>
      )}
      {!yearInfo && years.isPending && <p role="status">Loading the folders…</p>}

      {dialog?.kind === 'new' && <NewFolderDialog year={year} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'archive' && (
        <ConfirmDialog
          title="Are you sure?"
          message={`Archive the folder "${dialog.folder.title}"? It will be hidden from the drawer. You can bring it back from Show archived folders.`}
          confirmLabel="Archive"
          onConfirm={async () => {
            await patchArchived(dialog.folder, true);
            await refresh();
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'rename' && (
        <FolderNameDialog
          title="Rename folder"
          submitLabel="Save"
          initialName={dialog.folder.title}
          onSubmit={async (title) => {
            await api.patch(`/api/folders/${dialog.folder.id}`, { title });
            await refresh();
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'delete' && (
        <ConfirmDialog
          title="Delete folder"
          message={`Delete the folder "${dialog.folder.title}" for good? This cannot be undone.`}
          confirmLabel="Delete folder"
          onConfirm={async () => {
            await api.del(`/api/folders/${dialog.folder.id}`);
            await refresh();
          }}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
}
