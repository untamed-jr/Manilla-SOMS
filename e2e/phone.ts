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
    if (root.scrollWidth > window.innerWidth)
      found.push(`the page scrolls sideways (${root.scrollWidth} wide in a ${window.innerWidth} wide window)`);

    for (const el of Array.from(document.querySelectorAll(selector))) {
      if (!visible(el) || hiddenForSight(el)) continue;
      const box = el.getBoundingClientRect();
      if (box.width < 43.5 || box.height < 43.5)
        found.push(`${name(el)} is ${Math.round(box.width)} by ${Math.round(box.height)}, under 44 by 44`);
    }
    for (const el of Array.from(document.querySelectorAll('input[type=checkbox], input[type=radio]'))) {
      if (!visible(el)) continue;
      const tapped = el.closest('label') ?? el;
      const box = tapped.getBoundingClientRect();
      if (box.height < 43.5 || box.width < 43.5)
        found.push(`${name(tapped)} (tick box) is ${Math.round(box.width)} by ${Math.round(box.height)}, under 44 by 44`);
    }
    for (const el of Array.from(document.querySelectorAll('input, select, textarea'))) {
      if (!visible(el) || hiddenForSight(el)) continue;
      const size = parseFloat(getComputedStyle(el).fontSize);
      if (size < 16) found.push(`${name(el)} shows ${size}px text, under 16px`);
    }
    // A sideways-scrolling row (vendor buttons, A to Z) is allowed to be wider than the screen inside itself, so its
    // contents are not measured against the window; the row itself must fit, and scroll on its own.
    for (const strip of Array.from(document.querySelectorAll('.strip'))) {
      const box = strip.getBoundingClientRect();
      if (box.left < -0.5 || box.right > window.innerWidth + 1)
        found.push(
          `${name(strip)} (sideways row) is ${Math.round(box.left)} to ${Math.round(box.right)} in a ${window.innerWidth} wide window`,
        );
      if (getComputedStyle(strip).overflowX !== 'auto') found.push(`${name(strip)} (sideways row) does not scroll by itself`);
    }
    // Anything that sticks out past the right edge, whatever hides it.
    for (const el of Array.from(document.querySelectorAll('main *, header *, footer *, [role=dialog] *'))) {
      if (!visible(el) || hiddenForSight(el) || el.closest('.strip')) continue;
      const box = el.getBoundingClientRect();
      if (box.right > window.innerWidth + 1)
        found.push(`${name(el)} reaches ${Math.round(box.right)}, past the ${window.innerWidth} wide window`);
    }
    return found;
  }, TAP_TARGETS);
  expect(problems, `${where} on a phone`).toEqual([]);
}

/**
 * A dialog on a phone is a sheet: it fills the visible screen from edge to edge, its title is at the top, its buttons
 * (the ones in `.dialog__actions`) are fully on screen at the bottom, and nothing in it scrolls sideways. `keyboard` says
 * the on-screen keyboard is up, so the visible screen is shorter (see `withKeyboard`).
 */
export async function expectSheetFitsPhone(page: Page, name: string | RegExp, where: string) {
  const sheet = page.getByRole('dialog', { name });
  await expect(sheet, `${where} is open`).toBeVisible();
  const found = await sheet.evaluate((el): Problem[] => {
    const problems: string[] = [];
    const vv = window.visualViewport;
    const width = window.innerWidth;
    const height = vv ? vv.height : window.innerHeight;
    const box = el.getBoundingClientRect();
    if (Math.abs(box.left) > 1 || Math.abs(box.width - width) > 1)
      problems.push(`the sheet is ${Math.round(box.width)} wide at ${Math.round(box.left)}, not the full ${width}`);
    if (Math.abs(box.top) > 1 || Math.abs(box.height - height) > 1)
      problems.push(`the sheet is ${Math.round(box.height)} high at ${Math.round(box.top)}, not the visible ${Math.round(height)}`);
    if (el.scrollWidth > el.clientWidth) problems.push(`the sheet scrolls sideways (${el.scrollWidth} in ${el.clientWidth})`);
    if (document.documentElement.scrollWidth > width) problems.push('the page scrolls sideways');
    const title = el.querySelector('.dialog__title')?.getBoundingClientRect();
    if (!title || title.top < -1 || title.top > 1) problems.push('the title is not at the top of the screen');
    const actions = el.querySelector('.dialog__actions');
    if (!actions) problems.push('there is no row of buttons');
    else {
      for (const b of Array.from(actions.querySelectorAll('button'))) {
        const r = b.getBoundingClientRect();
        if (r.bottom > height + 0.5 || r.top < 0 || r.right > width + 0.5 || r.left < -0.5)
          problems.push(
            `the button "${b.textContent?.trim()}" is not fully on screen (${Math.round(r.top)} to ${Math.round(r.bottom)} of ${Math.round(height)})`,
          );
      }
    }
    const style = (node: Element, prop: string) => getComputedStyle(node).getPropertyValue(prop);
    if (style(document.documentElement, 'overflow') !== 'hidden' || style(document.body, 'overflow') !== 'hidden')
      problems.push('the page behind can still scroll');
    if (style(el, 'overscroll-behavior') !== 'contain contain' && style(el, 'overscroll-behavior') !== 'contain')
      problems.push('the sheet lets a drag pull the page behind it');
    const touch = style(el, 'touch-action');
    if (!touch.includes('pinch-zoom') || !touch.includes('pan-y'))
      problems.push(`the sheet's touch-action is "${touch}": it must allow scrolling and pinch-zoom`);
    return problems;
  });
  expect(found, `${where}: the sheet on a phone`).toEqual([]);
  await expectPhoneFriendly(page, where);
}

/**
 * Makes the visible screen shorter, the way an on-screen keyboard does on an Android phone (the page is resized, which
 * is what interactive-widget=resizes-content asks for). An iPhone's keyboard is not this: see the owner checklist.
 */
export async function withKeyboard(page: Page, run: () => Promise<void>) {
  const full = page.viewportSize();
  if (!full) throw new Error('This test needs a phone-sized browser.');
  await page.setViewportSize({ width: full.width, height: Math.round(full.height * 0.5) });
  try {
    await run();
  } finally {
    await page.setViewportSize(full);
  }
}
