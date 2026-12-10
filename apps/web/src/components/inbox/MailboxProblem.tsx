type Props = {
  message: string;
  /** Only for a mailbox that is set up but cannot be reached: a button to ask again (spec 6.6). */
  onRetry?: () => void;
  busy?: boolean;
};

/** Says plainly that the mailbox cannot be used right now. The rest of Manila keeps working. */
export function MailboxProblem({ message, onRetry, busy = false }: Props) {
  return (
    <div role="alert" className="message message--note">
      <p>{message}</p>
      {onRetry && (
        <button type="button" className="button" disabled={busy} onClick={() => !busy && onRetry()}>
          Retry
        </button>
      )}
    </div>
  );
}
