import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as argon2 from '@node-rs/argon2';
import { and, eq } from 'drizzle-orm';
import { auditEntries, organizations, sessions, signInThrottles, users } from '../../db/schema.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';
import { hashPassword } from './service.ts';
import { assertNotWaiting, clearUsername, recordWrongPassword, resetEverything, resetUsername, withSignInLock } from './throttle.ts';
import { resetSignInAttempts, resetAllSignInWaits, listUsers } from '../users/service.ts';
import { SIGN_IN_ACTOR } from '../audit/service.ts';
import { waitingUsernames } from './throttle.ts';

// Counts password checks, to prove a burst of tries cannot get more than the allowed number of them.
vi.mock('@node-rs/argon2', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@node-rs/argon2')>();
  return { ...actual, verify: vi.fn(actual.verify) };
});
const checks = () => vi.mocked(argon2.verify).mock.calls.length;

type T = Awaited<ReturnType<typeof createTestApp>>;
let t: T;
const MIN = 60_000;
const GOOD = 'correct horse battery';
const START = new Date('2027-03-01T10:00:00.000Z');

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(START);
  t = await createTestApp();
});
afterEach(async () => {
  vi.useRealTimers();
  await t.close();
});

async function addUser(username: string, o: { role?: 'admin' | 'filer' | 'viewer'; orgId?: string; displayName?: string } = {}) {
  const [u] = await t.db
    .insert(users)
    .values({
      organizationId: o.orgId ?? TEST_ORG_ID,
      username,
      displayName: o.displayName ?? 'Pat Example',
      passwordHash: await hashPassword(GOOD),
      role: o.role ?? 'filer',
    })
    .returning();
  return u!;
}

function login(username: string, password: string, address?: string) {
  return t.app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username, password },
    ...(address ? { remoteAddress: address } : {}),
  });
}
const wrong = (username: string, address?: string) => login(username, 'not the password', address);
const advance = (ms: number) => vi.setSystemTime(new Date(Date.now() + ms));
const WAIT_30 = 'Too many wrong passwords. Please wait 30 seconds and try again.';

async function wrongTries(username: string, n: number, address?: string) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(await wrong(username, address));
  return out;
}

describe('sign-in slowdown: usernames', () => {
  it('lets 4 wrong passwords through as ordinary refusals, and the 5th starts a 30 second wait', async () => {
    await addUser('pat');
    const first4 = await wrongTries('pat', 4);
    for (const r of first4) {
      expect(r.statusCode).toBe(401);
      expect(r.json().error.code).toBe('UNAUTHENTICATED');
    }
    const fifth = await wrong('pat');
    expect(fifth.statusCode).toBe(429);
    expect(fifth.json().error).toEqual({ code: 'TOO_MANY_ATTEMPTS', message: WAIT_30, details: { retryAfterSeconds: 30 } });
  });

  it('refuses during the wait, even with the right password, and shows the time left', async () => {
    await addUser('pat');
    await wrongTries('pat', 5);
    advance(10_000);
    const res = await login('pat', GOOD);
    expect(res.statusCode).toBe(429);
    expect(res.json().error.message).toBe('Too many wrong passwords. Please wait 20 seconds and try again.');
    expect(res.json().error.details).toEqual({ retryAfterSeconds: 20 });
    expect(await t.db.select().from(sessions)).toHaveLength(0);
    expect(res.cookies).toHaveLength(0);
  });

  it('does not count tries refused during the wait', async () => {
    await addUser('pat');
    await wrongTries('pat', 5);
    for (let i = 0; i < 4; i++) expect((await wrong('pat')).statusCode).toBe(429);
    const [row] = await t.db.select().from(signInThrottles).where(eq(signInThrottles.kind, 'username'));
    expect(row!.failures).toBe(5);
    advance(31_000);
    // The next wrong password is the 6th, so the wait doubles.
    const sixth = await wrong('pat');
    expect(sixth.json().error.details).toEqual({ retryAfterSeconds: 60 });
    expect(sixth.json().error.message).toBe('Too many wrong passwords. Please wait 1 minute and try again.');
  });

  it('doubles the wait with each wrong password after a wait, up to 15 minutes, and never longer', async () => {
    await addUser('pat');
    await wrongTries('pat', 5);
    const seen: number[] = [];
    for (let i = 0; i < 9; i++) {
      advance(15 * MIN + 1000); // always past the wait, but short of the hour
      const res = await wrong('pat');
      expect(res.statusCode).toBe(429);
      seen.push(res.json().error.details.retryAfterSeconds);
    }
    expect(seen).toEqual([60, 120, 240, 480, 900, 900, 900, 900, 900]);
    advance(15 * MIN + 1000);
    const last = await wrong('pat');
    expect(last.json().error.message).toBe('Too many wrong passwords. Please wait 15 minutes and try again.');
  });

  it('shows seconds under a minute and rounds up to whole minutes from 60 seconds', async () => {
    await addUser('pat');
    await wrongTries('pat', 5);
    advance(31_000);
    await wrong('pat'); // a 60 second wait
    advance(500);
    const seconds = (await login('pat', GOOD)).json().error;
    expect(seconds.details.retryAfterSeconds).toBe(60); // 59.5 seconds left, rounded up
    expect(seconds.message).toBe('Too many wrong passwords. Please wait 1 minute and try again.');
    advance(1_000);
    const under = (await login('pat', GOOD)).json().error;
    expect(under.details.retryAfterSeconds).toBe(59);
    expect(under.message).toBe('Too many wrong passwords. Please wait 59 seconds and try again.');
    advance(60_000);
    await wrong('pat'); // a 120 second wait
    advance(1_000);
    const minutes = (await login('pat', GOOD)).json().error;
    expect(minutes.details.retryAfterSeconds).toBe(119);
    expect(minutes.message).toBe('Too many wrong passwords. Please wait 2 minutes and try again.');
  });

  it('lets the right password in once the wait is over, and the wait ends exactly when it says', async () => {
    await addUser('pat');
    await wrongTries('pat', 5);
    advance(29_999);
    expect((await login('pat', GOOD)).statusCode).toBe(429);
    advance(1);
    const ok = await login('pat', GOOD);
    expect(ok.statusCode).toBe(200);
    expect(ok.cookies.length).toBe(1);
  });

  it('forgets wrong passwords after an hour without one', async () => {
    await addUser('pat');
    await wrongTries('pat', 4);
    advance(61 * MIN);
    for (const r of await wrongTries('pat', 4)) expect(r.statusCode).toBe(401);
    expect((await wrong('pat')).statusCode).toBe(429);
  });

  it('keeps counting while wrong passwords keep coming within the hour', async () => {
    await addUser('pat');
    await wrongTries('pat', 3);
    advance(59 * MIN);
    expect((await wrong('pat')).statusCode).toBe(401);
    expect((await wrong('pat')).statusCode).toBe(429); // 5 in total
  });

  it("forgets a username's wrong passwords after a successful sign-in", async () => {
    await addUser('pat');
    await wrongTries('pat', 4);
    expect((await login('pat', GOOD)).statusCode).toBe(200);
    expect(await t.db.select().from(signInThrottles).where(eq(signInThrottles.kind, 'username'))).toHaveLength(0);
    for (const r of await wrongTries('pat', 4)) expect(r.statusCode).toBe(401);
  });

  it('matches the typed username the way sign-in does (case and spaces)', async () => {
    await addUser('pat');
    await wrongTries('pat', 3);
    await wrongTries('  PAT ', 2).then((r) => expect(r[1]!.statusCode).toBe(429));
    expect((await t.db.select().from(signInThrottles).where(eq(signInThrottles.kind, 'username')))[0]!.key).toBe('pat');
  });

  it('counts a user who is switched off like any other wrong try', async () => {
    const u = await addUser('pat');
    await t.db.update(users).set({ active: false }).where(eq(users.id, u.id));
    for (const r of await wrongTries('pat', 4)) expect(r.statusCode).toBe(401);
    expect((await login('pat', GOOD)).statusCode).toBe(429);
  });
});

describe('sign-in slowdown: unknown usernames', () => {
  it('answers an unknown username exactly like a known one, every step of the way', async () => {
    await addUser('pat');
    const steps: unknown[][] = [[], []];
    for (const [i, name] of ['pat', 'nobody'].entries()) {
      vi.setSystemTime(START);
      for (let n = 0; n < 5; n++) {
        const r = await wrong(name);
        steps[i]!.push([r.statusCode, r.json()]);
      }
      advance(10_000);
      const r = await login(name, GOOD);
      steps[i]!.push([r.statusCode, r.json()]);
      advance(21_000);
      const r2 = await wrong(name);
      steps[i]!.push([r2.statusCode, r2.json()]);
    }
    expect(steps[1]).toEqual(steps[0]);
    expect(steps[0]).toHaveLength(7);
  });

  it('counts an unknown username, writes nothing to the audit trail, and logs it for the server', async () => {
    const log = vi.fn();
    const { login: loginService } = await import('./service.ts');
    await addUser('pat');
    for (let i = 0; i < 4; i++)
      await expect(
        loginService(t.db, { username: 'Nobody', password: 'secret-guess-1' }, '10.0.0.5', undefined, log),
      ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    await expect(loginService(t.db, { username: 'Nobody', password: 'secret-guess-1' }, '10.0.0.5', undefined, log)).rejects.toMatchObject({
      code: 'TOO_MANY_ATTEMPTS',
    });
    expect(await t.db.select().from(auditEntries)).toHaveLength(0);
    // Every try with an unknown username is logged (5), and the wait that the last one starts has its own line.
    expect(log).toHaveBeenCalledTimes(6);
    expect(log.mock.calls.filter((c) => /does not exist/.test(c[1])).length).toBe(6);
    expect(log.mock.calls.filter((c) => /paused/.test(c[1])).length).toBe(1);
    const logged = JSON.stringify(log.mock.calls);
    expect(logged).toContain('nobody');
    expect(logged).toContain('10.0.0.5');
    expect(logged).not.toContain('secret-guess-1');
  });
});

describe('sign-in slowdown: network addresses', () => {
  it('slows an address after 20 wrong passwords, whatever usernames were typed', async () => {
    await addUser('pat');
    for (let i = 0; i < 19; i++) expect((await wrong(`guess${i}`, '10.0.0.9')).statusCode).toBe(401);
    const twentieth = await wrong('guess19', '10.0.0.9');
    expect(twentieth.statusCode).toBe(429);
    expect(twentieth.json().error).toEqual({ code: 'TOO_MANY_ATTEMPTS', message: WAIT_30, details: { retryAfterSeconds: 30 } });
    // Even a real user with the right password waits from that address, but not from another.
    expect((await login('pat', GOOD, '10.0.0.9')).statusCode).toBe(429);
    expect((await login('pat', GOOD, '10.0.0.10')).statusCode).toBe(200);
    advance(31_000);
    expect((await login('pat', GOOD, '10.0.0.9')).statusCode).toBe(200);
  });

  it('keeps the address count when someone signs in, so a signed-in account cannot wipe it', async () => {
    await addUser('pat');
    for (let i = 0; i < 10; i++) await wrong(`guess${i}`, '10.0.0.9');
    expect((await login('pat', GOOD, '10.0.0.9')).statusCode).toBe(200);
    for (let i = 0; i < 9; i++) expect((await wrong(`other${i}`, '10.0.0.9')).statusCode).toBe(401);
    expect((await wrong('other9', '10.0.0.9')).statusCode).toBe(429);
  });

  it('writes no audit entry for an address wait and logs it for the server', async () => {
    const { login: loginService } = await import('./service.ts');
    await addUser('pat');
    const log = vi.fn();
    for (let i = 0; i < 20; i++)
      await loginService(t.db, { username: `g${i}`, password: 'secret-guess-2' }, '10.0.0.7', undefined, log).catch(() => undefined);
    expect(await t.db.select().from(auditEntries)).toHaveLength(0);
    expect(log.mock.calls.filter((c) => /network address/.test(c[1]))).toHaveLength(1);
    expect(JSON.stringify(log.mock.calls)).toContain('10.0.0.7');
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret-guess-2');
  });

  it('doubles the address wait with each further wrong password', async () => {
    for (let i = 0; i < 20; i++) await wrong(`g${i}`, '10.0.0.8');
    advance(31_000);
    const res = await wrong('g20', '10.0.0.8');
    expect(res.json().error.details).toEqual({ retryAfterSeconds: 60 });
  });

  it('reports the longer of the two waits', async () => {
    await addUser('pat');
    for (let i = 0; i < 20; i++) await wrong(`g${i}`, '10.0.0.8'); // address: 30 seconds
    advance(31_000);
    await wrongTries('pat', 4, '10.0.0.8'); // address now doubled to 60 then 120...; username reaches 4
    const res = await login('pat', GOOD, '10.0.0.8');
    expect(res.statusCode).toBe(429);
    expect(res.json().error.details.retryAfterSeconds).toBeGreaterThan(30);
  });
});

describe('sign-in slowdown: audit trail', () => {
  it('writes one entry when a wait starts, none during it, and never a password', async () => {
    const u = await addUser('pat');
    await wrongTries('pat', 4);
    expect(await t.db.select().from(auditEntries)).toHaveLength(0);
    await wrong('pat');
    for (let i = 0; i < 3; i++) await login('pat', GOOD);
    const rows = await t.db.select().from(auditEntries);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: 'auth.sign_in_paused',
      organizationId: TEST_ORG_ID,
      userId: null,
      userName: SIGN_IN_ACTOR,
      entityType: 'user',
      entityId: u.id,
      summary: 'Sign-in for pat paused for 30 seconds after 5 wrong passwords',
    });
    expect(JSON.stringify(rows)).not.toMatch(/not the password|correct horse|argon2/);
  });

  it('writes a new entry each time a wrong password makes the wait longer', async () => {
    await addUser('pat');
    await wrongTries('pat', 5);
    advance(31_000);
    await wrong('pat');
    const rows = (await t.db.select().from(auditEntries)).map((r) => r.summary).sort();
    expect(rows).toEqual([
      'Sign-in for pat paused for 1 minute after 6 wrong passwords',
      'Sign-in for pat paused for 30 seconds after 5 wrong passwords',
    ]);
  });

  it('notes the earlier wrong passwords in the sign-in entry, and only then', async () => {
    const u = await addUser('pat');
    await wrongTries('pat', 2);
    expect((await login('pat', GOOD)).statusCode).toBe(200);
    expect((await login('pat', GOOD)).statusCode).toBe(200);
    const rows = (await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'auth.login'))).sort(
      (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
    );
    const noted = rows.find((r) => r.summary === 'Pat Example signed in after 2 wrong passwords');
    expect(noted?.after).toEqual({ failedTries: 2 });
    expect(noted?.userId).toBe(u.id);
    const plain = rows.filter((r) => r.summary === 'Pat Example signed in');
    expect(plain).toHaveLength(1);
    expect(plain[0]!.after).toBeNull();
  });

  it('says "1 wrong password" for a single wrong try, and ignores tries older than an hour', async () => {
    await addUser('pat');
    await wrong('pat');
    expect((await login('pat', GOOD)).statusCode).toBe(200);
    await wrong('pat');
    advance(2 * 60 * MIN);
    expect((await login('pat', GOOD)).statusCode).toBe(200);
    const summaries = (await t.db.select().from(auditEntries)).map((r) => r.summary);
    expect(summaries).toContain('Pat Example signed in after 1 wrong password');
    expect(summaries.filter((s) => s === 'Pat Example signed in')).toHaveLength(1);
  });
});

describe('sign-in slowdown: counting', () => {
  it('counts two simultaneous wrong passwords as two', async () => {
    await addUser('pat');
    await Promise.all([wrong('pat'), wrong('pat')]);
    const rows = await t.db.select().from(signInThrottles);
    expect(rows.map((r) => `${r.kind}:${r.failures}`).sort()).toEqual(['address:2', 'username:2']);
  });

  it("does not make one organization wait because of another's counters", async () => {
    const [other] = await t.db.insert(organizations).values({ name: 'Other Co' }).returning();
    for (let i = 0; i < 20; i++) await recordWrongPassword(t.db, other!.id, 'pat', '10.0.0.1', new Date());
    await expect(assertNotWaiting(t.db, other!.id, 'pat', '10.0.0.1', new Date())).rejects.toMatchObject({ code: 'TOO_MANY_ATTEMPTS' });
    await expect(assertNotWaiting(t.db, TEST_ORG_ID, 'pat', '10.0.0.1', new Date())).resolves.toBeUndefined();
  });

  it("keeps the counters of one organization apart from another's", async () => {
    const [other] = await t.db.insert(organizations).values({ name: 'Other Co' }).returning();
    const now = new Date();
    await recordWrongPassword(t.db, other!.id, 'pat', '10.0.0.1', now);
    await recordWrongPassword(t.db, other!.id, 'pat', '10.0.0.1', now);
    for (let i = 0; i < 3; i++) await recordWrongPassword(t.db, TEST_ORG_ID, 'pat', '10.0.0.1', now);
    const count = async (org: string, kind: 'username' | 'address') =>
      (
        await t.db
          .select()
          .from(signInThrottles)
          .where(and(eq(signInThrottles.organizationId, org), eq(signInThrottles.kind, kind)))
      )[0]!.failures;
    expect(await count(other!.id, 'username')).toBe(2);
    expect(await count(TEST_ORG_ID, 'username')).toBe(3);
    expect(await count(other!.id, 'address')).toBe(2);
    // Clearing and resetting one organization leaves the other alone.
    expect(await clearUsername(t.db, TEST_ORG_ID, 'pat', now)).toBe(3);
    await resetUsername(t.db, TEST_ORG_ID, 'pat');
    expect(await count(other!.id, 'username')).toBe(2);
  });
});

describe('Reset sign-in attempts (admin)', () => {
  it('refuses a filer or viewer in the service itself, not only in the route', async () => {
    const pat = await addUser('pat');
    for (const role of ['filer', 'viewer'] as const) {
      const who = await t.as(role);
      await expect(resetSignInAttempts(t.db, who.ctx, pat.id)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    }
  });

  it("clears one person's count and wait, writes an audit entry, and leaves others alone", async () => {
    const admin = await t.as('admin');
    const pat = await addUser('pat');
    await addUser('sam');
    await wrongTries('pat', 5);
    await wrongTries('sam', 2);
    expect((await login('pat', GOOD)).statusCode).toBe(429);

    const res = await admin.inject({ method: 'POST', url: `/api/users/${pat.id}/reset-sign-in` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    expect((await login('pat', GOOD)).statusCode).toBe(200);
    const left = await t.db.select().from(signInThrottles).where(eq(signInThrottles.kind, 'username'));
    expect(left.map((r) => r.key)).toEqual(['sam']);

    const [entry] = await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'user.reset_sign_in'));
    expect(entry).toMatchObject({ userId: admin.ctx.user.id, entityType: 'user', entityId: pat.id, organizationId: TEST_ORG_ID });
    expect(entry!.summary).toBe(`${admin.ctx.user.name} reset the sign-in attempts for pat`);
    expect(JSON.stringify(entry)).not.toMatch(/not the password|correct horse|argon2/);
  });

  it('refuses a filer, a viewer and someone not signed in, and changes nothing', async () => {
    const pat = await addUser('pat');
    await wrongTries('pat', 5);
    for (const role of ['filer', 'viewer'] as const) {
      const who = await t.as(role);
      const res = await who.inject({ method: 'POST', url: `/api/users/${pat.id}/reset-sign-in` });
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('FORBIDDEN');
    }
    expect((await t.app.inject({ method: 'POST', url: `/api/users/${pat.id}/reset-sign-in` })).statusCode).toBe(401);
    expect((await login('pat', GOOD)).statusCode).toBe(429);
    expect(await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'user.reset_sign_in'))).toHaveLength(0);
  });

  it('does not find a user of another organization', async () => {
    const admin = await t.as('admin');
    const [other] = await t.db.insert(organizations).values({ name: 'Other Co' }).returning();
    const stranger = await addUser('stranger', { orgId: other!.id });
    await recordWrongPassword(t.db, other!.id, 'stranger', '10.0.0.1', new Date());
    const res = await admin.inject({ method: 'POST', url: `/api/users/${stranger.id}/reset-sign-in` });
    expect(res.statusCode).toBe(404);
    expect(await t.db.select().from(signInThrottles).where(eq(signInThrottles.organizationId, other!.id))).toHaveLength(2);
  });

  it('answers 404 for an unknown user', async () => {
    const admin = await t.as('admin');
    const res = await admin.inject({ method: 'POST', url: '/api/users/00000000-0000-4000-8000-0000000000ff/reset-sign-in' });
    expect(res.statusCode).toBe(404);
  });

  it('shows signInPausedUntil in the user list only while a wait is on', async () => {
    const admin = await t.as('admin');
    const pat = await addUser('pat');
    const list = async () =>
      (await admin.inject({ method: 'GET', url: '/api/users' })).json().users as { id: string; signInPausedUntil: string | null }[];
    const pausedOf = async () => (await list()).find((u) => u.id === pat.id)!.signInPausedUntil;
    expect(await pausedOf()).toBeNull();
    await wrongTries('pat', 4);
    expect(await pausedOf()).toBeNull();
    await wrong('pat');
    expect(await pausedOf()).toBe(new Date(Date.now() + 30_000).toISOString());
    advance(31_000);
    expect(await pausedOf()).toBeNull();
    await wrong('pat'); // 6th: waiting again
    expect(await pausedOf()).not.toBeNull();
    await admin.inject({ method: 'POST', url: `/api/users/${pat.id}/reset-sign-in` });
    expect(await pausedOf()).toBeNull();
  });
});

describe('sign-in slowdown: a burst of simultaneous tries', () => {
  it('checks at most 5 passwords for one username, then refuses everything, the right password too', async () => {
    const pat = await addUser('pat');
    const before = checks();
    const tries = Array.from({ length: 40 }, (_, i) => (i === 39 ? login('pat', GOOD) : wrong('pat')));
    const results = await Promise.all(tries);
    expect(checks() - before).toBe(5);
    expect(results.slice(0, 4).map((r) => r.statusCode)).toEqual([401, 401, 401, 401]);
    expect(results.slice(4).every((r) => r.statusCode === 429)).toBe(true);
    expect(results[39]!.cookies).toHaveLength(0);
    expect(await t.db.select().from(sessions)).toHaveLength(0);
    // One audit entry for the wait that started, not one per try in the burst.
    const paused = await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'auth.sign_in_paused'));
    expect(paused).toHaveLength(1);
    expect(paused[0]!.entityId).toBe(pat.id);
  });

  it('checks at most 20 passwords for one address, whatever the usernames, then refuses the right one too', async () => {
    await addUser('pat');
    const before = checks();
    const tries = Array.from({ length: 40 }, (_, i) => (i === 39 ? login('pat', GOOD, '10.0.0.4') : wrong(`g${i}`, '10.0.0.4')));
    const results = await Promise.all(tries);
    expect(checks() - before).toBe(20);
    expect(results[39]!.statusCode).toBe(429);
    expect(results.slice(19).every((r) => r.statusCode === 429)).toBe(true);
  });

  it('still lets the right password in, and clears the count, when it is inside a short burst', async () => {
    await addUser('pat');
    const results = await Promise.all([wrong('pat'), wrong('pat'), wrong('pat'), login('pat', GOOD)]);
    expect(results.map((r) => r.statusCode)).toEqual([401, 401, 401, 200]);
    expect(await t.db.select().from(signInThrottles).where(eq(signInThrottles.kind, 'username'))).toHaveLength(0);
    const noted = await t.db.select().from(auditEntries).where(eq(auditEntries.summary, 'Pat Example signed in after 3 wrong passwords'));
    expect(noted).toHaveLength(1);
  });

  it('does not slow down tries for a different username and address', async () => {
    await addUser('pat');
    await addUser('sam');
    const results = await Promise.all([...Array.from({ length: 8 }, () => wrong('pat', '10.0.0.1')), login('sam', GOOD, '10.0.0.2')]);
    expect(results[8]!.statusCode).toBe(200);
  });
});

describe('sign-in slowdown: housekeeping and scoping', () => {
  it("never lets another person's wrong try remove a wait that is still on", async () => {
    await addUser('pat');
    await addUser('sam');
    await wrongTries('pat', 5);
    advance(5_000);
    await wrong('sam');
    advance(3_000);
    const res = await login('pat', GOOD);
    expect(res.statusCode).toBe(429);
    expect(res.json().error.details.retryAfterSeconds).toBe(22);
  });

  it('tidies away counts that are over an hour old, but only those', async () => {
    await addUser('pat');
    await wrongTries('old', 1);
    advance(61 * MIN);
    await wrong('pat');
    const keys = (await t.db.select().from(signInThrottles)).map((r) => `${r.kind}:${r.key}`).sort();
    expect(keys).toEqual(['address:127.0.0.1', 'username:pat']);
  });

  it("lists only this organization's paused usernames", async () => {
    const [other] = await t.db.insert(organizations).values({ name: 'Other Co' }).returning();
    for (let i = 0; i < 5; i++) await recordWrongPassword(t.db, other!.id, 'pat', '10.0.0.1', new Date());
    expect((await waitingUsernames(t.db, TEST_ORG_ID, ['pat'], new Date())).size).toBe(0);
    expect((await waitingUsernames(t.db, other!.id, ['pat'], new Date())).size).toBe(1);
  });

  it('sends Retry-After with the wait', async () => {
    await addUser('pat');
    const res = (await wrongTries('pat', 5))[4]!;
    expect(res.headers['retry-after']).toBe('30');
  });
});

describe('Reset all sign-in waits (admin)', () => {
  it('shows an address wait to the Admin, and clears every wait of the organization, audited', async () => {
    const admin = await t.as('admin');
    await addUser('pat');
    for (let i = 0; i < 20; i++) await wrong(`g${i}`, '10.0.0.6');
    const listed = (await admin.inject({ method: 'GET', url: '/api/users' })).json();
    expect(listed.addressesPaused).toBe(true);
    const [other] = await t.db.insert(organizations).values({ name: 'Other Co' }).returning();
    await recordWrongPassword(t.db, other!.id, 'x', '10.0.0.6', new Date());

    const res = await admin.inject({ method: 'POST', url: '/api/users/reset-all-sign-in' });
    expect(res.statusCode).toBe(200);
    expect((await login('pat', GOOD, '10.0.0.6')).statusCode).toBe(200);
    expect((await admin.inject({ method: 'GET', url: '/api/users' })).json().addressesPaused).toBe(false);
    expect(await t.db.select().from(signInThrottles)).toHaveLength(2); // the other organization's two rows
    const [entry] = await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'user.reset_sign_in'));
    expect(entry).toMatchObject({ userId: admin.ctx.user.id, entityType: 'organization', entityId: TEST_ORG_ID });
  });

  it('is for Admins only', async () => {
    for (const role of ['filer', 'viewer'] as const) {
      const who = await t.as(role);
      expect((await who.inject({ method: 'POST', url: '/api/users/reset-all-sign-in' })).statusCode).toBe(403);
      await expect(resetAllSignInWaits(t.db, who.ctx)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    }
    expect((await t.app.inject({ method: 'POST', url: '/api/users/reset-all-sign-in' })).statusCode).toBe(401);
  });

  it('listUsers reports no address wait when none is on', async () => {
    const admin = await t.as('admin');
    expect((await listUsers(t.db, admin.ctx)).addressesPaused).toBe(false);
  });
});

describe('the sign-in lock', () => {
  it('lets a queued try give up with a plain message when the try ahead of it never finishes, and frees the address afterwards', async () => {
    let finish!: () => void;
    const stuck = withSignInLock('10.9.9.9', 'stuck', () => new Promise<string>((resolve) => (finish = () => resolve('done'))), 50);
    const queued = withSignInLock('10.9.9.9', 'other', async () => 'never runs', 50);
    await expect(queued).rejects.toMatchObject({
      code: 'SERVICE_BUSY',
      message: 'Sign-in is busy right now. Please try again in a moment.',
    });
    // Tries for other addresses and usernames were never held up.
    await expect(withSignInLock('10.9.9.8', 'free', async () => 'ok', 50)).resolves.toBe('ok');
    finish();
    await expect(stuck).resolves.toBe('done');
    await expect(withSignInLock('10.9.9.9', 'other', async () => 'ok again', 50)).resolves.toBe('ok again');
  });

  it('keeps later tries waiting for a stuck try even after the queued try behind it has given up', async () => {
    let finish!: () => void;
    const stuck = withSignInLock('10.9.8.1', 'stuck', () => new Promise<string>((resolve) => (finish = () => resolve('done'))), 50);
    await expect(withSignInLock('10.9.8.1', 'second', async () => 'never runs', 50)).rejects.toMatchObject({ code: 'SERVICE_BUSY' });
    let ran = false;
    // The queued try has left, but the stuck one is still running: a later try must not run alongside it.
    await expect(
      withSignInLock(
        '10.9.8.1',
        'third',
        async () => {
          ran = true;
        },
        50,
      ),
    ).rejects.toMatchObject({ code: 'SERVICE_BUSY' });
    expect(ran).toBe(false);
    finish();
    await expect(stuck).resolves.toBe('done');
    await expect(withSignInLock('10.9.8.1', 'fourth', async () => 'ok', 50)).resolves.toBe('ok');
  });

  it('does not give up on a try that is merely queued behind quick work', async () => {
    const order: number[] = [];
    await Promise.all(
      [1, 2, 3].map((n) =>
        withSignInLock(
          '10.9.9.7',
          'same',
          async () => {
            await new Promise((r) => setTimeout(r, 20));
            order.push(n);
          },
          1000,
        ),
      ),
    );
    expect(order).toEqual([1, 2, 3]);
  });
});

describe('clearing every wait', () => {
  it('removes every row of the organization and no other, usernames and addresses alike', async () => {
    const [other] = await t.db.insert(organizations).values({ name: 'Other Co' }).returning();
    await recordWrongPassword(t.db, TEST_ORG_ID, 'a', '10.1.1.1', new Date());
    await recordWrongPassword(t.db, TEST_ORG_ID, 'b', '10.1.1.2', new Date());
    await recordWrongPassword(t.db, other!.id, 'a', '10.1.1.1', new Date());
    expect(await t.db.transaction((tx) => resetEverything(tx, TEST_ORG_ID))).toBe(4);
    expect(await t.db.select().from(signInThrottles)).toHaveLength(2);
  });
});
