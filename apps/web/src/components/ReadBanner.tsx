import {
  KEEP_AS_ONE_LABEL,
  makeSeparateLabel,
  READ_BUSY_MESSAGE,
  READ_FILLED_MESSAGE,
  READ_FROM_PICTURE_MESSAGE,
  READ_NOTHING_MESSAGE,
  READING_MESSAGE,
  splitOfferMessage,
} from '@manila/shared';
import type { ReadingState } from '../reading.ts';

/** The person's answer to "this PDF seems to hold 2 documents" (spec 5.1). Shown only until they choose. */
type SplitOffer = { onSplit: () => void; onKeep: () => void };

/**
 * One line above the boxes saying what Manila is doing or did. Nothing is shown when there is no reading. With `offer`,
 * a reading that found several documents offers to make them separate documents, and fills nothing until answered.
 */
export function ReadBanner({ state, reading, filled, offer }: ReadingState & { filled: boolean; offer?: SplitOffer }) {
  if (state === 'off') return null;
  if (state === 'reading' || reading === null)
    return (
      <p role="status" className="muted">
        {READING_MESSAGE}
      </p>
    );
  if (reading.status === 'busy')
    return (
      <p role="status" className="muted">
        {READ_BUSY_MESSAGE}
      </p>
    );
  if (reading.status === 'nothing')
    return (
      <p role="status" className="muted">
        {READ_NOTHING_MESSAGE}
      </p>
    );
  if (offer && reading.parts && reading.parts.length > 1) {
    return (
      <>
        <p role="status" className="muted">
          {splitOfferMessage(reading.parts.map((p) => ({ first: p.first, last: p.last, type: p.type, number: p.fields.number })))}
        </p>
        <div className="dialog__actions">
          <button type="button" className="button button--light" onClick={offer.onKeep}>
            {KEEP_AS_ONE_LABEL}
          </button>
          <button type="button" className="button" onClick={offer.onSplit}>
            {makeSeparateLabel(reading.parts.length)}
          </button>
        </div>
      </>
    );
  }
  // A reading that put nothing on screen (an Other document, or every box already typed) says nothing.
  if (!filled) return null;
  return (
    <p role="status" className="muted">
      {READ_FILLED_MESSAGE}
      {reading.fromPicture && (
        <>
          {' '}
          <span>{READ_FROM_PICTURE_MESSAGE}</span>
        </>
      )}
    </p>
  );
}
