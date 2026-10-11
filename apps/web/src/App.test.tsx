import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from './test/render.tsx';
import { makeUser, useFakeApi } from './test/server.ts';

afterEach(() => vi.restoreAllMocks());

describe('moving to another screen', () => {
  it('focuses the main area without scrolling to it, and starts the new screen at the top', async () => {
    useFakeApi({ user: makeUser('admin') });
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const user = userEvent.setup();
    renderApp('/');
    await screen.findByRole('heading', { name: 'Your filing cabinet' });
    const main = document.getElementById('main')!;
    const focus = vi.spyOn(main, 'focus');
    // The first screen is not a "move": nothing has been focused or scrolled yet.
    expect(focus).not.toHaveBeenCalled();
    expect(scrollTo).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Menu' }));
    await user.click(screen.getByRole('link', { name: 'Trash' }));
    await screen.findByRole('heading', { level: 1, name: 'Trash' });
    // A plain focus() would scroll the page and clip the top of the demo banner.
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
  });
});
