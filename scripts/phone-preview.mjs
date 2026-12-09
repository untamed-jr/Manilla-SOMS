// Opens the Manila demo in a phone-sized window that uses Safari's own engine (WebKit), with touch and an iPhone's
// screen. The closest thing to an iPhone that runs on a Windows PC. It is not a real iPhone: full-screen from the Home
// Screen, the status bar and the real camera still need a real phone (see docs/checklists/plan-2-owner-checklist.md).
// Run it with: pnpm phone    (first time only: pnpm phone:setup)
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, devices, webkit } from '@playwright/test';

const demo = resolve('apps/web/dist-demo/index.html');
const target = process.env.PHONE_URL ?? (existsSync(demo) ? pathToFileURL(demo).href : null);
if (!target) {
  console.error('The demo is not built yet. Run: pnpm phone');
  process.exit(1);
}

// PHONE_ENGINE=chromium and PHONE_HEADLESS=1 exist only so the project's own checks can run this script without WebKit.
const engine = process.env.PHONE_ENGINE === 'chromium' ? chromium : webkit;
const device = devices[process.env.PHONE_DEVICE ?? 'iPhone 14'];
if (!device) {
  console.error(`Unknown phone: ${process.env.PHONE_DEVICE}`);
  process.exit(1);
}

let browser;
try {
  browser = await engine.launch({
    headless: process.env.PHONE_HEADLESS === '1',
    ...(process.env.PHONE_BROWSER_PATH ? { executablePath: process.env.PHONE_BROWSER_PATH } : {}),
  });
} catch (e) {
  console.error('The phone window could not start. If this is the first time, run: pnpm phone:setup\n');
  console.error(String(e.message).split('\n')[0]);
  process.exit(1);
}
const context = await browser.newContext({ ...device });
const page = await context.newPage();
await page.goto(target);
console.log(
  `Phone window open (${process.env.PHONE_DEVICE ?? 'iPhone 14'}). Sign in as filer, password demo-password. Close the window to stop.`,
);
if (process.env.PHONE_HEADLESS === '1') {
  console.log(`Title: ${await page.title()}`);
  await browser.close();
} else {
  await new Promise((done) => browser.on('disconnected', done));
}
