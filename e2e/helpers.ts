import { expect, type Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';

export const PASSWORD = 'e2e-test-password-1';

export async function signIn(page: Page, who: 'admin' | 'filer' | 'viewer') {
  await page.goto('/login');
  await page.getByLabel('Username').fill(`e2e-${who}`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Your filing cabinet' })).toBeVisible();
}

export async function signOut(page: Page) {
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
}

let copies = 0;
/** A tiny real one-page PDF. Each is different, so each is its own stored file. `width` lets a test tell pages apart. */
export async function pdf(title: string, width = 300) {
  const doc = await PDFDocument.create();
  doc.addPage([width, 200]).drawText(`${title} #${++copies}`, { x: 20, y: 100, size: 14 });
  return { name: `${title.toLowerCase().replace(/\W+/g, '-')}.pdf`, mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) };
}

const BILL_LABELS = {
  invoice: { radio: 'Invoice', number: 'Invoice number', date: 'Invoice date', amount: 'Total' },
  credit_memo: { radio: 'Credit memo', number: 'Credit memo number', date: 'Credit memo date', amount: 'Amount' },
} as const;

/** Opens Add document, chooses Invoice or Credit memo and fills it in. Whatever the server asks after Save is left to the caller. */
export async function fillBill(
  page: Page,
  type: 'invoice' | 'credit_memo',
  d: { vendor: string; number: string; date: string; amount: string; width?: number },
) {
  const names = BILL_LABELS[type];
  await page.getByRole('button', { name: 'Add document' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add document' });
  await dialog.getByLabel('Choose a file').setInputFiles(await pdf(`${names.radio} ${d.number}`, d.width));
  await dialog.getByRole('radio', { name: names.radio }).check();
  await dialog.getByLabel('Vendor').fill(d.vendor);
  await dialog.getByLabel(names.number).fill(d.number);
  await dialog.getByLabel(names.date).fill(d.date);
  await dialog.getByLabel(names.amount, { exact: true }).fill(d.amount);
  return dialog;
}

/** Opens a vendor's folder from Home: the year's drawer, then the folder. */
export async function openFolder(page: Page, year: number, title: string) {
  await page.getByRole('link', { name: 'Manila', exact: true }).click();
  await page.getByRole('link', { name: new RegExp(`^${year}`) }).click();
  await page.getByRole('link', { name: new RegExp(`^${title}`) }).click();
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
}
