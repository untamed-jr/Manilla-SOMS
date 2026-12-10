import { expect, test, type Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { fillBill, signIn } from './helpers.ts';
import { invoicePage, invoicePdf } from './reader-fixtures.ts';

/**
 * Manila reads what you add (plan 3, Task 9). Every file here is invented and drawn by the test; the reading is the real
 * one, on the throwaway server. The journeys share one database and run in order.
 */
test.describe.configure({ mode: 'serial' });

const TAG = 'Read by Manila';

async function openAdd(page: Page) {
  await page.getByRole('link', { name: 'Open Bills' }).first().click();
  await page.getByRole('button', { name: 'Add document' }).click();
  return page.getByRole('dialog', { name: 'Add document' });
}

/** A vendor Manila has not met is asked about once, after Save. */
async function createVendor(page: Page) {
  await page.getByRole('dialog', { name: 'Which vendor?' }).getByRole('button', { name: 'Create new vendor' }).click();
}

test('1. Manila reads an invoice, the person corrects the PO, and the filed bill and the audit trail show it', async ({ page }) => {
  await signIn(page, 'filer');
  const dialog = await openAdd(page);
  await dialog
    .getByLabel('Choose a file')
    .setInputFiles(await invoicePdf([invoicePage('Fennimore Supply', 'PW-3001', 'LAKE-9', '$412.00')], 'fennimore-3001.pdf'));
  await expect(dialog.getByText('Manila filled in what it could read. Check each detail before you save.')).toBeVisible();
  await expect(dialog.getByRole('radio', { name: 'Invoice' })).toBeChecked();
  await expect(dialog.getByLabel('Invoice number')).toHaveValue('PW-3001');
  await expect(dialog.getByLabel('Invoice date')).toHaveValue('2027-03-09');
  await expect(dialog.getByLabel('Total', { exact: true })).toHaveValue('412.00');
  await expect(dialog.getByText(TAG)).toHaveCount(3);
  // Manila never fills in a vendor it does not know yet: the person types it.
  await expect(dialog.getByLabel('Vendor')).toHaveValue('');
  await dialog.getByLabel('Vendor').fill('Fennimore Supply');
  // The PO sits under a label Manila has not seen: the box stays blank for the person to fill.
  await expect(dialog.getByLabel('PO number (optional)')).toHaveValue('');
  await dialog.getByLabel('PO number (optional)').fill('LAKE-9');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await createVendor(page);
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByText('PW-3001', { exact: true })).toBeVisible();

  await page.context().clearCookies();
  await signIn(page, 'admin');
  await page.getByRole('link', { name: 'Audit' }).first().click();
  await expect(page.locator('.audit__summary', { hasText: 'PW-3001' })).toHaveCount(1);
});

test("2. the same vendor's next invoice fills the PO from what the correction taught", async ({ page }) => {
  await signIn(page, 'filer');
  const dialog = await openAdd(page);
  await dialog
    .getByLabel('Choose a file')
    .setInputFiles(await invoicePdf([invoicePage('Fennimore Supply', 'PW-3002', 'PINE-4', '$95.00')], 'fennimore-3002.pdf'));
  await expect(dialog.getByLabel('Vendor')).toHaveValue('Fennimore Supply');
  await expect(dialog.getByLabel('Invoice number')).toHaveValue('PW-3002');
  await expect(dialog.getByLabel('PO number (optional)')).toHaveValue('PINE-4');
  await expect(dialog.getByText(TAG)).toHaveCount(5);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByText('PW-3002', { exact: true })).toBeVisible();
});

test('4. a waiting receipt suggests the bills it paid, and Accept suggestions ticks them', async ({ page }) => {
  await signIn(page, 'filer');
  await page.getByRole('link', { name: 'Open Bills' }).first().click();
  for (const [number, amount] of [
    ['MW-1', '120.00'],
    ['MW-2', '80.00'],
  ] as const) {
    const dialog = await fillBill(page, 'invoice', { vendor: 'Winterbourne Parts', number, date: '2027-01-10', amount });
    await dialog.getByRole('button', { name: 'Save' }).click();
    if (number === 'MW-1') await createVendor(page);
    await expect(page.getByRole('dialog')).toBeHidden();
  }
  // A receipt for $200.00: exactly these two bills add up to it.
  await page.getByRole('button', { name: 'Add document' }).click();
  const add = page.getByRole('dialog', { name: 'Add document' });
  await add.getByLabel('Choose a file').setInputFiles({
    name: 'winterbourne-receipt.pdf',
    mimeType: 'application/pdf',
    buffer: await PDFDocument.create().then(async (d) => (d.addPage([300, 200]), Buffer.from(await d.save()))),
  });
  await add.getByRole('radio', { name: 'Receipt' }).check();
  await add.getByLabel('Vendor').fill('Winterbourne Parts');
  await add.getByLabel('Payment date').fill('2027-01-12');
  await add.getByLabel('Amount', { exact: true }).fill('200.00');
  await add.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('The receipt was saved. It is listed under Receipts waiting to be attached.')).toBeVisible();

  const waiting = page.getByRole('region', { name: 'Receipts waiting to be attached' });
  await waiting
    .getByRole('listitem')
    .filter({ hasText: 'Winterbourne Parts' })
    .getByRole('button', { name: /Attach to bills/ })
    .click();
  const toBills = page.getByRole('dialog', { name: 'Attach to bills' });
  await expect(toBills.getByText('Suggested')).toHaveCount(2);
  await expect(toBills.getByRole('checkbox', { checked: true })).toHaveCount(0);
  await toBills.getByRole('button', { name: 'Accept suggestions' }).click();
  await expect(toBills.getByRole('checkbox', { checked: true })).toHaveCount(2);
  await toBills.getByRole('button', { name: 'Attach and file' }).click();
  await page.getByRole('dialog', { name: 'No folder yet' }).getByRole('button', { name: 'Create the folder' }).click();
  await expect(page.getByText('Filed in the Winterbourne Parts folder for 2027.')).toBeVisible();
});

test('5. a PDF holding two invoices is split into two documents, and an Admin opens the original', async ({ page }) => {
  await signIn(page, 'filer');
  const dialog = await openAdd(page);
  await dialog
    .getByLabel('Choose a file')
    .setInputFiles(
      await invoicePdf(
        [invoicePage('Ironbark Supply', 'IB-501', 'A-1', '$60.00'), invoicePage('Ironbark Supply', 'IB-502', 'A-2', '$75.00')],
        'ironbark-two.pdf',
      ),
    );
  const part = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Make 2 separate documents' }).click();
  await expect(page.getByRole('heading', { name: /^Document 1 of 2/ })).toBeVisible();
  await expect(part.getByLabel('Invoice number')).toHaveValue('IB-501');
  await part.getByLabel('Vendor').fill('Ironbark Supply');
  await part.getByRole('button', { name: 'Save' }).click();
  await createVendor(page);
  await expect(page.getByRole('heading', { name: /^Document 2 of 2/ })).toBeVisible();
  await expect(part.getByLabel('Invoice number')).toHaveValue('IB-502');
  // The reading was made before the vendor existed, so this part's vendor box is blank too.
  await part.getByLabel('Vendor').fill('Ironbark Supply');
  await part.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByText('IB-501', { exact: true })).toBeVisible();
  await expect(page.getByText('IB-502', { exact: true })).toBeVisible();

  await page.context().clearCookies();
  await signIn(page, 'admin');
  await page.getByRole('link', { name: 'Open Bills' }).first().click();
  const row = page.getByRole('listitem').filter({ hasText: 'IB-502' }).first();
  await expect(row).toContainText('Made from page 2 of ironbark-two.pdf');
  const href = await row.getByRole('link', { name: /Open the original/ }).getAttribute('href');
  const res = await page.request.get(href!);
  expect(res.headers()['content-type']).toContain('application/pdf');
  expect((await PDFDocument.load(await res.body())).getPageCount()).toBe(2);
});

test('6. a busy or failed reading leaves the boxes blank, and Save still works', async ({ page }) => {
  await signIn(page, 'filer');
  // The server has no way to be made busy on purpose, so the browser is told what a busy or failed reader would answer.
  const answers = [
    { status: 200, body: { status: 'busy' } },
    { status: 500, body: { error: { code: 'INTERNAL', message: 'Something went wrong on the server.', details: null } } },
  ];
  for (const [i, answer] of answers.entries()) {
    await page.route('**/api/reader/read', (route) => route.fulfill({ status: answer.status, json: answer.body }));
    const number = `LK-${i + 1}`;
    const dialog = await openAdd(page);
    await dialog
      .getByLabel('Choose a file')
      .setInputFiles(await invoicePdf([invoicePage('Larkspur Supply', number, 'Z-1', '$10.00')], `larkspur-${i + 1}.pdf`));
    if (answer.status === 200) await expect(dialog.getByText('Manila is busy reading other documents. Type the details in.')).toBeVisible();
    else await expect(dialog.getByText('Reading the document…')).toBeHidden();
    await expect(dialog.getByText(TAG)).toHaveCount(0);
    await dialog.getByRole('radio', { name: 'Invoice' }).check();
    await expect(dialog.getByLabel('Invoice number')).toHaveValue('');
    await dialog.getByLabel('Vendor').fill('Larkspur Supply');
    await dialog.getByLabel('Invoice number').fill(number);
    await dialog.getByLabel('Invoice date').fill('2027-03-09');
    await dialog.getByLabel('Total', { exact: true }).fill('10.00');
    await dialog.getByRole('button', { name: 'Save' }).click();
    if (i === 0) await createVendor(page);
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.getByText(number, { exact: true })).toBeVisible();
    await page.unroute('**/api/reader/read');
  }
});
