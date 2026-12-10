import type { BillHold } from '@manila/shared';
import { formatMoment } from '../format.ts';

export const HOLD_TAG = 'DO NOT PAY';
/** The plain reason a held bill cannot be ticked. */
export const HOLD_REASON = 'On hold: DO NOT PAY';

/** The DO NOT PAY tag (a word, not only a colour) with who asked, the notes, and who marked it and when. */
export function HoldNotice({ hold, id, canFile }: { hold: BillHold; id?: string; canFile?: boolean }) {
  return (
    <div className="hold" id={id}>
      <span className="hold__tag">{HOLD_TAG}</span>
      <p className="hold__line">Asked for by {hold.askedBy}</p>
      {hold.notes && <p className="hold__line">Notes: {hold.notes}</p>}
      <p className="hold__line muted">
        Marked by {hold.byName} on {formatMoment(hold.at, true)}
      </p>
      {canFile && <p className="hold__line">{HOLD_REASON}. It cannot be ticked for a receipt until the hold is cleared.</p>}
    </div>
  );
}
