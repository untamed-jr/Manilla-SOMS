import { formatCents, formatCentsOrNote } from '../format.ts';

/** An amount in dollars. A credit below zero is shown as "-$125.00" but read out as "credit of $125.00". */
export function Amount({ cents }: { cents: number }) {
  const shown = formatCentsOrNote(cents);
  if (!Number.isSafeInteger(cents) || cents >= 0) return <>{shown}</>;
  return (
    <>
      <span aria-hidden="true">{shown}</span>
      <span className="sr-only">credit of {formatCents(-cents)}</span>
    </>
  );
}
