import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setStandalone } from '../standalone.ts';
import { fileHref, ROUTER_FUTURE, scanDemo, setFileHref, setScanDemo } from '../config.ts';
import { ScanPages } from '../components/ScanPages.tsx';
import type { ScanPage } from '../scan/makePdf.ts';
import { SAMPLE_PAGE_LINES } from './samplePage.ts';
import { DEMO_BANNER, DemoApp, installDemoApi } from './DemoApp.tsx';
import { DEMO_PASSWORD, demoOptions, demoReading } from './sample-data.ts';

// Names of real companies in the trade. None may appear in the demo.
const REAL_VENDORS = [
  'sunrise medical',
  'quickie',
  'drive medical',
  'mckesson',
  'cardinal health',
  'owens',
  'graham-field',
  'pride mobility',
  'ottobock',
  'hoveround',
  'stryker',
  'hill-rom',
  'medical depot',
  'compass health',
  'ki mobility',
  'tilite',
  'motion composites',
  'golden technologies',
  'handicare',
  'hoyer',
  'trash test',
];

let restore: (() => void) | null = null;
afterEach(() => {
  setStandalone(null);
  cleanup(); // before the real fetch comes back, so no screen asks the mock server after its test
  restore?.();
  restore = null;
  setFileHref((p) => p);
  setScanDemo({ offered: false, samplePage: null });
});

function openDemo(route = '/login') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 } } });
  return render(
    createElement(
      QueryClientProvider,
      { client },
      createElement(MemoryRouter, { initialEntries: [route], future: ROUTER_FUTURE }, createElement(DemoApp)),
    ),
  );
}

async function signIn(username: string) {
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText('Username'), username);
  await user.type(screen.getByLabelText('Password'), DEMO_PASSWORD);
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
}

describe('demo sample data', () => {
  it('names no real vendor, and uses plain letters only', () => {
    const text = JSON.stringify(demoOptions()).toLowerCase();
    for (const name of REAL_VENDORS) expect(text, name).not.toContain(name);
    expect(text).toMatch(/^[\x20-\x7e]*$/);
  });

  it('has a closed 2026, an archived folder, a Permanent document, a bundle, receipts waiting and a Trash', () => {
    const o = demoOptions();
    expect(o.years).toContainEqual(expect.objectContaining({ year: 2026, status: 'closed' }));
    expect(o.folders!.some((f) => f.year === 2027 && f.archived)).toBe(true);
    const items = o.folders!.flatMap((f) => f.items ?? []);
    expect(items.some((i) => i.kind === 'bundle')).toBe(true);
    expect(items.some((i) => i.kind === 'document' && i.document.permanent)).toBe(true);
    expect(items.some((i) => i.kind === 'document' && i.document.noPayment && i.document.noPaymentReason)).toBe(true);
    expect(o.receiptsWaiting!.length).toBeGreaterThan(0);
    expect(o.admin!.trash!.items.length).toBeGreaterThan(0);
    expect(o.admin!.audit!.entries.length).toBeGreaterThan(0);
  });
});

describe('the demo', () => {
  it('starts on the sign-in page with the banner, the password and no outside call', async () => {
    const outside = vi.fn(globalThis.fetch);
    globalThis.fetch = outside;
    restore = installDemoApi();
    openDemo();
    expect(await screen.findByText(DEMO_BANNER)).toBeInTheDocument();
    expect(screen.getByText(DEMO_PASSWORD)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('Username')).toBeInTheDocument());
    expect(outside).not.toHaveBeenCalled();
  });

  it('signs in with the demo Filer and shows Open Bills, the banner staying on every page', async () => {
    restore = installDemoApi();
    openDemo();
    await signIn('filer');
    expect(await screen.findByText('Demo Filer')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Bills' })).toBeInTheDocument();
    expect(screen.getByText(DEMO_BANNER)).toBeInTheDocument();
  });

  it('shows no Open Bills to the demo Viewer', async () => {
    restore = installDemoApi();
    openDemo();
    await signIn('viewer');
    expect(await screen.findByText('Demo Viewer')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open Bills' })).not.toBeInTheDocument();
  });

  it('turns every file address into the page that says files cannot be opened', async () => {
    restore = installDemoApi();
    expect(fileHref('/api/documents/abc/file')).toBe('#/file-unavailable');
    openDemo('/file-unavailable');
    expect(await screen.findByText(DEMO_BANNER)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Files cannot be opened in the demo' })).toBeInTheDocument();
    expect(screen.getByText(/You can close this tab/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
  });

  it('in the iPhone app a file link stays in the window, and that page has its own Back to the demo', async () => {
    setStandalone(true);
    restore = installDemoApi();
    const user = userEvent.setup();
    openDemo('/login');
    await signIn('filer');
    // Home has no Back; the file page has no top bar, so it carries its own.
    expect(await screen.findByText('Demo Filer')).toBeInTheDocument();
    cleanup();
    openDemo('/file-unavailable');
    expect(screen.queryByText(/You can close this tab/)).not.toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Back' }));
    // Nothing earlier in this test window, so Back goes Home (the demo stays signed in).
    expect(await screen.findByRole('heading', { name: 'Your filing cabinet' })).toBeInTheDocument();
  });
});

const stubPage = (id: string): ScanPage => ({
  id,
  source: new File(['x'], 's.jpg'),
  jpeg: new Uint8Array([1, 2, 3]),
  width: 10,
  height: 14,
  turn: 0,
  thumbnail: 'data:image/jpeg;base64,AAAA',
  corners: null,
  use: 'whole',
  hint: 'not-found',
});

describe('the scan demo', () => {
  it('offers Scan with camera and the sample page buttons in the demo, and nothing extra outside it', async () => {
    expect(scanDemo()).toEqual({ offered: false, samplePage: null });
    restore = installDemoApi();
    expect(scanDemo().offered).toBe(true);
    expect(scanDemo().samplePage).toBeTypeOf('function');
    const preparePhoto = vi.fn(async () => stubPage('p1'));
    const sample = new File(['x'], 'sample-page.jpg', { type: 'image/jpeg' });
    setScanDemo({ offered: true, samplePage: async () => sample });
    render(createElement(ScanPages, { pages: [], loadScanner: async () => ({ preparePhoto }), onBack: vi.fn(), onUse: vi.fn() }));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Use a sample page (demo)' }));
    expect(await screen.findByRole('heading', { name: 'Check page 1' })).toBeInTheDocument();
    expect(preparePhoto).toHaveBeenCalledWith(sample, undefined);
    cleanup();
    restore();
    restore = null;
    render(createElement(ScanPages, { pages: [], loadScanner: async () => ({ preparePhoto }), onBack: vi.fn(), onUse: vi.fn() }));
    await screen.findByText('Take a photo');
    expect(screen.queryByRole('button', { name: /sample page/ })).not.toBeInTheDocument();
  });

  it('adds ten sample pages at once', async () => {
    let n = 0;
    const preparePhoto = vi.fn(async () => stubPage(`p${++n}`));
    setScanDemo({ offered: true, samplePage: async () => new File(['x'], 'sample-page.jpg') });
    render(createElement(ScanPages, { pages: [], loadScanner: async () => ({ preparePhoto }), onBack: vi.fn(), onUse: vi.fn() }));
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Use 10 sample pages (demo)' }));
    await waitFor(() => expect(preparePhoto).toHaveBeenCalledTimes(10));
  });

  it('shows the sample page hint on the sign-in page', async () => {
    restore = installDemoApi();
    openDemo();
    expect(await screen.findByText('On a computer, try Add document, then Scan with camera and Use a sample page.')).toBeInTheDocument();
  });

  it('the sample page names no real vendor and uses plain letters only', () => {
    const text = SAMPLE_PAGE_LINES.join(' ').toLowerCase();
    for (const name of REAL_VENDORS) expect(text, name).not.toContain(name);
    expect(text).toMatch(/^[\x20-\x7e]*$/);
  });

  it('builds to one index.html under 2 MB with nothing beside it', async () => {
    const out = mkdtempSync(join(tmpdir(), 'manila-demo-'));
    try {
      // A separate process: the build tool cannot start inside the test's simulated browser.
      const run = spawnSync('pnpm', ['exec', 'vite', 'build', '--mode', 'demo', '--outDir', out, '--emptyOutDir', '--logLevel', 'error'], {
        encoding: 'utf8',
      });
      expect(run.stderr + run.stdout).not.toMatch(/error/i);
      expect(run.status).toBe(0);
      expect(readdirSync(out)).toEqual(['index.html']);
      expect(statSync(join(out, 'index.html')).size).toBeLessThan(2 * 1024 * 1024);
      expect(readFileSync(join(out, 'index.html'), 'utf8')).toContain('Use a sample page (demo)');
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 120_000);
});

describe("the demo's stand-in reader", () => {
  // jsdom cannot read a File back out of a request body, so the request carries the source as plain text (as a scan's does).
  async function ask(source: string) {
    restore = installDemoApi();
    const form = new FormData();
    form.append('file', 'x');
    form.append('meta', JSON.stringify({ source }));
    return (await fetch('/api/reader/read', { method: 'POST', body: form })).json();
  }

  it('reads its sample page, as a picture, with the details of the page', async () => {
    expect(await ask('scan')).toMatchObject({
      status: 'read',
      type: 'invoice',
      fromPicture: true,
      parts: null,
      fields: { vendorName: 'Cedar Ridge Supply', number: 'CR-2044', date: '2027-01-11', poNumber: '30215-PM', totalCents: 31840 },
    });
  });

  it('reads any other file as one invoice, and offers two documents for a file named "two"', async () => {
    expect(await ask('upload')).toMatchObject({ status: 'read', fromPicture: false, parts: null });
    expect(demoReading('two-invoices.pdf', 'upload')).toMatchObject({
      parts: [
        { first: 1, last: 1 },
        { first: 2, last: 2 },
      ],
    });
  });

  it('invents no real vendor', () => {
    for (const reading of [demoReading('a.pdf', 'scan'), demoReading('two.pdf', 'upload')]) {
      const text = JSON.stringify(reading).toLowerCase();
      for (const real of REAL_VENDORS) expect(text, real).not.toContain(real);
    }
  });
});
