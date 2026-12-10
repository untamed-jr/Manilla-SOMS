import { useState } from 'react';
import {
  FILED_TAG,
  MAIL_LABELS,
  MAIL_LABEL_WORDS,
  RECEIPT_WAITING_TAG,
  WAITING_TO_MOVE_TAG,
  type MailLabel,
  type TrayEmail,
} from '@manila/shared';

type Props = { email: Pick<TrayEmail, 'label'>; onChange: (label: MailLabel) => void };

/** The email's label. One click opens the five labels; choosing one changes it (spec 6.1). The server decides; the chip shows its answer. */
export function LabelChip({ email, onChange }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <span className="label-chip">
      <button
        type="button"
        className={`chip chip--${email.label}`}
        aria-expanded={open}
        aria-label={`Label: ${MAIL_LABEL_WORDS[email.label]}. Change it`}
        onClick={() => setOpen((was) => !was)}
      >
        {MAIL_LABEL_WORDS[email.label]}
      </button>
      {open && (
        <span role="group" aria-label="Choose a label" className="label-chip__choices">
          {MAIL_LABELS.map((label) => (
            <button
              key={label}
              type="button"
              className="button button--light"
              aria-pressed={label === email.label}
              onClick={() => {
                setOpen(false);
                if (label !== email.label) onChange(label);
              }}
            >
              {MAIL_LABEL_WORDS[label]}
            </button>
          ))}
        </span>
      )}
    </span>
  );
}

/** What Manila has done with an email, in the spec's words. Nothing for an email nobody has filed. */
export function StateTag({ state }: { state: TrayEmail['state'] }) {
  if (state === 'new') return null;
  const text = state === 'filed' ? FILED_TAG : state === 'waiting_to_move' ? WAITING_TO_MOVE_TAG : RECEIPT_WAITING_TAG;
  return <span className="tag">{text}</span>;
}
