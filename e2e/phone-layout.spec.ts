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
  await expect(page.getByRole('button', { name: 'Back' })).toHaveCount(0); // in a browser, the browser has its own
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
  // In a browser a document still opens in a new tab (the app opens it in the same window: see "the iPhone app").
  await expect(page.getByRole('link', { name: /Print or open/ }).first()).toHaveAttribute('target', '_blank');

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
  await expect(nav.getByRole('link')).toHaveText(['Home', 'Open Bills', 'Inbox', 'Trash']);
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
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link')).toHaveText(['Home', 'Open Bills', 'Inbox', 'Trash']);
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  });
});

// These two tests follow "every screen fits a phone", which files the vendor, the 2027 folder and the bundle they open
// (this file is serial, see the top, and runs in order with no retries). Run on their own they have nothing to open.
test.describe('the iPhone app (full screen)', () => {
  // The iPhone sets navigator.standalone when Manila is opened from the Home Screen; Chromium cannot be an iPhone, so the flag is set by hand.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
  });

  test('Back is there on every page except Home and Sign in, fits next to the name and the Menu, and goes to the parent', async ({
    page,
  }) => {
    const back = page.getByRole('button', { name: 'Back' });
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await expect(back).toHaveCount(0);
    await expect(page.getByText(/Tip: add Manila to your Home Screen/)).toHaveCount(0); // already in the app
    await signInOnPhone(page, 'filer');
    await expect(back).toHaveCount(0);

    await page.getByRole('link', { name: /^2027/ }).tap();
    await expect(page.getByRole('heading', { level: 1, name: /2027/ })).toBeVisible();
    await expect(back).toBeVisible();
    await expectPhoneFriendly(page, 'Drawer in the app');
    await page.getByRole('link', { name: new RegExp(`^${vendor()}`) }).tap();
    await expect(page.getByRole('heading', { level: 1, name: vendor() })).toBeVisible();
    await expectPhoneFriendly(page, 'Folder in the app');

    // One row: Back, the name and the Menu side by side, none wrapped onto a second line.
    const [b, name, menu] = await Promise.all(
      [back, page.locator('.app-bar__name'), page.getByRole('button', { name: 'Menu' })].map((l) => l.boundingBox()),
    );
    expect(b!.width).toBeGreaterThanOrEqual(44);
    expect(b!.height).toBeGreaterThanOrEqual(44);
    expect(name!.y).toBe(b!.y);
    expect(menu!.y).toBe(b!.y);
    expect(b!.x + b!.width).toBeLessThanOrEqual(name!.x);
    expect(name!.x + name!.width).toBeLessThanOrEqual(menu!.x);

    await back.tap();
    await expect(page.getByRole('heading', { level: 1, name: /2027/ })).toBeVisible();
    await back.tap();
    await expect(page.getByRole('heading', { name: 'Your filing cabinet' })).toBeVisible();
    await expect(back).toHaveCount(0);

    // The page itself, opened straight from an address (nothing earlier in Manila): Back goes Home, not out of the app.
    await page.goto('/trash');
    await expect(page.getByRole('heading', { level: 1, name: 'Trash' })).toBeVisible();
    await back.tap();
    await expect(page.getByRole('heading', { name: 'Your filing cabinet' })).toBeVisible();
  });

  test('a document opens in the same window, and the swipe back returns to the folder', async ({ page, context }) => {
    await signInOnPhone(page, 'filer');
    await page.getByRole('link', { name: /^2027/ }).tap();
    await page.getByRole('link', { name: new RegExp(`^${vendor()}`) }).tap();
    await expect(page.getByRole('heading', { level: 1, name: vendor() })).toBeVisible();
    // A document inside a bundle, and the bundle's own PDF: neither asks for a new tab.
    await page.locator('.bundle__head').first().tap();
    await expect(page.locator('a.doc__name').first()).not.toHaveAttribute('target', /./);
    const link = page.getByRole('link', { name: /Print or open/ }).first();
    await expect(link).not.toHaveAttribute('target', /./);
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    const opened = context.waitForEvent('page', { timeout: 1500 }).then(
      () => true,
      () => false,
    );
    // CI's headless Chromium has no PDF viewer, so it downloads the file and the navigation aborts: wait for the
    // request itself, which is the same window's own navigation in both browsers.
    const asked = page.waitForRequest(
      (r) => r.isNavigationRequest() && r.frame() === page.mainFrame() && /\/api\/bundles\/[^/]+\/pdf/.test(r.url()),
    );
    await link.tap();
    await asked;
    expect(await opened, 'no new tab').toBe(false);
    expect(context.pages()).toHaveLength(1);
    // The browser's own Back (the iPhone swipes from the left edge) returns to the folder, still signed in.
    if (/\/api\/bundles\//.test(page.url())) await page.goBack(); // with no PDF viewer the page never left the folder
    await expect(page.getByRole('heading', { level: 1, name: vendor() })).toBeVisible();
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
      const last =
        type === 'Other document'
          ? dialog.getByLabel('What is it?')
          : dialog.getByLabel(type === 'Receipt' ? 'Amount' : /^(Total|Amount)$/);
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
    const attrs = (name: string, exact = false) =>
      dialog.getByLabel(name, { exact }).evaluate((el) => ({
        inputmode: el.getAttribute('inputmode'),
        capitalize: el.getAttribute('autocapitalize'),
        correct: el.getAttribute('autocorrect'),
        next: el.getAttribute('enterkeyhint'),
        type: el.getAttribute('type'),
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
    await page
      .locator('li', { hasText: three })
      .getByRole('button', { name: /^Edit details/ })
      .tap();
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

/* ---------------------------------------------------------------------------------------------------------------
   Lists on a phone: Open Bills ticks, the vendor row, the A to Z strip, the folder menu, receipts waiting, Home.
   The documents are put in through the server (the dialogs are tested above), so this stays quick. */

const LONG_VENDORS = [
  'Alder Ridge Surgical Instruments and Supplies Company',
  'Birchwood Rehabilitation Products Incorporated',
  'Cedar Point Wheelchair Parts and Repair Distributors',
  'Dunmore Orthopedic Bracing Wholesale Group',
  'Elmhurst Home Care Disposables',
  'Fairview Mobility Aids',
  'Garnet Valley Respiratory Equipment Suppliers',
  'Harbor Light Diagnostics',
];
const longVendor = (i: number) => `${LONG_VENDORS[i]} ${project()}`;
const FOLDERS = ['Alder Ridge', 'Birchwood', 'Cedar Point', 'Quarry Hill Medical Wholesale Distribution', 'Zephyr Respiratory Care'];

async function post(page: Page, title: string, meta: object) {
  const res = await page.request.post('/api/documents', { multipart: { file: await pdf(title), meta: JSON.stringify(meta) } });
  expect(res.ok(), `${title}: ${await res.text()}`).toBe(true);
}

test.describe('lists on a phone', () => {
  test('set up a long list, two receipts waiting and a drawer of folders', async ({ page }) => {
    await signInOnPhone(page, 'filer');
    // Alder has ten bills, so the list is long; every other vendor has one.
    for (let n = 1; n <= 10; n++) {
      await post(page, `Long ${n}`, {
        kind: 'invoice',
        vendorName: longVendor(0),
        invoiceNumber: `${tag()}-L${n}`,
        invoiceDate: '2026-12-18',
        totalCents: 12500 + n,
        destination: 'open_bills',
        confirmNewVendor: true,
      });
    }
    for (let v = 1; v < LONG_VENDORS.length; v++) {
      await post(page, `Vendor ${v}`, {
        kind: 'invoice',
        vendorName: longVendor(v),
        invoiceNumber: `${tag()}-V${v}`,
        invoiceDate: '2026-12-19',
        totalCents: 9900,
        destination: 'open_bills',
        confirmNewVendor: true,
      });
    }
    for (let r = 1; r <= 2; r++) {
      await post(page, `Waiting ${r}`, {
        kind: 'receipt',
        vendorName: longVendor(0),
        paymentDate: '2027-01-14',
        totalCents: 5000 * r,
        confirmNewVendor: true,
      });
    }
    for (const title of FOLDERS) {
      const res = await page.request.post('/api/folders', { data: { year: 2027, title: `${title} ${tag()}` } });
      expect(res.ok(), await res.text()).toBe(true);
    }
  });

  test('Attach receipt is in reach at the bottom while bills are ticked far down the list', async ({ page }) => {
    await signInOnPhone(page, 'filer');
    await goTo(page, 'Open Bills', 'Open Bills');
    const bar = page.locator('.attach-bar');
    const attach = page.getByRole('button', { name: 'Attach receipt' });
    await expect(bar).toHaveAttribute('data-ticked', 'false');

    // The last bill of the whole list, a long way down. A tap on its 44 by 44 tick area ticks it.
    const lastRow = page.locator('li.bill').last();
    await lastRow.scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(1500);
    await lastRow.locator('.bill__tick').tap();
    await expect(bar).toHaveAttribute('data-ticked', 'true');
    await expect(bar).toContainText('1 bill ticked');

    // The bar sits on the bottom edge of the screen, with Attach receipt fully in view, while the list is still far down.
    const vh = page.viewportSize()!.height;
    const box = (await bar.boundingBox())!;
    expect(Math.abs(box.y + box.height - vh)).toBeLessThanOrEqual(1);
    expect(box.x).toBeLessThanOrEqual(0.5);
    expect(box.width).toBeGreaterThanOrEqual(page.viewportSize()!.width - 1);
    await expect(attach).toBeInViewport({ ratio: 1 });
    await expectPhoneFriendly(page, 'Open Bills, a bill ticked');

    // At the very end of the page the bar does not hide the last row.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const row = (await lastRow.boundingBox())!;
    const bar2 = (await bar.boundingBox())!;
    expect(row.y + row.height, 'the last row ends above the bar').toBeLessThanOrEqual(bar2.y + 0.5);
    // A bill of another vendor: the bar says why Attach receipt is off, still on the bottom edge, with room for its words.
    await page.locator('li.bill').nth(-2).locator('.bill__tick').tap();
    await expect(bar).toContainText('Tick bills from one vendor to attach a receipt.');
    await expect(attach).toBeDisabled();
    const why = (await bar.boundingBox())!;
    expect(Math.abs(why.y + why.height - vh)).toBeLessThanOrEqual(1);
    await expectPhoneFriendly(page, 'Open Bills, bills of two vendors ticked');
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    expect(
      (await page.locator('li.bill').last().boundingBox())!.y + (await page.locator('li.bill').last().boundingBox())!.height,
    ).toBeLessThanOrEqual((await bar.boundingBox())!.y + 0.5);
    await page.locator('li.bill').nth(-2).locator('.bill__tick').tap();
    await expect(bar).toContainText('1 bill ticked');

    // The Menu is not hidden behind the bar: while it is open the bar steps aside.
    await page.evaluate(() => window.scrollTo(0, 0));
    await openMenu(page);
    await expect(bar).toBeHidden();
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Escape');
    await expect(bar).toBeVisible();

    // With the on-screen keyboard up (the screen is half as tall) the bar rides above it and the button is still there.
    await withKeyboard(page, async () => {
      await page.getByLabel('Find an open bill').tap();
      await expect(page.getByLabel('Find an open bill')).toBeFocused();
      const kb = page.viewportSize()!.height;
      const small = (await bar.boundingBox())!;
      expect(Math.abs(small.y + small.height - kb)).toBeLessThanOrEqual(1);
      await expect(attach).toBeInViewport({ ratio: 1 });
      await expect(page.getByLabel('Find an open bill')).toBeInViewport({ ratio: 1 });
    });

    // And it works: tapping it opens the Attach receipt sheet.
    await attach.tap();
    await expect(page.getByRole('dialog', { name: 'Attach receipt' })).toBeVisible();
    await page.getByRole('dialog', { name: 'Attach receipt' }).getByRole('button', { name: 'Cancel' }).tap();
    await expect(page.getByRole('dialog')).toBeHidden();
    // Nothing ticked: the bar goes back into the page.
    await page.locator('li.bill').last().locator('.bill__tick').tap();
    await expect(bar).toHaveAttribute('data-ticked', 'false');
    await page.evaluate(() => window.scrollTo(0, 0));
    expect((await attach.boundingBox())!.y).toBeLessThan(vh / 2);
  });

  test('the whole detail area of a bill ticks it, and its own link and buttons do not', async ({ page }) => {
    await signInOnPhone(page, 'filer');
    await goTo(page, 'Open Bills', 'Open Bills');
    const row = page.locator('li.bill').filter({ hasText: `${tag()}-V1` });
    const box = row.getByRole('checkbox');
    await row.locator('.bill__main').tap();
    await expect(box).toBeChecked();
    await row.locator('.bill__main').tap();
    await expect(box).not.toBeChecked();
    await row.getByRole('button', { name: /^Edit details/ }).tap();
    await expect(page.getByRole('dialog', { name: 'Edit details' })).toBeVisible();
    await page.getByRole('dialog', { name: 'Edit details' }).getByRole('button', { name: 'Cancel' }).tap();
    await expect(box).not.toBeChecked();
  });

  test('the vendor row scrolls sideways and the page does not', async ({ page }) => {
    await signInOnPhone(page, 'filer');
    await goTo(page, 'Open Bills', 'Open Bills');
    const strip = page.getByRole('group', { name: 'Vendors' });
    await expect(strip.getByRole('button').first()).toHaveText('All vendors');
    await expect(strip.getByRole('button'))
      .toHaveCount(LONG_VENDORS.length + 2, { timeout: 5000 })
      .catch(() => undefined);
    const buttons = strip.getByRole('button');
    expect(await buttons.count()).toBeGreaterThanOrEqual(LONG_VENDORS.length + 1);

    const measure = () =>
      strip.evaluate((el) => ({
        wide: el.scrollWidth > el.clientWidth,
        left: el.scrollLeft,
        overflowX: getComputedStyle(el).overflowX,
        snap: getComputedStyle(el).scrollSnapType,
        pageX: window.scrollX,
        pageWide: document.documentElement.scrollWidth - window.innerWidth,
        rowTops: Array.from(el.children).map((c) => Math.round(c.getBoundingClientRect().top)),
      }));
    const before = await measure();
    expect(before.wide).toBe(true);
    expect(before.overflowX).toBe('auto');
    expect(before.snap).toContain('x');
    expect(before.pageWide).toBeLessThanOrEqual(0);
    // One row: every button starts at the same height.
    expect(new Set(before.rowTops).size).toBe(1);

    // A sideways scroll over the row moves the row and nothing else (a finger swipe is the same scroll; the headless browser cannot send one).
    await strip.scrollIntoViewIfNeeded();
    const at = (await strip.boundingBox())!;
    await page.mouse.move(at.x + at.width - 30, at.y + at.height / 2);
    await page.mouse.wheel(300, 0);
    await expect.poll(async () => (await measure()).left).toBeGreaterThan(0);
    const after = await measure();
    expect(after.pageX).toBe(0);
    expect(after.pageWide).toBeLessThanOrEqual(0);

    // Choosing the last vendor keeps it in view inside the row.
    const lastButton = buttons.last();
    await lastButton.tap();
    await expect(lastButton).toHaveAttribute('aria-pressed', 'true');
    const lastBox = (await lastButton.boundingBox())!;
    const stripBox = (await strip.boundingBox())!;
    expect(lastBox.x).toBeGreaterThanOrEqual(stripBox.x - 0.5);
    expect(lastBox.x + lastBox.width).toBeLessThanOrEqual(stripBox.x + stripBox.width + 0.5);
    await expect(page.getByText(/^Showing \d+ of \d+ open bills$/)).toBeVisible();
    await expectPhoneFriendly(page, 'Open Bills, a vendor chosen');

    // The row can be reached from the keyboard: a button, then the next one, each scrolled into view by the browser.
    await buttons.first().focus();
    await page.keyboard.press('Tab');
    await expect(buttons.nth(1)).toBeFocused();
    // Back to all vendors, and the row goes back to its start.
    await buttons.first().tap();
    await expect(buttons.first()).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(async () => (await measure()).left).toBe(0);
  });

  test('the receipts waiting rows and the Showing line fit', async ({ page }) => {
    await signInOnPhone(page, 'filer');
    await goTo(page, 'Open Bills', 'Open Bills');
    const section = page.getByRole('region', { name: 'Receipts waiting to be attached' });
    // Both phone projects file two receipts for the same cabinet, so there are two or more.
    await expect(section.locator('li').first()).toBeVisible();
    expect(await section.locator('li').count()).toBeGreaterThanOrEqual(2);
    await expect(page.getByText(/^Showing \d+ of \d+ open bills$/)).toBeVisible();
    await expectPhoneFriendly(page, 'Open Bills with receipts waiting');
    // Each waiting row is a card that is not wider than the screen, with its buttons inside it.
    const width = page.viewportSize()!.width;
    for (const li of await section.locator('li').all()) {
      const r = (await li.boundingBox())!;
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.x + r.width).toBeLessThanOrEqual(width + 0.5);
    }
  });

  test('the A to Z strip scrolls by itself and the folder menu stays on screen', async ({ page }) => {
    await signInOnPhone(page, 'filer');
    await page.getByRole('link', { name: /^2027/ }).tap();
    await expect(page.getByRole('heading', { level: 1, name: '2027' })).toBeVisible();
    const strip = page.getByRole('group', { name: 'Filter by first letter' });
    await expect(page.locator('ul.folders li').first()).toBeVisible();
    const m = await strip.evaluate((el) => ({
      wide: el.scrollWidth > el.clientWidth,
      overflowX: getComputedStyle(el).overflowX,
      snap: getComputedStyle(el).scrollSnapType,
      pageWide: document.documentElement.scrollWidth - window.innerWidth,
      tops: new Set(Array.from(el.children).map((c) => Math.round(c.getBoundingClientRect().top))).size,
    }));
    expect(m).toMatchObject({ wide: true, overflowX: 'auto' });
    expect(m.snap).toContain('x');
    expect(m.pageWide).toBeLessThanOrEqual(0);
    expect(m.tops, 'one row').toBe(1);
    await expectPhoneFriendly(page, 'a drawer');

    // Z is far along the row; choosing it narrows the list and keeps the pressed letter in view.
    const z = strip.getByRole('button', { name: 'Z', exact: true });
    await z.tap();
    await expect(z).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText(/^Showing \d+ of \d+ folders$/)).toBeVisible();
    const zBox = (await z.boundingBox())!;
    const sBox = (await strip.boundingBox())!;
    expect(zBox.x).toBeGreaterThanOrEqual(sBox.x - 0.5);
    expect(zBox.x + zBox.width).toBeLessThanOrEqual(sBox.x + sBox.width + 0.5);
    expect(await page.evaluate(() => window.scrollX)).toBe(0);
    await strip.getByRole('button', { name: 'All', exact: true }).tap();
    await expect.poll(() => strip.evaluate((el) => el.scrollLeft)).toBe(0);

    // The folder menu opens inside the screen, for the first folder and the last.
    for (const which of ['first', 'last'] as const) {
      const folder = which === 'first' ? page.locator('ul.folders li').first() : page.locator('ul.folders li').last();
      await folder.scrollIntoViewIfNeeded();
      await folder.getByRole('button', { name: /^Options for/ }).tap();
      const list = folder.locator('.folder-menu__list');
      await expect(list).toBeVisible();
      const r = (await list.boundingBox())!;
      const w = page.viewportSize()!;
      expect(r.x, `${which} folder menu, left edge`).toBeGreaterThanOrEqual(0);
      expect(r.x + r.width, `${which} folder menu, right edge`).toBeLessThanOrEqual(w.width);
      expect(r.y, `${which} folder menu, top edge`).toBeGreaterThanOrEqual(0);
      await expectPhoneFriendly(page, `a drawer, ${which} folder menu open`);
      await page.keyboard.press('Escape');
      await expect(list).toBeHidden();
    }
  });

  test('on Home the Open Bills folder stays in view, and never hides a drawer', async ({ page }) => {
    await signInOnPhone(page, 'filer');
    const folder = page.locator('.open-bills-folder');
    await expect(folder).toBeVisible();
    const full = page.viewportSize()!;
    const coveredDrawers = () =>
      page.evaluate(() => {
        const bad: string[] = [];
        for (const a of Array.from(document.querySelectorAll('a.drawer'))) {
          const r = a.getBoundingClientRect();
          if (r.bottom < 0 || r.top > window.innerHeight) continue;
          const top = document.elementFromPoint(r.left + r.width / 2, Math.min(Math.max(r.top + r.height / 2, 0), window.innerHeight - 1));
          if (top && !a.contains(top)) bad.push(a.textContent ?? '');
        }
        return bad;
      });

    // Keyboard focus stops below the folder by exactly its measured height (plus the gap above it), wrapped text or not.
    // (Tall enough for the folder to stick: on a screen under 481 px high it does not, and the padding is off.)
    await page.setViewportSize({ width: full.width, height: 600 });
    try {
      const height = (await folder.boundingBox())!.height;
      // The browser keeps the sum as text, "calc(16px + env(...) + 88px)", so the pixel amounts are added up here; env() is 0 in Chromium.
      const padding = await page.evaluate(() => {
        const text = getComputedStyle(document.documentElement).scrollPaddingTop;
        return [...text.matchAll(/(-?[\d.]+)px/g)].reduce((sum, m) => sum + parseFloat(m[1]!), 0);
      });
      expect(padding).toBeGreaterThanOrEqual(16 + height - 1);
      expect(padding).toBeLessThanOrEqual(16 + height + 1);
    } finally {
      await page.setViewportSize(full);
    }

    // A phone upright, with a page long enough to scroll: the folder stays at the top, is a short strip, and at the end
    // of the page no drawer is under it.
    await page.setViewportSize({ width: full.width, height: 420 });
    try {
      await page.evaluate(() => window.scrollTo(0, 120));
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
      const stuck = (await folder.boundingBox())!;
      expect(stuck.y, 'the folder stays on screen while the page is scrolled').toBeGreaterThanOrEqual(0);
      expect(stuck.y).toBeLessThan(40);
      expect(stuck.height, 'a short strip, not a tall card').toBeLessThan(110);
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      expect(await coveredDrawers(), 'drawers covered at the end of the page').toEqual([]);
    } finally {
      await page.setViewportSize(full);
    }

    // A phone turned sideways (a short screen): the folder does not stay, so it cannot cover anything.
    await page.setViewportSize({ width: full.width, height: 300 });
    try {
      expect(await folder.evaluate((el) => getComputedStyle(el).position)).toBe('static');
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      expect(await coveredDrawers(), 'drawers covered at the end of a short page').toEqual([]);
    } finally {
      await page.setViewportSize(full);
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    await expectPhoneFriendly(page, 'Home with drawers');
  });
});

test.describe('a bill on hold on a phone', () => {
  test('the DO NOT PAY details and the Clear hold question fit the screen', async ({ page }) => {
    await signInOnPhone(page, 'filer');
    const vendor = `Garnet Valley Respiratory Equipment Suppliers Hold ${project()}`;
    const res = await page.request.post('/api/documents', {
      multipart: {
        file: await pdf('Held'),
        meta: JSON.stringify({
          kind: 'invoice',
          vendorName: vendor,
          invoiceNumber: `${tag()}-HOLD`,
          invoiceDate: '2026-12-20',
          totalCents: 31400,
          destination: 'open_bills',
          confirmNewVendor: true,
        }),
      },
    });
    expect(res.ok(), await res.text()).toBe(true);
    const id = (await res.json()).document.id as string;
    const held = await page.request.post(`/api/documents/${id}/hold`, {
      data: {
        askedBy: 'Maria in purchasing at the regional supply office',
        notes: 'A credit of about three hundred dollars is expected from the vendor before this is paid, and a refund is possible too.',
      },
    });
    expect(held.ok(), await held.text()).toBe(true);

    await goTo(page, 'Open Bills', 'Open Bills');
    const row = page.getByText(`${tag()}-HOLD`).first();
    await expect(row).toBeVisible();
    await expect(page.getByText('Asked for by Maria in purchasing').first()).toBeVisible();
    await expectPhoneFriendly(page, 'Open Bills with a bill on hold');

    await page
      .getByRole('button', { name: /^Clear hold/ })
      .first()
      .tap();
    await expect(page.getByRole('dialog', { name: 'Clear hold' })).toBeVisible();
    await expectPhoneFriendly(page, 'Clear hold question');
  });
});

// The Inbox tray on a phone (plan 4). The emails are the test mailbox's invented ones (see e2e/server.ts); nothing here files,
// moves or deletes one, so the 390 and the 320 project both find them. The label is changed and put back.
test.describe('the Inbox tray', () => {
  const emailRow = (page: Page, subject: string) => page.getByRole('button', { name: new RegExp(subject) }).first();

  test('the list, an open email, its frame, Back and File this fit a phone', async ({ page }) => {
    await signInOnPhone(page, 'filer');
    await goTo(page, 'Inbox', 'Inbox');
    await expect(emailRow(page, 'Invoice FH-100 from Fernhill Supply')).toBeVisible();
    // On a phone the folders are a picker at the top, not a column.
    await expect(page.getByLabel('Mail folder')).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Mail folders' })).toHaveCount(0);
    await expectPhoneFriendly(page, 'Inbox list');

    await emailRow(page, 'Invoice FH-100 from Fernhill Supply').tap();
    const view = page.getByRole('region', { name: 'Open email' });
    await expect(view.getByRole('heading', { name: 'Invoice FH-100 from Fernhill Supply' })).toBeVisible();
    // The email is its own view: the list is out of the way until Back.
    await expect(page.getByRole('list', { name: 'Emails' })).toHaveCount(0);
    await expectPhoneFriendly(page, 'An open email');

    // The label: one tap opens the five, choosing one changes it, and it is put back.
    await view.getByRole('button', { name: /^Label: Invoice/ }).tap();
    await view.getByRole('group', { name: 'Choose a label' }).getByRole('button', { name: 'Other' }).tap();
    await expect(view.getByRole('button', { name: /^Label: Other/ })).toBeVisible();
    await view.getByRole('button', { name: /^Label: Other/ }).tap();
    await view.getByRole('group', { name: 'Choose a label' }).getByRole('button', { name: 'Invoice' }).tap();
    await expect(view.getByRole('button', { name: /^Label: Invoice/ })).toBeVisible();

    // File this opens the sheet; closing it files nothing.
    await view.getByRole('button', { name: 'File this invoice-fh-100.pdf' }).tap();
    await expect(page.getByRole('dialog', { name: 'Add document' }).getByLabel('Invoice number')).toHaveValue('FH-100');
    await expectSheetFitsPhone(page, 'Add document', 'File this');
    await page.getByRole('dialog', { name: 'Add document' }).getByRole('button', { name: 'Cancel' }).tap();
    await expect(page.getByRole('dialog')).toBeHidden();

    await view.getByRole('button', { name: 'Back' }).tap();
    await expect(page.getByRole('list', { name: 'Emails' })).toBeVisible();
    await expect(emailRow(page, 'Invoice FH-100 from Fernhill Supply')).toBeVisible();

    // An email with its own layout: the frame fits the screen, and the page does not scroll sideways.
    await emailRow(page, 'Spring price list').tap();
    const frame = page.locator('iframe[title="The email as the sender laid it out"]');
    await expect(frame).toBeVisible();
    await expect(
      page.frameLocator('iframe[title="The email as the sender laid it out"]').getByRole('heading', { name: 'Spring price list' }),
    ).toBeVisible();
    // Its own colours show, and nothing in it ran.
    const inside = page.frameLocator('iframe[title="The email as the sender laid it out"]');
    await expect(inside.getByRole('heading', { name: 'Spring price list' })).toHaveCSS('color', 'rgb(200, 16, 46)');
    await expect(inside.locator('body')).not.toHaveAttribute('data-ran', /./);
    const box = (await frame.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
    await expectPhoneFriendly(page, 'An email with its own layout');
  });
});
