import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp } from './test/render.tsx';
import { makeUser, useFakeApi } from './test/server.ts';

describe('keyboard and screen reader basics', () => {
  it('starts with a skip link that moves focus to the main area', async () => {
    useFakeApi({ user: makeUser('admin'), years: [], openBills: 0 });
    const user = userEvent.setup();
    renderApp('/');
    await screen.findByRole('heading', { name: 'Your filing cabinet' });
    await user.tab();
    const skip = screen.getByRole('link', { name: 'Skip to main content' });
    expect(skip).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('main')).toHaveFocus();
  });

  it('moves focus to the main area when the screen changes', async () => {
    useFakeApi({ user: makeUser('admin'), years: [], openBills: 0 });
    const user = userEvent.setup();
    renderApp('/');
    await user.click(await screen.findByRole('link', { name: 'Users' }));
    expect(await screen.findByRole('heading', { name: 'Users' })).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveFocus();
  });

  it('names each page in the tab title', async () => {
    useFakeApi({ user: null });
    renderApp('/login');
    await waitFor(() => expect(document.title).toBe('Sign in - Manila'));
  });

  it('names Home and the other screens', async () => {
    useFakeApi({ user: makeUser('admin'), years: [], openBills: 0 });
    const user = userEvent.setup();
    renderApp('/');
    await waitFor(() => expect(document.title).toBe('Home - Manila'));
    await user.click(await screen.findByRole('link', { name: 'Trash' }));
    await waitFor(() => expect(document.title).toBe('Trash - Manila'));
  });
});
