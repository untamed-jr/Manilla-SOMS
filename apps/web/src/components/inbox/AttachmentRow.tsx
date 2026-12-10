import { FILED_TAG, type MailAttachment, type TrayEmailOpen } from '@manila/shared';
import { fileHref } from '../../config.ts';
import { attachmentPath } from '../../inbox.ts';
import { fileLinkNote, fileLinkTarget } from '../../standalone.ts';

const sizeText = (bytes: number): string =>
  bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

type Props = { email: TrayEmailOpen; attachment: MailAttachment };

/** One attachment: its name, size, whether it is filed, and Open. Task 7 adds File this beside Open. */
export function AttachmentRow({ email, attachment }: Props) {
  const filed = email.filedParts.some((p) => p.part === attachment.part);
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
      </span>
    </li>
  );
}
