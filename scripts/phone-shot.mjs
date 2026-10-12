// Takes one phone-sized screenshot of the Manila demo after a list of steps. Used by the Claude phone pane
// (tools/claude-phone-mod). Usage: node scripts/phone-shot.mjs <out.jpg> [step ...]
// Steps, in order: open-bills, add-document, scan, sample-page. The demo is signed in as "filer" first.
import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, devices, webkit } from '@playwright/test';

const [out, ...steps] = process.argv.slice(2);
const demo = resolve('apps/web/dist-demo/index.html');
if (!out || !existsSync(demo)) {
  console.error(out ? 'The demo is not built. Run: pnpm --filter @manila/web build:demo' : 'Usage: node scripts/phone-shot.mjs <out.jpg> [step ...]');
  process.exit(2);
}
const engine = process.env.PHONE_ENGINE === 'webkit' ? webkit : chromium;
const browser = await engine.launch(process.env.PHONE_BROWSER_PATH ? { executablePath: process.env.PHONE_BROWSER_PATH } : {});
try {
  const context = await browser.newContext({ ...devices['iPhone 14'], viewport: { width: 390, height: 800 } });
  const page = await context.newPage();
  await page.goto(pathToFileURL(demo).href);
  await page.getByLabel(/username/i).fill('filer');
  await page.getByLabel(/password/i).fill('demo-password');
  await page.getByRole('button', { name: /sign in/i }).click();
  await page.getByRole('heading', { name: 'Your filing cabinet' }).waitFor();
  for (const step of steps) {
    if (step === 'open-bills') await page.evaluate(() => { location.hash = '#/open-bills'; });
    else if (step === 'add-document') await page.getByRole('button', { name: 'Add document' }).first().click();
    else if (step === 'scan') await page.getByRole('button', { name: /scan with camera/i }).click();
    else if (step === 'sample-page') await page.getByRole('button', { name: /use a sample page/i }).click();
    else throw new Error(`Unknown step: ${step}`);
    await page.waitForTimeout(step === 'sample-page' ? 2500 : 700);
  }
  // The Claude pane draws the picture inside a drawing limited to 131072 characters, so the file must stay under 90 KB.
  let shot = Buffer.alloc(0);
  for (const quality of [40, 30, 22, 15, 10]) {
    shot = await page.screenshot({ type: 'jpeg', quality });
    if (shot.length <= 90_000) break;
  }
  writeFileSync(out, shot);
} finally {
  await browser.close();
}
