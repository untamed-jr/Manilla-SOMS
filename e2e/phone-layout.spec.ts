import { expect, test, type Page } from '@playwright/test';
import { pdf, PASSWORD } from './helpers.ts';
import { expectPhoneFriendly, expectSheetFitsPhone, withKeyboard } from './phone.ts';

/**
 * Every screen on a phone: 390 wide in the "phone" project and 320 wide in "small-phone". The two projects share one
 * server, so each one files its own vendor (the project's name is part of it) and its own invoice numbers.
 * The dialogs further down are sheets the full height of the visible screen, checked with the keyboard down and up.
 */
test.describe.configure({ mode: 'serial' });

const project = () => test.info().project.name;
const vendor = () => `Westbrook Orthotic and Mobility Equipment Distributors ${project()}`;
const tag = () => (project() === 'phone' ? 'PH' : 'SP');

/** On a phone the links, the name and Sign out are behind the Menu button. */
async function openMenu(page: Page) {
  const menu = page.getByRole('button', { name: 'Menu' });
  await expect(menu).toBeVisible();
  if ((await menu.getAttribute('aria-expanded')) !== 'true') await menu.tap();
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
}

async function signInOnPhone(page: Page, who: 'admin' | 'filer') {
  await page.goto('/login');
  await page.getByLabel('Username').fill(`e2e-${who}`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Your filing cabinet' })).toBeVisible();
}

async function goTo(page: Page, link: string, heading: string) {
  await openMenu(page);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: link }).tap();
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
}

async function addInvoice(page: Page, number: string, newVendor: boolean) {
  await page.getByRole('button', { name: 'Add document' }).tap();
  const dialog = page.getByRole('dialog', { name: 'Add document' });
  await dialog.getByLabel('Choose a file').setInputFiles(await pdf(`Invoice ${number}`));
  await dialog.getByRole('radio', { name: 'Invoice' }).check();
  await dialog.getByLabel('Vendor').fill(vendor());
  await dialog.getByLabel('Invoice number').fill(number);
  await dialog.getByLabel('Invoice date').fill('2026-12-18');
  await dialog.getByLabel('Total', { exact: true }).fill('125.00');
  await dialog.getByRole('button', { name: 'Save' }).tap();
  if (newVendor) await page.getByRole('dialog', { name: 'Which vendor?' }).getByRole('button', { name: 'Create new vendor' }).tap();
  await expect(page.getByRole('dialog')).toBeHidden();
}

test('every screen fits a phone', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expectPhoneFriendly(page, 'Sign in');

  await signInOnPhone(page, 'filer');
  await expectPhoneFriendly(page, 'Home (empty)');

  // Three invoices with a long vendor name; two get a receipt, so there is a drawer, a folder and an open bill.
  await goTo(page, 'Open Bills', 'Open Bills');
  const [one, two, three] = [`${tag()}-1001`, `${tag()}-1002`, `${tag()}-1003`];
  await addInvoice(page, one, true);
  await addInvoice(page, two, false);
  await addInvoice(page, three, false);
  await expect(page.getByText(three, { exact: true })).toBeVisible();
  await expectPhoneFriendly(page, 'Open Bills');

  await page.getByRole('checkbox', { name: `Select invoice ${one} from ${vendor()}` }).check();
  await page.getByRole('checkbox', { name: `Select invoice ${two} from ${vendor()}` }).check();
  await page.getByRole('button', { name: 'Attach receipt' }).tap();
  const attach = page.getByRole('dialog', { name: 'Attach receipt' });
  await attach.getByLabel('Receipt file').setInputFiles(await pdf(`Receipt ${project()}`));
  await attach.getByLabel(/Payment date/).fill('2027-01-14');
  await attach.getByLabel(/Amount paid/).fill('250.00');
  await attach.getByRole('button', { name: 'Attach and file' }).tap();
  // The vendor has no 2027 folder yet, so Manila asks before making one.
  await page.getByRole('dialog', { name: 'No folder yet' }).getByRole('button', { name: 'Create the folder' }).tap();
  await expect(page.getByText(`Filed in the ${vendor()} folder for 2027.`)).toBeVisible();

  await goTo(page, 'Home', 'Your filing cabinet');
  await expectPhoneFriendly(page, 'Home');

  await page.getByRole('link', { name: /^2027/ }).tap();
  await expect(page.getByRole('heading', { level: 1, name: /2027/ })).toBeVisible();
  await expectPhoneFriendly(page, 'Drawer');

  await page.getByRole('link', { name: new RegExp(`^${vendor()}`) }).tap();
  await expect(page.getByRole('heading', { level: 1, name: vendor() })).toBeVisible();
  await expectPhoneFriendly(page, 'Folder');

  await goTo(page, 'Trash', 'Trash');
  await expectPhoneFriendly(page, 'Trash');
});

test('an admin sees Users and Audit fit a phone', async ({ page }) => {
  await signInOnPhone(page, 'admin');
  await goTo(page, 'Users', 'Users');
  await expectPhoneFriendly(page, 'Users');
  await goTo(page, 'Audit', 'Audit');
  await expect(page.locator('.audit tbody tr').first()).toBeVisible();
  await expectPhoneFriendly(page, 'Audit');
});

test('the Menu reaches every screen and closes after a choice', async ({ page }) => {
  await signInOnPhone(page, 'filer');
  const menu = page.getByRole('button', { name: 'Menu' });
  const nav = page.getByRole('navigation', { name: 'Main' });

  // Closed, the links are out of the way; open, each one is there once.
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await expect(nav).toBeHidden();
  await menu.tap();
  await expect(nav).toBeVisible();
  await expect(nav.getByRole('link')).toHaveText(['Home', 'Open Bills', 'Trash']);
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await expectPhoneFriendly(page, 'the open Menu');

  // Choosing a link goes there and closes the Menu.
  await nav.getByRole('link', { name: 'Open Bills' }).tap();
  await expect(page.getByRole('heading', { level: 1, name: 'Open Bills' })).toBeVisible();
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await expect(nav).toBeHidden();

  // Escape closes it and puts focus back on Menu; a tap on the page closes it too.
  await menu.tap();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await expect(menu).toBeFocused();
  await menu.tap();
  await page.getByRole('heading', { level: 1, name: 'Open Bills' }).tap();
  await expect(menu).toHaveAttribute('aria-expanded', 'false');

  // Sign out is in the Menu too.
  await menu.tap();
  await page.getByRole('button', { name: 'Sign out' }).tap();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
});

test.describe('at computer width', () => {
  test.use({ viewport: { width: 1024, height: 700 }, isMobile: false, hasTouch: false });
  test('the top bar shows its links and no Menu button', async ({ page }) => {
    await signInOnPhone(page, 'filer');
    await expect(page.getByRole('button', { name: 'Menu' })).toBeHidden();
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link')).toHaveText(['Home', 'Open Bills', 'Trash']);
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  });
});

/** Opens Add document with a file chosen and the type picked. */
async function openAdd(page: Page, type: 'Invoice' | 'Receipt' | 'Credit memo' | 'Other document') {
  await page.getByRole('button', { name: 'Add document' }).tap();
  const dialog = page.getByRole('dialog', { name: 'Add document' });
  await dialog.getByLabel('Choose a file').setInputFiles(await pdf(`Sheet ${type}`));
  await dialog.getByRole('radio', { name: type }).check();
  return dialog;
}

test.describe('dialogs on a phone', () => {
  test.beforeEach(async ({ page }) => {
    await signInOnPhone(page, 'filer');
    await goTo(page, 'Open Bills', 'Open Bills');
  });

  for (const type of ['Invoice', 'Receipt', 'Credit memo', 'Other document'] as const) {
    test(`Add document (${type}) fills the screen, fits, and keeps Save in sight with the keyboard up`, async ({ page }) => {
      const dialog = await openAdd(page, type);
      await expectSheetFitsPhone(page, 'Add document', `Add document, ${type}`);
      // The last box on the sheet, and the keyboard coming up for it.
      const last = type === 'Other document' ? dialog.getByLabel('What is it?') : dialog.getByLabel(type === 'Receipt' ? 'Amount' : /^(Total|Amount)$/);
      await withKeyboard(page, async () => {
        await last.tap();
        await expect(last).toBeFocused();
        await expectSheetFitsPhone(page, 'Add document', `Add document, ${type}, keyboard up`);
        // The box being typed in is on the visible screen, not under the keyboard or the buttons.
        const inView = await last.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const bar = document.querySelector('.dialog__actions')!.getBoundingClientRect();
          return r.top >= 0 && r.bottom <= bar.top + 1;
        });
        expect(inView, 'the box being typed in is above the buttons').toBe(true);
        await expect(dialog.getByRole('button', { name: 'Save' })).toBeInViewport({ ratio: 1 });
      });
    });
  }

  test('a tall Add document scrolls inside the sheet while the buttons stay put', async ({ page }) => {
    const dialog = await openAdd(page, 'Invoice');
    await withKeyboard(page, async () => {
      const save = dialog.getByRole('button', { name: 'Save' });
      const sheet = page.getByRole('dialog');
      await expect(save).toBeInViewport({ ratio: 1 });
      const before = await save.boundingBox();
      const titleBefore = await sheet.locator('.dialog__title').boundingBox();
      // A real wheel turn over the sheet, as a finger drag would be: the boxes move, the buttons and title do not.
      await page.mouse.move(40, 150);
      await page.mouse.wheel(0, 400);
      await expect.poll(() => sheet.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
      expect(await save.boundingBox()).toEqual(before);
      expect(await sheet.locator('.dialog__title').boundingBox()).toEqual(titleBefore);
      await expect(page.locator('html')).toHaveJSProperty('scrollTop', 0);
    });
  });

  test('an amount typed as 11 reads 11.00 after tapping the next box, and is sent as 1100', async ({ page }) => {
    const dialog = await openAdd(page, 'Invoice');
    await dialog.getByLabel('Vendor').fill(vendor());
    await dialog.getByLabel('Invoice number').fill(`${tag()}-AMT`);
    await dialog.getByLabel('Invoice date').fill('2026-12-18');
    const total = dialog.getByLabel('Total', { exact: true });
    await total.tap();
    await page.keyboard.type('11');
    await dialog.getByLabel('PO number (optional)').tap();
    await expect(total).toHaveValue('11.00');
    // Nothing is stored: the request is stopped on its way out, after reading what the screen sent.
    let sent = '';
    await page.route('**/api/documents', async (route) => {
      sent = route.request().postData() ?? '';
      await route.abort();
    });
    await dialog.getByRole('button', { name: 'Save' }).tap();
    await expect.poll(() => sent).toContain('"totalCents":1100');
    await page.unroute('**/api/documents');
  });

  test('the keyboards suit each box on a phone', async ({ page }) => {
    const dialog = await openAdd(page, 'Invoice');
    const attrs = (name: string, exact = false) => dialog.getByLabel(name, { exact }).evaluate((el) => ({
      inputmode: el.getAttribute('inputmode'), capitalize: el.getAttribute('autocapitalize'), correct: el.getAttribute('autocorrect'), next: el.getAttribute('enterkeyhint'), type: el.getAttribute('type'),
    }));
    expect(await attrs('Vendor')).toMatchObject({ capitalize: 'words', correct: 'off', next: 'next' });
    expect(await attrs('Invoice number')).toMatchObject({ capitalize: 'characters', correct: 'off', inputmode: 'text' });
    expect(await attrs('Total', true)).toMatchObject({ inputmode: 'decimal' });
    expect(await attrs('Invoice date')).toMatchObject({ type: 'date' });
  });

  test('Enter in a box does not save', async ({ page }) => {
    const dialog = await openAdd(page, 'Invoice');
    let posted = 0;
    await page.route('**/api/documents', (route) => {
      posted++;
      return route.abort();
    });
    await dialog.getByLabel('Vendor').fill(vendor());
    await dialog.getByLabel('Invoice number').fill(`${tag()}-ENT`);
    await dialog.getByLabel('Invoice number').press('Enter');
    await dialog.getByLabel('Total', { exact: true }).fill('3.00');
    await dialog.getByLabel('Total', { exact: true }).press('Enter');
    expect(posted).toBe(0);
    await expect(dialog).toBeVisible();
    await page.unroute('**/api/documents');
  });

  test('Edit details fits the screen and keeps Save in sight with the keyboard up', async ({ page }) => {
    const three = `${tag()}-1003`;
    await page.locator('li', { hasText: three }).getByRole('button', { name: /^Edit details/ }).tap();
    const dialog = page.getByRole('dialog', { name: 'Edit details' });
    await expectSheetFitsPhone(page, 'Edit details', 'Edit details');
    await withKeyboard(page, async () => {
      await dialog.getByLabel('PO number (optional)').tap();
      await expectSheetFitsPhone(page, 'Edit details', 'Edit details, keyboard up');
      await expect(dialog.getByRole('button', { name: 'Save' })).toBeInViewport({ ratio: 1 });
    });
    await dialog.getByRole('button', { name: 'Cancel' }).tap();
    await expect(dialog).toBeHidden();
  });

  test('Attach receipt fits the screen and keeps its button in sight with the keyboard up', async ({ page }) => {
    await page.getByRole('checkbox', { name: `Select invoice ${tag()}-1003 from ${vendor()}` }).check();
    await page.getByRole('button', { name: 'Attach receipt' }).tap();
    const dialog = page.getByRole('dialog', { name: 'Attach receipt' });
    await expectSheetFitsPhone(page, 'Attach receipt', 'Attach receipt, no file yet');
    await dialog.getByLabel('Receipt file').setInputFiles(await pdf(`Sheet receipt ${project()}`));
    await expectSheetFitsPhone(page, 'Attach receipt', 'Attach receipt, a file chosen');
    await withKeyboard(page, async () => {
      await dialog.getByLabel(/Amount paid/).tap();
      await expectSheetFitsPhone(page, 'Attach receipt', 'Attach receipt, keyboard up');
      await expect(dialog.getByRole('button', { name: 'Attach and file' })).toBeInViewport({ ratio: 1 });
    });
    await dialog.getByRole('button', { name: 'Cancel' }).tap();
    await expect(dialog).toBeHidden();
  });

  test('the questions Manila asks fit the screen too', async ({ page }) => {
    // A vendor Manila has not seen: "Which vendor?".
    let dialog = await openAdd(page, 'Invoice');
    await dialog.getByLabel('Vendor').fill(`Zzyzx Surgical Supply ${project()}`);
    await dialog.getByLabel('Invoice number').fill(`${tag()}-Q1`);
    await dialog.getByLabel('Invoice date').fill('2026-12-18');
    await dialog.getByLabel('Total', { exact: true }).fill('9.00');
    await dialog.getByRole('button', { name: 'Save' }).tap();
    await expectSheetFitsPhone(page, 'Which vendor?', 'Which vendor?');
    await page.getByRole('dialog', { name: 'Which vendor?' }).getByRole('button', { name: 'Go back' }).tap();

    // File directly with a dollar amount, into the 2027 folder made earlier: "File directly?", then "Why?" and its Reason box.
    dialog = page.getByRole('dialog', { name: 'Add document' });
    await dialog.getByLabel('Vendor').fill(vendor());
    await dialog.getByLabel('Invoice date').fill('2027-01-20');
    await dialog.getByRole('radio', { name: 'File directly' }).check();
    await dialog.getByRole('button', { name: 'Save' }).tap();
    const sure = page.getByRole('dialog', { name: 'File directly?' });
    await expectSheetFitsPhone(page, 'File directly?', 'File directly?');
    await sure.getByRole('button', { name: 'Yes, file it' }).tap();
    const why = page.getByRole('dialog', { name: 'Why?' });
    await why.getByRole('radio', { name: 'Other' }).check();
    await withKeyboard(page, async () => {
      await why.getByLabel('Reason').tap();
      await expectSheetFitsPhone(page, 'Why?', 'Why?, keyboard up');
      await expect(why.getByRole('button', { name: 'File it' })).toBeInViewport({ ratio: 1 });
    });
    await why.getByRole('button', { name: 'Go back' }).tap();
    await expect(page.getByRole('dialog', { name: 'Add document' })).toBeVisible();
  });
});
