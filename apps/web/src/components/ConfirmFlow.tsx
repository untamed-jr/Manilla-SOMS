import { useRef, useState, type ReactNode } from 'react';
import { ApiError } from '../api.ts';
import { Question, QUESTION_CODES, type Asked, type QuestionCode } from './FlowQuestions.tsx';

/**
 * The answers the person has given so far. The first request never carries one; each is added only after a yes, and
 * each answers only its own question. A screen that has `vendorName` here sends it instead of the vendor it typed.
 */
export type ConfirmFlags = {
  confirmNewVendor?: true;
  vendorName?: string;
  confirmDuplicate?: true;
  confirmMultipleReceipts?: true;
  confirmAmountMismatch?: true;
  confirmCreateFolder?: true;
  useFolderId?: string;
  confirmUnarchive?: true;
  confirmFileWithAmount?: true;
  noPaymentReason?: { code: 'card_refund' } | { code: 'other'; text: string };
};

export type ConfirmFlow<S> = {
  /** Sends the request with no answers. `snapshot` is what the request is about, kept and resent unchanged for every answer. */
  start: (snapshot: S) => void;
  busy: boolean;
  /** A refusal of the first request that is not a question, as the server worded it. */
  error: Error | null;
  /** Forgets that refusal, for a screen that offers another way after it. */
  clearError: () => void;
  /** The question to show, or null when there is none. Render it anywhere in the screen's output. */
  dialog: ReactNode;
};

type Options = {
  /** Words to show in place of the server's sentence for a question. */
  messages?: Partial<Record<QuestionCode, string>>;
};

const questionOf = (e: unknown): Asked | null =>
  e instanceof ApiError && (QUESTION_CODES as readonly string[]).includes(e.code)
    ? { code: e.code as QuestionCode, message: e.message, details: e.details }
    : null;

/** True when the server is asking the person something rather than refusing. */
export const isConfirmQuestion = (e: unknown): boolean => questionOf(e) !== null;

/**
 * Sends a request that can file something and asks the person each question the server raises. A yes adds that
 * answer to the ones already given and sends the same request again; Go back or Cancel sends nothing more. The server
 * decides every rule: this holds none, and any other refusal is shown as the server worded it.
 */
export function useConfirmFlow<T, S = void>(
  send: (flags: ConfirmFlags, snapshot: S) => Promise<T>,
  onDone: (result: T) => void,
  options: Options = {},
): ConfirmFlow<S> {
  const [asked, setAsked] = useState<(Asked & { key: number }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [answerError, setAnswerError] = useState<Error | null>(null);
  // The answers and the request they belong to. They live across the questions, and start() begins them again.
  const flags = useRef<ConfirmFlags>({});
  const snapshot = useRef<S>(undefined as S);
  const keys = useRef(0);
  // Set the moment a request begins, so a second click in the same instant cannot start another.
  const inFlight = useRef(false);
  const latest = useRef({ send, onDone });
  latest.current = { send, onDone };

  async function run(next: ConfirmFlags, fromAnswer: boolean) {
    inFlight.current = true;
    setBusy(true);
    setError(null);
    setAnswerError(null);
    try {
      const result = await latest.current.send(next, snapshot.current);
      setAsked(null);
      latest.current.onDone(result);
    } catch (e) {
      const question = questionOf(e);
      if (question) {
        // The answers are kept only once the server has accepted them and asked something else.
        flags.current = next;
        setAsked({ ...question, key: ++keys.current });
      } else if (fromAnswer) {
        setAnswerError(e instanceof Error ? e : new Error('Something went wrong. Please try again.'));
      } else {
        setError(e instanceof Error ? e : new Error('Something went wrong. Please try again.'));
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const dialog = asked && (
    <Question
      key={asked.key}
      asked={asked}
      message={options.messages?.[asked.code]}
      pending={busy}
      error={answerError}
      answer={(add) => {
        if (!inFlight.current) void run({ ...flags.current, ...add }, true);
      }}
      back={() => {
        if (inFlight.current) return;
        flags.current = {};
        setAnswerError(null);
        setAsked(null);
      }}
    />
  );
  return {
    start(chosen) {
      if (inFlight.current) return;
      flags.current = {};
      snapshot.current = chosen;
      void run({}, false);
    },
    busy,
    error,
    clearError: () => setError(null),
    dialog,
  };
}
