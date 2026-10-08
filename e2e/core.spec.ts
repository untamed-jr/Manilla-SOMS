import { expect, test, type Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';

/**
 * The four journeys, in order, against ONE server and ONE in-memory database that e2e/server.ts starts for the whole run.
 * They run one after another on purpose (serial mode): test 1 makes the Permobil bills and bundle that test 3 looks
 * for in the audit trail, and test 1 expects Open Bills to start empty. Test 4 uses its own vendor, so it leaves
 * nothing the others look at. Nothing waits for a fixed time: every check retries until the page shows it.
 */
test.describe.configure({ mode: 'serial' });

const PASSWORD = 'e2e-test-password-1';

async function signIn(page: Page, who: 'admin' | 'filer' | 'viewer') {
  await page.goto('/login');
  await page.getByLabel('Username').fill(`e2e-${who}`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Your filing cabinet' })).toBeVisible();
}

let copies = 0;
/** A tiny real one-page PDF. Each is different, so each is its own stored file. */
async function pdf(title: string) {
  const doc = await PDFDocument.create();
  doc.addPage([300, 200]).drawText(`${title} #${++copies}`, { x: 20, y: 100, size: 14 });
  return { name: `${title.toLowerCase().replace(/\W+/g, '-')}.pdf`, mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) };
}

async function addInvoice(page: Page, vendor: string, number: string, date: string) {
  await page.getByRole('button', { name: 'Add invoice' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add invoice' });
  await dialog.getByLabel('Invoice file').setInputFiles(await pdf(`Invoice ${number}`));
  await dialog.getByLabel('Vendor').fill(vendor);
  await dialog.getByLabel('Invoice number').fill(number);
  await dialog.getByLabel('Invoice date').fill(date);
  await dialog.getByLabel('Total', { exact: true }).fill('100.00');
  await dialog.getByRole('button', { name: 'Save invoice' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(number, { exact: true })).toBeVisible();
}

test('a bill goes from upload to a filed bundle', async ({ page }) => {
  await signIn(page, 'filer');
  await page.getByRole('link', { name: 'Open Bills' }).first().click();
  await expect(page.getByRole('heading', { name: 'Open Bills' })).toBeVisible();

  await addInvoice(page, 'Permobil', 'PM-1001', '2026-12-18');
  await addInvoice(page, 'Permobil', 'PM-1002', '2026-12-29');

  await page.getByRole('checkbox', { name: 'Select invoice PM-1001 from Permobil' }).check();
  await page.getByRole('checkbox', { name: 'Select invoice PM-1002 from Permobil' }).check();
  await page.getByRole('button', { name: 'Attach receipt' }).click();
  const dialog = page.getByRole('dialog', { name: 'Attach receipt' });
  await dialog.getByLabel('Receipt file').setInputFiles(await pdf('Receipt wire'));
  await dialog.getByLabel(/Payment date/).fill('2027-01-14');
  // The amount paid is required: the two $100.00 invoices.
  await dialog.getByLabel(/Amount paid/).fill('200.00');
  await dialog.getByRole('button', { name: 'Attach and file' }).click();
  await expect(page.getByText('Filed in the Permobil folder for 2027.')).toBeVisible();

  // Open Bills is empty again, and Home says so.
  await expect(page.getByText('There are no open bills.')).toBeVisible();
  await page.getByRole('link', { name: 'Manila', exact: true }).click();
  await expect(page.getByRole('link', { name: /Open Bills/ }).last()).toContainText('0 open');

  // The 2027 drawer, the Permobil folder, one Paid bundle with two invoices.
  await page.getByRole('link', { name: /^2027/ }).click();
  await page.getByRole('link', { name: /^Permobil/ }).click();
  const bundles = page.getByRole('list', { name: 'Items in this folder' }).getByRole('listitem').filter({ has: page.getByText('Paid', { exact: true }) });
  await expect(bundles).toHaveCount(1);
  await expect(bundles.first()).toContainText('2 invoices');
  await expect(bundles.first()).toContainText('Receipt Jan 14, 2027');

  // The combined PDF: receipt first, then the two invoices, one page each.
  const [download] = await Promise.all([page.waitForEvent('download'), bundles.first().getByRole('link', { name: 'Download bundle' }).click()]);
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
  await page.getByRole('link', { name: /^Permobil/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Permobil' })).toBeVisible();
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

  await page.getByLabel('Vendor').selectOption({ label: 'Permobil' });
  await expect(table.getByText('Bundled invoices with a receipt')).toBeVisible();
  // Only Permobil's entries: every row names the vendor or is about one of its documents, and nothing is about another vendor.
  await expect(table.getByText('Signed in')).toHaveCount(0);
  await expect(table.getByText('Vendor: Permobil').first()).toBeVisible();
  const vendorLines = await table.getByText(/^Vendor: /).allTextContents();
  expect(vendorLines.length).toBeGreaterThan(0);
  expect(new Set(vendorLines)).toEqual(new Set(['Vendor: Permobil']));
  // Details open to show what changed.
  await table.getByRole('row').filter({ hasText: 'Bundled invoices with a receipt' }).getByText('Details').click();
  await expect(table.getByText('Receipt date')).toBeVisible();
});

test('the Trash round trip', async ({ page }) => {
  await signIn(page, 'filer');
  await page.getByRole('link', { name: 'Open Bills' }).first().click();
  await addInvoice(page, 'Trash Test Co', 'TT-1', '2027-02-03');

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
