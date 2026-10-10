import { existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

/** The preinstalled Chromium, when this machine has one; otherwise Playwright's own browser. */
const CANDIDATES = ['/opt/pw-browsers/chromium', '/opt/pw-browsers/chromium-1194/chrome-linux/chrome'];
const executablePath = CANDIDATES.find((p) => existsSync(p));

const PORT = 4317;

export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.spec.ts',
  // One worker, and the tests in a file run in order: they share one server and one database (see e2e/core.spec.ts).
  workers: 1,
  fullyParallel: false,
  retries: 0,
  // In CI an HTML report is written too, so it can be kept as a download when a journey fails.
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    headless: true,
    launchOptions: executablePath ? { executablePath, args: ['--no-sandbox'] } : {},
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'pnpm --filter @manila/server exec tsx ../../e2e/server.ts',
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
});
