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

  it('gives every control in the Inbox tray a name', async () => {
    useFakeApi({
      user: makeUser('admin'),
      openBills: 0,
      receiptsWaiting: [{ vendorName: 'Ironbark', docDate: '2027-01-02', totalCents: 25000 }],
      inbox: {
        emails: [
          {
            uid: 1,
            subject: 'Invoice 100',
            attachments: [{ part: '2', filename: 'inv-100.pdf', mime: 'application/pdf', size: 52_000 }],
            filedParts: [{ part: '2', split: null }],
            filedAttachments: ['2'],
            html: { srcdoc: '<p>x</p>', sandbox: 'allow-popups', csp: "default-src 'none'", remotePictures: 2, picturesShown: false },
          },
        ],
      },
    });
    const user = userEvent.setup();
    renderApp('/inbox');
    await user.click(await screen.findByRole('button', { name: /Invoice 100/ }));
    await screen.findByRole('button', { name: 'Show pictures' });
    await user.click(screen.getAllByRole('button', { name: 'Label: Invoice. Change it' })[0]!);
    const controls = ['button', 'link', 'checkbox', 'combobox', 'searchbox', 'textbox'].flatMap((role) => screen.queryAllByRole(role));
    expect(controls.length).toBeGreaterThan(10);
    for (const control of controls) expect(control).toHaveAccessibleName();
    expect(screen.getByTitle('The email as the sender laid it out')).toBeInTheDocument();
  });
});
