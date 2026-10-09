import { useId, useState, type DragEvent } from 'react';
import { OTHER_DOCUMENT_SUGGESTIONS } from '@manila/shared';
import { api } from '../api.ts';
import { PICKER_HINT } from '../fileTypes.ts';
import { useRefreshCabinet } from '../folders.ts';
import { useConfirmFlow, type ConfirmFlags } from './ConfirmFlow.tsx';
import { Dialog } from './Dialog.tsx';

type Props = {
  folderId: string;
  /** A file already dropped on the page. Nothing is sent until the person chooses Upload. */
  initialFile?: File | null;
  onClose: () => void;
};

/** Adds one other document to this folder, named by what it is. The server checks it and says why if it will not take it. */
export function UploadDialog({ folderId, initialFile = null, onClose }: Props) {
  const refresh = useRefreshCabinet();
  const [file, setFile] = useState<File | null>(initialFile);
  const [what, setWhat] = useState('');
  const suggestions = useId();
  const label = what.trim();
  // The folder may be archived: the server asks, and only a yes brings it back.
  const upload = useConfirmFlow(async (flags: ConfirmFlags, chosen: File) => {
    const form = new FormData();
    form.append('file', chosen);
    form.append('meta', JSON.stringify({ kind: 'misc', folderId, label, ...flags }));
    await api.postForm('/api/documents', form);
    await refresh();
  }, onClose);
  if (upload.dialog) return upload.dialog;
  const drop = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setFile(e.dataTransfer.files[0] ?? file);
  };
  return (
    <Dialog title="Upload document" onClose={onClose} locked={upload.busy}>
      <label className="field">
        <span>Choose a file</span>
        <input type="file" accept={PICKER_HINT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </label>
      <div className="dropzone" onDragOver={(e) => e.preventDefault()} onDrop={drop}>
        <p>Or drag a file here. PDF, JPG, PNG and HEIC files can be stored.</p>
        {file && <p className="dropzone__file">{file.name}</p>}
      </div>
      <label className="field">
        <span>What is it?</span>
        <input type="text" list={suggestions} required maxLength={80} autoComplete="off" value={what} disabled={upload.busy} onChange={(e) => setWhat(e.target.value)} />
        <datalist id={suggestions}>
          {OTHER_DOCUMENT_SUGGESTIONS.map((name) => <option key={name} value={name} />)}
        </datalist>
      </label>
      {upload.error && <p role="alert" className="message message--error">{upload.error.message}</p>}
      <div className="dialog__actions">
        <button type="button" className="button button--light" disabled={upload.busy} onClick={onClose}>Cancel</button>
        <button type="button" className="button" disabled={!file || label === '' || upload.busy} onClick={() => file && label !== '' && !upload.busy && upload.start(file)}>
          {upload.busy ? 'Uploading…' : 'Upload'}
        </button>
      </div>
    </Dialog>
  );
}
