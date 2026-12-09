import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { fillBill, openFolder, pdf, signIn, signOut } from './helpers.ts';

/**
 * The seven journeys of Plan 1b, in order, against the same server and database as core.spec.ts (which runs first and
 * leaves Open Bills empty). Serial on purpose: journey 1 makes the vendor that journeys 2 and 7 use. Every other journey
 * has its own invented vendor. Nothing waits for a fixed time: every check retries until the page shows it.
 */
test.describe.configure({ mode: 'serial' });

const VENDOR = 'Aldine Surgical';
const RECEIPT_WIDTH = 300;
const CREDIT_WIDTH = 310;
const INVOICE_WIDTH = 320;

test('1. a credit memo is applied to an invoice and a receipt', async ({ page }) => {
  await signIn(page, 'filer');
  await page.getByRole('link', { name: 'Open Bills' }).first().click();

  const invoice = await fillBill(page, 'invoice', {
    vendor: VENDOR,
    number: 'AS-4401',
    date: '2026-12-20',
    amount: '4500.50',
    width: INVOICE_WIDTH,
  });
  await invoice.getByRole('button', { name: 'Save' }).click();
  const which = page.getByRole('dialog', { name: 'Which vendor?' });
  await expect(which).toContainText(`I don't know a vendor called "${VENDOR}".`);
  await which.getByRole('button', { name: 'Create new vendor' }).click();
  await expect(page.getByText('AS-4401', { exact: true })).toBeVisible();

  // Typed as 500, stored and shown as -$500.00, and listed above the invoice.
  const credit = await fillBill(page, 'credit_memo', {
    vendor: VENDOR,
    number: 'CM-77',
    date: '2026-12-22',
    amount: '500',
    width: CREDIT_WIDTH,
  });
  await credit.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  const rows = page
    .getByRole('region', { name: VENDOR })
    .or(page.locator('section', { has: page.getByRole('heading', { name: VENDOR }) }))
    .getByRole('listitem');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('Credit memo');
  await expect(rows.first()).toContainText('-$500.00');
  await expect(rows.last()).toContainText('AS-4401');

  // The receipt says $4,210.50 but the bills come to $4,000.50: Manila asks, and Go back leaves the receipt waiting.
  await page.getByRole('checkbox', { name: 'Select invoice AS-4401 from Aldine Surgical' }).check();
  await page.getByRole('checkbox', { name: 'Select credit memo CM-77 from Aldine Surgical' }).check();
  await page.getByRole('button', { name: 'Attach receipt' }).click();
  const attach = page.getByRole('dialog', { name: 'Attach receipt' });
  await attach.getByLabel('Receipt file').setInputFiles(await pdf('Receipt Aldine', RECEIPT_WIDTH));
  await attach.getByLabel(/Payment date/).fill('2027-01-12');
  await attach.getByLabel(/Amount paid/).fill('4210.50');
  await attach.getByRole('button', { name: 'Attach and file' }).click();
  const mismatch = page.getByRole('dialog', { name: 'Amounts do not match' });
  await expect(mismatch).toContainText(
    'The receipt says $4,210.50, but the bills you ticked come to $4,000.50 (invoices $4,500.50 minus credits $500.00). Attach anyway?',
  );
  await mismatch.getByRole('button', { name: 'Go back' }).click();
  await attach.getByRole('button', { name: 'Cancel' }).click();

  // The receipt now waits. Edit details corrects its amount, then Attach to bills, with no amount question.
  const waiting = page.getByRole('region', { name: 'Receipts waiting to be attached' });
  await expect(waiting).toContainText('Aldine Surgical');
  await waiting.getByRole('button', { name: /Edit details/ }).click();
  const edit = page.getByRole('dialog', { name: 'Edit details' });
  await edit.getByLabel('Amount').fill('4000.50');
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved.', { exact: false })).toBeVisible();
  await waiting.getByRole('button', { name: /Attach to bills/ }).click();
  const toBills = page.getByRole('dialog', { name: 'Attach to bills' });
  await toBills.getByRole('checkbox', { name: /Credit memo CM-77/ }).check();
  await toBills.getByRole('checkbox', { name: /Invoice AS-4401/ }).check();
  await toBills.getByRole('button', { name: 'Attach and file' }).click();
  await expect(page.getByRole('dialog', { name: 'Amounts do not match' })).toHaveCount(0);
  const noFolder = page.getByRole('dialog', { name: 'No folder yet' });
  await expect(noFolder).toContainText('Aldine Surgical has no folder in 2027 yet.');
  await noFolder.getByRole('button', { name: 'Create the folder' }).click();
  await expect(page.getByText('Filed in the Aldine Surgical folder for 2027.')).toBeVisible();

  // The folder shows the bundle as receipt, credit memo, invoice, and the combined PDF has its pages in that order.
  await openFolder(page, 2027, VENDOR);
  const bundle = page
    .getByRole('list', { name: 'Items in this folder' })
    .getByRole('listitem')
    .filter({ has: page.getByText('Paid', { exact: true }) });
  await expect(bundle).toHaveCount(1);
  await expect(bundle.first()).toContainText('1 invoice, 1 credit memo');
  await bundle
    .first()
    .getByRole('button', { name: /Aldine Surgical/ })
    .click();
  const files = bundle.first().getByRole('list', { name: 'Receipts, credit memos and invoices in this bundle' }).getByRole('listitem');
  await expect(files).toHaveCount(3);
  await expect(files.nth(0)).toContainText('Receipt');
  await expect(files.nth(1)).toContainText('Credit memo');
  await expect(files.nth(2)).toContainText('Invoice');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    bundle.first().getByRole('link', { name: 'Download bundle' }).click(),
  ]);
  const merged = await PDFDocument.load(await readFile((await download.path())!));
  expect(merged.getPages().map((p) => Math.round(p.getWidth()))).toEqual([RECEIPT_WIDTH, CREDIT_WIDTH, INVOICE_WIDTH]);
});

test('2. a typo in the vendor name is corrected, not turned into a new vendor', async ({ page }) => {
  await signIn(page, 'filer');
  await page.getByRole('link', { name: 'Open Bills' }).first().click();
  const dialog = await fillBill(page, 'invoice', { vendor: 'Aldine Surgicla', number: 'AS-4402', date: '2027-01-20', amount: '75.00' });
  await dialog.getByRole('button', { name: 'Save' }).click();
  const which = page.getByRole('dialog', { name: 'Which vendor?' });
  await expect(which).toContainText('Did you mean Aldine Surgical?');
  await which.getByRole('button', { name: `Use ${VENDOR}` }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByRole('heading', { name: VENDOR })).toBeVisible();
  await expect(page.getByText('AS-4402', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Aldine Surgicla' })).toHaveCount(0);

  // No new vendor: the Audit vendor filter lists Aldine Surgical once and never the misspelling.
  await signOut(page);
  await signIn(page, 'admin');
  await page.getByRole('link', { name: 'Audit', exact: true }).click();
  // The vendor list loads after the page; wait for it before reading it.
  const vendorFilter = page.getByRole('combobox', { name: 'Vendor' });
  await expect(vendorFilter.locator('option', { hasText: VENDOR })).toHaveCount(1);
  const names = await vendorFilter.locator('option').allTextContents();
  expect(names.filter((n) => n === VENDOR)).toHaveLength(1);
  expect(names).not.toContain('Aldine Surgicla');
});

test('3. a correction moves a document into the next year', async ({ page }) => {
  await signIn(page, 'filer');
  await page.getByRole('link', { name: 'Open Bills' }).first().click();
  const dialog = await fillBill(page, 'invoice', { vendor: 'Brightwater Linen', number: 'BL-100', date: '2026-12-31', amount: '0.00' });
  await expect(dialog.getByRole('radio', { name: 'File directly' })).toBeChecked();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('dialog', { name: 'Which vendor?' }).getByRole('button', { name: 'Create new vendor' }).click();
  const first = page.getByRole('dialog', { name: 'No folder yet' });
  await expect(first).toContainText('Brightwater Linen has no folder in 2026 yet.');
  await first.getByRole('button', { name: 'Create the folder' }).click();
  await expect(page.getByText('Filed in the Brightwater Linen folder for 2026, marked No payment.')).toBeVisible();

  await openFolder(page, 2026, 'Brightwater Linen');
  await page.getByRole('button', { name: /Edit details/ }).click();
  const edit = page.getByRole('dialog', { name: 'Edit details' });
  await edit.getByLabel('Invoice date').fill('2027-01-02');
  await edit.getByRole('button', { name: 'Save' }).click();
  const second = page.getByRole('dialog', { name: 'No folder yet' });
  await expect(second).toContainText('Brightwater Linen has no folder in 2027 yet.');
  await second.getByRole('button', { name: 'Create the folder' }).click();
  await expect(page.getByText('Saved. Moved to the Brightwater Linen folder for 2027.')).toBeVisible();

  await openFolder(page, 2027, 'Brightwater Linen');
  await expect(page.getByText('BL-100', { exact: false }).first()).toBeVisible();
  await openFolder(page, 2026, 'Brightwater Linen');
  await expect(page.getByText('Nothing is filed in this folder yet.')).toBeVisible();
});

test('4. the Permanent tag asks twice before it is taken off', async ({ page }) => {
  await signIn(page, 'filer');
  await openFolder(page, 2027, 'Brightwater Linen');
  await page.getByRole('button', { name: 'Add document' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add document' });
  await dialog.getByLabel('Choose a file').setInputFiles(await pdf('W-9'));
  await dialog.getByRole('radio', { name: 'Other document' }).check();
  await dialog.getByLabel('What is it?').fill('W-9');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Added to the Brightwater Linen folder for 2027.')).toBeVisible();

  const row = page.getByRole('list', { name: 'Items in this folder' }).getByRole('listitem').filter({ hasText: 'W-9' });
  // The box follows the server's answer, so click and then wait for the tag (check() would look too soon).
  await row.getByRole('checkbox', { name: 'Permanent' }).click();
  await expect(row.locator('.tag', { hasText: 'Permanent' })).toBeVisible();

  await row.getByRole('checkbox', { name: 'Permanent' }).click();
  const first = page.getByRole('dialog', { name: 'Remove the Permanent tag?' });
  await expect(first).toContainText('This document will stop appearing in later years.');
  await first.getByRole('button', { name: 'Continue' }).click();
  // Nothing is changed until the second yes.
  await expect(row.locator('.tag', { hasText: 'Permanent' })).toBeVisible();
  const second = page.getByRole('dialog', { name: 'Are you sure?' });
  await second.getByRole('button', { name: 'Remove the tag' }).click();
  await expect(row.locator('.tag', { hasText: 'Permanent' })).toHaveCount(0);
});

test('5. restoring from the Trash into an archived folder asks first', async ({ page }) => {
  await signIn(page, 'filer');
  await openFolder(page, 2027, 'Brightwater Linen');
  const row = page.getByRole('list', { name: 'Items in this folder' }).getByRole('listitem').filter({ hasText: 'W-9' });
  await row.getByRole('button', { name: 'Move to Trash' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Move to Trash' }).click();
  await expect(row).toHaveCount(0);

  // Archive the folder, with its own question.
  await page.getByRole('link', { name: /Back to the 2027 drawer/ }).click();
  await page.getByRole('button', { name: 'Options for Brightwater Linen' }).click();
  await page.getByRole('button', { name: 'Archive' }).click();
  await page.getByRole('dialog', { name: 'Are you sure?' }).getByRole('button', { name: 'Archive' }).click();
  await expect(page.getByRole('link', { name: /^Brightwater Linen/ })).toHaveCount(0);

  await page.getByRole('link', { name: 'Trash' }).click();
  await page.getByRole('button', { name: 'Restore W-9' }).click();
  const archived = page.getByRole('dialog', { name: 'Archived folder' });
  await expect(archived).toContainText('Brightwater Linen (2027)');
  await expect(archived).toContainText('That folder is archived. Bring it back?');
  await archived.getByRole('button', { name: 'Bring it back' }).click();
  await expect(page.getByText('The Trash is empty.')).toBeVisible();

  await openFolder(page, 2027, 'Brightwater Linen');
  await expect(page.getByRole('list', { name: 'Items in this folder' }).getByText('W-9').first()).toBeVisible();
});

test('6. repeated wrong passwords make a person wait, and an Admin can reset it', async ({ page }) => {
  await page.goto('/login');
  for (let i = 0; i < 5; i++) {
    await page.getByLabel('Username').fill('e2e-filer');
    await page.getByLabel('Password').fill(`not the password ${i}`);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
  }
  await expect(page.getByRole('alert')).toContainText('Too many wrong passwords. Please wait 30 seconds and try again.');
  // Even the right password is refused during the wait.
  await page.getByLabel('Password').fill('e2e-test-password-1');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toContainText('Too many wrong passwords.');

  await signIn(page, 'admin');
  await page.getByRole('link', { name: 'Users' }).click();
  const filer = page.getByRole('list', { name: 'Users' }).getByRole('listitem').filter({ hasText: 'E2E Filer' });
  await expect(filer.getByText('Sign-in paused')).toBeVisible();
  await filer.getByRole('button', { name: 'Reset sign-in attempts for E2E Filer' }).click();
  await expect(page.getByText('Sign-in attempts reset for E2E Filer.')).toBeVisible();
  await expect(filer.getByText('Sign-in paused')).toHaveCount(0);
  await signOut(page);
  await signIn(page, 'filer');
});

test('7. filing away a dollar amount asks twice, and the reason is shown', async ({ page }) => {
  await signIn(page, 'filer');
  await page.getByRole('link', { name: 'Open Bills' }).first().click();
  // A refund credit memo, filed directly.
  const credit = await fillBill(page, 'credit_memo', { vendor: VENDOR, number: 'CM-78', date: '2027-02-01', amount: '75' });
  await credit.getByRole('radio', { name: 'File directly' }).check();
  await credit.getByRole('button', { name: 'Save' }).click();
  const sure = page.getByRole('dialog', { name: 'File directly?' });
  await expect(sure).toContainText('Are you sure you want to file away a credit memo with a dollar amount?');
  await sure.getByRole('button', { name: 'Yes, file it' }).click();
  const why = page.getByRole('dialog', { name: 'Why?' });
  await why.getByRole('radio', { name: 'A refund was issued to our credit card' }).check();
  await why.getByRole('button', { name: 'File it' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();

  await openFolder(page, 2027, VENDOR);
  await expect(page.getByRole('list', { name: 'Items in this folder' })).toContainText('No payment: refunded to our credit card');

  // The one-click File directly in Open Bills asks the same two questions.
  await page.getByRole('link', { name: 'Open Bills' }).first().click();
  await expect(page.getByText('AS-4402', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /File directly invoice AS-4402/ }).click();
  const again = page.getByRole('dialog', { name: 'File directly?' });
  await expect(again).toContainText('Are you sure you want to file away an invoice with a dollar amount?');
  await again.getByRole('button', { name: 'Yes, file it' }).click();
  const reason = page.getByRole('dialog', { name: 'Why?' });
  await reason.getByRole('radio', { name: 'Other' }).check();
  await reason.getByLabel('Reason').fill('Vendor sent it twice');
  await reason.getByRole('button', { name: 'File it' }).click();
  await expect(page.getByText('Filed in the Aldine Surgical folder for 2027, marked No payment.')).toBeVisible();

  await openFolder(page, 2027, VENDOR);
  await expect(page.getByRole('list', { name: 'Items in this folder' })).toContainText('No payment: Vendor sent it twice');
});
