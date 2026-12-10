import { useStripScroll } from './strip.ts';

const LETTERS = Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i));

type Props = {
  /** The first letters (capitals) that some folder in the drawer starts with. */
  available: ReadonlySet<string>;
  selected: string | null;
  onSelect: (letter: string | null) => void;
};

/** All, then A to Z. A letter nothing starts with is switched off. */
export function LetterStrip({ available, selected, onSelect }: Props) {
  // On a phone the strip is one row that scrolls sideways inside itself, with the chosen letter kept in view.
  const strip = useStripScroll<HTMLDivElement>(selected);
  return (
    <div ref={strip} role="group" aria-label="Filter by first letter" className="letters strip">
      <button type="button" className="letters__button" aria-pressed={selected === null} onClick={() => onSelect(null)}>
        All
      </button>
      {LETTERS.map((l) => (
        <button
          key={l}
          type="button"
          className="letters__button"
          aria-pressed={selected === l}
          disabled={!available.has(l)}
          onClick={() => onSelect(l)}
        >
          {l}
        </button>
      ))}
    </div>
  );
}
