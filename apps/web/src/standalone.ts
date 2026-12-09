/**
 * Whether Manila is open as the iPhone's Home Screen app (full screen, no browser bar), and what changes there.
 * Nothing here is stored: it is read from the phone each time it is asked.
 */

let forced: boolean | null = null;

/** Only tests call this. `null` goes back to asking the phone. */
export function setStandalone(value: boolean | null): void {
  forced = value;
}

export function isStandalone(): boolean {
  if (forced !== null) return forced;
  try {
    if (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches) return true;
    // The iPhone's own flag; it is not in the standard, so the type has to be widened.
    return (navigator as Navigator & { standalone?: boolean }).standalone === true;
  } catch {
    return false;
  }
}

/** An iPhone, an iPod or an iPad, including an iPad that calls itself a Mac but has a touch screen. */
export function isAppleTouchBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (/iPhone|iPad|iPod/.test(navigator.userAgent)) return true;
  return /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1;
}

/**
 * Where links to stored files open. In a browser, a new tab. In the app, the same window: a new tab would open outside
 * the app, where the person is not signed in.
 */
export function fileLinkTarget(): '_blank' | undefined {
  return isStandalone() ? undefined : '_blank';
}

// Other browsers on an iPhone (they cannot add to the Home Screen, or word it differently) and the browsers inside other apps.
const NOT_SAFARI =
  /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|GSA\/|DuckDuckGo|YaBrowser|FBAN|FBAV|FB_IAB|Instagram|Line\/|Snapchat|Twitter|MicroMessenger|LinkedInApp|Pinterest|TikTok|musical_ly|; wv\)/;

/** Safari itself on an iPhone or iPad: the only place the Add to Home Screen tip is right. */
export function isAppleSafari(): boolean {
  if (!isAppleTouchBrowser()) return false;
  // A real Safari names itself "Safari/…"; the browsers built into other apps usually leave that out.
  return /Safari\//.test(navigator.userAgent) && !NOT_SAFARI.test(navigator.userAgent);
}

/** What a screen reader is told about a file link, to match where it opens. */
export function fileLinkNote(): string {
  return isStandalone() ? '(opens in this window)' : '(opens in a new tab)';
}

/**
 * True when the page before this one is one of Manila's own. React Router counts the pages of a visit in the history
 * state (`idx`), so 0 means this is the first page, whatever the browser history holds from before.
 */
export function hasEarlierPageInApp(): boolean {
  const idx = (window.history.state as { idx?: unknown } | null)?.idx;
  return typeof idx === 'number' && idx > 0;
}
