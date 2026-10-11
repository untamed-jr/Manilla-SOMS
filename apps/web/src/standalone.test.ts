import { afterEach, describe, expect, it, vi } from 'vitest';
import { fileLinkTarget, isAppleTouchBrowser, isStandalone, setStandalone } from './standalone.ts';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1';
const IPAD_AS_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36';

function pretend(options: { userAgent?: string; touchPoints?: number; platform?: string; standalone?: boolean; displayMode?: boolean | 'missing' }) {
  const nav = { userAgent: options.userAgent ?? WINDOWS, maxTouchPoints: options.touchPoints ?? 0, platform: options.platform ?? 'Win32', standalone: options.standalone };
  vi.stubGlobal('navigator', nav);
  vi.stubGlobal(
    'matchMedia',
    options.displayMode === 'missing' ? undefined : (q: string) => ({ matches: options.displayMode === true && q === '(display-mode: standalone)' }),
  );
}

afterEach(() => {
  setStandalone(null);
  vi.unstubAllGlobals();
});

describe('isStandalone', () => {
  it('is true from the display-mode media query', () => {
    pretend({ displayMode: true });
    expect(isStandalone()).toBe(true);
  });
  it("is true from the iPhone's own navigator.standalone flag", () => {
    pretend({ displayMode: false, standalone: true });
    expect(isStandalone()).toBe(true);
  });
  it('is false in a normal browser, and safe where either check is missing', () => {
    pretend({ displayMode: false, standalone: false });
    expect(isStandalone()).toBe(false);
    pretend({ displayMode: 'missing' });
    expect(isStandalone()).toBe(false);
    vi.stubGlobal('navigator', {});
    expect(isStandalone()).toBe(false);
  });
  it('can be set by a test, and set back', () => {
    pretend({ displayMode: false });
    setStandalone(true);
    expect(isStandalone()).toBe(true);
    setStandalone(false);
    pretend({ displayMode: true });
    expect(isStandalone()).toBe(false);
    setStandalone(null);
    expect(isStandalone()).toBe(true);
  });
});

describe('isAppleTouchBrowser', () => {
  it('knows an iPhone, and an iPad that calls itself a Mac with a touch screen', () => {
    pretend({ userAgent: IPHONE, touchPoints: 5, platform: 'iPhone' });
    expect(isAppleTouchBrowser()).toBe(true);
    pretend({ userAgent: IPAD_AS_MAC, touchPoints: 5, platform: 'MacIntel' });
    expect(isAppleTouchBrowser()).toBe(true);
  });
  it('does not take a Mac without a touch screen, or a Windows computer, for one', () => {
    pretend({ userAgent: IPAD_AS_MAC, touchPoints: 0, platform: 'MacIntel' });
    expect(isAppleTouchBrowser()).toBe(false);
    pretend({ userAgent: WINDOWS, touchPoints: 10, platform: 'Win32' });
    expect(isAppleTouchBrowser()).toBe(false);
  });
});

describe('fileLinkTarget', () => {
  it('opens files in a new tab in a browser and in the same window in the app', () => {
    pretend({ displayMode: false });
    expect(fileLinkTarget()).toBe('_blank');
    pretend({ displayMode: true });
    expect(fileLinkTarget()).toBeUndefined();
  });
});
