import { http, HttpResponse } from 'msw';
import type { DocumentDto, Role } from '@manila/shared';
import { errorBody } from './errors.ts';

/** The fakes for the Trash, Users and Audit routes. They answer, and refuse, in the server's words. */

export type FakeTrashItem = DocumentDto & { trashedAt: string | null; trashedBy: string | null; trashedByName: string | null };
export type FakeUser = {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  active: boolean;
  createdAt: string;
  signInPausedUntil?: string | null;
};
export type FakeAuditEntry = {
  id: string;
  at: string;
  userId: string | null;
  userName: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  before: unknown;
  after: unknown;
  vendorId: string | null;
  vendorName: string | null;
};

export function trashItem(o: Partial<FakeTrashItem> & { id: string }): FakeTrashItem {
  return {
    type: 'invoice',
    vendorId: 'vendor-1',
    vendorName: 'Palmwood',
    invoiceNumber: 'INV-100',
    docDate: '2026-12-18',
    poNumber: null,
    totalCents: 123456,
    location: 'trash',
    folderId: null,
    bundleId: null,
    noPayment: false,
    noPaymentReason: null,
    label: null,
    permanent: false,
    source: 'upload',
    originalName: 'inv-100.pdf',
    mime: 'application/pdf',
    splitFrom: null,
    hold: null,
    trashedAt: '2027-01-05T12:00:00.000Z',
    trashedBy: 'id-filer',
    trashedByName: 'Fran Filer',
    ...o,
  } as FakeTrashItem;
}

type Who = { id: string; role: Role } | null;

export type AdminFake = {
  trash?: {
    items: FakeTrashItem[];
    promptToClear?: boolean;
    restoreRefusal?: Record<string, { code: string; message: string; status: number }>;
    /**
     * Questions the server asks before restoring an item, in order. Each is asked until the request carries one of the
     * flags in `answeredBy` (and, like the server, never answered by anything else).
     */
    restoreAsks?: Record<string, { code: string; message: string; details?: unknown; answeredBy: string[] }[]>;
  };
  users?: FakeUser[];
  /** Whether some network address is waiting (the Users screen then offers Reset all sign-in waits). */
  addressesPaused?: boolean;
  audit?: {
    entries: FakeAuditEntry[];
    users?: { id: string; name: string }[];
    vendors?: { id: string; name: string }[];
    actions?: string[];
  };
};

const FORBIDDEN = 'You do not have permission to do that.';

export function adminHandlers(getUser: () => Who, opts: AdminFake) {
  const sent = {
    restored: [] as string[],
    /** The body of every restore request, in order. */
    restoreBodies: [] as Record<string, unknown>[],
    deleted: [] as string[],
    emptied: 0,
    promptAnswered: 0,
    usersCreated: [] as Record<string, unknown>[],
    usersPatched: [] as { id: string; body: Record<string, unknown> }[],
    /** The ids of the people whose sign-in attempts were reset. */
    signInResets: [] as string[],
    /** How many times Reset all sign-in waits was pressed. */
    allSignInResets: 0,
    auditQueries: [] as string[],
  };
  const trash = opts.trash;
  const users = opts.users;
  const audit = opts.audit;
  const roleOf = () => getUser()?.role;
  const handlers = [];

  if (trash) {
    handlers.push(
      http.get('/api/trash', () => {
        const role = roleOf();
        if (role !== 'admin' && role !== 'filer') return errorBody('FORBIDDEN', FORBIDDEN, 403);
        return HttpResponse.json({
          items: trash.items,
          promptToClear: role === 'admin' && trash.items.length > 0 && (trash.promptToClear ?? false),
        });
      }),
      http.post('/api/trash/prompt-answered', () => {
        if (roleOf() !== 'admin') return errorBody('FORBIDDEN', FORBIDDEN, 403);
        sent.promptAnswered += 1;
        trash.promptToClear = false;
        return new HttpResponse(null, { status: 204 });
      }),
      http.post('/api/trash/:id/restore', async ({ params, request }) => {
        const role = roleOf();
        if (role !== 'admin' && role !== 'filer') return errorBody('FORBIDDEN', FORBIDDEN, 403);
        const id = String(params.id);
        const refusal = trash.restoreRefusal?.[id];
        if (refusal) return errorBody(refusal.code, refusal.message, refusal.status);
        const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
        sent.restoreBodies.push(body);
        const ask = trash.restoreAsks?.[id]?.find((q) => !q.answeredBy.some((flag) => body[flag]));
        if (ask) return errorBody(ask.code, ask.message, 409, ask.details ?? null);
        const at = trash.items.findIndex((i) => i.id === id);
        if (at < 0) return errorBody('NOT_FOUND', 'That item is not in the Trash.', 404);
        const [item] = trash.items.splice(at, 1);
        sent.restored.push(id);
        return HttpResponse.json({ document: { ...item!, location: 'open_bills' } });
      }),
      http.delete('/api/trash/:id', ({ params }) => {
        if (roleOf() !== 'admin') return errorBody('FORBIDDEN', 'Only an admin can delete from the Trash for good.', 403);
        const id = String(params.id);
        const at = trash.items.findIndex((i) => i.id === id);
        if (at < 0) return errorBody('NOT_FOUND', 'That item is not in the Trash.', 404);
        trash.items.splice(at, 1);
        sent.deleted.push(id);
        return new HttpResponse(null, { status: 204 });
      }),
      http.delete('/api/trash', () => {
        if (roleOf() !== 'admin') return errorBody('FORBIDDEN', 'Only an admin can delete from the Trash for good.', 403);
        const deleted = trash.items.length;
        trash.items.length = 0;
        sent.emptied += 1;
        return HttpResponse.json({ deleted });
      }),
    );
  }

  if (users) {
    const adminsLeft = () => users.filter((u) => u.role === 'admin' && u.active).length;
    handlers.push(
      http.get('/api/users', () =>
        roleOf() === 'admin'
          ? HttpResponse.json({ users, addressesPaused: opts.addressesPaused ?? false })
          : errorBody('FORBIDDEN', 'Only an admin can manage users.', 403),
      ),
      http.post('/api/users', async ({ request }) => {
        if (roleOf() !== 'admin') return errorBody('FORBIDDEN', 'Only an admin can manage users.', 403);
        const body = (await request.json()) as { username: string; displayName: string; role: Role; password: string };
        // Like the real route, the password is never kept or echoed.
        const { password, ...safe } = body;
        sent.usersCreated.push(safe);
        if (password.length < 12) {
          return errorBody('VALIDATION', 'Some of the information is missing or not valid.', 400, [
            { code: 'too_small', path: ['password'], message: 'Passwords need at least 12 characters.' },
          ]);
        }
        const username = body.username.trim().toLowerCase();
        if (users.some((u) => u.username === username)) return errorBody('VALIDATION', 'That username is already in use.', 400);
        const user: FakeUser = {
          id: `new-${users.length + 1}`,
          username,
          displayName: body.displayName.trim(),
          role: body.role,
          active: true,
          createdAt: '2027-01-06T12:00:00.000Z',
        };
        users.push(user);
        return HttpResponse.json({ user });
      }),
      http.post('/api/users/reset-all-sign-in', () => {
        if (roleOf() !== 'admin') return errorBody('FORBIDDEN', 'Only an admin can manage users.', 403);
        sent.allSignInResets += 1;
        for (const u of users) u.signInPausedUntil = null;
        opts.addressesPaused = false;
        return HttpResponse.json({ ok: true });
      }),
      http.post('/api/users/:id/reset-sign-in', ({ params }) => {
        if (roleOf() !== 'admin') return errorBody('FORBIDDEN', 'Only an admin can manage users.', 403);
        const user = users.find((u) => u.id === params.id);
        if (!user) return errorBody('NOT_FOUND', 'That user does not exist.', 404);
        sent.signInResets.push(user.id);
        user.signInPausedUntil = null;
        return HttpResponse.json({ ok: true });
      }),
      http.patch('/api/users/:id', async ({ params, request }) => {
        if (roleOf() !== 'admin') return errorBody('FORBIDDEN', 'Only an admin can manage users.', 403);
        const body = (await request.json()) as { displayName?: string; role?: Role; active?: boolean; password?: string };
        const { password, ...safe } = body;
        sent.usersPatched.push({ id: String(params.id), body: safe });
        const user = users.find((u) => u.id === params.id);
        if (!user) return errorBody('NOT_FOUND', 'That user does not exist.', 404);
        if (password !== undefined && password.length < 12) {
          return errorBody('VALIDATION', 'Some of the information is missing or not valid.', 400, [
            { code: 'too_small', path: ['password'], message: 'Passwords need at least 12 characters.' },
          ]);
        }
        const removesAdmin =
          user.role === 'admin' && user.active && (body.role === 'filer' || body.role === 'viewer' || body.active === false);
        if (removesAdmin && adminsLeft() <= 1) return errorBody('VALIDATION', 'There must always be at least one active admin.', 400);
        if (body.displayName !== undefined) user.displayName = body.displayName.trim();
        if (body.role !== undefined) user.role = body.role;
        if (body.active !== undefined) user.active = body.active;
        return HttpResponse.json({ user });
      }),
    );
  }

  if (audit) {
    handlers.push(
      http.get('/api/audit/filters', () => {
        if (roleOf() !== 'admin') return errorBody('FORBIDDEN', 'Only an admin can see the audit trail.', 403);
        return HttpResponse.json({
          users: audit.users ?? [],
          vendors: audit.vendors ?? [],
          actions: audit.actions ?? [...new Set(audit.entries.map((e) => e.action))].sort(),
        });
      }),
      http.get('/api/audit', ({ request }) => {
        if (roleOf() !== 'admin') return errorBody('FORBIDDEN', 'Only an admin can see the audit trail.', 403);
        const url = new URL(request.url);
        sent.auditQueries.push(url.search);
        const q = url.searchParams;
        const entries = audit.entries.filter(
          (e) =>
            (!q.get('userId') || e.userId === q.get('userId')) &&
            (!q.get('action') || e.action === q.get('action')) &&
            (!q.get('vendorId') || e.vendorId === q.get('vendorId')) &&
            (!q.get('from') || e.at.slice(0, 10) >= q.get('from')!) &&
            (!q.get('to') || e.at.slice(0, 10) <= q.get('to')!),
        );
        return HttpResponse.json({ entries });
      }),
    );
  }

  return { handlers, sent };
}
