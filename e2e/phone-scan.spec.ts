import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { expect, test, type Page } from '@playwright/test';
import { PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { openFolder, signIn } from './helpers.ts';

// sharp belongs to the web app (its scripts); the browser tests borrow it to read the pictures in the stored PDF.
type Sharp = (input: Buffer) => {
  metadata(): Promise<{ width?: number; height?: number }>;
  greyscale(): { raw(): { toBuffer(o: { resolveWithObject: true }): Promise<{ data: Buffer; info: { width: number; height: number } }> } };
};
const sharp = createRequire(new URL('../apps/web/package.json', import.meta.url))('sharp') as Sharp;

/**
 * Scanning paper with the phone (plan 2, Task 9), in the phone project: touch, a coarse pointer. The camera box is driven
 * with real photo files (Manila never opens a live camera view in Stage 1). The straightened pages are read back from
 * the stored PDF.
 */
test.describe.configure({ mode: 'serial' });

const fixture = (name: string) => new URL(`./fixtures/${name}`, import.meta.url).pathname;
const corners = JSON.parse(readFileSync(fixture('corners.json'), 'utf8')) as Record<
  string,
  Record<'tl' | 'tr' | 'br' | 'bl', { x: number; y: number }>
>;
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
/** The page's own width over height, from the true corners. */
const proportion = (name: string) => {
  const c = corners[name]!;
  return (dist(c.tl, c.tr) + dist(c.bl, c.br)) / (dist(c.tl, c.bl) + dist(c.tr, c.br));
};

/** The pictures of the first journey's invoice, to recognise its pages inside a bundle later. */
let firstInvoicePictures: Buffer[] = [];

/** On a phone the links are behind the Menu button. */
async function goTo(page: Page, link: string) {
  const menu = page.getByRole('button', { name: 'Menu' });
  if ((await menu.getAttribute('aria-expanded')) !== 'true') await menu.tap();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: link }).tap();
  await expect(page.getByRole('heading', { level: 1, name: link === 'Audit' ? 'Audit trail' : link })).toBeVisible();
}

async function openScan(page: Page) {
  await signIn(page, 'filer');
  await page
    .getByRole('link', { name: 'Open Bills' })
    .or(page.getByRole('button', { name: 'Menu' }))
    .first()
    .tap();
  const link = page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Open Bills' });
  if (await link.isVisible()) await link.tap();
  await expect(page.getByRole('heading', { level: 1, name: 'Open Bills' })).toBeVisible();
  await page.getByRole('button', { name: 'Add document' }).tap();
  const dialog = page.getByRole('dialog', { name: 'Add document' });
  await dialog.getByRole('button', { name: 'Scan with camera' }).tap();
  const scan = page.getByRole('dialog', { name: 'Scan pages' });
  await expect(scan.getByText('Getting the scanner ready…')).toBeHidden();
  return scan;
}

/** The JPEGs a PDF holds, one per page, in page order, with each page's rotation. */
async function pagePictures(bytes: Buffer) {
  const pdf = await PDFDocument.load(bytes);
  return Promise.all(
    pdf.getPages().map(async (p) => {
      const xobjects = p.node.Resources()!.lookup(PDFName.of('XObject'), PDFDict);
      const image = xobjects.lookup(xobjects.keys()[0]!) as PDFRawStream;
      return { jpeg: Buffer.from(image.contents), rotation: p.getRotation().angle };
    }),
  );
}

/** How much of the last letter's box is dark, in a page drawn by make-scan-fixtures.mjs ("PAGE 1" has a thin last letter, "PAGE 3" a thick one). */
async function lastGlyphDensity(jpeg: Buffer) {
  const { data, info } = await sharp(jpeg).greyscale().raw().toBuffer({ resolveWithObject: true });
  const cell = 0.78 / 36;
  const [u0, u1, v0, v1] = [0.11 + 30 * cell, 0.11 + 35 * cell, 0.07, 0.07 + 7 * cell * 0.66];
  let dark = 0;
  let total = 0;
  for (let y = Math.floor(v0 * info.height); y < v1 * info.height; y++) {
    for (let x = Math.floor(u0 * info.width); x < u1 * info.width; x++) {
      total += 1;
      if (data[y * info.width + x]! < 140) dark += 1;
    }
  }
  return dark / total;
}

test('a two-page invoice is scanned, straightened and filed through Add document', async ({ page }) => {
  const scan = await openScan(page);
  const camera = scan.locator('input[type=file][capture]');
  await expect(camera).toHaveAttribute('capture', 'environment');
  await expect(camera).toHaveAttribute('accept', 'image/*');

  await camera.setInputFiles(fixture('table-exif6.jpg'));
  await expect(scan.getByRole('heading', { name: 'Check page 1' })).toBeVisible();
  await expect(scan.getByText('Manila found the page and straightened it.')).toBeVisible();
  await scan.getByRole('button', { name: 'Use this page' }).tap();
  await camera.setInputFiles(fixture('table-page-1.jpg'));
  await expect(scan.getByRole('heading', { name: 'Check page 2' })).toBeVisible();
  await scan.getByRole('button', { name: 'Use this page' }).tap();
  await expect(scan.getByText('Page 2 of 2')).toBeVisible();

  await scan.getByRole('button', { name: 'Move page 2 up' }).tap();
  await scan.getByRole('button', { name: 'Turn page 2' }).tap();
  await scan.getByRole('button', { name: 'Use these pages' }).tap();

  const dialog = page.getByRole('dialog', { name: 'Add document' });
  await expect(dialog.getByText(/^Scan, 2 pages \(/)).toBeVisible();
  await dialog.getByRole('radio', { name: 'Invoice' }).check();
  await dialog.getByLabel('Vendor').fill('Scanwell Supply');
  await dialog.getByLabel('Invoice number').fill('SCAN-1');
  await dialog.getByLabel('Invoice date').fill('2026-12-18');
  await dialog.getByLabel('Total', { exact: true }).fill('64.00');
  await dialog.getByRole('button', { name: 'Save' }).tap();
  await page.getByRole('dialog', { name: 'Which vendor?' }).getByRole('button', { name: 'Create new vendor' }).tap();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByText('SCAN-1', { exact: true })).toBeVisible();

  const href = await page.getByRole('link', { name: /Open original of .*SCAN-1/ }).getAttribute('href');
  const res = await page.request.get(href!);
  expect(res.headers()['content-type']).toContain('application/pdf');
  const pictures = await pagePictures(await res.body());
  expect(pictures).toHaveLength(2);
  firstInvoicePictures = pictures.map((p) => p.jpeg);
  // Both pictures are tall and close to the paper's own proportions: the table was trimmed away.
  for (const [i, name] of ['table-page-1.jpg', 'table-exif6.jpg'].entries()) {
    const { width, height } = await sharp(pictures[i]!.jpeg).metadata();
    expect(height!).toBeGreaterThan(width!);
    expect(width! / height!).toBeCloseTo(proportion(name), 1);
    expect(Math.max(width!, height!)).toBeLessThanOrEqual(3000);
  }
  // Page 1 is from table-page-1 (its last letter is a thin "1"), page 2 from table-exif6 (a thick "3"), turned once.
  expect(await lastGlyphDensity(pictures[0]!.jpeg)).toBeLessThan(0.36);
  expect(await lastGlyphDensity(pictures[1]!.jpeg)).toBeGreaterThan(0.36);
  expect(pictures.map((p) => p.rotation)).toEqual([0, 90]);

  // An Admin sees in the audit trail that it was scanned, and how many pages.
  await page.context().clearCookies();
  await signIn(page, 'admin');
  await goTo(page, 'Audit');
  await expect(page.locator('.audit__summary', { hasText: 'SCAN-1' }).filter({ hasText: '(scanned, 2 pages)' })).toHaveCount(1);
});

test('a photo with no page found is kept as the whole photo when the person chooses so', async ({ page }) => {
  const scan = await openScan(page);
  await scan.locator('input[type=file][capture]').setInputFiles(fixture('white-on-white.jpg'));
  await expect(scan.getByRole('heading', { name: 'Check page 1' })).toBeVisible();
  await expect(scan.getByText('Manila could not find the edges of this page.')).toBeVisible();
  await expect(scan.getByRole('button', { name: 'Use this page' })).toHaveCount(0);
  await scan.getByRole('button', { name: 'Use the whole photo' }).tap();
  await expect(scan.getByText('Page 1 of 1')).toBeVisible();
  await expect(scan.getByText('Whole photo', { exact: true })).toBeVisible();
  await scan.getByRole('button', { name: 'Use these pages' }).tap();
  await expect(page.getByRole('dialog', { name: 'Add document' }).getByText(/^Scan, 1 page \(/)).toBeVisible();
});

test('a photo the phone cannot open is explained and the other pages stay', async ({ page }) => {
  const scan = await openScan(page);
  await scan.getByLabel('Add photos already taken').setInputFiles([fixture('table-page-2.jpg'), fixture('photo.heic')]);
  await expect(scan.getByRole('alert')).toHaveText(
    'This photo could not be opened here. Take it again with the camera, or add it with Choose a file instead.',
  );
  await expect(scan.getByText('Page 1 of 1')).toBeVisible();
  await expect(scan.getByLabel('Add photos already taken')).toHaveAttribute('accept', 'image/*');
});

/** Adds photos already taken (no check step), then uses them. Returns the Add document window. */
async function scanFiles(page: Page, files: string[]) {
  const scan = await openScan(page);
  await scan.getByLabel('Add photos already taken').setInputFiles(files);
  await expect(scan.getByText(`Page ${files.length} of ${files.length}`)).toBeVisible({ timeout: 90_000 });
  await scan.getByRole('button', { name: 'Use these pages' }).tap();
  return page.getByRole('dialog', { name: 'Add document' });
}

async function fillInvoice(dialog: ReturnType<Page['getByRole']>, vendor: string, number: string, total: string) {
  await dialog.getByRole('radio', { name: 'Invoice' }).check();
  await dialog.getByLabel('Vendor').fill(vendor);
  await dialog.getByLabel('Invoice number').fill(number);
  await dialog.getByLabel('Invoice date').fill('2026-12-18');
  await dialog.getByLabel('Total', { exact: true }).fill(total);
}

async function newVendor(page: Page) {
  await page.getByRole('dialog', { name: 'Which vendor?' }).getByRole('button', { name: 'Create new vendor' }).tap();
}

test('a scanned receipt is attached to a bill and its pages come first in the bundle', async ({ page }) => {
  const receiptFile = fixture('table-page-2.jpg');
  const dialog = await scanFiles(page, [receiptFile, receiptFile]);
  await expect(dialog.getByText(/^Scan, 2 pages \(/)).toBeVisible();
  await dialog.getByRole('radio', { name: 'Receipt' }).check();
  await dialog.getByLabel('Vendor').fill('Scanwell Supply');
  await dialog.getByLabel('Payment date').fill('2027-01-12');
  await dialog.getByLabel('Amount', { exact: true }).fill('64.00');
  await dialog.getByRole('button', { name: 'Save' }).tap();
  await expect(page.getByText('The receipt was saved. It is listed under Receipts waiting to be attached.')).toBeVisible();

  const waiting = page.getByRole('region', { name: 'Receipts waiting to be attached' });
  await expect(waiting).toContainText('Scanwell Supply');
  const row = waiting.getByRole('listitem').filter({ hasText: 'Scanwell Supply' });
  const receiptHref = await row.getByRole('link', { name: /Open original/ }).getAttribute('href');
  const receipt = await pagePictures(Buffer.from(await (await page.request.get(receiptHref!)).body()));
  expect(receipt).toHaveLength(2);

  await row.getByRole('button', { name: /Attach to bills/ }).tap();
  const toBills = page.getByRole('dialog', { name: 'Attach to bills' });
  await toBills.getByRole('checkbox', { name: /Invoice SCAN-1/ }).check();
  await toBills.getByRole('button', { name: 'Attach and file' }).tap();
  await page.getByRole('dialog', { name: 'No folder yet' }).getByRole('button', { name: 'Create the folder' }).tap();
  await expect(page.getByText('Filed in the Scanwell Supply folder for 2027.')).toBeVisible();

  await openFolder(page, 2027, 'Scanwell Supply');
  const bundle = page
    .getByRole('list', { name: 'Items in this folder' })
    .getByRole('listitem')
    .filter({ has: page.getByText('Paid', { exact: true }) });
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    bundle.first().getByRole('link', { name: 'Download bundle' }).tap(),
  ]);
  const merged = await pagePictures(await readFile((await download.path())!));
  expect(merged).toHaveLength(4);
  // The two receipt pages first, then the invoice's two pages, each picture unchanged.
  expect(merged.map((m) => m.jpeg.equals(receipt[0]!.jpeg) || m.jpeg.equals(receipt[1]!.jpeg))).toEqual([true, true, false, false]);
  expect(merged.slice(2).map((m) => firstInvoicePictures.some((j) => j.equals(m.jpeg)))).toEqual([true, true]);
});

test('a huge photo becomes a page of at most 3000 pixels and the scan saves', async ({ page }) => {
  const dialog = await scanFiles(page, [fixture('page-huge.jpg')]);
  await fillInvoice(dialog, 'Hugeview Supply', 'HUGE-1', '12.00');
  await dialog.getByRole('button', { name: 'Save' }).tap();
  await newVendor(page);
  await expect(page.getByText('HUGE-1', { exact: true })).toBeVisible();
  const href = await page.getByRole('link', { name: /Open original of .*HUGE-1/ }).getAttribute('href');
  const pictures = await pagePictures(Buffer.from(await (await page.request.get(href!)).body()));
  expect(pictures).toHaveLength(1);
  const { width, height } = await sharp(pictures[0]!.jpeg).metadata();
  expect(Math.max(width!, height!)).toBeLessThanOrEqual(3000);
});

test('a long scan is saved in two parts, and the audit trail names both', async ({ page }) => {
  test.setTimeout(180_000);
  const scan = await openScan(page);
  await scan.getByLabel('Add photos already taken').setInputFiles(Array.from({ length: 51 }, () => fixture('table-page-1.jpg')));
  await expect(scan.getByText('Page 51 of 51')).toBeVisible({ timeout: 150_000 });
  await expect(scan.getByText('This scan will be saved as Part 1 and Part 2.')).toBeVisible();
  await scan.getByRole('button', { name: 'Use these pages' }).tap();
  const dialog = page.getByRole('dialog', { name: 'Add document' });
  await expect(dialog.getByText(/^Scan in two parts: Part 1, 50 pages/)).toBeVisible();

  // An invoice cannot be sent in parts.
  await dialog.getByRole('radio', { name: 'Invoice' }).check();
  await expect(dialog.getByRole('alert')).toContainText('at most 50 pages');
  await expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();

  await dialog.getByRole('radio', { name: 'Other document' }).check();
  await dialog.getByLabel('What is it?').fill('Statement');
  await dialog.getByLabel('Which folder?').selectOption({ index: 1 });
  await dialog.getByRole('button', { name: 'Save' }).tap();
  await expect(page.getByText('Saved as Part 1 and Part 2.')).toBeVisible({ timeout: 60_000 });

  await page.context().clearCookies();
  await signIn(page, 'admin');
  await goTo(page, 'Audit');
  const summaries = page.locator('.audit__summary');
  await expect(summaries.filter({ hasText: 'Statement, part 1 of 2' }).filter({ hasText: '(scanned, 50 pages)' })).toHaveCount(1);
  await expect(summaries.filter({ hasText: 'Statement, part 2 of 2' }).filter({ hasText: '(scanned, 1 page)' })).toHaveCount(1);
});

test('going offline keeps the pages and details, and one document is saved once back online', async ({ page, context }) => {
  const dialog = await scanFiles(page, [fixture('table-page-1.jpg'), fixture('table-page-2.jpg')]);
  await fillInvoice(dialog, 'Offline Supply', 'OFF-1', '33.00');
  await context.setOffline(true);
  await dialog.getByRole('button', { name: 'Save' }).tap();
  await expect(dialog.getByRole('alert')).toContainText('Manila could not reach the server. Check your connection and try again.');
  await expect(dialog.getByText(/^Scan, 2 pages \(/)).toBeVisible();
  await expect(dialog.getByLabel('Invoice number')).toHaveValue('OFF-1');
  await context.setOffline(false);
  await dialog.getByRole('button', { name: 'Save' }).tap();
  await newVendor(page);
  await expect(page.getByText('OFF-1', { exact: true })).toHaveCount(1);
});

test('a lost reply is answered with "already saved" and nothing is added twice', async ({ page }) => {
  const dialog = await scanFiles(page, [fixture('table-page-2.jpg')]);
  // Scanwell Supply is a known vendor by now, so Save goes straight through to the end.
  await fillInvoice(dialog, 'Scanwell Supply', 'DROP-1', '45.00');
  let lost = true;
  await page.route(
    (url) => url.pathname === '/api/documents',
    async (route) => {
      if (!lost || route.request().method() !== 'POST') return route.continue();
      lost = false;
      await route.fetch(); // the server saves it ...
      await route.abort('connectionreset'); // ... and the reply never arrives
    },
  );
  await dialog.getByRole('button', { name: 'Save' }).tap();
  await expect(dialog.getByRole('alert')).toContainText('Manila could not reach the server');
  await dialog.getByRole('button', { name: 'Save' }).tap();
  await expect(page.getByText('This was already saved before the connection dropped. Nothing was added twice.')).toBeVisible();
  await expect(page.getByText('DROP-1', { exact: true })).toHaveCount(1);
});

test('a viewer on a phone has no Add document and no camera, and the Menu works', async ({ page }) => {
  await signIn(page, 'viewer');
  const menu = page.getByRole('button', { name: 'Menu' });
  await menu.tap();
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link', { name: 'Open Bills' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await menu.tap();
  await openFolder(page, 2027, 'Scanwell Supply');
  await expect(page.getByRole('button', { name: 'Add document' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Scan with camera' })).toHaveCount(0);
});

test('the Home Screen files are in place', async ({ page, request }) => {
  await page.goto('/login');
  await expect(page.locator('link[rel=manifest]')).toHaveAttribute('href', '/manifest.webmanifest');
  await expect(page.locator('link[rel=apple-touch-icon]')).toHaveAttribute('href', /\.png$/);
  await expect(page.locator('meta[name=apple-mobile-web-app-capable]')).toHaveAttribute('content', 'yes');
  await expect(page.locator('meta[name=apple-mobile-web-app-status-bar-style]')).toHaveAttribute('content', 'black-translucent');
  await expect(page.locator('meta[name=apple-mobile-web-app-title]')).toHaveAttribute('content', 'Manila');
  const manifest = (await (await request.get('/manifest.webmanifest')).json()) as { display: string; icons: { src: string }[] };
  expect(manifest.display).toBe('standalone');
  for (const icon of [...manifest.icons.map((i) => i.src), await page.locator('link[rel=apple-touch-icon]').getAttribute('href')]) {
    const res = await request.get(icon!);
    expect(res.ok(), icon!).toBe(true);
    expect(res.headers()['content-type']).toContain('image/png');
  }
});

test('the scanner is fetched only when Scan pages opens', async ({ page }) => {
  const loaded: string[] = [];
  page.on('request', (r) => {
    if (/\/assets\/(scanner|ScanPages)-/.test(r.url())) loaded.push(r.url());
  });
  await signIn(page, 'filer');
  await goTo(page, 'Open Bills');
  await page.getByRole('button', { name: 'Add document' }).tap();
  await expect(page.getByRole('dialog', { name: 'Add document' })).toBeVisible();
  expect(loaded).toEqual([]);
  await page.getByRole('dialog', { name: 'Add document' }).getByRole('button', { name: 'Scan with camera' }).tap();
  await expect(page.getByRole('dialog', { name: 'Scan pages' }).getByText('Getting the scanner ready…')).toBeHidden();
  expect(loaded.some((u) => /scanner-/.test(u))).toBe(true);
});
