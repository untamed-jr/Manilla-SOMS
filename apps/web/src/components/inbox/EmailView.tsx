import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { MAILBOX_UNAVAILABLE_MESSAGE, plural, TEXT_CUT_MESSAGE, type MailLabel, type MailRef, type TrayEmailOpen } from '@manila/shared';
import { api } from '../../api.ts';
import { formatMoment } from '../../format.ts';
import { isMailboxDown, refreshTray, useChangeLabel, useOpenEmail } from '../../inbox.ts';
import { AttachmentRow, isDocumentAttachment } from './AttachmentRow.tsx';
import { LabelChip, StateTag } from './LabelChip.tsx';
import { MailboxProblem } from './MailboxProblem.tsx';

/** A request to file an attachment (or the email itself, part `body`), or to attach it to bills as a receipt. */
export type FileRequest = { email: TrayEmailOpen; part: string; fileName: string; attach: boolean };

/** What the window calls the email when it is saved as a PDF (spec 6.3). */
export const EMAIL_ITSELF_NAME = 'The email itself, saved as a PDF';

type Props = {
  mailRef: MailRef;
  /** A phone shows the open email on its own and offers Back. */
  onBack?: () => void;
  onForward: (email: TrayEmailOpen) => void;
  onMove: (email: TrayEmailOpen) => void;
  onDelete: (email: TrayEmailOpen) => void;
  onFile: (request: FileRequest) => void;
};

/**
 * The open email (spec 6). The server sends plain text, and for an email with its own layout a cleaned page for a sandboxed
 * frame with a strict content policy (owner's answer 8): nothing from the email is ever part of Manila's own page, and
 * pictures from the internet stay out until Show pictures is pressed for this email.
 */
export function EmailView({ mailRef, onBack, onForward, onMove, onDelete, onFile }: Props) {
  const [showPictures, setShowPictures] = useState(false);
  const open = useOpenEmail(mailRef, showPictures);
  const changeLabel = useChangeLabel();
  const email = open.data;

  return (
    <section className="mail-view" aria-label="Open email">
      {onBack && (
        <button type="button" className="button button--quiet mail-view__back" onClick={onBack}>
          <span aria-hidden="true">‹</span> Back
        </button>
      )}
      {open.isPending && <p role="status">Loading the email…</p>}
      {open.isError &&
        (isMailboxDown(open.error) ? (
          <MailboxProblem message={MAILBOX_UNAVAILABLE_MESSAGE} onRetry={() => void open.refetch()} />
        ) : (
          <p role="alert" className="message message--error">
            {open.error.message}
          </p>
        ))}
      {email && (
        <>
          <h2 className="mail-view__subject">{email.subject}</h2>
          <dl className="facts">
            <div className="facts__item">
              <dt>From</dt>
              <dd>{email.from.name ? `${email.from.name} <${email.from.address}>` : email.from.address}</dd>
            </div>
            <div className="facts__item">
              <dt>Date</dt>
              <dd>{formatMoment(email.receivedAt, true)}</dd>
            </div>
          </dl>
          <p className="mail-view__tags">
            <LabelChip email={email} onChange={(label: MailLabel) => changeLabel.mutate({ ref: email.ref, label })} />
            <StateTag state={email.state} />
          </p>
          {changeLabel.error && (
            <p role="alert" className="message message--error">
              {changeLabel.error.message}
            </p>
          )}
          <div className="doc__actions">
            {/* A receipt that is the email itself, with no document attached (spec 6.3). */}
            {email.label === 'receipt' &&
              !email.attachments.some(isDocumentAttachment) &&
              !email.filedParts.some((p) => p.part === 'body') && (
                <button
                  type="button"
                  className="button"
                  onClick={() => onFile({ email, part: 'body', fileName: EMAIL_ITSELF_NAME, attach: true })}
                >
                  Attach to bills
                </button>
              )}
            <button type="button" className="button button--light" onClick={() => onForward(email)}>
              Forward
            </button>
            <button type="button" className="button button--light" onClick={() => onMove(email)}>
              Move to…
            </button>
            <button type="button" className="button button--light" onClick={() => onDelete(email)}>
              Delete
            </button>
          </div>

          <EmailBody email={email} onShowPictures={() => setShowPictures(true)} />

          {email.attachments.length > 0 && (
            <>
              <h3>Attachments</h3>
              <Progress email={email} />
              <ul className="mail-attachments" aria-label="Attachments">
                {email.attachments.map((a) => (
                  <AttachmentRow
                    key={a.part}
                    email={email}
                    attachment={a}
                    onFile={(att, attach) => onFile({ email, part: att.part, fileName: att.filename, attach })}
                  />
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
}

/** Only these two permissions may ever reach the frame, whatever the server sends: never scripts, same-origin, forms, modals or top navigation. */
const SAFE_SANDBOX = 'allow-popups allow-popups-to-escape-sandbox';
const ALLOWED_SANDBOX_WORDS = new Set(SAFE_SANDBOX.split(' '));
export function safeSandbox(fromServer: string): string {
  const words = fromServer.split(/\s+/).filter((w) => ALLOWED_SANDBOX_WORDS.has(w));
  return words.length > 0 ? [...new Set(words)].join(' ') : SAFE_SANDBOX;
}

function EmailBody({ email, onShowPictures }: { email: TrayEmailOpen; onShowPictures: () => void }) {
  const html = email.html;
  return (
    <div className="mail-body">
      {html ? (
        <>
          {html.remotePictures > 0 && !html.picturesShown && (
            <p className="muted">
              {plural(html.remotePictures, 'picture')} from the internet {html.remotePictures === 1 ? 'is' : 'are'} hidden.{' '}
              <button type="button" className="button button--light" onClick={onShowPictures}>
                Show pictures
              </button>
            </p>
          )}
          <iframe
            className="mail-frame"
            title="The email as the sender laid it out"
            sandbox={safeSandbox(html.sandbox)}
            // React's types do not know the `csp` attribute yet; browsers that do enforce it on the frame.
            {...{ csp: html.csp }}
            srcDoc={html.srcdoc}
            referrerPolicy="no-referrer"
          />
        </>
      ) : (
        <p className="mail-text">{email.text}</p>
      )}
      {email.textCut && <p className="muted">{TEXT_CUT_MESSAGE}</p>}
    </div>
  );
}

/** How many attachments are filed, and "Done with this email" for the rest (owner's answer 3). */
function Progress({ email }: { email: TrayEmailOpen }) {
  const client = useQueryClient();
  const filed = new Set(email.filedParts.map((p) => p.part)).size;
  const total = email.attachments.length;
  const done = useMutation({
    mutationFn: () => api.post('/api/inbox/done', { ref: email.ref }),
    onSettled: () => refreshTray(client),
  });
  return (
    <div>
      <p className="muted">{`${filed} of ${plural(total, 'attachment')} filed.`}</p>
      {email.done ? (
        <p className="muted">Done with this email.</p>
      ) : (
        filed < total && (
          <button type="button" className="button button--light" disabled={done.isPending} onClick={() => !done.isPending && done.mutate()}>
            Done with this email
          </button>
        )
      )}
      {done.error && (
        <p role="alert" className="message message--error">
          {done.error.message}
        </p>
      )}
    </div>
  );
}
