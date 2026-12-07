import { expect, test } from '@playwright/test';
import { signIn } from './helpers.ts';

/**
 * A scanned page on the phone is read from its picture (plan 3, Task 9, journey 3). The page is the invented one the
 * reader's own tests use (Cedar Ridge Supply, printed in a plain typeface); the real OCR reads it on the throwaway server.
 */
const page1 = new URL('../apps/server/src/modules/reader/test/ocr-page.png', import.meta.url).pathname;

test('3. a scanned page fills the number and the total, and says it was read from a picture', async ({ page }) => {
  test.setTimeout(180_000);
  await signIn(page, 'filer');
  await page.getByRole('button', { name: 'Menu' }).tap();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Open Bills' }).tap();
  await page.getByRole('button', { name: 'Add document' }).tap();
  const dialog = page.getByRole('dialog', { name: 'Add document' });
  await dialog.getByRole('button', { name: 'Scan with camera' }).tap();
  const scan = page.getByRole('dialog', { name: 'Scan pages' });
  await scan.getByLabel('Add photos already taken').setInputFiles(page1);
  await expect(scan.getByText('Page 1 of 1')).toBeVisible({ timeout: 90_000 });
  await scan.getByRole('button', { name: 'Use these pages' }).tap();
  await expect(dialog.getByText('This was read from a picture, which is less accurate.')).toBeVisible({ timeout: 120_000 });
  await expect(dialog.getByLabel('Invoice number')).toHaveValue('CR-20441');
  await expect(dialog.getByLabel('Total', { exact: true })).toHaveValue('429.25');
  await expect(dialog.getByText('Read by Manila').first()).toBeVisible();
});
