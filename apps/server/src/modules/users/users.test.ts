import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { auditEntries, organizations, sessions, users } from '../../db/schema.ts';
import { createTestApp, createTestDb, closeTestDb, TEST_ORG_ID } from '../../test/helpers.ts';
import { createAdmin } from '../../cli/create-admin.ts';
import { updateUser } from './service.ts';

type T = Awaited<ReturnType<typeof createTestApp>>;
let t: T;

beforeEach(async () => {
  t = await createTestApp();
});
afterEach(async () => {
  await t.close();
});

const PASSWORD = 'a-long-enough-password';

async function login(username: string, password: string) {
  return t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } });
}

describe('user management', () => {
  it('lets an admin create a filer who can then sign in', async () => {
    const admin = await t.as('admin');
    const res = await admin.inject({
      method: 'POST',
      url: '/api/users',
      payload: { username: '  Pat.Filer ', displayName: 'Pat Filer', password: PASSWORD, role: 'filer' },
    });
    expect(res.statusCode).toBe(200);
    const created = res.json().user;
    expect(created).toMatchObject({ username: 'pat.filer', displayName: 'Pat Filer', role: 'filer', active: true });
    expect(res.body).not.toMatch(/hash/i);

    const signIn = await login('PAT.filer', PASSWORD);
    expect(signIn.statusCode).toBe(200);
    expect(signIn.json().user.role).toBe('filer');

    const list = await admin.inject({ method: 'GET', url: '/api/users' });
    expect(list.statusCode).toBe(200);
    expect(list.json().users.map((u: { username: string }) => u.username)).toContain('pat.filer');
    expect(list.body).not.toMatch(/hash/i);
  });

  it('refuses user management to filers and viewers', async () => {
    for (const role of ['filer', 'viewer'] as const) {
      const who = await t.as(role);
      expect((await who.inject({ method: 'GET', url: '/api/users' })).statusCode).toBe(403);
      const post = await who.inject({
        method: 'POST',
        url: '/api/users',
        payload: { username: 'x', displayName: 'X', password: PASSWORD, role: 'viewer' },
      });
      expect(post.statusCode).toBe(403);
      const patch = await who.inject({ method: 'PATCH', url: `/api/users/${who.ctx.user.id}`, payload: { displayName: 'Y' } });
      expect(patch.statusCode).toBe(403);
    }
    expect((await t.app.inject({ method: 'GET', url: '/api/users' })).statusCode).toBe(401);
  });

  it('rejects passwords shorter than 12 characters', async () => {
    const admin = await t.as('admin');
    const res = await admin.inject({
      method: 'POST',
      url: '/api/users',
      payload: { username: 'short', displayName: 'Short', password: '12345678901', role: 'filer' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION');

    const target = await t.as('filer');
    const patch = await admin.inject({ method: 'PATCH', url: `/api/users/${target.ctx.user.id}`, payload: { password: 'tooshort' } });
    expect(patch.statusCode).toBe(400);
    expect(patch.json().error.code).toBe('VALIDATION');
  });

  it('rejects a duplicate username with a clear message', async () => {
    const admin = await t.as('admin');
    const payload = { username: 'dup', displayName: 'Dup', password: PASSWORD, role: 'viewer' };
    expect((await admin.inject({ method: 'POST', url: '/api/users', payload })).statusCode).toBe(200);
    const again = await admin.inject({ method: 'POST', url: '/api/users', payload: { ...payload, username: 'DUP' } });
    expect(again.statusCode).toBe(400);
    expect(again.json().error.code).toBe('VALIDATION');
    expect(again.json().error.message).toMatch(/already/i);
  });

  it('will not deactivate or demote the last active admin', async () => {
    const admin = await t.as('admin');
    const id = admin.ctx.user.id;
    const deactivate = await admin.inject({ method: 'PATCH', url: `/api/users/${id}`, payload: { active: false } });
    expect(deactivate.statusCode).toBe(400);
    expect(deactivate.json().error.code).toBe('VALIDATION');
    const demote = await admin.inject({ method: 'PATCH', url: `/api/users/${id}`, payload: { role: 'filer' } });
    expect(demote.statusCode).toBe(400);
    expect(demote.json().error.code).toBe('VALIDATION');
    const [row] = await t.db.select().from(users).where(eq(users.id, id));
    expect(row).toMatchObject({ role: 'admin', active: true });

    // With a second active admin, one can step down; the remaining one then cannot.
    const other = await t.as('admin');
    const ok = await admin.inject({ method: 'PATCH', url: `/api/users/${other.ctx.user.id}`, payload: { role: 'filer' } });
    expect(ok.statusCode).toBe(200);
    const last = await admin.inject({ method: 'PATCH', url: `/api/users/${id}`, payload: { role: 'filer' } });
    expect(last.statusCode).toBe(400);
  });

  it('keeps one admin when two admins demote each other at the same time', async () => {
    const a = await t.as('admin');
    const b = await t.as('admin');
    const results = await Promise.allSettled([
      updateUser(t.db, a.ctx, b.ctx.user.id, { active: false }),
      updateUser(t.db, b.ctx, a.ctx.user.id, { active: false }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const admins = await t.db.select().from(users).where(eq(users.role, 'admin'));
    expect(admins.filter((u) => u.active)).toHaveLength(1);
  });

  it('signs a user out everywhere when deactivated', async () => {
    const admin = await t.as('admin');
    const filer = await t.as('filer');
    await login('filer-2', 'test-password-123'); // a second session for the same user
    expect(await t.db.select().from(sessions).where(eq(sessions.userId, filer.ctx.user.id))).toHaveLength(2);

    const res = await admin.inject({ method: 'PATCH', url: `/api/users/${filer.ctx.user.id}`, payload: { active: false } });
    expect(res.statusCode).toBe(200);
    expect(res.json().user.active).toBe(false);
    expect(await t.db.select().from(sessions).where(eq(sessions.userId, filer.ctx.user.id))).toHaveLength(0);
    expect((await filer.inject({ method: 'GET', url: '/api/auth/me' })).statusCode).toBe(401);
    expect((await login('filer-2', 'test-password-123')).statusCode).toBe(401);
  });

  it('signs a user out everywhere when an admin sets a new password', async () => {
    const admin = await t.as('admin');
    const filer = await t.as('filer');
    const res = await admin.inject({
      method: 'PATCH',
      url: `/api/users/${filer.ctx.user.id}`,
      payload: { password: 'brand-new-password-1' },
    });
    expect(res.statusCode).toBe(200);
    expect(await t.db.select().from(sessions).where(eq(sessions.userId, filer.ctx.user.id))).toHaveLength(0);
    expect((await login('filer-2', 'test-password-123')).statusCode).toBe(401);
    expect((await login('filer-2', 'brand-new-password-1')).statusCode).toBe(200);
  });

  it('only touches users in the same organization', async () => {
    const admin = await t.as('admin');
    const [other] = await t.db.insert(organizations).values({ name: 'Other' }).returning();
    const [outsider] = await t.db
      .insert(users)
      .values({ organizationId: other!.id, username: 'outsider', displayName: 'Out', passwordHash: 'x', role: 'filer' })
      .returning();
    const res = await admin.inject({ method: 'PATCH', url: `/api/users/${outsider!.id}`, payload: { active: false } });
    expect(res.statusCode).toBe(404);
    const list = await admin.inject({ method: 'GET', url: '/api/users' });
    expect(list.body).not.toContain('outsider');
  });

  it('audits user.create and user.update without storing passwords', async () => {
    const admin = await t.as('admin');
    const created = await admin.inject({
      method: 'POST',
      url: '/api/users',
      payload: { username: 'aud', displayName: 'Aud', password: PASSWORD, role: 'viewer' },
    });
    const id = created.json().user.id;
    await admin.inject({
      method: 'PATCH',
      url: `/api/users/${id}`,
      payload: { displayName: 'Aud Two', role: 'filer', password: 'another-long-password' },
    });

    const entries = await t.db.select().from(auditEntries).where(eq(auditEntries.entityId, id));
    const create = entries.find((e) => e.action === 'user.create');
    const update = entries.find((e) => e.action === 'user.update');
    expect(create).toBeDefined();
    expect(update).toBeDefined();
    expect(create!.userId).toBe(admin.ctx.user.id);
    expect(update!.before).toMatchObject({ displayName: 'Aud', role: 'viewer' });
    expect(update!.after).toMatchObject({ displayName: 'Aud Two', role: 'filer', passwordChanged: true });
    const dump = JSON.stringify(entries);
    expect(dump).not.toContain(PASSWORD);
    expect(dump).not.toContain('another-long-password');
    expect(dump).not.toMatch(/argon2|passwordHash|password_hash/i);
  });
});

describe('create-admin', () => {
  it('creates the first organization and an admin, and audits it', async () => {
    const db = await createTestDb();
    try {
      await db.delete(organizations);
      const result = await createAdmin(db, { username: ' Boss ', displayName: 'The Boss', password: PASSWORD, organizationName: 'Acme' });
      expect(result.username).toBe('boss');
      const [org] = await db.select().from(organizations);
      expect(org!.name).toBe('Acme');
      const [u] = await db.select().from(users);
      expect(u).toMatchObject({ username: 'boss', role: 'admin', active: true, organizationId: org!.id });
      expect(u!.passwordHash).not.toContain(PASSWORD);
      const audit = await db.select().from(auditEntries);
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ action: 'user.create', entityId: u!.id, organizationId: org!.id });
      expect(JSON.stringify(audit)).not.toContain(PASSWORD);
    } finally {
      await closeTestDb(db);
    }
  });

  it('uses the existing organization and rejects short passwords and duplicates', async () => {
    const db = await createTestDb();
    try {
      await createAdmin(db, { username: 'boss', displayName: 'Boss', password: PASSWORD, organizationName: 'Ignored' });
      const [u] = await db.select().from(users);
      expect(u!.organizationId).toBe(TEST_ORG_ID);
      expect(await db.select().from(organizations)).toHaveLength(1);
      await expect(createAdmin(db, { username: 'x', displayName: 'X', password: 'short', organizationName: 'A' })).rejects.toMatchObject({
        code: 'VALIDATION',
      });
      await expect(
        createAdmin(db, { username: 'BOSS', displayName: 'X', password: PASSWORD, organizationName: 'A' }),
      ).rejects.toMatchObject({ code: 'VALIDATION' });
    } finally {
      await closeTestDb(db);
    }
  });
});

describe('create-admin without a keyboard', () => {
  it('prints a plain message and exits 1, with no stack trace', async () => {
    const serverDir = fileURLToPath(new URL('../../..', import.meta.url));
    const script = fileURLToPath(new URL('../../cli/create-admin.ts', import.meta.url));
    const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
      const child = execFile(
        process.execPath,
        ['--import', 'tsx', script, 'boss', 'The Boss'],
        { cwd: serverDir, env: { ...process.env, DATABASE_URL: 'postgres://nobody@127.0.0.1:1/none' }, timeout: 60_000 },
        (_err, stdout, stderr) => resolve({ code: child.exitCode, stdout, stderr }),
      );
      child.stdin?.end(); // a pipe, not a keyboard
    });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('This command needs a keyboard to ask for the password');
    expect(result.stderr).not.toMatch(/\n\s+at |Error:/);
  }, 90_000);
});
