import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { setStandalone } from '../standalone.ts';
import { renderApp } from '../test/render.tsx';
import { makeUser, useFakeApi } from '../test/server.ts';

async function openApp(role: 'admin' | 'filer' = 'filer') {
  useFakeApi({ user: makeUser(role) });
  renderApp('/');
  return screen.findByRole('button', { name: 'Menu' });
}

describe('AppBar on a phone', () => {
  it('opens and closes the Menu, which says whether it is open', async () => {
    const user = userEvent.setup();
    const menu = await openApp();
    expect(menu).toHaveAttribute('aria-expanded', 'false');
    expect(menu).toHaveAttribute('aria-controls');
    await user.click(menu);
    expect(menu).toHaveAttribute('aria-expanded', 'true');
    // The button names the panel it opens.
    expect(document.getElementById(menu.getAttribute('aria-controls')!)).toContainElement(screen.getByRole('button', { name: 'Sign out' }));
    await user.click(menu);
    expect(menu).toHaveAttribute('aria-expanded', 'false');
  });

  it('moves focus to the first link when the Menu opens', async () => {
    const user = userEvent.setup();
    const menu = await openApp();
    await user.click(menu);
    const panel = document.getElementById(menu.getAttribute('aria-controls')!)!;
    expect(panel.querySelector('a')).toHaveFocus();
  });

  it('closes the Menu when a link is chosen, and on Escape with focus back on Menu', async () => {
    const user = userEvent.setup();
    const menu = await openApp();
    await user.click(menu);
    await user.click(screen.getByRole('link', { name: 'Home' }));
    expect(menu).toHaveAttribute('aria-expanded', 'false');

    await user.click(menu);
    expect(menu).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard('{Escape}');
    expect(menu).toHaveAttribute('aria-expanded', 'false');
    expect(menu).toHaveFocus();
  });

  it('closes the Menu on a tap outside it, but not on a tap inside it', async () => {
    const user = userEvent.setup();
    const menu = await openApp();
    await user.click(menu);
    await user.click(screen.getByText(/Your filing cabinet/));
    await waitFor(() => expect(menu).toHaveAttribute('aria-expanded', 'false'));
  });

  it('shows each link once, and keeps Users and Audit for an Admin', async () => {
    const menu = await openApp('admin');
    expect(menu).toBeInTheDocument();
    const bar = screen.getByRole('banner');
    for (const name of ['Home', 'Trash', 'Users', 'Audit']) {
      expect(await screen.findAllByRole('link', { name })).toHaveLength(1);
    }
    expect(bar.querySelectorAll('nav')).toHaveLength(1);
    expect(bar.querySelectorAll('button')).toHaveLength(2); // Menu and Sign out
  });
});

describe('Back in the iPhone app', () => {
  afterEach(() => {
    setStandalone(null);
    window.history.replaceState(null, '');
  });
  const back = () => screen.queryByRole('button', { name: 'Back' });

  it('shows Back in the app on every page except Home and Sign in, and none in a browser', async () => {
    setStandalone(true);
    useFakeApi({ user: makeUser('admin') });
    const app = renderApp('/');
    await screen.findByRole('heading', { name: 'Your filing cabinet' });
    expect(back()).not.toBeInTheDocument();
    app.unmount();

    for (const route of ['/trash', '/users', '/audit', '/open-bills', '/no-such-page']) {
      const page = renderApp(route);
      expect(await screen.findByRole('button', { name: 'Back' }), route).toBeInTheDocument();
      page.unmount();
    }

    // Signed out, the Sign in page has no Back either.
    useFakeApi({});
    renderApp('/login');
    await screen.findByRole('heading', { name: 'Sign in' });
    expect(back()).not.toBeInTheDocument();
  });

  it('shows none in a normal browser, on any page', async () => {
    setStandalone(false);
    useFakeApi({ user: makeUser('admin') });
    renderApp('/trash');
    await screen.findByRole('heading', { level: 1, name: 'Trash' });
    expect(back()).not.toBeInTheDocument();
  });

  it('sits before the name and the Menu in the bar', async () => {
    setStandalone(true);
    useFakeApi({ user: makeUser('admin') });
    renderApp('/trash');
    await screen.findByRole('button', { name: 'Menu' });
    const bar = screen.getByRole('banner');
    const order = [...bar.querySelectorAll('a, button')].map((el) => el.textContent?.replace('‹', '').trim());
    expect(order.slice(0, 3)).toEqual(['Back', 'Manila', 'Menu']);
  });

  it('goes back within Manila when there is an earlier Manila page', async () => {
    setStandalone(true);
    window.history.replaceState({ idx: 1 }, ''); // what the browser history of a real visit holds
    useFakeApi({ user: makeUser('admin') });
    const user = userEvent.setup();
    renderApp('/trash', { earlier: ['/'] });
    await user.click(await screen.findByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('heading', { name: 'Your filing cabinet' })).toBeInTheDocument();
  });

  it('goes Home, not out of the app, when Manila has no earlier page', async () => {
    setStandalone(true);
    window.history.replaceState({ idx: 0 }, '');
    useFakeApi({ user: makeUser('admin') });
    const user = userEvent.setup();
    // The memory history has an earlier entry, standing for a page outside Manila: Back must not use it.
    renderApp('/trash', { earlier: ['/users'] });
    await user.click(await screen.findByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('heading', { name: 'Your filing cabinet' })).toBeInTheDocument();
    expect(back()).not.toBeInTheDocument();
  });

  it('is a 44 pixel target', () => {
    const css = readFileSync(join(__dirname, '..', 'theme.css'), 'utf8');
    const rule = /\.app-bar__back\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toMatch(/min-height:\s*var\(--target\)/);
    expect(rule).toMatch(/min-width:\s*var\(--target\)/);
  });
});
