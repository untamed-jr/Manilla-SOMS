import { useQuery } from '@tanstack/react-query';
import { useState, type DragEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { FolderDetail, FolderItem, YearSummary } from '@manila/shared';
import { api } from '../api.ts';
import { useSession } from '../auth.tsx';
import { BundleRow } from '../components/BundleRow.tsx';
import { DocumentRow } from '../components/DocumentRow.tsx';
import { AddDocumentDialog } from '../components/AddDocumentDialog.tsx';
import { folderKeys } from '../folders.ts';
import { usePageTitle } from '../usePageTitle.ts';

type Upload = { file: File | null } | null;

/** One folder: its bundles and documents, newest first, as the server sends them. */
export function Folder() {
  const { id = '' } = useParams();
  const { user } = useSession();
  const canFile = user?.role === 'admin' || user?.role === 'filer';
  const [upload, setUpload] = useState<Upload>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const folder = useQuery({
    queryKey: folderKeys.one(id),
    queryFn: async () => (await api.get<{ folder: FolderDetail }>(`/api/folders/${id}`)).folder,
  });
  const items = useQuery({
    queryKey: folderKeys.items(id),
    queryFn: async () => (await api.get<{ items: FolderItem[] }>(`/api/folders/${id}/items`)).items,
  });
  const years = useQuery({ queryKey: ['years'], queryFn: () => api.get<YearSummary[]>('/api/years') });
  usePageTitle(folder.data?.title ?? 'Folder');

  // Without this the browser would open a dropped file in place of Manila.
  const onDragOver = (e: DragEvent) => {
    if (canFile) e.preventDefault();
  };
  const onDrop = (e: DragEvent) => {
    if (!canFile) return;
    e.preventDefault();
    // Events from an open dialog (it sits outside this page in the document) and drops that carry no file do nothing.
    if (!e.currentTarget.contains(e.target as Node)) return;
    const file = e.dataTransfer.files[0];
    if (file) setUpload({ file });
  };

  if (folder.isError) {
    return (
      <div role="alert" className="message message--error">
        <p>{folder.error.message}</p>
        <Link to="/">Back to the cabinet</Link>
      </div>
    );
  }
  if (!folder.data || !items.data) {
    return items.isError ? (
      <div role="alert" className="message message--error">
        <p>{items.error.message}</p>
        <button type="button" className="button" onClick={() => void items.refetch()}>
          Try again
        </button>
      </div>
    ) : (
      <p role="status">Loading the folder…</p>
    );
  }
  const f = folder.data;
  // Edit details is offered only once the list of years has loaded and says this year is open (not while it loads, fails
  // or lacks the year); the server refuses an edit in a closed year anyway.
  const canEdit = canFile && years.data?.find((y) => y.year === f.year)?.status === 'open';
  return (
    <div className="folder-page" onDragOver={onDragOver} onDrop={onDrop}>
      <p className="crumb">
        <Link to={`/years/${f.year}`}>Back to the {f.year} drawer</Link>
      </p>
      <div className="page-head">
        <h1>{f.title}</h1>
        {f.archived && <span className="tag">Archived</span>}
        {canFile && (
          <button type="button" className="button page-head__action" onClick={() => setUpload({ file: null })}>
            Add document
          </button>
        )}
      </div>
      {notice && (
        <p role="status" className="message message--ok">
          {notice}
        </p>
      )}
      {items.data.length === 0 ? (
        <p className="card">Nothing is filed in this folder yet.</p>
      ) : (
        <ul className="items" aria-label="Items in this folder">
          {items.data.map((item) =>
            item.kind === 'bundle' ? (
              <BundleRow key={item.bundle.id} bundle={item.bundle} canFile={canFile} canEdit={canEdit} onSaved={setNotice} />
            ) : (
              <DocumentRow key={item.document.id} document={item.document} canFile={canFile} canEdit={canEdit} onSaved={setNotice} />
            ),
          )}
        </ul>
      )}
      {upload && (
        <AddDocumentDialog
          initial={{ type: 'misc', folder: { id: f.id, title: f.title, year: f.year }, ...(upload.file ? { file: upload.file } : {}) }}
          onClose={() => setUpload(null)}
          onAdded={setNotice}
        />
      )}
    </div>
  );
}
