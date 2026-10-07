import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { auditEntries, sessions, settings, users } from '../../db/schema.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';
import { hashPassword } from './service.ts';

type T = Awaited<ReturnType<typeof createTestApp>>;
let t: T;

beforeEach(async () => {
  t = await createTestApp();
});
afterEach(async () => {
  vi.useRealTimers();
  await t.close();
});

async function addUser(username: string, password: string, opts: { active?: boolean } = {}) {
  const [u] = await t.db
    .insert(users)
    .values({
      organizationId: TEST_ORG_ID,
      username,
      displayName: 'Pat Example',
      passwordHash: await hashPassword(password),
      role: 'filer',
      active: opts.active ?? true,
    })
    .returning();
  return u!;
}

function login(username: string, password: string) {
  return t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } });
}

function cookieOf(res: Awaited<ReturnType<typeof login>>): string {
  const c = res.cookies.find((x) => x.name === 'manila_session');
  return `manila_session=${c!.value}`;
}

function me(cookie: string) {
  return t.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
}

const MIN = 60_000;

describe('sign-in', () => {
  it('signs in with the right password and rejects the wrong one', async () => {
    const u = await addUser('pat', 'correct horse battery');
    const ok = await login('pat', 'correct horse battery');
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ user: { id: u.id, displayName: 'Pat Example', role: 'filer' } });
    expect(ok.body).not.toContain('passwordHash');

    const bad = await login('pat', 'wrong password!!');
    expect(bad.statusCode).toBe(401);
    expect(bad.json().error.code).toBe('UNAUTHENTICATED');
  });

  it('matches the username in lower case', async () => {
    await addUser('pat', 'correct horse battery');
    expect((await login('PAT', 'correct horse battery')).statusCode).toBe(200);
  });

  it('ignores spaces around the username, the same way users are created', async () => {
    await addUser('pat', 'correct horse battery');
    expect((await login('  Pat ', 'correct horse battery')).statusCode).toBe(200);
  });

  it('gives the same answer for an unknown user as for a wrong password', async () => {
    await addUser('pat', 'correct horse battery');
    const wrongPassword = await login('pat', 'nope nope nope');
    const unknownUser = await login('nobody', 'nope nope nope');
    expect(unknownUser.statusCode).toBe(401);
    expect(unknownUser.json()).toEqual(wrongPassword.json());
  });

  it('rejects inactive users, even with the right password', async () => {
    await addUser('gone', 'correct horse battery', { active: false });
    const res = await login('gone', 'correct horse battery');
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('UNAUTHENTICATED');
    expect(await t.db.select().from(sessions)).toHaveLength(0);
  });

  it('rejects a malformed body with VALIDATION', async () => {
    const res = await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'pat' } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION');
  });

  it('sets a safe cookie and stores only the hash of the token', async () => {
    await addUser('pat', 'correct horse battery');
    const res = await login('pat', 'correct horse battery');
    const c = res.cookies.find((x) => x.name === 'manila_session')!;
    expect(c.httpOnly).toBe(true);
    expect(c.sameSite).toBe('Lax');
    expect(c.path).toBe('/');
    expect(c.secure).toBeFalsy(); // Manila runs over plain HTTP on the office network
    expect(Buffer.from(c.value, 'base64url')).toHaveLength(32);
    const [row] = await t.db.select().from(sessions);
    expect(row!.tokenHash).toBe(createHash('sha256').update(c.value).digest('hex'));
    expect(row!.tokenHash).not.toBe(c.value);
  });

  it('answers /me with the signed-in user, and 401 without a session', async () => {
    const u = await addUser('pat', 'correct horse battery');
    const cookie = cookieOf(await login('pat', 'correct horse battery'));
    const res = await me(cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ user: { id: u.id, displayName: 'Pat Example', role: 'filer' } });
    expect((await t.app.inject({ method: 'GET', url: '/api/auth/me' })).statusCode).toBe(401);
    expect((await me('manila_session=garbage')).statusCode).toBe(401);
  });

  it('logs out: the old cookie stops working and the session row is gone', async () => {
    await addUser('pat', 'correct horse battery');
    const cookie = cookieOf(await login('pat', 'correct horse battery'));
    const out = await t.app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie } });
    expect(out.statusCode).toBe(200);
    expect((await me(cookie)).statusCode).toBe(401);
    expect(await t.db.select().from(sessions)).toHaveLength(0);
  });

  it('treats logout without a valid session as already signed out, and clears the cookie', async () => {
    await addUser('pat', 'correct horse battery');
    const cookie = cookieOf(await login('pat', 'correct horse battery'));
    await t.db.update(sessions).set({ lastSeenAt: new Date(Date.now() - 24 * 60 * MIN) });
    for (const headers of [{ cookie }, { cookie: 'manila_session=garbage' }, {}]) {
      const out = await t.app.inject({ method: 'POST', url: '/api/auth/logout', headers });
      expect(out.statusCode).toBe(200);
      expect(out.json()).toEqual({ ok: true });
      const cleared = out.cookies.find((c) => c.name === 'manila_session');
      expect(cleared?.value).toBe('');
    }
    expect(await t.db.select().from(sessions)).toHaveLength(0);
    // Only a real sign-out is recorded.
    expect((await t.db.select().from(auditEntries)).filter((a) => a.action === 'auth.logout')).toHaveLength(0);
  });

  it('replaces the old session when someone signs in again with a valid cookie', async () => {
    await addUser('pat', 'correct horse battery');
    const first = cookieOf(await login('pat', 'correct horse battery'));
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { cookie: first },
      payload: { username: 'pat', password: 'correct horse battery' },
    });
    expect(res.statusCode).toBe(200);
    expect((await me(first)).statusCode).toBe(401);
    expect((await me(cookieOf(res))).statusCode).toBe(200);
    expect(await t.db.select().from(sessions)).toHaveLength(1);
  });

  it('refuses a session whose user has been made inactive', async () => {
    const u = await addUser('pat', 'correct horse battery');
    const cookie = cookieOf(await login('pat', 'correct horse battery'));
    await t.db.update(users).set({ active: false }).where(eq(users.id, u.id));
    expect((await me(cookie)).statusCode).toBe(401);
  });
});

describe('session expiry', () => {
  it('expires a session after 30 idle minutes and deletes it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await addUser('pat', 'correct horse battery');
    const cookie = cookieOf(await login('pat', 'correct horse battery'));
    vi.advanceTimersByTime(31 * MIN);
    expect((await me(cookie)).statusCode).toBe(401);
    expect(await t.db.select().from(sessions)).toHaveLength(0);
  });

  it('keeps a session alive while it is used', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await addUser('pat', 'correct horse battery');
    const cookie = cookieOf(await login('pat', 'correct horse battery'));
    vi.advanceTimersByTime(20 * MIN);
    expect((await me(cookie)).statusCode).toBe(200);
    vi.advanceTimersByTime(20 * MIN);
    expect((await me(cookie)).statusCode).toBe(200);
  });

  it('uses the session_idle_minutes setting when it is set', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await t.db.insert(settings).values({ organizationId: TEST_ORG_ID, key: 'session_idle_minutes', value: 5 });
    await addUser('pat', 'correct horse battery');
    const cookie = cookieOf(await login('pat', 'correct horse battery'));
    vi.advanceTimersByTime(4 * MIN);
    expect((await me(cookie)).statusCode).toBe(200);
    vi.advanceTimersByTime(6 * MIN);
    expect((await me(cookie)).statusCode).toBe(401);
  });

  it.each([['soon'], [0], [-5]])('falls back to 30 minutes when the setting is %j', async (bad) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await t.db.insert(settings).values({ organizationId: TEST_ORG_ID, key: 'session_idle_minutes', value: bad });
    await addUser('pat', 'correct horse battery');
    const cookie = cookieOf(await login('pat', 'correct horse battery'));
    vi.advanceTimersByTime(29 * MIN);
    expect((await me(cookie)).statusCode).toBe(200);
    vi.advanceTimersByTime(31 * MIN);
    const res = await me(cookie);
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('UNAUTHENTICATED');
  });
});

describe('role guard', () => {
  it('requireRole lets the right role in, blocks others with 403 FORBIDDEN, and 401 without a session', async () => {
    t.app.get('/test/admin-only', async (req) => {
      const ctx = t.app.requireRole(req, 'admin');
      return { who: ctx.user.id };
    });
    t.app.get('/test/any-user', async (req) => ({ who: t.app.requireUser(req).user.role }));

    const admin = await t.as('admin');
    const filer = await t.as('filer');
    const viewer = await t.as('viewer');

    const ok = await admin.inject({ method: 'GET', url: '/test/admin-only' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ who: admin.ctx.user.id });
    for (const other of [filer, viewer]) {
      const res = await other.inject({ method: 'GET', url: '/test/admin-only' });
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('FORBIDDEN');
    }
    const anon = await t.app.inject({ method: 'GET', url: '/test/admin-only' });
    expect(anon.statusCode).toBe(401);
    expect(anon.json().error.code).toBe('UNAUTHENTICATED');
    expect((await viewer.inject({ method: 'GET', url: '/test/any-user' })).json()).toEqual({ who: 'viewer' });
  });

  it('t.as gives a context for the right organization and role', async () => {
    const filer = await t.as('filer');
    expect(filer.ctx.orgId).toBe(TEST_ORG_ID);
    expect(filer.ctx.user.role).toBe('filer');
  });
});

describe('audit', () => {
  it('writes auth.login and auth.logout entries with no password or hash', async () => {
    const u = await addUser('pat', 'correct horse battery');
    const cookie = cookieOf(await login('pat', 'correct horse battery'));
    await t.app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie } });
    const rows = await t.db.select().from(auditEntries);
    expect(rows.map((r) => r.action).sort()).toEqual(['auth.login', 'auth.logout']);
    for (const r of rows) {
      expect(r.userId).toBe(u.id);
      expect(r.userName).toBe('Pat Example');
      expect(r.organizationId).toBe(TEST_ORG_ID);
      expect(JSON.stringify(r)).not.toMatch(/argon2|correct horse/);
    }
  });

  it('does not write an audit entry for a failed sign-in', async () => {
    await addUser('pat', 'correct horse battery');
    await login('pat', 'wrong wrong wrong');
    await login('nobody', 'wrong wrong wrong');
    expect(await t.db.select().from(auditEntries)).toHaveLength(0);
  });
});
