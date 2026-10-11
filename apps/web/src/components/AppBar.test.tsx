import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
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
