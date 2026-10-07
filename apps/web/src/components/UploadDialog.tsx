import { useMutation } from '@tanstack/react-query';
import { useState, type DragEvent } from 'react';
import { api } from '../api.ts';
import { useRefreshCabinet } from '../folders.ts';
import { Dialog } from './Dialog.tsx';

// Only a hint for the file picker. The server reads the file itself and refuses what it cannot store.
const PICKER_HINT = '.pdf,.jpg,.jpeg,.png,.heic,application/pdf,image/jpeg,image/png,image/heic';

type Props = {
  folderId: string;
  /** A file already dropped on the page. Nothing is sent until the person chooses Upload. */
  initialFile?: File | null;
  onClose: () => void;
};

/** Adds one file to this folder. The server checks it and says why if it will not take it. */
export function UploadDialog({ folderId, initialFile = null, onClose }: Props) {
  const refresh = useRefreshCabinet();
  const [file, setFile] = useState<File | null>(initialFile);
  const upload = useMutation({
    mutationFn: async (chosen: File) => {
      const form = new FormData();
      form.append('file', chosen);
      form.append('meta', JSON.stringify({ kind: 'misc', folderId }));
      await api.postForm('/api/documents', form);
      await refresh();
    },
    onSuccess: onClose,
  });
  const drop = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setFile(e.dataTransfer.files[0] ?? file);
  };
  return (
    <Dialog title="Upload document" onClose={onClose}>
      <label className="field">
        <span>Choose a file</span>
        <input type="file" accept={PICKER_HINT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </label>
      <div className="dropzone" onDragOver={(e) => e.preventDefault()} onDrop={drop}>
        <p>Or drag a file here. PDF, JPG, PNG and HEIC files can be stored.</p>
        {file && <p className="dropzone__file">{file.name}</p>}
      </div>
      {upload.error && <p role="alert" className="message message--error">{upload.error.message}</p>}
      <div className="dialog__actions">
        <button type="button" className="button button--light" onClick={onClose}>Cancel</button>
        <button type="button" className="button" disabled={!file || upload.isPending} onClick={() => file && upload.mutate(file)}>
          {upload.isPending ? 'Uploading…' : 'Upload'}
        </button>
      </div>
    </Dialog>
  );
}
