import { madeFromText, OPEN_ORIGINAL_LABEL, type DocumentDto } from '@manila/shared';
import { fileHref } from '../config.ts';
import { fileLinkNote, fileLinkTarget } from '../standalone.ts';

/** "Made from pages 3 to 4 of bills.pdf" and, for Admins and Filers only, Open the original, for a document split from a PDF (spec 5.1). */
export function SplitFrom({ document: d, canOpen = true }: { document: DocumentDto; canOpen?: boolean }) {
  if (!d.splitFrom) return null;
  return (
    <p className="muted">
      <span>{madeFromText(d.splitFrom.first, d.splitFrom.last, d.splitFrom.originalName)}</span>{' '}
      {canOpen && (
        <a href={fileHref(`/api/documents/${d.id}/original`)} target={fileLinkTarget()} rel="noopener noreferrer">
          {OPEN_ORIGINAL_LABEL}
          <span className="sr-only"> {fileLinkNote()}</span>
        </a>
      )}
    </p>
  );
}
