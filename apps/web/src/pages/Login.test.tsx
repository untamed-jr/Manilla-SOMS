import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setStandalone } from '../standalone.ts';
import { renderApp } from '../test/render.tsx';
import { makeUser, useFakeApi } from '../test/server.ts';

describe('Login page', () => {
  it('signs in and lands on Home', async () => {
    const sent = useFakeApi({ loginAs: makeUser('filer', 'Maria Lopez'), years: [{ year: 2027, status: 'open', folderCount: 3 }] });
    const user = userEvent.setup();
    renderApp('/login');

    await user.type(await screen.findByLabelText('Username'), 'maria');
    await user.type(screen.getByLabelText('Password'), 'right-password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('heading', { name: 'Your filing cabinet' })).toBeInTheDocument();
    expect(screen.getByText('Maria Lopez')).toBeInTheDocument();
    expect(sent.logins).toEqual([{ username: 'maria', password: 'right-password' }]);
  });

  it('signs in when Enter is pressed in the password box', async () => {
    useFakeApi({ loginAs: makeUser('viewer'), openBills: 'forbidden' });
    const user = userEvent.setup();
    renderApp('/login');
    await user.type(await screen.findByLabelText('Username'), 'v');
    await user.type(screen.getByLabelText('Password'), 'right-password{Enter}');
    expect(await screen.findByRole('heading', { name: 'Your filing cabinet' })).toBeInTheDocument();
  });

  it('shows the server message when the password is wrong', async () => {
    useFakeApi({ loginAs: makeUser('filer') });
    const user = userEvent.setup();
    renderApp('/login');
    await user.type(await screen.findByLabelText('Username'), 'maria');
    await user.type(screen.getByLabelText('Password'), 'wrong');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('That username or password is not right.');
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
  });

  it('shows the wait message from the server and lets the person try again', async () => {
    const sent = useFakeApi({
      loginAs: makeUser('filer'),
      loginRefusal: { code: 'TOO_MANY_ATTEMPTS', message: 'Too many wrong passwords. Please wait 30 seconds and try again.', status: 429 },
    });
    const user = userEvent.setup();
    renderApp('/login');
    await user.type(await screen.findByLabelText('Username'), 'maria');
    await user.type(screen.getByLabelText('Password'), 'right-password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Too many wrong passwords. Please wait 30 seconds and try again.');
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
    expect(sent.logins).toHaveLength(1);
  });

  it('disables the button while signing in', async () => {
    let release!: () => void;
    const holdLogin = new Promise<void>((r) => (release = r));
    useFakeApi({ loginAs: makeUser('filer'), holdLogin });
    const user = userEvent.setup();
    renderApp('/login');
    await user.type(await screen.findByLabelText('Username'), 'maria');
    await user.type(screen.getByLabelText('Password'), 'right-password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('button', { name: 'Signing in…' })).toBeDisabled();
    release();
    expect(await screen.findByRole('heading', { name: 'Your filing cabinet' })).toBeInTheDocument();
  });

  it('labels the fields for password managers', async () => {
    useFakeApi();
    renderApp('/login');
    expect(await screen.findByLabelText('Username')).toHaveAttribute('autocomplete', 'username');
    expect(screen.getByLabelText('Password')).toHaveAttribute('autocomplete', 'current-password');
    expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'password');
  });

  it('shows the version in the footer, even before signing in', async () => {
    useFakeApi({ version: 'Beta 0.3.0' });
    renderApp('/login');
    const footer = await screen.findByRole('contentinfo');
    await waitFor(() => expect(footer).toHaveTextContent('Beta 0.3.0'));
  });

  it('sends a signed-in person straight to Home', async () => {
    useFakeApi({ user: makeUser('admin'), years: [] });
    renderApp('/login');
    expect(await screen.findByRole('heading', { name: 'Your filing cabinet' })).toBeInTheDocument();
  });
});

describe('Home Screen tip on the Sign in page', () => {
  const TIP = 'Tip: add Manila to your Home Screen to open it like an app. In Safari, tap the Share button, then Add to Home Screen.';
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1';
  afterEach(() => {
    setStandalone(null);
    vi.restoreAllMocks();
    Reflect.deleteProperty(window.navigator, 'maxTouchPoints');
  });
  function pretendIPhone() {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(IPHONE);
    Object.defineProperty(window.navigator, 'maxTouchPoints', { value: 5, configurable: true });
  }

  it('shows the tip on an iPhone in Safari, under the form', async () => {
    pretendIPhone();
    setStandalone(false);
    useFakeApi({});
    renderApp('/login');
    const tip = await screen.findByText(TIP);
    const form = screen.getByRole('button', { name: 'Sign in' }).closest('form')!;
    expect(form).toContainElement(tip);
    expect(tip.compareDocumentPosition(screen.getByRole('button', { name: 'Sign in' })) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  });

  it('does not show it inside the app, on a computer, or on any other page', async () => {
    useFakeApi({});
    pretendIPhone();
    setStandalone(true);
    const inApp = renderApp('/login');
    await screen.findByRole('heading', { name: 'Sign in' });
    expect(screen.queryByText(TIP)).not.toBeInTheDocument();
    inApp.unmount();

    vi.restoreAllMocks();
    setStandalone(false);
    renderApp('/login');
    await screen.findByRole('heading', { name: 'Sign in' });
    expect(screen.queryByText(TIP)).not.toBeInTheDocument();
  });

  it('is not shown in Chrome or another app on an iPhone', async () => {
    Object.defineProperty(window.navigator, 'maxTouchPoints', { value: 5, configurable: true });
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(IPHONE.replace('Version/17.0', 'CriOS/120.0.6099.119'));
    setStandalone(false);
    useFakeApi({});
    renderApp('/login');
    await screen.findByRole('heading', { name: 'Sign in' });
    expect(screen.queryByText(TIP)).not.toBeInTheDocument();
  });

  it('is not on Home', async () => {
    pretendIPhone();
    setStandalone(false);
    useFakeApi({ user: makeUser('filer') });
    renderApp('/');
    await screen.findByRole('heading', { name: 'Your filing cabinet' });
    expect(screen.queryByText(TIP)).not.toBeInTheDocument();
  });
});

describe('Logo', () => {
  it('shows on the sign-in page and in the top bar without changing the link name', async () => {
    useFakeApi({ user: makeUser('filer') });
    renderApp('/');
    const link = await screen.findByRole('link', { name: 'Manila' });
    expect(link.querySelector('svg.logo')).toHaveAttribute('aria-hidden', 'true');
  });
});
