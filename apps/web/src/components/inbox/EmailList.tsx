import type { MailLabel, TrayEmail } from '@manila/shared';
import { formatMoment } from '../../format.ts';
import { refKey } from '../../inbox.ts';
import { LabelChip, StateTag } from './LabelChip.tsx';

type Props = {
  emails: TrayEmail[];
  ticked: ReadonlySet<string>;
  openKey: string | null;
  onTick: (email: TrayEmail, on: boolean) => void;
  onOpen: (email: TrayEmail) => void;
  onLabel: (email: TrayEmail, label: MailLabel) => void;
};

export const senderOf = (e: TrayEmail): string => e.from.name?.trim() || e.from.address;

/** One page of the folder: sender, subject, when it came, a paper-clip, the label and what Manila did with it. */
export function EmailList({ emails, ticked, openKey, onTick, onOpen, onLabel }: Props) {
  return (
    <ul className="mail-list" aria-label="Emails">
      {emails.map((e) => {
        const key = refKey(e.ref);
        return (
          <li key={key} className="mail-row" data-open={key === openKey} data-unread={!e.seen}>
            <label className="mail-row__tick">
              <input
                type="checkbox"
                checked={ticked.has(key)}
                aria-label={`Select email from ${senderOf(e)}: ${e.subject}`}
                onChange={(ev) => onTick(e, ev.target.checked)}
              />
            </label>
            <button type="button" className="mail-row__open" onClick={() => onOpen(e)}>
              <span className="mail-row__sender">{senderOf(e)}</span>
              <span className="mail-row__subject">{e.subject}</span>
              <span className="mail-row__when muted">{formatMoment(e.receivedAt, true)}</span>
              {e.attachments.length > 0 && (
                <>
                  <svg aria-hidden="true" className="mail-row__clip" viewBox="0 0 24 24" width="16" height="16" focusable="false">
                    <path
                      d="M16.5 6.5v9a4.5 4.5 0 0 1-9 0v-10a3 3 0 0 1 6 0v9.5a1.5 1.5 0 0 1-3 0V7"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                    />
                  </svg>
                  <span className="sr-only">Has attachments</span>
                </>
              )}
            </button>
            <span className="mail-row__tags">
              <LabelChip email={e} onChange={(label) => onLabel(e, label)} />
              <StateTag state={e.state} />
            </span>
          </li>
        );
      })}
    </ul>
  );
}
