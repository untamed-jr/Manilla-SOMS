import { useId, useState } from 'react';
import { PICKER_HINT } from '../fileTypes.ts';

type Props = {
  file: File | null;
  onFile: (file: File) => void;
  disabled?: boolean;
  /**
   * Scanning with the camera. `offered` puts Scan with camera next to Choose a file; `summary` ("Scan, 3 pages (2.4 MB)")
   * stands in for the file name once pages have been used, with Change pages to go back to them.
   */
  scan?: { offered: boolean; summary: string | null; onScan: () => void };
};

/**
 * The file box of Add document. A file dropped anywhere on the dialog is handled by the dialog itself; this is the
 * place to drop it and the button to choose one. Which files can be stored is the server's decision, so nothing is filtered here.
 */
export function FileDrop({ file, onFile, disabled = false, scan }: Props) {
  const input = useId();
  const [over, setOver] = useState(false);
  return (
    <div
      className={over ? 'dropzone dropzone--over' : 'dropzone'}
      onDragEnter={() => setOver(true)}
      onDragOver={() => setOver(true)}
      onDragLeave={() => setOver(false)}
      onDrop={() => setOver(false)}
    >
      <p>
        {scan?.offered
          ? 'Choose a file, or scan paper with the camera.'
          : 'Drop a file here, or choose one. PDF, JPG, PNG and HEIC files can be stored.'}
      </p>
      <div className="dropzone__buttons">
        <label className="button dropzone__choose" htmlFor={input}>
          Choose a file
        </label>
        {scan && (scan.offered || scan.summary) && (
          <button type="button" className="button button--light dropzone__choose" disabled={disabled} onClick={scan.onScan}>
            {scan.summary ? 'Change pages' : 'Scan with camera'}
          </button>
        )}
      </div>
      <input
        id={input}
        type="file"
        className="sr-only"
        accept={PICKER_HINT}
        disabled={disabled}
        onChange={(e) => {
          const chosen = e.target.files?.[0];
          if (chosen) onFile(chosen);
        }}
      />
      {scan?.summary ? <p className="dropzone__file">{scan.summary}</p> : file && <p className="dropzone__file">{file.name}</p>}
    </div>
  );
}
