import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setStandalone } from '../standalone.ts';
import { fileHref, ROUTER_FUTURE, setFileHref } from '../config.ts';
import { DEMO_BANNER, DemoApp, installDemoApi } from './DemoApp.tsx';
import { DEMO_PASSWORD, demoOptions } from './sample-data.ts';

// Real companies the owner's business deals with, plus other well known names in the trade. None may appear in the demo.
const REAL_VENDORS = [
  'permobil', 'invacare', 'medline', 'sunrise medical', 'quickie', 'drive medical', 'mckesson', 'cardinal health',
  'owens', 'graham-field', 'pride mobility', 'ottobock', 'hoveround', 'stryker', 'hill-rom', 'medical depot',
  'compass health', 'ki mobility', 'tilite', 'motion composites', 'golden technologies', 'handicare', 'hoyer',
  'trash test',
];

let restore: (() => void) | null = null;
afterEach(() => {
  setStandalone(null);
  cleanup(); // before the real fetch comes back, so no screen asks the mock server after its test
  restore?.();
  restore = null;
  setFileHref((p) => p);
});

function openDemo(route = '/login') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 } } });
  return render(
    createElement(QueryClientProvider, { client }, createElement(MemoryRouter, { initialEntries: [route], future: ROUTER_FUTURE }, createElement(DemoApp))),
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
