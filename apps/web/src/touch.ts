/** Null asks the browser; true or false is a test's (or the demo's) answer. */
let forced: boolean | null = null;

/** For tests and the demo. Null goes back to asking the browser. */
export function setTouchFirst(value: boolean | null) {
  forced = value;
}

/**
 * True when the main way of pointing is a finger (a phone or tablet), not a mouse. Safe where the browser cannot be
 * asked (jsdom has no matchMedia): then it is false.
 */
export function isTouchFirst(): boolean {
  if (forced !== null) return forced;
  try {
    return typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}
