import { ACCEPT_SUGGESTIONS_LABEL } from '@manila/shared';

/** The button that ticks the suggested bills that are on offer. Shown only when there are some; it never saves anything. */
export function AcceptSuggestions({ ids, onAccept, disabled }: { ids: string[]; onAccept: (ids: string[]) => void; disabled: boolean }) {
  if (ids.length === 0) return null;
  return (
    <p>
      <button type="button" className="button button--light" disabled={disabled} onClick={() => onAccept(ids)}>
        {ACCEPT_SUGGESTIONS_LABEL}
      </button>
    </p>
  );
}
