import { http, HttpResponse } from 'msw';
import {
  EMAIL_ALREADY_FILED_MESSAGE,
  INBOX_PAGE_SIZE,
  MAILBOX_NOT_SET_UP_MESSAGE,
  MAILBOX_UNAVAILABLE_MESSAGE,
  type EmailAfterFiling,
  type EmailHtml,
  type InboxStatus,
  type MailFolder,
  type MailLabel,
  type MailRef,
  type Reading,
  type Role,
  type TrayEmail,
  type TrayEmailOpen,
} from '@manila/shared';
import { errorBody } from './errors.ts';

/** Files one document the way the upload route does: its details and the file's name. */
type FileDocument = (meta: never, name: string, part: undefined) => Promise<Response>;

/** A stand-in for the Inbox tray's routes: the same paths, answers and refusals as apps/server/src/modules/inbox/routes.ts. */

export type FakeEmail = Partial<Omit<TrayEmailOpen, 'ref'>> & { uid: number; folder?: string; subject: string };

export type InboxFake = {
  /** How the mailbox is to start: reachable (default), not set up, or switched off (every mailbox call answers 503). */
  state?: 'ok' | 'not_set_up' | 'unreachable';
  folders?: MailFolder[];
  emails?: FakeEmail[];
  /** The three Inbox settings, as an Admin sees them. */
  settings?: { mail_auto_move?: boolean; mail_filed_folder?: string; rehab_forward_address?: string | null };
  /** What a move or a delete answers. */
  moveResult?: { done: number; notDone: number };
  deleteResult?: { done: number; notDone: number };
  /** What reading an attachment answers (by its part id, `body` for the email itself). Without it the reader finds nothing. */
  reading?: Reading | ((part: string, ref: MailRef) => Reading);
  /** What happens to the email after a filing (default `moved`; a receipt always stays until attached). */
  afterFiling?: EmailAfterFiling;
  /** How many forwards to rehab fail first, with the answer the server gives when the mail server does not confirm. */
  rehabFailures?: number;
  /** The server's refusal for a label change, a move, a delete or a forward. */
  refusal?: { code: string; message: string; status: number };
};

export const FOLDERS: MailFolder[] = [
  { path: 'INBOX', name: 'Inbox', special: 'inbox', total: 3, unseen: 2 },
  { path: 'Sent', name: 'Sent', special: 'sent', total: 5, unseen: 0 },
  { path: 'RECEIVED', name: 'RECEIVED', special: null, total: 40, unseen: 0 },
  { path: 'Archive', name: 'Archive', special: null, total: 9, unseen: 1 },
  { path: 'Deleted Items', name: 'Deleted Items', special: 'trash', total: 2, unseen: 0 },
];

const UID_VALIDITY = '1000';

export function fakeEmail(o: FakeEmail): TrayEmailOpen {
  const folder = o.folder ?? 'INBOX';
  const { uid, folder: _folder, ...rest } = o;
  return {
    ref: { folder, uidValidity: UID_VALIDITY, uid },
    key: `key-${folder}-${uid}`,
    from: { name: 'Palmwood Billing', address: 'billing@palmwood.example.com' },
    receivedAt: '2027-01-05T15:30:00.000Z',
    seen: false,
    bulk: false,
    preview: '',
    attachments: [],
    label: 'invoice',
    labelBy: 'manila',
    state: 'new',
    done: false,
    filedParts: [],
    // Unless a test says otherwise, a whole document filed counts as the attachment filed (as the server decides).
    filedAttachments: (o.filedParts ?? []).filter((f) => f.split === null).map((f) => f.part),
    text: 'Please find the invoice attached.',
    textCut: false,
    html: null,
    ...rest,
  };
}

export const refKey = (r: MailRef) => `${r.folder}\n${r.uidValidity}\n${r.uid}`;

export type InboxSent = {
  /** The query string of every list request, in order. */
  listRequests: string[];
  /** How many times each tray read was asked for. */
  statusRequests: number;
  folderRequests: number;
  /** Every label change. */
  labels: { ref: MailRef; label: MailLabel }[];
  moves: { refs: MailRef[]; to: string }[];
  deletes: { refs: MailRef[]; permanently: boolean }[];
  forwards: { ref: MailRef; to: string }[];
  /** The query string of every request for one email. */
  openRequests: string[];
  dones: MailRef[];
  /** Every attachment read, every filing as sent, every move-now and every forward to rehab. */
  reads: { ref: MailRef; part: string }[];
  files: { ref: MailRef; part: string; meta: Record<string, unknown> }[];
  moveNows: MailRef[];
  rehabForwards: { documentId: string }[];
  /** Every setting written, key and value. */
  settings: { key: string; value: unknown }[];
};

export function inboxHandlers(opts: InboxFake, getRole: () => Role | undefined, fileDocument: FileDocument) {
  const state = { mailbox: opts.state ?? 'ok' };
  const folders = opts.folders ?? FOLDERS;
  const emails = (opts.emails ?? []).map(fakeEmail);
  const settings = { mail_auto_move: true, mail_filed_folder: 'RECEIVED', rehab_forward_address: null as string | null, ...opts.settings };
  const sent: InboxSent = {
    listRequests: [],
    statusRequests: 0,
    folderRequests: 0,
    labels: [],
    moves: [],
    deletes: [],
    forwards: [],
    openRequests: [],
    dones: [],
    reads: [],
    files: [],
    moveNows: [],
    rehabForwards: [],
    settings: [],
  };
  let rehabFailures = opts.rehabFailures ?? 0;

  const forbidden = () => errorBody('FORBIDDEN', 'You do not have permission to do that.', 403);
  const allowed = () => getRole() === 'admin' || getRole() === 'filer';
  const unavailable = () => errorBody('MAILBOX_UNAVAILABLE', MAILBOX_UNAVAILABLE_MESSAGE, 503);
  const notSetUp = () => errorBody('MAILBOX_UNAVAILABLE', MAILBOX_NOT_SET_UP_MESSAGE, 503);
  /** The refusal a mailbox that is off or not set up gives to anything that reads or changes it. */
  const mailboxDown = () => (state.mailbox === 'not_set_up' ? notSetUp() : state.mailbox === 'unreachable' ? unavailable() : null);
  const refOf = (p: URLSearchParams): MailRef => ({
    folder: p.get('folder')!,
    uidValidity: p.get('uidValidity')!,
    uid: Number(p.get('uid')),
  });
  const find = (ref: MailRef) => emails.find((e) => refKey(e.ref) === refKey(ref));
  const summary = ({ text: _t, textCut: _c, html: _h, ...tray }: TrayEmailOpen): TrayEmail => tray;
  const refuse = () => (opts.refusal ? errorBody(opts.refusal.code, opts.refusal.message, opts.refusal.status) : null);

  const handlers = [
    http.get('/api/inbox/status', () => {
      sent.statusRequests += 1;
      if (!allowed()) return forbidden();
      // Like the server: only an Admin is told the mailbox's own address.
      const address = getRole() === 'admin' ? 'accounting@example.com' : null;
      const filing = { rehabAddress: settings.rehab_forward_address, filedFolder: settings.mail_filed_folder };
      const status: InboxStatus =
        state.mailbox === 'not_set_up'
          ? { state: 'not_set_up', address: null, message: MAILBOX_NOT_SET_UP_MESSAGE, ...filing }
          : state.mailbox === 'unreachable'
            ? { state: 'unreachable', address, message: MAILBOX_UNAVAILABLE_MESSAGE, ...filing }
            : { state: 'ok', address, message: null, ...filing };
      return HttpResponse.json(status);
    }),
    http.get('/api/inbox/folders', () => {
      sent.folderRequests += 1;
      if (!allowed()) return forbidden();
      return mailboxDown() ?? HttpResponse.json({ folders });
    }),
    http.get('/api/inbox/emails', ({ request }) => {
      const url = new URL(request.url);
      sent.listRequests.push(url.search);
      if (!allowed()) return forbidden();
      const down = mailboxDown();
      if (down) return down;
      const folder = url.searchParams.get('folder')!;
      const page = Number(url.searchParams.get('page') ?? '1');
      const search = (url.searchParams.get('search') ?? '').trim().toLowerCase();
      const inFolder = emails
        .filter((e) => e.ref.folder === folder)
        .filter((e) => !search || `${e.from.name ?? ''} ${e.from.address} ${e.subject}`.toLowerCase().includes(search))
        .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
      const from = (page - 1) * INBOX_PAGE_SIZE;
      return HttpResponse.json({
        total: inFolder.length,
        page,
        pageSize: INBOX_PAGE_SIZE,
        emails: inFolder.slice(from, from + INBOX_PAGE_SIZE).map(summary),
      });
    }),
    http.get('/api/inbox/email', ({ request }) => {
      const url = new URL(request.url);
      sent.openRequests.push(url.search);
      if (!allowed()) return forbidden();
      const down = mailboxDown();
      if (down) return down;
      const email = find(refOf(url.searchParams));
      if (!email) return errorBody('NOT_FOUND', 'That email has moved. Refresh the tray.', 404);
      return HttpResponse.json(email);
    }),
    http.post('/api/inbox/label', async ({ request }) => {
      const body = (await request.json()) as { ref: MailRef; label: MailLabel };
      sent.labels.push(body);
      if (!allowed()) return forbidden();
      const down = mailboxDown() ?? refuse();
      if (down) return down;
      const email = find(body.ref);
      if (!email) return errorBody('NOT_FOUND', 'That email has moved. Refresh the tray.', 404);
      email.label = body.label;
      email.labelBy = 'person';
      return HttpResponse.json({ email: summary(email) });
    }),
    http.post('/api/inbox/move', async ({ request }) => {
      const body = (await request.json()) as { refs: MailRef[]; to: string };
      sent.moves.push(body);
      if (!allowed()) return forbidden();
      const down = mailboxDown() ?? refuse();
      if (down) return down;
      const result = opts.moveResult ?? { done: body.refs.length, notDone: 0 };
      for (const ref of body.refs.slice(0, result.done)) {
        const email = find(ref);
        if (email) email.ref = { ...email.ref, folder: body.to };
      }
      return HttpResponse.json(result);
    }),
    http.post('/api/inbox/delete', async ({ request }) => {
      const body = (await request.json()) as { refs: MailRef[]; permanently: boolean };
      sent.deletes.push(body);
      if (!allowed()) return forbidden();
      const down = mailboxDown() ?? refuse();
      if (down) return down;
      const result = opts.deleteResult ?? { done: body.refs.length, notDone: 0 };
      for (const ref of body.refs.slice(0, result.done)) {
        const at = emails.findIndex((e) => refKey(e.ref) === refKey(ref));
        if (at >= 0) emails.splice(at, 1);
      }
      return HttpResponse.json(result);
    }),
    http.post('/api/inbox/forward', async ({ request }) => {
      const body = (await request.json()) as { ref: MailRef; to: string };
      sent.forwards.push(body);
      if (!allowed()) return forbidden();
      const down = mailboxDown() ?? refuse();
      if (down) return down;
      return HttpResponse.json({ ok: true });
    }),
    http.post('/api/inbox/done', async ({ request }) => {
      const body = (await request.json()) as { ref: MailRef };
      sent.dones.push(body.ref);
      if (!allowed()) return forbidden();
      const down = mailboxDown() ?? refuse();
      if (down) return down;
      const email = find(body.ref);
      if (email) email.done = true;
      return HttpResponse.json({
        email: 'stays',
        attachments: { filed: email?.filedAttachments.length ?? 0, total: email?.attachments.length ?? 0 },
      });
    }),
    http.post('/api/inbox/read', async ({ request }) => {
      const body = (await request.json()) as { ref: MailRef; part: string };
      sent.reads.push(body);
      if (!allowed()) return forbidden();
      const down = mailboxDown();
      if (down) return down;
      const answer = opts.reading ?? { status: 'nothing' as const };
      return HttpResponse.json(typeof answer === 'function' ? answer(body.part, body.ref) : answer);
    }),
    http.post('/api/inbox/file', async ({ request }) => {
      const body = (await request.json()) as { ref: MailRef; part: string; meta: Record<string, unknown> };
      sent.files.push(body);
      if (!allowed()) return forbidden();
      const down = mailboxDown() ?? refuse();
      if (down) return down;
      // The server refuses what belongs to uploads.
      if ('uploadKey' in body.meta || 'source' in body.meta) {
        return errorBody('VALIDATION', 'Some of the information is missing or not valid.', 400);
      }
      const email = find(body.ref);
      if (!email) return errorBody('NOT_FOUND', 'That email has moved. Refresh the tray.', 404);
      const split = (body.meta.split as { first: number; last: number } | undefined) ?? null;
      const mine = (p: { part: string; split: { first: number; last: number } | null }) =>
        p.part === body.part && (p.split?.first ?? 0) === (split?.first ?? 0);
      if (email.filedParts.some(mine)) return errorBody('EMAIL_ALREADY_FILED', EMAIL_ALREADY_FILED_MESSAGE, 409);
      const name =
        body.part === 'body'
          ? 'Email from billing@palmwood.example.com 2027-01-05.pdf'
          : (email.attachments.find((a) => a.part === body.part)?.filename ?? 'attachment.pdf');
      const answer = await fileDocument(body.meta as never, name, undefined);
      if (!answer.ok) return answer;
      const { document } = (await answer.json()) as { document: unknown };
      email.filedParts.push({ part: body.part, split });
      // The server counts a part filed once every page is: a whole document counts at once, a split part never does here.
      if (!split) email.filedAttachments.push(body.part);
      const receipt = body.meta.kind === 'receipt';
      const after = receipt ? 'stays' : (opts.afterFiling ?? 'moved');
      if (receipt) email.state = 'receipt_waiting';
      else if (after === 'waiting_to_move') email.state = 'waiting_to_move';
      else if (after === 'moved') {
        // As the server does: the filed email is in the filed folder from now on.
        email.state = 'filed';
        email.ref = { ...email.ref, folder: settings.mail_filed_folder };
      }
      return HttpResponse.json({
        document,
        email: after,
        attachments: { filed: email.filedAttachments.length, total: email.attachments.length },
      });
    }),
    http.post('/api/inbox/move-now', async ({ request }) => {
      const body = (await request.json()) as { ref: MailRef };
      sent.moveNows.push(body.ref);
      if (!allowed()) return forbidden();
      // Its receipt is attached, so the email goes to the filed folder (as the server does).
      const email = find(body.ref);
      if (email) {
        email.state = 'filed';
        email.ref = { ...email.ref, folder: settings.mail_filed_folder };
      }
      return HttpResponse.json({ email: 'moved' });
    }),
    http.post('/api/inbox/forward-rehab', async ({ request }) => {
      const body = (await request.json()) as { documentId: string };
      sent.rehabForwards.push(body);
      if (!allowed()) return forbidden();
      if (rehabFailures > 0) {
        rehabFailures -= 1;
        return errorBody('MAILBOX_UNAVAILABLE', MAILBOX_UNAVAILABLE_MESSAGE, 503);
      }
      return HttpResponse.json({ ok: true });
    }),
    http.get('/api/inbox/attachment', () => new HttpResponse('%PDF-1.4', { headers: { 'content-type': 'application/pdf' } })),
    http.get('/api/settings', () => (getRole() === 'admin' ? HttpResponse.json({ settings }) : forbidden())),
    http.put('/api/settings/:key', async ({ request, params }) => {
      const { value } = (await request.json()) as { value: unknown };
      sent.settings.push({ key: String(params.key), value });
      if (getRole() !== 'admin') return forbidden();
      Object.assign(settings, { [String(params.key)]: value });
      return HttpResponse.json({ settings });
    }),
  ];

  return {
    handlers,
    sent,
    /** Switches the mailbox on or off while a test runs, as when the mail provider comes back. */
    setMailbox(next: 'ok' | 'not_set_up' | 'unreachable') {
      state.mailbox = next;
    },
    /** What the tray's emails are now (a move or delete changes them). */
    emails,
  };
}

export type { EmailHtml };
