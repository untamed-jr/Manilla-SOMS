import { delay, http, HttpResponse } from 'msw';
import type { Role, SessionUser, YearSummary } from '@manila/shared';
import { adminHandlers, type AdminFake } from './admin.ts';
import { billsModel, type FakeBill, type FakeReceipt } from './bills.ts';
import { cabinetHandlers, type FakeFolder } from './cabinet.ts';
import { errorBody } from './errors.ts';
import { inboxHandlers, type InboxFake } from './inbox.ts';
import { readerHandlers, type ReaderFake } from './reader.ts';

export type TestUser = SessionUser;
export type TestYear = YearSummary;

export type FakeOptions = {
  /** Who is signed in when the page opens. Null means nobody. */
  user?: TestUser | null;
  /** Who the login call signs in, and the only password it accepts. */
  loginAs?: TestUser;
  password?: string;
  years?: TestYear[] | 'error' | 'unauthenticated';
  /**
   * The open bills: a number (only the count is answered, with no bills), 'forbidden' for a viewer who is not allowed
   * to see them, or a list of real bills (then the fake answers search, vendor buttons, bundling and Trash like the server).
   */
  openBills?: number | 'forbidden' | FakeBill[];
  /** Receipts waiting to be attached (answered with Receipts waiting, the counts and the attach window). */
  receiptsWaiting?: FakeReceipt[];
  /** Whether a viewer is let in to Open Bills (the admin's setting). Only used with a list of bills. */
  viewersSeeOpenBills?: boolean;
  /** The footer version, or 'fail' when the health check is down. */
  version?: string | 'fail';
  /** Makes every sign-in answer with this refusal (the sign-in slowdown), whatever the password. */
  loginRefusal?: { code: string; message: string; status: number };
  /** Holds the login reply until released, to look at the form while it is submitting. */
  holdLogin?: Promise<void>;
  /** Holds the 'who is signed in' reply, which still tells the story as it was when it was asked. */
  holdMe?: Promise<void>;
  /** Folders (with their items) in the cabinet. Years are worked out from them unless `years` is given. */
  folders?: FakeFolder[];
  /** Holds every document upload reply until released. */
  holdUpload?: Promise<void>;
  /** How many upload replies get lost after the upload was saved (the connection dropped), to look at a retry. */
  dropUploadReplies?: number;
  /** Which upload requests (counting from 1) never reach the server, as when the connection is down. */
  lostUploads?: number[];
  /** The Trash, users and audit trail, answered like the server. */
  admin?: AdminFake;
  /** What the reader answers to a file sent to be read (Plan 3). */
  reader?: ReaderFake;
  /** The Inbox tray: folders, emails and the mailbox's state, answered like the server. */
  inbox?: InboxFake;
  /** Several people who can sign in (by username, all with `password`). Without it, only `loginAs` can. */
  accounts?: Record<string, TestUser>;
};

export const makeUser = (role: Role, displayName = `Test ${role}`): TestUser => ({ id: `id-${role}`, displayName, role });

const yearsOf = (folders: FakeFolder[]): TestYear[] =>
  [...new Set(folders.map((f) => f.year))]
    .sort((a, b) => b - a)
    .map((year) => ({ year, status: 'open', folderCount: folders.filter((f) => f.year === year && !f.archived).length }));

/**
 * A stand-in for the server's /api routes, as a list of handlers (no server is started here, so the clickable demo can
 * use it in a browser). Returns what the screens sent, for checking.
 */
export function buildFakeApi(opts: FakeOptions = {}) {
  let user: TestUser | null = opts.user ?? null;
  const sent = { logins: [] as unknown[], logouts: 0 };
  const years: TestYear[] | 'error' | 'unauthenticated' = opts.years ?? yearsOf(opts.folders ?? []);
  const folders = opts.folders ?? [];
  const yearList = Array.isArray(years) ? years : [];
  const bills = billsModel({
    folders,
    years: yearList,
    getUser: () => user,
    bills: Array.isArray(opts.openBills) ? opts.openBills : [],
    receipts: opts.receiptsWaiting,
    viewersSee: opts.viewersSeeOpenBills ?? false,
  });
  const cabinet = cabinetHandlers({
    folders,
    years: yearList,
    getUser: () => user,
    holdUpload: opts.holdUpload,
    dropUploadReplies: opts.dropUploadReplies,
    lostUploads: opts.lostUploads,
    bills,
  });
  const admin = adminHandlers(() => user, opts.admin ?? {});
  const reader = readerHandlers(opts.reader);
  const inbox = inboxHandlers(opts.inbox ?? {}, () => user?.role, cabinet.filed);
  const handlers = [
    http.get('/api/health', () =>
      opts.version === 'fail'
        ? new HttpResponse(null, { status: 500 })
        : HttpResponse.json({ ok: true, version: opts.version ?? 'Beta 0.3.0' }),
    ),
    http.get('/api/auth/me', async () => {
      const asked = user;
      if (opts.holdMe) await opts.holdMe;
      return asked ? HttpResponse.json({ user: asked }) : errorBody('UNAUTHENTICATED', 'Please sign in.', 401);
    }),
    http.post('/api/auth/login', async ({ request }) => {
      const body = (await request.json()) as { username: string; password: string };
      sent.logins.push(body);
      if (opts.holdLogin) await opts.holdLogin;
      if (opts.loginRefusal) return errorBody(opts.loginRefusal.code, opts.loginRefusal.message, opts.loginRefusal.status);
      const who = opts.accounts ? opts.accounts[body.username.trim().toLowerCase()] : opts.loginAs;
      if (body.password !== (opts.password ?? 'right-password') || !who) {
        return errorBody('UNAUTHENTICATED', 'That username or password is not right.', 401);
      }
      user = who;
      return HttpResponse.json({ user });
    }),
    http.post('/api/auth/logout', () => {
      sent.logouts += 1;
      user = null;
      return HttpResponse.json({ ok: true });
    }),
    http.get('/api/years', () => {
      if (years === 'error') return errorBody('INTERNAL', 'Something went wrong on the server.', 500);
      if (years === 'unauthenticated') return errorBody('UNAUTHENTICATED', 'Please sign in.', 401);
      return HttpResponse.json(years);
    }),
    // A plain count (or 'forbidden') is answered here; a list of real bills is answered by the bills fake.
    ...(Array.isArray(opts.openBills)
      ? []
      : [
          http.get('/api/open-bills/count', async () => {
            await delay(0);
            if (opts.openBills === 'forbidden') return errorBody('FORBIDDEN', 'You do not have permission to do that.', 403);
            return HttpResponse.json({
              openBills: opts.openBills ?? 0,
              receiptsWaiting: user?.role === 'viewer' ? null : (opts.receiptsWaiting?.length ?? 0),
            });
          }),
          http.get('/api/open-bills', async () => {
            await delay(0);
            if (opts.openBills === 'forbidden') return errorBody('FORBIDDEN', 'You do not have permission to do that.', 403);
            return HttpResponse.json({ groups: [], total: opts.openBills ?? 0 });
          }),
        ]),
    ...bills.handlers,
    ...cabinet.handlers,
    ...admin.handlers,
    ...reader.handlers,
    ...(opts.inbox ? inbox.handlers : []),
  ];
  return {
    handlers,
    sent: Object.assign(sent, {
      cabinet: cabinet.sent,
      bills: bills.sent,
      model: bills,
      admin: admin.sent,
      reads: reader.reads,
      cancelled: reader.cancelled,
      inbox: inbox.sent,
      inboxModel: inbox,
    }),
  };
}
