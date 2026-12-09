// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Chromium reports env(safe-area-inset-*) as 0, so the browser journeys cannot see these. A real iPhone is the only
 * place they matter, so the words are checked here instead.
 */
const web = join(__dirname, '..');
const read = (path: string) => readFileSync(join(web, path), 'utf8');
const viewportOf = (html: string) => /<meta\s+name="viewport"\s+content="([^"]*)"/.exec(html)?.[1] ?? '';

describe.each(['index.html', 'demo.html'])('%s viewport', (page) => {
  const content = viewportOf(read(page));
  it('asks for the whole screen and a screen that shrinks with the keyboard', () => {
    expect(content).toContain('width=device-width');
    expect(content).toContain('initial-scale=1');
    expect(content).toContain('viewport-fit=cover');
    expect(content).toContain('interactive-widget=resizes-content');
  });
  it('never stops a person pinching to zoom', () => {
    expect(content).not.toMatch(/user-scalable/);
    expect(content).not.toMatch(/maximum-scale/);
  });
});

describe('the stylesheet', () => {
  const css = read('src/theme.css');
  it('lets a person pinch to zoom inside a dialog', () => {
    const rule = (selector: string) => new RegExp(`(?:^|\\n)${selector.replace('.', '\\.')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
    for (const selector of ['.dialog-backdrop', '.dialog']) {
      const touch = /touch-action:\s*([^;]*);/.exec(rule(selector))?.[1] ?? '';
      expect(touch, `${selector} touch-action`).toContain('pinch-zoom');
    }
  });
  it('keeps the top bar below the status bar and the footer above the home bar', () => {
    expect(css).toMatch(/padding:[^;]*env\(safe-area-inset-top\)/);
    expect(css).toMatch(/padding:[^;]*env\(safe-area-inset-bottom\)/);
  });
  it('keeps the sides clear of the notch', () => {
    expect(css).toContain('env(safe-area-inset-left)');
    expect(css).toContain('env(safe-area-inset-right)');
  });
  it('keeps the sticky Open Bills folder below the status bar', () => {
    const rule = /\.open-bills-folder\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(/top:\s*([^;]*);/.exec(rule)?.[1] ?? '').toContain('env(safe-area-inset-top)');
  });
  it('stops keyboard focus below the sticky Open Bills folder and above the bar of ticked bills', () => {
    expect(css).toMatch(
      /html:has\(\.open-bills-folder\)\s*\{[^}]*scroll-padding-top:[^;]*env\(safe-area-inset-top\)[^;]*var\(--sticky-folder-height/,
    );
    expect(css).toMatch(/html\s*\{\s*scroll-padding-bottom:[^;]*var\(--attach-bar-room/);
  });
  it('keeps the bottom bar of ticked bills above the home bar and clear of the notch', () => {
    const phone = /@media \(max-width: 719px\) \{\s*\.attach-bar\[data-ticked='true'\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(phone).toMatch(/position:\s*fixed/);
    expect(phone).toMatch(/bottom:\s*0/);
    expect(phone).toContain('env(safe-area-inset-bottom)');
    expect(phone).toContain('var(--edge-left)');
    expect(phone).toContain('var(--edge-right)');
  });
});
