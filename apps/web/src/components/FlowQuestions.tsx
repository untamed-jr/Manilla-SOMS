import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Dialog } from './Dialog.tsx';
import { FolderPicker, type HandMadeCandidate } from './FolderPicker.tsx';
import type { ConfirmFlags } from './ConfirmFlow.tsx';

/** The refusals the server asks the person about (spec 5.7, 5.3, 5.5, 4.3). Each is answered by a flag, never by anything else. */
export const QUESTION_CODES = [
  'VENDOR_NOT_FOUND',
  'DUPLICATE_INVOICE',
  'FILE_WITH_AMOUNT',
  'MULTIPLE_RECEIPTS',
  'AMOUNT_MISMATCH',
  'FOLDER_NOT_FOUND',
  'FOLDER_ARCHIVED',
] as const;
export type QuestionCode = (typeof QUESTION_CODES)[number];

export type Asked = { code: QuestionCode; message: string; details: unknown };

export type QuestionProps = {
  asked: Asked;
  /** The words to show instead of the server's sentence, when the screen knows more (the invoice number, say). */
  message?: string;
  /** True while an answer is being sent. */
  pending: boolean;
  /** The server's refusal of the last answer, shown inside the question. */
  error: Error | null;
  /** Adds these answers to the ones given before and sends the request again. */
  answer: (add: ConfirmFlags) => void;
  /** Go back or Cancel: ends the questions and sends nothing more. */
  back: () => void;
};

type FrameProps = Pick<QuestionProps, 'pending' | 'error' | 'back'> & {
  title: string;
  backLabel: string;
  children: ReactNode;
  /** The buttons that answer, after the one that goes back. */
  actions: ReactNode;
};

/** The shared look of a question: the title, the words, the server's refusal if any, and the buttons. Focus starts on the way out. */
function Frame({ title, pending, error, back, backLabel, children, actions }: FrameProps) {
  const out = useRef<HTMLButtonElement>(null);
  const inside = useRef<HTMLDivElement>(null);
  // A step changing takes away the control that had focus. Keep it in the dialog, on the way out. While sending, buttons
  // are marked aria-disabled rather than disabled, so the focused one keeps focus.
  useEffect(() => {
    const box = inside.current?.closest<HTMLElement>('[role="dialog"]');
    if (!box || box.contains(document.activeElement)) return;
    (out.current ?? box).focus();
  }, [title, pending]);
  return (
    <Dialog title={title} onClose={back} initialFocus={out} locked={pending}>
      <div ref={inside}>{children}</div>
      {error && (
        <p role="alert" className="message message--error">
          {error.message}
        </p>
      )}
      <div className="dialog__actions">
        <button
          ref={out}
          type="button"
          className="button button--light"
          aria-disabled={pending || undefined}
          onClick={() => !pending && back()}
        >
          {backLabel}
        </button>
        {actions}
      </div>
    </Dialog>
  );
}

const answerButton = (label: string, pending: boolean, onClick: () => void, disabled = false) => (
  <button
    key={label}
    type="button"
    className="button"
    disabled={disabled}
    aria-disabled={pending || undefined}
    onClick={() => !pending && onClick()}
  >
    {pending ? 'Working…' : label}
  </button>
);

type Details = Record<string, unknown>;
const detailsOf = (asked: Asked): Details => (asked.details && typeof asked.details === 'object' ? (asked.details as Details) : {});

function suggestionsOf(asked: Asked): string[] {
  const list = detailsOf(asked).suggestions;
  if (!Array.isArray(list)) return [];
  return list.map((s) => (s as { name?: unknown }).name).filter((n): n is string => typeof n === 'string');
}

/** "Palmwood", "Palmwood or Palmwoode", "A, B or C". */
const orList = (names: string[]) => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`);

function VendorQuestion(p: QuestionProps) {
  const names = suggestionsOf(p.asked);
  const ask = names.length === 0 ? 'Create it as a new vendor?' : `Did you mean ${orList(names)}? Or create it as a new vendor?`;
  return (
    <Frame
      title="Which vendor?"
      backLabel="Go back"
      {...p}
      actions={
        <>
          {names.map((name) => answerButton(`Use ${name}`, p.pending, () => p.answer({ vendorName: name })))}
          {answerButton('Create new vendor', p.pending, () => p.answer({ confirmNewVendor: true }))}
        </>
      }
    >
      <p>{p.asked.message}</p>
      <p>{ask}</p>
    </Frame>
  );
}

function FolderMissingQuestion(p: QuestionProps) {
  const [picking, setPicking] = useState(false);
  const d = detailsOf(p.asked);
  if (picking) {
    return (
      <FolderPicker
        year={Number(d.year)}
        candidates={Array.isArray(d.handMadeCandidates) ? (d.handMadeCandidates as HandMadeCandidate[]) : []}
        pending={p.pending}
        error={p.error}
        onChoose={(useFolderId) => p.answer({ useFolderId })}
        onBack={() => setPicking(false)}
      />
    );
  }
  return (
    <Frame
      title="No folder yet"
      backLabel="Cancel and go back"
      {...p}
      actions={
        <>
          {answerButton('Create the folder', p.pending, () => p.answer({ confirmCreateFolder: true }))}
          <button type="button" className="button" aria-disabled={p.pending || undefined} onClick={() => !p.pending && setPicking(true)}>
            Use an existing folder
          </button>
        </>
      }
    >
      <p>{p.asked.message}</p>
    </Frame>
  );
}

function ArchivedQuestion(p: QuestionProps) {
  const d = detailsOf(p.asked);
  return (
    <Frame
      title="Archived folder"
      backLabel="Go back"
      {...p}
      actions={answerButton('Bring it back', p.pending, () => p.answer({ confirmUnarchive: true }))}
    >
      <p>
        <strong>
          {String(d.title ?? '')} ({String(d.year ?? '')})
        </strong>
      </p>
      <p>{p.asked.message}</p>
    </Frame>
  );
}

/** A question that is just its sentence, a way out and one button. */
function PlainQuestion({
  title,
  confirmLabel,
  backLabel,
  flag,
  message,
  asked,
  pending,
  error,
  answer,
  back,
}: QuestionProps & { title: string; confirmLabel: string; backLabel: string; flag: ConfirmFlags }) {
  return (
    <Frame
      title={title}
      backLabel={backLabel}
      pending={pending}
      error={error}
      back={back}
      actions={answerButton(confirmLabel, pending, () => answer(flag))}
    >
      <p>{message ?? asked.message}</p>
    </Frame>
  );
}

/**
 * Filing away a dollar amount (spec 5.5), in two steps. Saying yes to "Are you sure" sends nothing; only File it sends,
 * with both answers together.
 */
function FileWithAmountQuestion(p: QuestionProps) {
  const [step, setStep] = useState<'sure' | 'why'>('sure');
  const [choice, setChoice] = useState<'card_refund' | 'other' | null>(null);
  const [text, setText] = useState('');
  if (step === 'sure') {
    return (
      <Frame
        title="File directly?"
        backLabel="Go back"
        {...p}
        actions={
          <button type="button" className="button" onClick={() => setStep('why')}>
            Yes, file it
          </button>
        }
      >
        <p>{p.asked.message}</p>
      </Frame>
    );
  }
  const reason = text.trim();
  const ready = choice === 'card_refund' || (choice === 'other' && reason !== '');
  return (
    <Frame
      title="Why?"
      backLabel="Go back"
      {...p}
      actions={answerButton(
        'File it',
        p.pending,
        () => {
          if (choice === 'card_refund') p.answer({ confirmFileWithAmount: true, noPaymentReason: { code: 'card_refund' } });
          else if (choice === 'other') p.answer({ confirmFileWithAmount: true, noPaymentReason: { code: 'other', text: reason } });
        },
        !ready,
      )}
    >
      <fieldset className="choice">
        <legend>Why is there no payment?</legend>
        <label className="check">
          <input
            type="radio"
            name="no-payment-reason"
            checked={choice === 'card_refund'}
            onChange={() => !p.pending && setChoice('card_refund')}
          />
          <span>A refund was issued to our credit card</span>
        </label>
        <label className="check">
          <input type="radio" name="no-payment-reason" checked={choice === 'other'} onChange={() => !p.pending && setChoice('other')} />
          <span>Other</span>
        </label>
      </fieldset>
      {choice === 'other' && (
        <label className="field">
          <span>Reason</span>
          <input
            type="text"
            required
            maxLength={120}
            autoComplete="off"
            autoCapitalize="sentences"
            value={text}
            readOnly={p.pending}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
      )}
    </Frame>
  );
}

/** The question the server asked, in the words of the spec. A new question gets a new instance, so its steps start over. */
export function Question(p: QuestionProps) {
  switch (p.asked.code) {
    case 'VENDOR_NOT_FOUND':
      return <VendorQuestion {...p} />;
    case 'FOLDER_NOT_FOUND':
      return <FolderMissingQuestion {...p} />;
    case 'FOLDER_ARCHIVED':
      return <ArchivedQuestion {...p} />;
    case 'FILE_WITH_AMOUNT':
      return <FileWithAmountQuestion {...p} />;
    case 'AMOUNT_MISMATCH':
      return (
        <PlainQuestion
          {...p}
          title="Amounts do not match"
          confirmLabel="Attach anyway"
          backLabel="Go back"
          flag={{ confirmAmountMismatch: true }}
        />
      );
    case 'DUPLICATE_INVOICE':
      return (
        <PlainQuestion
          {...p}
          title="Possible duplicate"
          confirmLabel="File it anyway"
          backLabel="Cancel"
          flag={{ confirmDuplicate: true }}
        />
      );
    case 'MULTIPLE_RECEIPTS':
      return (
        <PlainQuestion
          {...p}
          title="More than one receipt"
          confirmLabel="Yes, include them"
          backLabel="Cancel"
          flag={{ confirmMultipleReceipts: true }}
        />
      );
  }
}
