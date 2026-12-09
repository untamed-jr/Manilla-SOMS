import { afterEach, describe, expect, it, vi } from 'vitest';
import { fileLinkTarget, isAppleSafari, isAppleTouchBrowser, isStandalone, setStandalone } from './standalone.ts';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1';
const IPAD_AS_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36';

function pretend(options: {
  userAgent?: string;
  touchPoints?: number;
  platform?: string;
  standalone?: boolean;
  displayMode?: boolean | 'missing';
}) {
  const nav = {
    userAgent: options.userAgent ?? WINDOWS,
    maxTouchPoints: options.touchPoints ?? 0,
    platform: options.platform ?? 'Win32',
    standalone: options.standalone,
  };
  vi.stubGlobal('navigator', nav);
  vi.stubGlobal(
    'matchMedia',
    options.displayMode === 'missing'
      ? undefined
      : (q: string) => ({ matches: options.displayMode === true && q === '(display-mode: standalone)' }),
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

describe('isAppleSafari (who is shown the Home Screen tip)', () => {
  const AGENTS = {
    safariIphone: [IPHONE, 5, true],
    safariIpad: [
      'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
      5,
      true,
    ],
    safariIpadAsMac: [IPAD_AS_MAC, 5, true],
    chromeIphone: [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0.6099.119 Mobile/15E148 Safari/604.1',
      5,
      false,
    ],
    firefoxIphone: [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/121.0 Mobile/15E148 Safari/605.1.15',
      5,
      false,
    ],
    edgeIphone: [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 EdgiOS/120.0.2210.126 Mobile/15E148 Safari/605.1.15',
      5,
      false,
    ],
    operaIphone: [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 OPiOS/16.0.15 Mobile/15E148 Safari/9537.53',
      5,
      false,
    ],
    googleApp: [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) GSA/300.0.598994205 Mobile/15E148 Safari/604.1',
      5,
      false,
    ],
    facebookApp: [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/430.0.0.35.115;FBBV/500000;FBDV/iPhone14,2;FBMD/iPhone;FBSN/iOS;FBSV/17.0;FBSS/3;FBID/phone;FBLC/en_US;FBOP/5]',
      5,
      false,
    ],
    instagramApp: [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 300.0.0.12.103 (iPhone14,2; iOS 17_0; en_US; en-US; scale=3.00; 1170x2532; 500000000)',
      5,
      false,
    ],
    lineApp: [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/13.20.0',
      5,
      false,
    ],
    macSafari: [IPAD_AS_MAC, 0, false],
    windowsChrome: [WINDOWS, 0, false],
  } as const;
  it.each(Object.entries(AGENTS))('%s', (_name, [userAgent, touchPoints, expected]) => {
    pretend({ userAgent, touchPoints });
    expect(isAppleSafari()).toBe(expected);
  });
});
