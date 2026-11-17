import { READ_BUSY_MESSAGE, READ_FILLED_MESSAGE, READ_FROM_PICTURE_MESSAGE, READ_NOTHING_MESSAGE, READING_MESSAGE } from '@manila/shared';
import type { ReadingState } from '../reading.ts';

/** One line above the boxes saying what Manila is doing or did. Nothing is shown when there is no reading. */
export function ReadBanner({ state, reading, filled }: ReadingState & { filled: boolean }) {
  if (state === 'off') return null;
  if (state === 'reading' || reading === null) return <p role="status" className="muted">{READING_MESSAGE}</p>;
  if (reading.status === 'busy') return <p role="status" className="muted">{READ_BUSY_MESSAGE}</p>;
  if (reading.status === 'nothing') return <p role="status" className="muted">{READ_NOTHING_MESSAGE}</p>;
  // A reading that put nothing on screen (an Other document, or every box already typed) says nothing.
  if (!filled) return null;
  return (
    <p role="status" className="muted">
      {READ_FILLED_MESSAGE}
      {reading.fromPicture && <> <span>{READ_FROM_PICTURE_MESSAGE}</span></>}
    </p>
  );
}
