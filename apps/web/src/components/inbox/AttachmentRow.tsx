import { FILED_TAG, type MailAttachment, type TrayEmailOpen } from '@manila/shared';
import { fileHref } from '../../config.ts';
import { attachmentPath } from '../../inbox.ts';
import { fileLinkNote, fileLinkTarget } from '../../standalone.ts';

const sizeText = (bytes: number): string =>
  bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

/** What can be filed: a PDF or a picture (spec 6.2). The server checks the real bytes again. */
export const isDocumentAttachment = (a: MailAttachment): boolean => /^(application\/pdf|image\/(jpeg|png|heic|heif))$/i.test(a.mime);

type Props = {
  email: TrayEmailOpen;
  attachment: MailAttachment;
  /** File this (`attach` false) or Attach to bills (`attach` true) for this attachment. */
  onFile: (attachment: MailAttachment, attach: boolean) => void;
};

/** One attachment: its name, size, whether it is filed, Open, and File this (and, on a receipt, Attach to bills). */
export function AttachmentRow({ email, attachment, onFile }: Props) {
  const filed = email.filedParts.some((p) => p.part === attachment.part);
  const fileable = isDocumentAttachment(attachment);
  return (
    <li className="mail-attachment">
      <span className="mail-attachment__name">{attachment.filename}</span>
      <span className="muted">{sizeText(attachment.size)}</span>
      {filed && <span className="tag">{FILED_TAG}</span>}
      <span className="mail-attachment__actions">
        <a
          href={fileHref(attachmentPath(email.ref, attachment.part))}
          target={fileLinkTarget()}
          rel="noopener noreferrer"
          className="bill__link"
        >
          Open
          <span className="sr-only">
            {' '}
            {attachment.filename} {fileLinkNote()}
          </span>
        </a>
        {fileable && !filed && (
          <button
            type="button"
            className="button button--light"
            aria-label={`File this ${attachment.filename}`}
            onClick={() => onFile(attachment, false)}
          >
            File this
          </button>
        )}
        {fileable && !filed && email.label === 'receipt' && (
          <button
            type="button"
            className="button button--light"
            aria-label={`Attach to bills ${attachment.filename}`}
            onClick={() => onFile(attachment, true)}
          >
            Attach to bills
          </button>
        )}
      </span>
    </li>
  );
}
