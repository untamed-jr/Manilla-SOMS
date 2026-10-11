import { expect, type Page } from '@playwright/test';

/** What one measurement in the page found wrong. */
type Problem = string;

const TAP_TARGETS = [
  'button',
  'select',
  'summary',
  '[role=button]',
  '[role=tab]',
  'input:not([type=checkbox]):not([type=radio]):not([type=file])',
  // Links in navigation, menus, rows of actions and the crumb. A link inside a sentence is exempt.
  'nav a',
  '[class*=menu] a',
  '[class*=actions] a',
  '.crumb a',
].join(',');

/**
 * Checks the page in front of it the way a thumb would meet it. Run it on a phone-sized browser. It checks that:
 *  - the page does not scroll sideways;
 *  - every visible button, link in a menu or row of actions, select and text box is at least 44 by 44 pixels
 *    (a tick box or radio button counts through its label, which is what is tapped; a file box through its Choose button);
 *  - every visible text box shows text at least 16 pixels high, so an iPhone does not zoom in on it.
 * It names each element that fails.
 */
export async function expectPhoneFriendly(page: Page, where: string) {
  const problems = await page.evaluate((selector): Problem[] => {
    const found: Problem[] = [];
    const visible = (el: Element) => {
      const box = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return box.width > 0 && box.height > 0 && style.visibility !== 'hidden';
    };
    // Off-screen text for screen readers (the .sr-only class) is not something a thumb meets.
    const hiddenForSight = (el: Element) => el.closest('.sr-only') !== null && el.getBoundingClientRect().width <= 1;
    const name = (el: Element) => {
      const label = el.getAttribute('aria-label') ?? (el as HTMLElement).innerText ?? '';
      return `<${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : ''}> "${label.trim().slice(0, 40)}"`;
    };

    const root = document.documentElement;
    if (root.scrollWidth > window.innerWidth) found.push(`the page scrolls sideways (${root.scrollWidth} wide in a ${window.innerWidth} wide window)`);

    for (const el of Array.from(document.querySelectorAll(selector))) {
      if (!visible(el) || hiddenForSight(el)) continue;
      const box = el.getBoundingClientRect();
      if (box.width < 43.5 || box.height < 43.5) found.push(`${name(el)} is ${Math.round(box.width)} by ${Math.round(box.height)}, under 44 by 44`);
    }
    for (const el of Array.from(document.querySelectorAll('input[type=checkbox], input[type=radio]'))) {
      if (!visible(el)) continue;
      const tapped = el.closest('label') ?? el;
      const box = tapped.getBoundingClientRect();
      if (box.height < 43.5 || box.width < 43.5) found.push(`${name(tapped)} (tick box) is ${Math.round(box.width)} by ${Math.round(box.height)}, under 44 by 44`);
    }
    for (const el of Array.from(document.querySelectorAll('input, select, textarea'))) {
      if (!visible(el) || hiddenForSight(el)) continue;
      const size = parseFloat(getComputedStyle(el).fontSize);
      if (size < 16) found.push(`${name(el)} shows ${size}px text, under 16px`);
    }
    // Anything that sticks out past the right edge, whatever hides it.
    for (const el of Array.from(document.querySelectorAll('main *, header *, footer *'))) {
      if (!visible(el) || hiddenForSight(el)) continue;
      const box = el.getBoundingClientRect();
      if (box.right > window.innerWidth + 1) found.push(`${name(el)} reaches ${Math.round(box.right)}, past the ${window.innerWidth} wide window`);
    }
    return found;
  }, TAP_TARGETS);
  expect(problems, `${where} on a phone`).toEqual([]);
}
