import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useStripScroll } from './strip.ts';

/** jsdom has no layout, so the boxes are given by hand: the row is 300 wide and holds ten buttons of 100. */
function Row({ chosen }: { chosen: number }) {
  const row = useStripScroll<HTMLDivElement>(chosen);
  return (
    <div ref={row} data-testid="row" className="strip">
      {Array.from({ length: 10 }, (_, i) => (
        <button key={i} type="button" aria-pressed={i === chosen} data-index={i}>
          {i}
        </button>
      ))}
    </div>
  );
}

function giveLayout(row: HTMLElement) {
  const box = (left: number, width: number) =>
    ({ left, right: left + width, width, top: 0, bottom: 44, height: 44, x: left, y: 0, toJSON: () => ({}) }) as DOMRect;
  row.getBoundingClientRect = () => box(0, 300);
  Object.defineProperty(row, 'scrollWidth', { value: 1000 });
  Object.defineProperty(row, 'clientWidth', { value: 300 });
  for (const button of row.querySelectorAll<HTMLElement>('button')) {
    // Where each button sits now: its place in the row, less how far the row has scrolled.
    button.getBoundingClientRect = () => box(Number(button.dataset.index) * 100 - row.scrollLeft, 100);
  }
}

describe('useStripScroll', () => {
  it('scrolls the chosen button into view inside the row, without focus', () => {
    const { getByTestId, rerender } = render(<Row chosen={0} />);
    const row = getByTestId('row');
    giveLayout(row);
    expect(row.scrollLeft).toBe(0);

    rerender(<Row chosen={7} />); // button 7 sits at 700 to 800, outside the 300 wide row
    expect(document.activeElement).toBe(document.body);
    expect(row.scrollLeft).toBe(500); // now it ends at the row's right edge: 800 - 500 = 300

    rerender(<Row chosen={1} />); // button 1 is now at -400 to -300, off the left side
    expect(row.scrollLeft).toBe(100);
  });

  it('leaves the row alone when the chosen button is already in view', () => {
    const { getByTestId, rerender } = render(<Row chosen={0} />);
    const row = getByTestId('row');
    giveLayout(row);
    rerender(<Row chosen={2} />);
    expect(row.scrollLeft).toBe(0);
  });

  it('does nothing when no button is pressed', () => {
    const { getByTestId, rerender } = render(<Row chosen={-1} />);
    const row = getByTestId('row');
    giveLayout(row);
    rerender(<Row chosen={-2} />);
    expect(row.scrollLeft).toBe(0);
  });
});
