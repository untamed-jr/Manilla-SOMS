import { expect, test, type Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { fillBill, pdf, signIn } from './helpers.ts';

/**
 * The five journeys, in order, against ONE server and ONE in-memory database that e2e/server.ts starts for the whole run.
 * They run one after another on purpose (serial mode): test 1 makes the Palmwood bills and bundle that test 3 looks
 * for in the audit trail, and test 1 expects Open Bills to start empty. Test 4 uses its own vendor, so it leaves
 * nothing the others look at. Test 5 runs last because it changes the Palmwood 2027 folder. Nothing waits for a fixed time: every check retries until the page shows it.
 */
test.describe.configure({ mode: 'serial' });

/** Opens Add document, chooses Invoice and fills in the details. Whatever the server asks after Save is left to the caller. */
function fillInvoice(page: Page, vendor: string, number: string, date: string, total = '100.00') {
  return fillBill(page, 'invoice', { vendor, number, date, amount: total });
}

/** Adds an invoice to Open Bills. A vendor Manila does not know yet is created when the person says so. */
async function addInvoice(page: Page, vendor: string, number: string, date: string, opts: { newVendor?: boolean } = {}) {
  const dialog = await fillInvoice(page, vendor, number, date);
  await dialog.getByRole('button', { name: 'Save' }).click();
  if (opts.newVendor) {
    const question = page.getByRole('dialog', { name: 'Which vendor?' });
    await expect(question).toContainText(`I don't know a vendor called "${vendor}".`);
    await question.getByRole('button', { name: 'Create new vendor' }).click();
  }
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByText(number, { exact: true })).toBeVisible();
}

test('a bill goes from upload to a filed bundle', async ({ page }) => {
  await signIn(page, 'filer');
  await page.getByRole('link', { name: 'Open Bills' }).first().click();
  await expect(page.getByRole('heading', { name: 'Open Bills' })).toBeVisible();

  // Manila does not know Palmwood yet, so the first invoice asks; the second finds the vendor it just made.
  await addInvoice(page, 'Palmwood', 'PM-1001', '2026-12-18', { newVendor: true });
  await addInvoice(page, 'Palmwood', 'PM-1002', '2026-12-29');

  await page.getByRole('checkbox', { name: 'Select invoice PM-1001 from Palmwood' }).check();
  await page.getByRole('checkbox', { name: 'Select invoice PM-1002 from Palmwood' }).check();
  await page.getByRole('button', { name: 'Attach receipt' }).click();
  const dialog = page.getByRole('dialog', { name: 'Attach receipt' });
  await dialog.getByLabel('Receipt file').setInputFiles(await pdf('Receipt wire'));
  await dialog.getByLabel(/Payment date/).fill('2027-01-14');
  // The amount paid is required: the two $100.00 invoices.
  await dialog.getByLabel(/Amount paid/).fill('200.00');
  await dialog.getByRole('button', { name: 'Attach and file' }).click();
  // Palmwood has no folder for 2027 yet, so Manila asks before making one.
  const noFolder = page.getByRole('dialog', { name: 'No folder yet' });
  await expect(noFolder).toContainText('Palmwood has no folder in 2027 yet.');
  await noFolder.getByRole('button', { name: 'Create the folder' }).click();
  await expect(page.getByText('Filed in the Palmwood folder for 2027.')).toBeVisible();

  // Open Bills is empty again, and Home says so.
  await expect(page.getByText('There are no open bills.')).toBeVisible();
  await page.getByRole('link', { name: 'Manila', exact: true }).click();
  await expect(page.getByRole('link', { name: /Open Bills/ }).last()).toContainText('0 open');

  // The 2027 drawer, the Palmwood folder, one Paid bundle with two invoices.
  await page.getByRole('link', { name: /^2027/ }).click();
  await page.getByRole('link', { name: /^Palmwood/ }).click();
  const bundles = page
    .getByRole('list', { name: 'Items in this folder' })
    .getByRole('listitem')
    .filter({ has: page.getByText('Paid', { exact: true }) });
  await expect(bundles).toHaveCount(1);
  await expect(bundles.first()).toContainText('2 invoices');
  await expect(bundles.first()).toContainText('Receipt Jan 14, 2027');

  // The combined PDF: receipt first, then the two invoices, one page each.
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    bundles.first().getByRole('link', { name: 'Download bundle' }).click(),
  ]);
  const bytes = await (await import('node:fs/promises')).readFile((await download.path())!);
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
  expect((await PDFDocument.load(bytes)).getPageCount()).toBe(3);
  // And the same address answers as a PDF to anyone signed in.
  const href = await bundles.first().getByRole('link', { name: 'Print or open' }).getAttribute('href');
  const res = await page.request.get(href!);
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toContain('application/pdf');
});

test('a viewer can browse the cabinet but sees no Open Bills and no upload', async ({ page }) => {
  await signIn(page, 'viewer');
  await expect(page.getByRole('link', { name: /Open Bills/ })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Trash' })).toHaveCount(0);

  await page.getByRole('link', { name: /^2027/ }).click();
  await page.getByRole('link', { name: /^Palmwood/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Palmwood' })).toBeVisible();
  await expect(page.getByText('2 invoices')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Download bundle' })).toBeVisible();
  for (const name of [/Upload/, /Add/, 'Unfile', /Move to Trash/, /Replace receipt/]) {
    await expect(page.getByRole('button', { name })).toHaveCount(0);
  }

  await page.goto('/open-bills');
  await expect(page.getByRole('alert')).toContainText('You do not have permission to do that.');
  await page.goto('/trash');
  await expect(page.getByRole('alert')).toContainText('You do not have access to this page.');
});

test('an admin sees the bundle steps in the audit trail', async ({ page }) => {
  await signIn(page, 'admin');
  await page.getByRole('link', { name: 'Audit', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Audit trail' })).toBeVisible();
  const table = page.getByRole('table', { name: 'Audit trail' });
  await expect(table.getByText('Added a document').first()).toBeVisible();
  await expect(table.getByText('Bundled invoices with a receipt')).toBeVisible();

  await page.getByRole('combobox', { name: 'Vendor' }).selectOption({ label: 'Palmwood' });
  await expect(table.getByText('Bundled invoices with a receipt')).toBeVisible();
  // Only Palmwood's entries: every row names the vendor or is about one of its documents, and nothing is about another vendor.
  await expect(table.getByText('Signed in')).toHaveCount(0);
  await expect(table.getByText('Vendor: Palmwood').first()).toBeVisible();
  const vendorLines = await table.getByText(/^Vendor: /).allTextContents();
  expect(vendorLines.length).toBeGreaterThan(0);
  expect(new Set(vendorLines)).toEqual(new Set(['Vendor: Palmwood']));
  // Details open to show what changed.
  await table.getByRole('row').filter({ hasText: 'Bundled invoices with a receipt' }).getByText('Details').click();
  await expect(table.getByText('Receipt date')).toBeVisible();
});

test('the Trash round trip', async ({ page }) => {
  await signIn(page, 'filer');
  await page.getByRole('link', { name: 'Open Bills' }).first().click();
  await addInvoice(page, 'Trash Test Co', 'TT-1', '2027-02-03', { newVendor: true });

  await page.getByRole('button', { name: /Move to Trash invoice TT-1/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Move to Trash' }).click();
  await expect(page.getByText('There are no open bills.')).toBeVisible();

  await page.getByRole('link', { name: 'Trash' }).click();
  const item = page.getByRole('list', { name: 'Items in the Trash' }).getByRole('listitem');
  await expect(item).toHaveCount(1);
  await expect(item).toContainText('TT-1');
  await expect(item).toContainText('Moved to the Trash by E2E Filer');
  // A filer may restore but not delete for good.
  await expect(page.getByRole('button', { name: /Delete permanently/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Empty Trash' })).toHaveCount(0);
  await item.getByRole('button', { name: /Restore/ }).click();
  await expect(page.getByText('The Trash is empty.')).toBeVisible();

  await page.getByRole('link', { name: 'Open Bills' }).first().click();
  await expect(page.getByText('TT-1', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Move to Trash invoice TT-1/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Move to Trash' }).click();
  await expect(page.getByText('There are no open bills.')).toBeVisible();

  // The admin deletes it for good.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await signIn(page, 'admin');
  await page.getByRole('link', { name: 'Trash' }).click();
  await expect(page.getByRole('list', { name: 'Items in the Trash' }).getByRole('listitem')).toHaveCount(1);
  await page.getByRole('button', { name: /Delete permanently/ }).click();
  const confirm = page.getByRole('dialog');
  await expect(confirm).toContainText('This cannot be undone.');
  await confirm.getByRole('button', { name: 'Delete permanently' }).click();
  await expect(page.getByText('The Trash is empty.')).toBeVisible();
});

test('the vendor, archived-folder and dollar-amount questions', async ({ page }) => {
  await signIn(page, 'filer');
  // Archive Palmwood's 2027 folder.
  await page.getByRole('link', { name: /^2027/ }).click();
  await page.getByRole('button', { name: 'Options for Palmwood' }).click();
  await page.getByRole('button', { name: 'Archive' }).click();
  await page.getByRole('dialog', { name: 'Are you sure?' }).getByRole('button', { name: 'Archive' }).click();
  await expect(page.getByRole('link', { name: /^Palmwood/ })).toHaveCount(0);

  // A misspelt vendor: Manila suggests the real one.
  await page.getByRole('link', { name: 'Open Bills' }).first().click();
  const dialog = await fillInvoice(page, 'Palmwodo', 'PM-2001', '2027-03-01', '0.00');
  await expect(dialog.getByRole('radio', { name: 'File directly' })).toBeChecked();
  await dialog.getByRole('button', { name: 'Save' }).click();
  const which = page.getByRole('dialog', { name: 'Which vendor?' });
  await expect(which).toContainText('Did you mean Palmwood? Or create it as a new vendor?');
  await which.getByRole('button', { name: 'Use Palmwood' }).click();

  // The folder is archived: Manila asks, and yes brings it back.
  const archived = page.getByRole('dialog', { name: 'Archived folder' });
  await expect(archived).toContainText('Palmwood (2027)');
  await expect(archived).toContainText('That folder is archived. Bring it back?');
  await archived.getByRole('button', { name: 'Bring it back' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();

  // A bill with a dollar amount asks twice before it is filed away without a payment.
  await addInvoice(page, 'Palmwood', 'PM-2002', '2027-03-02');
  await page.getByRole('button', { name: /File directly invoice PM-2002/ }).click();
  const sure = page.getByRole('dialog', { name: 'File directly?' });
  await expect(sure).toContainText('Are you sure you want to file away an invoice with a dollar amount?');
  await sure.getByRole('button', { name: 'Yes, file it' }).click();
  const why = page.getByRole('dialog', { name: 'Why?' });
  // The button that was pressed is gone; keyboard focus is still inside the question.
  expect(await page.evaluate(() => document.activeElement?.closest('[role="dialog"]') !== null)).toBe(true);
  await why.getByRole('radio', { name: 'Other' }).check();
  await why.getByLabel('Reason').fill('Vendor error');
  await why.getByRole('button', { name: 'File it' }).click();
  await expect(page.getByText('Filed in the Palmwood folder for 2027, marked No payment.')).toBeVisible();

  // A hand-made folder is offered, never taken over unasked: make "Marlowe" by hand, then file a Marlowe bill directly.
  await page.getByRole('link', { name: 'Manila', exact: true }).click();
  await page.getByRole('link', { name: /^2027/ }).click();
  await page.getByRole('button', { name: '+ New folder' }).click();
  await page.getByRole('dialog').getByLabel('Folder name').fill('Marlowe');
  await page.getByRole('dialog').getByRole('button', { name: 'Create folder' }).click();
  await expect(page.getByRole('link', { name: /^Marlowe/ })).toBeVisible();
  await page.getByRole('link', { name: 'Open Bills' }).first().click();
  const marlowe = await fillInvoice(page, 'Marlowe', 'ML-1', '2027-04-01', '0.00');
  await marlowe.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('dialog', { name: 'Which vendor?' }).getByRole('button', { name: 'Create new vendor' }).click();
  const missing = page.getByRole('dialog', { name: 'No folder yet' });
  await expect(missing).toContainText('Marlowe has no folder in 2027 yet.');
  await missing.getByRole('button', { name: 'Use an existing folder' }).click();
  const picker = page.getByRole('dialog', { name: 'Use an existing folder' });
  await expect(picker.getByText("Matches the vendor's name")).toBeVisible();
  await picker.getByRole('button', { name: 'Marlowe' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.getByRole('link', { name: 'Manila', exact: true }).click();
  await page.getByRole('link', { name: /^2027/ }).click();
  await page.getByRole('link', { name: /^Marlowe/ }).click();
  await expect(page.getByText('ML-1', { exact: true })).toBeVisible();
});

test('DO NOT PAY: hold a bill, it cannot be ticked, clear the hold, it can; a hold survives the Trash', async ({ page }) => {
  await signIn(page, 'filer');
  await page.getByRole('link', { name: 'Open Bills' }).first().click();
  await addInvoice(page, 'Hold Test Co', 'HT-1', '2027-05-03', { newVendor: true });
  const tickBox = page.getByRole('checkbox', { name: /Select invoice HT-1/ });

  await page.getByRole('button', { name: /^DO NOT PAY invoice HT-1/ }).click();
  const ask = page.getByRole('dialog', { name: 'DO NOT PAY' });
  await ask.getByRole('button', { name: 'Mark DO NOT PAY' }).click();
  await expect(ask.getByRole('alert')).toContainText('Say who asked for the hold.');
  await ask.getByLabel('Who asked for this?').fill('Maria in purchasing');
  await ask.getByLabel('Notes (optional)').fill('Credit expected');
  await ask.getByRole('button', { name: 'Mark DO NOT PAY' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByText('Asked for by Maria in purchasing')).toBeVisible();
  await expect(page.getByText('Notes: Credit expected')).toBeVisible();
  await expect(tickBox).toBeDisabled();
  await expect(page.getByText(/On hold: DO NOT PAY/)).toBeVisible();

  await page.getByRole('button', { name: /^Clear hold on invoice HT-1/ }).click();
  const clear = page.getByRole('dialog', { name: 'Clear hold' });
  await clear.getByLabel('How was it settled?').fill('Credit memo received');
  await clear.getByRole('button', { name: 'Clear hold' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByText('Asked for by Maria in purchasing')).toHaveCount(0);
  await expect(tickBox).toBeEnabled();
  await tickBox.check();
  await expect(page.getByText('1 bill ticked')).toBeVisible();
  await tickBox.uncheck();

  // Hold it again, move it to the Trash: the Trash shows the tag, so Restore is no surprise.
  await page.getByRole('button', { name: /^DO NOT PAY invoice HT-1/ }).click();
  await page.getByRole('dialog').getByLabel('Who asked for this?').fill('The vendor');
  await page.getByRole('dialog').getByRole('button', { name: 'Mark DO NOT PAY' }).click();
  await expect(page.getByText('Asked for by The vendor')).toBeVisible();
  await page.getByRole('button', { name: /Move to Trash invoice HT-1/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Move to Trash' }).click();
  await expect(page.getByText('There are no open bills.')).toBeVisible();
  await page.getByRole('link', { name: 'Trash' }).click();
  const item = page.getByRole('list', { name: 'Items in the Trash' }).getByRole('listitem');
  await expect(item).toContainText('DO NOT PAY');
  await expect(item).toContainText('Asked for by The vendor');

  // The admin deletes it for good, leaving nothing behind.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await signIn(page, 'admin');
  await page.getByRole('link', { name: 'Trash' }).click();
  await page.getByRole('button', { name: /Delete permanently/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete permanently' }).click();
  await expect(page.getByText('The Trash is empty.')).toBeVisible();
});
