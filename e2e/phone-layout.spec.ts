import { expect, test, type Page } from '@playwright/test';
import { pdf, PASSWORD } from './helpers.ts';
import { expectPhoneFriendly } from './phone.ts';

/**
 * Every screen on a phone: 390 wide in the "phone" project and 320 wide in "small-phone". The two projects share one
 * server, so each one files its own vendor (the project's name is part of it) and its own invoice numbers.
 * Dialogs are checked in the Task 3 specs; here the question is whether the screens themselves fit a thumb.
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
