import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp } from '../test/render.tsx';
import { makeUser, useFakeApi, type TestYear } from '../test/server.ts';

const year = (y: number, folderCount = 0, status: TestYear['status'] = 'open'): TestYear => ({ year: y, status, folderCount });
const cabinet = () => screen.findByRole('region', { name: 'Filing cabinet' });

describe('Home page', () => {
  it('shows one drawer for a single year and no older-years button', async () => {
    useFakeApi({ user: makeUser('filer'), years: [year(2027, 1)], openBills: 0 });
    renderApp('/');
    const drawers = within(await cabinet());
    const link = await drawers.findByRole('link', { name: /2027/ });
    expect(link).toHaveAttribute('href', '/years/2027');
    expect(link).toHaveTextContent('1 folder');
    expect(drawers.getAllByRole('link')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /older years/i })).not.toBeInTheDocument();
  });

  it('shows two drawers and "View older years (2)" for four years, and reveals them on click', async () => {
    useFakeApi({ user: makeUser('filer'), years: [year(2027, 5), year(2026, 12), year(2025, 3), year(2024, 0)], openBills: 2 });
    const user = userEvent.setup();
    renderApp('/');
    const drawers = within(await cabinet());
    await drawers.findByRole('link', { name: /2027/ });

    // Newest first, two full drawers.
    expect(drawers.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/years/2027', '/years/2026']);
    expect(drawers.queryByRole('link', { name: /2025/ })).not.toBeInTheDocument();

    const toggle = drawers.getByRole('button', { name: 'View older years (2)' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);
    expect(drawers.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([
      '/years/2027',
      '/years/2026',
      '/years/2025',
      '/years/2024',
    ]);
    expect(drawers.getByRole('link', { name: /2024/ })).toHaveTextContent('0 folders');
    const hide = drawers.getByRole('button', { name: 'Hide older years' });
    expect(hide).toHaveAttribute('aria-expanded', 'true');

    await user.click(hide);
    expect(drawers.queryByRole('link', { name: /2025/ })).not.toBeInTheDocument();
    expect(drawers.getByRole('button', { name: 'View older years (2)' })).toBeInTheDocument();
  });

  it('puts a plain "Closed" tag on a closed year', async () => {
    useFakeApi({ user: makeUser('admin'), years: [year(2027, 1), year(2026, 4, 'closed')], openBills: 0 });
    renderApp('/');
    const drawers = within(await cabinet());
    expect(await drawers.findByRole('link', { name: /2026/ })).toHaveTextContent('Closed');
    expect(drawers.getByRole('link', { name: /2027/ })).not.toHaveTextContent('Closed');
  });

  it('shows the open count in the Open Bills folder for a filer', async () => {
    useFakeApi({ user: makeUser('filer'), years: [year(2027, 1)], openBills: 7 });
    renderApp('/');
    const folder = await screen.findByRole('link', { name: /Open Bills.*7/ });
    expect(folder).toHaveAttribute('href', '/open-bills');
  });

  it('puts the Open Bills folder before (on the left of, or above on a phone) the filing cabinet', async () => {
    useFakeApi({ user: makeUser('filer'), years: [year(2027, 1)], openBills: 3 });
    renderApp('/');
    const folder = await screen.findByRole('link', { name: /Open Bills.*3/ });
    const drawers = await cabinet();
    expect(folder.compareDocumentPosition(drawers) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const css = readFileSync(join(process.cwd(), 'src/theme.css'), 'utf8');
    expect(css).not.toMatch(/\.open-bills-folder\s*\{[^}]*order:/);
    expect(css).toMatch(/\(min-width: 760px\)\s*\{\s*\.home\s*\{[^}]*flex-direction:\s*row/);
  });

  it('hides the Open Bills folder from a viewer without showing an error', async () => {
    useFakeApi({ user: makeUser('viewer'), years: [year(2027, 1)], openBills: 'forbidden' });
    renderApp('/');
    await within(await cabinet()).findByRole('link', { name: /2027/ });
    await waitFor(() => expect(screen.queryByText(/counting open bills/i)).not.toBeInTheDocument());
    expect(within(screen.getByRole('main')).queryByRole('link', { name: /Open Bills/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows a plain message when there are no drawers yet', async () => {
    useFakeApi({ user: makeUser('admin'), years: [], openBills: 0 });
    renderApp('/');
    expect(await screen.findByText('No drawers yet. The first drawer appears when you file something.')).toBeInTheDocument();
  });

  it('shows what the cabinet is doing while it loads, and the server message if it fails', async () => {
    useFakeApi({ user: makeUser('admin'), years: 'error', openBills: 0 });
    renderApp('/');
    expect(await screen.findByText('Loading the cabinet…')).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong on the server.');
  });

  it('shows the version in the footer', async () => {
    useFakeApi({ user: makeUser('admin'), years: [], version: 'Beta 0.2.0' });
    renderApp('/');
    expect(await within(await screen.findByRole('contentinfo')).findByText('Beta 0.2.0')).toBeInTheDocument();
  });

  it('shows nothing in the footer, and does not crash, when the version check fails', async () => {
    useFakeApi({ user: makeUser('admin'), years: [], version: 'fail' });
    renderApp('/');
    const footer = await screen.findByRole('contentinfo');
    await screen.findByRole('heading', { name: 'Your filing cabinet' });
    expect(footer).toBeEmptyDOMElement();
  });

  it('sends a person whose session ended back to sign in', async () => {
    useFakeApi({ user: makeUser('admin'), years: 'unauthenticated' });
    renderApp('/');
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('keeps the Open Bills folder in view while scrolling', () => {
    const css = readFileSync(join(process.cwd(), 'src/theme.css'), 'utf8');
    expect(css).toMatch(/\.open-bills-folder\s*\{[^}]*position:\s*sticky/);
  });
});
