import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  deleteConfirm,
  DELETE_FOREVER_CONFIRM,
  FILED_TAG,
  MAILBOX_NOT_SET_UP_MESSAGE,
  MAILBOX_UNAVAILABLE_MESSAGE,
  RECEIPT_WAITING_TAG,
  TEXT_CUT_MESSAGE,
  WAITING_TO_MOVE_TAG,
  type Role,
} from '@manila/shared';
import type { FakeOptions } from '../test/fakeApi.ts';
import type { FakeEmail } from '../test/inbox.ts';
import { renderApp } from '../test/render.tsx';
import { makeUser, useFakeApi } from '../test/server.ts';

const EMAILS: FakeEmail[] = [
  {
    uid: 1,
    subject: 'Invoice 100 for December',
    receivedAt: '2027-01-05T15:30:00.000Z',
    attachments: [{ part: '2', filename: 'inv-100.pdf', mime: 'application/pdf', size: 52_000 }],
    label: 'invoice',
  },
  {
    uid: 2,
    subject: 'Your weekly newsletter',
    from: { name: 'Bulk Mail Co', address: 'news@bulk.example.com' },
    receivedAt: '2027-01-04T15:30:00.000Z',
    label: 'junk',
    bulk: true,
    seen: true,
  },
  {
    uid: 3,
    subject: 'Special offer just for you',
    from: { name: null, address: 'offers@promo.example.com' },
    receivedAt: '2027-01-03T15:30:00.000Z',
    label: 'junk',
  },
  {
    uid: 4,
    subject: 'Payment received',
    from: { name: 'Ironbark', address: 'pay@ironbark.example.com' },
    receivedAt: '2027-01-02T15:30:00.000Z',
    label: 'receipt',
    state: 'receipt_waiting',
  },
  {
    uid: 5,
    subject: 'Invoice 55 (filed)',
    receivedAt: '2027-01-01T15:30:00.000Z',
    state: 'filed',
  },
  {
    uid: 6,
    subject: 'Invoice 56 (move owed)',
    receivedAt: '2026-12-31T15:30:00.000Z',
    state: 'waiting_to_move',
  },
  { uid: 7, subject: 'An old one in RECEIVED', folder: 'RECEIVED' },
  { uid: 8, subject: 'Deleted earlier', folder: 'Deleted Items', label: 'junk' },
];

async function openTray(role: Role = 'filer', extra: Partial<FakeOptions> = {}, emails: FakeEmail[] = EMAILS) {
  const sent = useFakeApi({ user: makeUser(role), openBills: 0, inbox: { emails }, ...extra });
  const user = userEvent.setup();
  renderApp('/inbox');
  await screen.findByRole('heading', { level: 1, name: 'Inbox' });
  return { sent, user };
}
const list = () => screen.getByRole('list', { name: 'Emails' });
const rows = () => within(list()).getAllByRole('listitem');
const rowOf = (subject: string) => rows().find((r) => within(r).queryByText(subject))!;
const tick = async (user: ReturnType<typeof userEvent.setup>, subject: string) =>
  user.click(within(rowOf(subject)).getByRole('checkbox', { name: new RegExp(subject) }));

afterEach(() => vi.unstubAllGlobals());

describe('Inbox tray: who sees it', () => {
  it('has no link for a Viewer and shows the usual not-allowed page', async () => {
    useFakeApi({ user: makeUser('viewer'), openBills: 0, inbox: { emails: EMAILS } });
    renderApp('/inbox');
    expect(await screen.findByRole('alert')).toHaveTextContent('You do not have access to this page.');
    expect(screen.queryByRole('link', { name: 'Inbox' })).not.toBeInTheDocument();
  });

  it.each(['admin', 'filer'] as const)('gives a %s an Inbox link', async (role) => {
    useFakeApi({ user: makeUser(role), openBills: 0, years: [], inbox: { emails: EMAILS } });
    renderApp('/');
    expect(await screen.findByRole('link', { name: 'Inbox' })).toHaveAttribute('href', '/inbox');
  });
});

describe('Inbox tray: folders and list', () => {
  it('lists the folders with the Inbox first, then RECEIVED, then the rest A to Z, each with its unread count', async () => {
    await openTray();
    const nav = await screen.findByRole('navigation', { name: 'Mail folders' });
    const buttons = within(nav).getAllByRole('button');
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Inbox, 2 unread',
      'RECEIVED',
      'Archive, 1 unread',
      'Deleted Items',
      'Sent',
    ]);
    expect(within(nav).getByRole('button', { name: 'Inbox, 2 unread' })).toHaveAttribute('aria-current', 'true');
  });

  it('shows each email with sender, subject, date, paper-clip, label and tags', async () => {
    await openTray();
    await waitFor(() => expect(rows()).toHaveLength(6));
    const first = within(rowOf('Invoice 100 for December'));
    expect(first.getByText('Palmwood Billing')).toBeInTheDocument();
    expect(first.getByText(/Jan 5, 2027/)).toBeInTheDocument();
    expect(first.getByText('Has attachments')).toBeInTheDocument();
    expect(first.getByRole('button', { name: /Label: Invoice/ })).toBeInTheDocument();
    // No name: the address stands in. No attachment: no paper-clip.
    expect(within(rowOf('Special offer just for you')).getByText('offers@promo.example.com')).toBeInTheDocument();
    expect(within(rowOf('Special offer just for you')).queryByText('Has attachments')).not.toBeInTheDocument();
    expect(within(rowOf('Invoice 55 (filed)')).getByText(FILED_TAG)).toBeInTheDocument();
    expect(within(rowOf('Invoice 56 (move owed)')).getByText(WAITING_TO_MOVE_TAG)).toBeInTheDocument();
    expect(within(rowOf('Payment received')).getByText(RECEIPT_WAITING_TAG)).toBeInTheDocument();
    expect(within(rowOf('Invoice 100 for December')).queryByText(FILED_TAG)).not.toBeInTheDocument();
  });

  it('shows another folder when it is chosen, and says when it is empty', async () => {
    const { user } = await openTray();
    await waitFor(() => expect(rows()).toHaveLength(6));
    await user.click(screen.getByRole('button', { name: 'RECEIVED' }));
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(within(rows()[0]!).getByText('An old one in RECEIVED')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sent' }));
    expect(await screen.findByText('There are no emails in this folder.')).toBeInTheDocument();
  });

  it('asks for the page of 50 and offers Older and Newer', async () => {
    const many = Array.from({ length: 60 }, (_, i): FakeEmail => ({
      uid: 100 + i,
      subject: `Mail ${i}`,
      receivedAt: `2027-01-01T10:${String(i).padStart(2, '0')}:00.000Z`,
    }));
    const { sent, user } = await openTray('filer', {}, many);
    await waitFor(() => expect(rows()).toHaveLength(50));
    expect(screen.getByRole('button', { name: 'Newer' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Older' }));
    await waitFor(() => expect(rows()).toHaveLength(10));
    expect(sent.inbox.listRequests.at(-1)).toContain('page=2');
    expect(screen.getByRole('button', { name: 'Older' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Newer' }));
    await waitFor(() => expect(rows()).toHaveLength(50));
  });

  it('sends the search text', async () => {
    const { sent, user } = await openTray();
    await waitFor(() => expect(rows()).toHaveLength(6));
    await user.type(screen.getByRole('searchbox', { name: 'Find an email by sender or subject' }), 'bulk');
    await waitFor(() => expect(sent.inbox.listRequests.at(-1)).toContain('search=bulk'));
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(sent.inbox.listRequests.at(-1)).toContain('folder=INBOX');
  });
});

describe('Inbox tray: labels', () => {
  it('changes a label with one request and shows it at once', async () => {
    const { sent, user } = await openTray();
    await waitFor(() => expect(rows()).toHaveLength(6));
    const row = within(rowOf('Invoice 100 for December'));
    await user.click(row.getByRole('button', { name: /Label: Invoice/ }));
    const choices = within(row.getByRole('group', { name: 'Choose a label' }));
    expect(choices.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Invoice',
      'Receipt',
      'Other',
      'Likely junk',
      'Ask the Accountant',
    ]);
    await user.click(choices.getByRole('button', { name: 'Other' }));
    await waitFor(() => expect(sent.inbox.labels).toHaveLength(1));
    expect(sent.inbox.labels[0]).toMatchObject({ label: 'other', ref: { folder: 'INBOX', uid: 1 } });
    expect(await within(rowOf('Invoice 100 for December')).findByRole('button', { name: /Label: Other/ })).toBeInTheDocument();
    expect(sent.inbox.labels).toHaveLength(1);
  });

  it("shows the server's words when a label cannot be changed", async () => {
    const { user } = await openTray('filer', {
      inbox: { emails: EMAILS, refusal: { code: 'NOT_FOUND', message: 'That email has moved. Refresh the tray.', status: 404 } },
    });
    await waitFor(() => expect(rows()).toHaveLength(6));
    const row = within(rowOf('Invoice 100 for December'));
    await user.click(row.getByRole('button', { name: /Label: Invoice/ }));
    await user.click(row.getByRole('button', { name: 'Receipt' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That email has moved. Refresh the tray.');
    // The chip goes back to what the server still has.
    await waitFor(() =>
      expect(within(rowOf('Invoice 100 for December')).getByRole('button', { name: /Label: Invoice/ })).toBeInTheDocument(),
    );
  });
});

describe('Inbox tray: ticking, deleting, moving', () => {
  it('asks the plural sentence for two ticked emails, then deletes both and says how many were done', async () => {
    const { sent, user } = await openTray();
    await waitFor(() => expect(rows()).toHaveLength(6));
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    await tick(user, 'Your weekly newsletter');
    await tick(user, 'Special offer just for you');
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete emails' });
    expect(within(dialog).getByText(deleteConfirm(2))).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(sent.inbox.deletes).toHaveLength(1));
    expect(sent.inbox.deletes[0]!.permanently).toBe(false);
    expect(sent.inbox.deletes[0]!.refs.map((r) => r.uid).sort()).toEqual([2, 3]);
    expect(await screen.findByText('2 emails deleted.')).toBeInTheDocument();
    await waitFor(() => expect(rows()).toHaveLength(4));
  });

  it('says how many were not done', async () => {
    const { user } = await openTray('filer', { inbox: { emails: EMAILS, deleteResult: { done: 1, notDone: 1 } } });
    await waitFor(() => expect(rows()).toHaveLength(6));
    await tick(user, 'Your weekly newsletter');
    await tick(user, 'Special offer just for you');
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('1 email deleted. 1 email was not deleted.')).toBeInTheDocument();
  });

  it('asks the one-email sentence for one', async () => {
    const { user } = await openTray();
    await waitFor(() => expect(rows()).toHaveLength(6));
    await tick(user, 'Your weekly newsletter');
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(within(await screen.findByRole('dialog')).getByText(deleteConfirm(1))).toBeInTheDocument();
  });

  it('Select all Likely junk ticks only the junk on the page', async () => {
    const { user } = await openTray();
    await waitFor(() => expect(rows()).toHaveLength(6));
    await user.click(screen.getByRole('button', { name: 'Select all Likely junk' }));
    const checked = within(list())
      .getAllByRole('checkbox')
      .filter((c) => (c as HTMLInputElement).checked)
      .map((c) => c.getAttribute('aria-label'));
    expect(checked).toHaveLength(2);
    expect(checked.join(' ')).toContain('Your weekly newsletter');
    expect(checked.join(' ')).toContain('Special offer just for you');
    expect(screen.getByText('2 emails ticked')).toBeInTheDocument();
  });

  it('asks "Delete forever?" inside the deleted items and sends permanently', async () => {
    const { sent, user } = await openTray();
    await user.click(await screen.findByRole('button', { name: 'Deleted Items' }));
    await waitFor(() => expect(rows()).toHaveLength(1));
    await tick(user, 'Deleted earlier');
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete forever' });
    expect(within(dialog).getByText(DELETE_FOREVER_CONFIRM)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Delete forever' }));
    await waitFor(() => expect(sent.inbox.deletes[0]?.permanently).toBe(true));
  });

  it("shows the server's refusal when a delete is refused", async () => {
    const { user } = await openTray('filer', {
      inbox: {
        emails: EMAILS,
        refusal: { code: 'VALIDATION', message: 'That email is already in the deleted items. Delete it forever from there.', status: 422 },
      },
    });
    await waitFor(() => expect(rows()).toHaveLength(6));
    await tick(user, 'Your weekly newsletter');
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('That email is already in the deleted items. Delete it forever from there.')).toBeInTheDocument();
  });

  it('moves the ticked emails to the chosen folder', async () => {
    const { sent, user } = await openTray();
    await waitFor(() => expect(rows()).toHaveLength(6));
    await tick(user, 'Special offer just for you');
    await user.click(screen.getByRole('button', { name: 'Move' }));
    const dialog = await screen.findByRole('dialog', { name: 'Move to…' });
    const choose = within(dialog).getByRole('combobox', { name: 'Move to' });
    // Not the folder the email is in.
    expect(within(choose).queryByRole('option', { name: 'Inbox' })).not.toBeInTheDocument();
    // Nothing to warn about: no attachments.
    expect(within(dialog).queryByText(/not filed yet/)).not.toBeInTheDocument();
    await userEvent.selectOptions(choose, 'RECEIVED');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Move' }));
    await waitFor(() => expect(sent.inbox.moves).toEqual([{ refs: [expect.objectContaining({ uid: 3 })], to: 'RECEIVED' }]));
    expect(await screen.findByText('1 email moved to RECEIVED.')).toBeInTheDocument();
  });

  it('warns before moving an email whose attachments are not all dealt with, and asks to go on (owner answer 3)', async () => {
    const { sent, user } = await openTray();
    await waitFor(() => expect(rows()).toHaveLength(6));
    await tick(user, 'Invoice 100 for December');
    await tick(user, 'Special offer just for you');
    await user.click(screen.getByRole('button', { name: 'Move' }));
    const dialog = await screen.findByRole('dialog', { name: 'Move to…' });
    expect(within(dialog).getByText('1 of these emails has attachments that are not filed yet. Move it anyway?')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Move' })).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Move anyway' }));
    await waitFor(() => expect(sent.inbox.moves).toHaveLength(1));
  });

  it('does not warn for an email marked Done or with every attachment filed', async () => {
    const attachments = [{ part: '2', filename: 'a.pdf', mime: 'application/pdf', size: 1000 }];
    const { user } = await openTray('filer', {}, [
      { uid: 30, subject: 'All filed', attachments, filedParts: [{ part: '2', split: null }], state: 'filed' },
      { uid: 31, subject: 'Marked done', attachments, done: true },
    ]);
    await waitFor(() => expect(rows()).toHaveLength(2));
    await tick(user, 'All filed');
    await tick(user, 'Marked done');
    await user.click(screen.getByRole('button', { name: 'Move' }));
    const dialog = await screen.findByRole('dialog', { name: 'Move to…' });
    expect(within(dialog).queryByText(/not filed yet/)).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Move' })).toBeInTheDocument();
  });
});

describe('Inbox tray: the open email', () => {
  const plain: FakeEmail = {
    uid: 20,
    subject: 'Plain words',
    text: 'Hello, the invoice is attached.',
    attachments: [
      { part: '2', filename: 'inv-20.pdf', mime: 'application/pdf', size: 52_000 },
      { part: '3', filename: 'terms.docx', mime: 'application/msword', size: 2048 },
    ],
  };

  it('shows sender, date, subject, the text and each attachment with Open', async () => {
    const { user } = await openTray('filer', {}, [plain]);
    await user.click(await screen.findByRole('button', { name: /Plain words/ }));
    const view = await screen.findByRole('region', { name: 'Open email' });
    expect(within(view).getByRole('heading', { name: 'Plain words' })).toBeInTheDocument();
    expect(within(view).getByText('billing@palmwood.example.com', { exact: false })).toBeInTheDocument();
    expect(within(view).getByText('Hello, the invoice is attached.')).toBeInTheDocument();
    const attachments = within(view).getByRole('list', { name: 'Attachments' });
    const pdf = within(within(attachments).getAllByRole('listitem')[0]!);
    expect(pdf.getByText('inv-20.pdf')).toBeInTheDocument();
    const open = pdf.getByRole('link', { name: /Open/ });
    expect(open).toHaveAttribute('href', expect.stringContaining('/api/inbox/attachment?'));
    expect(open).toHaveAttribute('href', expect.stringContaining('part=2'));
    expect(open).toHaveAttribute('rel', 'noopener noreferrer');
    // File this is for a PDF or a picture only; this email is not a receipt, so there is no Attach to bills.
    expect(within(view).getAllByRole('button', { name: /File this/ })).toHaveLength(1);
    expect(within(view).queryByRole('button', { name: /Attach to bills/ })).not.toBeInTheDocument();
  });

  it('says when the text was cut', async () => {
    const { user } = await openTray('filer', {}, [{ ...plain, textCut: true }]);
    await user.click(await screen.findByRole('button', { name: /Plain words/ }));
    expect(await screen.findByText(TEXT_CUT_MESSAGE)).toBeInTheDocument();
  });

  it('shows an HTML-only email only through the sandboxed frame, never as elements of the page', async () => {
    const html = {
      srcdoc:
        '<!doctype html><html><body><b id="from-the-email">Bold from the email</b><img src="https://tracker.example.net/p.gif"></body></html>',
      sandbox: 'allow-popups allow-popups-to-escape-sandbox',
      csp: "default-src 'none'",
      remotePictures: 0,
    };
    const { user } = await openTray('filer', {}, [{ uid: 21, subject: 'Pretty email', text: 'Bold from the email', html }]);
    await user.click(await screen.findByRole('button', { name: /Pretty email/ }));
    const frame = await screen.findByTitle('The email as the sender laid it out');
    expect(frame.tagName).toBe('IFRAME');
    expect(frame).toHaveAttribute('sandbox', 'allow-popups allow-popups-to-escape-sandbox');
    expect(frame).toHaveAttribute('srcdoc', html.srcdoc);
    // Nothing from the email's HTML is part of Manila's page, and nothing is fetched by the page.
    expect(document.querySelector('#from-the-email')).toBeNull();
    expect(document.querySelector('img[src*="tracker"]')).toBeNull();
    expect(screen.queryByRole('button', { name: /Show pictures/ })).not.toBeInTheDocument();
  });

  it('never lets a frame run scripts or touch the page, even if the server sends such a sandbox', async () => {
    const hostile = {
      srcdoc: '<p>x</p>',
      sandbox:
        'allow-scripts allow-same-origin allow-forms allow-modals allow-top-navigation allow-top-navigation-by-user-activation allow-popups',
      csp: "default-src 'none'",
      remotePictures: 0,
    };
    const { user } = await openTray('filer', {}, [{ uid: 23, subject: 'Hostile frame', text: 'x', html: hostile }]);
    await user.click(await screen.findByRole('button', { name: /Hostile frame/ }));
    const frame = await screen.findByTitle('The email as the sender laid it out');
    expect(frame).toHaveAttribute('sandbox', 'allow-popups');
    expect(frame).toHaveAttribute('csp', "default-src 'none'");
  });

  it('says pictures from the internet are hidden, with no way to show them, and never asks the server for them', async () => {
    const hidden = { srcdoc: '<p>x</p>', sandbox: 'allow-popups', csp: "default-src 'none'", remotePictures: 3 };
    const { sent, user } = await openTray('filer', {}, [{ uid: 22, subject: 'With pictures', text: 'x', html: hidden }]);
    await user.click(await screen.findByRole('button', { name: /With pictures/ }));
    expect(await screen.findByText('3 pictures from the internet are hidden.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Show pictures/ })).not.toBeInTheDocument();
    expect(sent.inbox.openRequests.length).toBeGreaterThan(0);
    expect(sent.inbox.openRequests.some((q) => q.includes('showPictures'))).toBe(false);
  });

  it('shows the mailbox address to an Admin and not to a Filer', async () => {
    await openTray('admin');
    expect(await screen.findByText('accounting@example.com')).toBeInTheDocument();
    cleanup();
    await openTray('filer');
    await screen.findByRole('list', { name: 'Emails' });
    expect(screen.queryByText('accounting@example.com')).not.toBeInTheDocument();
  });

  it('counts attachments even when none is filed, and offers Done with this email', async () => {
    const { user } = await openTray('filer', {}, [plain]);
    await user.click(await screen.findByRole('button', { name: /Plain words/ }));
    const view = await screen.findByRole('region', { name: 'Open email' });
    expect(within(view).getByText('0 of 2 attachments filed.')).toBeInTheDocument();
    expect(within(view).getByRole('button', { name: 'Done with this email' })).toBeInTheDocument();
  });

  it('counts the attachments filed and lets a person say Done with this email', async () => {
    const partly = { ...plain, filedParts: [{ part: '2', split: null }], state: 'filed' as const };
    const { sent, user } = await openTray('filer', {}, [partly]);
    await user.click(await screen.findByRole('button', { name: /Plain words/ }));
    const view = await screen.findByRole('region', { name: 'Open email' });
    expect(within(view).getByText('1 of 2 attachments filed.')).toBeInTheDocument();
    const pdf = within(within(view).getAllByRole('listitem')[0]!);
    expect(pdf.getByText(FILED_TAG)).toBeInTheDocument();
    await user.click(within(view).getByRole('button', { name: 'Done with this email' }));
    await waitFor(() => expect(sent.inbox.dones).toHaveLength(1));
    expect(sent.inbox.dones[0]).toMatchObject({ uid: 20 });
  });

  it('forwards the email to the address typed and says so only after the server answers', async () => {
    const { sent, user } = await openTray('filer', {}, [plain]);
    await user.click(await screen.findByRole('button', { name: /Plain words/ }));
    await user.click(await screen.findByRole('button', { name: 'Forward' }));
    const dialog = await screen.findByRole('dialog', { name: 'Forward email' });
    await user.type(within(dialog).getByLabelText('Send it to'), 'boss@example.com');
    await user.click(within(dialog).getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(sent.inbox.forwards).toEqual([{ ref: expect.objectContaining({ uid: 20 }), to: 'boss@example.com' }]));
    expect(await screen.findByText('Forwarded to boss@example.com.')).toBeInTheDocument();
  });

  it('shows the forward failure in the dialog and does not say it was sent', async () => {
    const failed = {
      code: 'MAILBOX_UNAVAILABLE',
      message: 'The email was not sent: the mail server did not confirm it. Try again.',
      status: 503,
    };
    const { user } = await openTray('filer', { inbox: { emails: [plain], refusal: failed } });
    await user.click(await screen.findByRole('button', { name: /Plain words/ }));
    await user.click(await screen.findByRole('button', { name: 'Forward' }));
    const dialog = await screen.findByRole('dialog', { name: 'Forward email' });
    await user.type(within(dialog).getByLabelText('Send it to'), 'boss@example.com');
    await user.click(within(dialog).getByRole('button', { name: 'Send' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(failed.message);
    expect(screen.queryByText(/Forwarded to/)).not.toBeInTheDocument();
  });

  it('moves and deletes the open email', async () => {
    const { sent, user } = await openTray('filer', {}, [plain]);
    await user.click(await screen.findByRole('button', { name: /Plain words/ }));
    const view = await screen.findByRole('region', { name: 'Open email' });
    await user.click(within(view).getByRole('button', { name: 'Delete' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(sent.inbox.deletes).toHaveLength(1));
    expect(sent.inbox.deletes[0]!.refs).toHaveLength(1);
    // The deleted email is gone from the list and the right-hand side goes back to its prompt.
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Open email' })).not.toBeInTheDocument());
  });
});

describe('Inbox tray: refresh', () => {
  it('asks for the list again after 60 seconds while the page is open', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { sent } = await openTray();
      await waitFor(() => expect(rows()).toHaveLength(6));
      const before = sent.inbox.listRequests.length;
      await vi.advanceTimersByTimeAsync(30_000);
      expect(sent.inbox.listRequests.length).toBe(before);
      await vi.advanceTimersByTimeAsync(31_000);
      await waitFor(() => expect(sent.inbox.listRequests.length).toBeGreaterThan(before));
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Inbox tray: when the mailbox cannot be reached', () => {
  it('shows the message and Retry, and Retry asks again; the rest of Manila is untouched', async () => {
    const { sent, user } = await openTray('filer', { inbox: { emails: EMAILS, state: 'unreachable' } });
    expect(await screen.findByText(MAILBOX_UNAVAILABLE_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Emails' })).not.toBeInTheDocument();
    // The bar still works.
    expect(screen.getByRole('link', { name: 'Open Bills' })).toBeInTheDocument();
    sent.inboxModel.setMailbox('ok');
    const before = sent.inbox.statusRequests;
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(rows()).toHaveLength(6));
    expect(sent.inbox.statusRequests).toBeGreaterThan(before);
    expect(screen.queryByText(MAILBOX_UNAVAILABLE_MESSAGE)).not.toBeInTheDocument();
  });

  it('shows the same message when the mailbox goes away after the page opened (any 503)', async () => {
    const { sent, user } = await openTray();
    await waitFor(() => expect(rows()).toHaveLength(6));
    sent.inboxModel.setMailbox('unreachable');
    await user.click(screen.getByRole('button', { name: 'RECEIVED' }));
    expect(await screen.findByText(MAILBOX_UNAVAILABLE_MESSAGE)).toBeInTheDocument();
    sent.inboxModel.setMailbox('ok');
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(rows()).toHaveLength(1));
  });

  it('says the mailbox is not set up', async () => {
    await openTray('filer', { inbox: { emails: [], state: 'not_set_up' } });
    expect(await screen.findByText(MAILBOX_NOT_SET_UP_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });
});

describe('Inbox tray: Inbox settings', () => {
  it('shows the button to an Admin only', async () => {
    await openTray('admin');
    expect(await screen.findByRole('button', { name: 'Inbox settings' })).toBeInTheDocument();
  });

  it('does not show it to a Filer', async () => {
    await openTray('filer');
    await waitFor(() => expect(rows()).toHaveLength(6));
    expect(screen.queryByRole('button', { name: 'Inbox settings' })).not.toBeInTheDocument();
  });

  it('sends the three settings', async () => {
    const { sent, user } = await openTray('admin');
    await user.click(await screen.findByRole('button', { name: 'Inbox settings' }));
    const dialog = await screen.findByRole('dialog', { name: 'Inbox settings' });
    const auto = await within(dialog).findByRole('checkbox', { name: 'Move filed emails automatically' });
    await waitFor(() => expect(auto).toBeChecked());
    await user.click(auto);
    await userEvent.selectOptions(within(dialog).getByRole('combobox', { name: 'Move them to' }), 'Archive');
    await user.type(within(dialog).getByLabelText('Rehab forwarding address'), 'rehab@example.com');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent.inbox.settings).toHaveLength(3));
    expect(sent.inbox.settings).toEqual([
      { key: 'mail_auto_move', value: false },
      { key: 'mail_filed_folder', value: 'Archive' },
      { key: 'rehab_forward_address', value: 'rehab@example.com' },
    ]);
    expect(await screen.findByText('Inbox settings saved.')).toBeInTheDocument();
  });

  it('sends an empty rehab address as no address', async () => {
    const { sent, user } = await openTray('admin', { inbox: { emails: [], settings: { rehab_forward_address: 'old@example.com' } } });
    await user.click(await screen.findByRole('button', { name: 'Inbox settings' }));
    const dialog = await screen.findByRole('dialog', { name: 'Inbox settings' });
    const address = await within(dialog).findByLabelText('Rehab forwarding address');
    await waitFor(() => expect(address).toHaveValue('old@example.com'));
    await user.clear(address);
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent.inbox.settings).toHaveLength(3));
    expect(sent.inbox.settings.at(-1)).toEqual({ key: 'rehab_forward_address', value: null });
  });
});

describe('Inbox tray: Receipts waiting', () => {
  it('shows the receipts waiting above the list', async () => {
    await openTray('filer', { receiptsWaiting: [{ vendorName: 'Ironbark', docDate: '2027-01-02', totalCents: 25000 }] });
    const heading = await screen.findByRole('heading', { name: 'Receipts waiting to be attached' });
    const emailList = await screen.findByRole('list', { name: 'Emails' });
    expect(heading.compareDocumentPosition(emailList) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('button', { name: /Attach to bills/ })).toBeInTheDocument();
  });

  it('shows nothing when none are waiting', async () => {
    await openTray('filer');
    await waitFor(() => expect(rows()).toHaveLength(6));
    expect(screen.queryByRole('heading', { name: 'Receipts waiting to be attached' })).not.toBeInTheDocument();
  });
});

describe('Inbox tray: on a phone', () => {
  const phone = () =>
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(max-width: 719px)',
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));

  it('has a folder picker instead of the folder list, and the open email replaces the list until Back', async () => {
    phone();
    const { user } = await openTray();
    const picker = await screen.findByRole('combobox', { name: 'Mail folder' });
    expect(screen.queryByRole('navigation', { name: 'Mail folders' })).not.toBeInTheDocument();
    expect(
      within(picker)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Inbox (2 unread)', 'RECEIVED', 'Archive (1 unread)', 'Deleted Items', 'Sent']);
    await waitFor(() => expect(rows()).toHaveLength(6));
    await user.click(rowButton('Invoice 100 for December'));
    const view = await screen.findByRole('region', { name: 'Open email' });
    expect(screen.queryByRole('list', { name: 'Emails' })).not.toBeInTheDocument();
    await user.click(within(view).getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(rows()).toHaveLength(6));
    expect(screen.queryByRole('region', { name: 'Open email' })).not.toBeInTheDocument();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Mail folder' }), 'RECEIVED');
    await waitFor(() => expect(rows()).toHaveLength(1));
  });

  it('has no Back on a computer', async () => {
    const { user } = await openTray();
    await waitFor(() => expect(rows()).toHaveLength(6));
    await user.click(rowButton('Invoice 100 for December'));
    await screen.findByRole('region', { name: 'Open email' });
    expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Emails' })).toBeInTheDocument();
  });
});

function rowButton(subject: string) {
  return within(rowOf(subject)).getByRole('button', { name: new RegExp(subject) });
}
