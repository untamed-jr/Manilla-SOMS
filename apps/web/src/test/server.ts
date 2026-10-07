import { delay, http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import type { ApiErrorBody, Role, SessionUser, YearSummary } from '@manila/shared';

export const server = setupServer();

export type TestUser = SessionUser;
export type TestYear = YearSummary;

export function errorBody(code: string, message: string, status: number) {
  const body: ApiErrorBody = { error: { code, message, details: null } };
  return HttpResponse.json(body, { status });
}

export type FakeOptions = {
  /** Who is signed in when the page opens. Null means nobody. */
  user?: TestUser | null;
  /** Who the login call signs in, and the only password it accepts. */
  loginAs?: TestUser;
  password?: string;
  years?: TestYear[] | 'error' | 'unauthenticated';
  /** The open bills count, or 'forbidden' for a viewer who is not allowed to see them. */
  openBills?: number | 'forbidden';
  /** The footer version, or 'fail' when the health check is down. */
  version?: string | 'fail';
  /** Holds the login reply until released, to look at the form while it is submitting. */
  holdLogin?: Promise<void>;
  /** Holds the 'who is signed in' reply, which still tells the story as it was when it was asked. */
  holdMe?: Promise<void>;
};

export const makeUser = (role: Role, displayName = `Test ${role}`): TestUser => ({ id: `id-${role}`, displayName, role });

/** A stand-in for the server's /api routes. Returns what the screens sent, for checking. */
export function useFakeApi(opts: FakeOptions = {}) {
  let user: TestUser | null = opts.user ?? null;
  const sent = { logins: [] as unknown[], logouts: 0 };
  server.use(
    http.get('/api/health', () =>
      opts.version === 'fail' ? new HttpResponse(null, { status: 500 }) : HttpResponse.json({ ok: true, version: opts.version ?? 'Beta 0.1.0' }),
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
      if (body.password !== (opts.password ?? 'right-password') || !opts.loginAs) {
        return errorBody('UNAUTHENTICATED', 'That username or password is not right.', 401);
      }
      user = opts.loginAs;
      return HttpResponse.json({ user });
    }),
    http.post('/api/auth/logout', () => {
      sent.logouts += 1;
      user = null;
      return HttpResponse.json({ ok: true });
    }),
    http.get('/api/years', () => {
      if (opts.years === 'error') return errorBody('INTERNAL', 'Something went wrong on the server.', 500);
      if (opts.years === 'unauthenticated') return errorBody('UNAUTHENTICATED', 'Please sign in.', 401);
      return HttpResponse.json(opts.years ?? []);
    }),
    http.get('/api/open-bills', async () => {
      await delay(0);
      if (opts.openBills === 'forbidden') return errorBody('FORBIDDEN', 'You do not have permission to do that.', 403);
      return HttpResponse.json({ groups: [], total: opts.openBills ?? 0 });
    }),
  );
  return sent;
}
