import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, test, type Page } from '@playwright/test';
import { PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { signIn } from './helpers.ts';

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
const corners = JSON.parse(readFileSync(fixture('corners.json'), 'utf8')) as Record<string, Record<'tl' | 'tr' | 'br' | 'bl', { x: number; y: number }>>;
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
/** The page's own width over height, from the true corners. */
const proportion = (name: string) => {
  const c = corners[name]!;
  return (dist(c.tl, c.tr) + dist(c.bl, c.br)) / (dist(c.tl, c.bl) + dist(c.tr, c.br));
};

async function openScan(page: Page) {
  await signIn(page, 'filer');
  await page.getByRole('link', { name: 'Open Bills' }).or(page.getByRole('button', { name: 'Menu' })).first().tap();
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
  await expect(scan.getByRole('alert')).toHaveText('This photo could not be opened here. Take it again with the camera, or add it with Choose a file instead.');
  await expect(scan.getByText('Page 1 of 1')).toBeVisible();
  await expect(scan.getByLabel('Add photos already taken')).toHaveAttribute('accept', 'image/*');
});
