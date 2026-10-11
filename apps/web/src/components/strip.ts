import { useEffect, useRef } from 'react';

/**
 * For a row of buttons that scrolls sideways inside itself (the vendor buttons, the A to Z strip). Whenever `chosen`
 * changes, the pressed button is brought into view inside the row. Only the row moves: the page never does.
 */
export function useStripScroll<T extends HTMLElement>(chosen: unknown) {
  const strip = useRef<T>(null);
  useEffect(() => {
    const row = strip.current;
    const pressed = row?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!row || !pressed) return;
    const room = parseFloat(getComputedStyle(row).paddingLeft) || 0;
    const r = row.getBoundingClientRect();
    const b = pressed.getBoundingClientRect();
    if (b.left < r.left + room) row.scrollLeft -= r.left + room - b.left;
    else if (b.right > r.right - room) row.scrollLeft += b.right - (r.right - room);
  }, [chosen]);
  return strip;
}
