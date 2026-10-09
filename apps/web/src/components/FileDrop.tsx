import { useId, useState } from 'react';
import { PICKER_HINT } from '../fileTypes.ts';

type Props = {
  file: File | null;
  onFile: (file: File) => void;
  disabled?: boolean;
};

/**
 * The file box of Add document. A file dropped anywhere on the dialog is handled by the dialog itself; this is the
 * place to drop it and the button to choose one. Which files can be stored is the server's decision, so nothing is filtered here.
 */
export function FileDrop({ file, onFile, disabled = false }: Props) {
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
      <p>Drop a file here, or choose one. PDF, JPG, PNG and HEIC files can be stored.</p>
      <label className="button dropzone__choose" htmlFor={input}>
        Choose a file
      </label>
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
      {file && <p className="dropzone__file">{file.name}</p>}
    </div>
  );
}
