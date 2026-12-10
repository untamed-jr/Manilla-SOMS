import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { auditEntries, organizations, signInThrottles, users } from '../db/schema.ts';
import type { Db } from '../db/client.ts';
import { closeTestDb, createTestDb, TEST_ORG_ID } from '../test/helpers.ts';
import { recordWrongPassword } from '../modules/auth/throttle.ts';
import { resetSignIn, runResetSignIn } from './reset-sign-in.ts';

let db: Db;
beforeEach(async () => {
  db = await createTestDb();
});
afterEach(async () => {
  vi.useRealTimers();
  await closeTestDb(db);
});

async function addUser(username: string, displayName = 'Ana Example') {
  const [u] = await db
    .insert(users)
    .values({ organizationId: TEST_ORG_ID, username, displayName, passwordHash: 'x', role: 'filer' })
    .returning();
  return u!;
}
async function wrongTries(name: string, address: string, n: number) {
  for (let i = 0; i < n; i++) await recordWrongPassword(db, TEST_ORG_ID, name, address, new Date());
}
const keys = async () => (await db.select().from(signInThrottles)).map((r) => `${r.kind}:${r.key}`).sort();

describe('the emergency command', () => {
  it('resets one username and leaves the rest', async () => {
    const ana = await addUser('ana');
    await wrongTries('ana', '10.0.0.1', 5);
    await wrongTries('bob', '10.0.0.2', 3);
    const message = await resetSignIn(db, { username: ' Ana ' });
    expect(message).toBe('Sign-in attempts reset for ana.');
    expect(await keys()).toEqual(['address:10.0.0.1', 'address:10.0.0.2', 'username:bob']);
    const [entry] = await db.select().from(auditEntries);
    expect(entry).toMatchObject({
      action: 'user.reset_sign_in',
      userId: null,
      userName: 'Server command',
      organizationId: TEST_ORG_ID,
      entityType: 'user',
      entityId: ana.id,
    });
    expect(entry!.summary).toContain('ana');
  });

  it('resets everything with --all: every username and address', async () => {
    await wrongTries('ana', '10.0.0.1', 5);
    await wrongTries('nobody', '10.0.0.2', 20);
    expect(await resetSignIn(db, { all: true })).toBe('Every sign-in wait is cleared.');
    expect(await keys()).toEqual([]);
    const [entry] = await db.select().from(auditEntries);
    expect(entry).toMatchObject({ action: 'user.reset_sign_in', userId: null, userName: 'Server command', organizationId: TEST_ORG_ID });
  });

  it('does not touch another organization', async () => {
    const [other] = await db.insert(organizations).values({ name: 'Other Co' }).returning();
    await recordWrongPassword(db, other!.id, 'ana', '10.0.0.1', new Date());
    await wrongTries('ana', '10.0.0.1', 1);
    await resetSignIn(db, { all: true });
    expect(await db.select().from(signInThrottles)).toHaveLength(2);
    expect((await db.select().from(signInThrottles))[0]!.organizationId).toBe(other!.id);
  });

  it('says so, and writes nothing, when there is nothing to reset', async () => {
    await addUser('ana');
    expect(await resetSignIn(db, { username: 'ana' })).toBe('There were no sign-in attempts to reset for ana.');
    expect(await resetSignIn(db, { all: true })).toBe('There were no sign-in waits to clear.');
    expect(await db.select().from(auditEntries)).toHaveLength(0);
  });

  it('reads its arguments: a username, or --all, and nothing else', async () => {
    await wrongTries('ana', '10.0.0.1', 5);
    await expect(runResetSignIn(db, [])).rejects.toMatchObject({
      message: expect.stringContaining('Usage: pnpm --filter @manila/server reset-sign-in <username>'),
    });
    await expect(runResetSignIn(db, ['ana', 'bob'])).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(runResetSignIn(db, ['--everything'])).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(await keys()).toHaveLength(2);
    expect(await runResetSignIn(db, ['ana'])).toBe('Sign-in attempts reset for ana.');
    await wrongTries('ana', '10.0.0.1', 5);
    expect(await runResetSignIn(db, ['--all'])).toBe('Every sign-in wait is cleared.');
  });

  it('takes a username that starts with a dash after --', async () => {
    await wrongTries('-odd', '10.0.0.1', 2);
    expect(await runResetSignIn(db, ['--', '-odd'])).toBe('Sign-in attempts reset for -odd.');
    await expect(runResetSignIn(db, ['-odd'])).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(runResetSignIn(db, ['--'])).rejects.toMatchObject({ code: 'VALIDATION' });
  });

  it('works when no organization exists yet', async () => {
    await db.delete(signInThrottles);
    await db.delete(organizations).where(eq(organizations.id, TEST_ORG_ID));
    await expect(resetSignIn(db, { all: true })).rejects.toMatchObject({
      message: 'Manila has no organization yet, so there is nothing to reset.',
    });
  });
});

describe('the command line', () => {
  const serverDir = fileURLToPath(new URL('../..', import.meta.url));
  const script = fileURLToPath(new URL('./reset-sign-in.ts', import.meta.url));
  const run = (args: string[], env: Record<string, string | undefined>) =>
    new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
      const child = execFile(
        process.execPath,
        ['--import', 'tsx', script, ...args],
        { cwd: serverDir, env: { ...process.env, ...env }, timeout: 60_000 },
        (_e, stdout, stderr) => resolve({ code: child.exitCode, stdout, stderr }),
      );
    });

  it('exits 1 with a plain message when the database cannot be reached', async () => {
    const r = await run(['--all'], { DATABASE_URL: 'postgres://nobody@127.0.0.1:1/none' });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('Could not reset sign-in attempts');
    expect(r.stderr).not.toMatch(/\n\s+at |Error:/);
  }, 90_000);

  it('exits 1 with a plain message for a badly written DATABASE_URL, and when it is missing', async () => {
    const bad = await run(['--all'], { DATABASE_URL: 'not a url at all' });
    expect(bad.code).toBe(1);
    expect(bad.stderr).not.toMatch(/\n\s+at /);
    const none = await run(['--all'], { DATABASE_URL: '' });
    expect(none.code).toBe(1);
    expect(none.stderr).toContain('DATABASE_URL is not set.');
  }, 90_000);

  it('prints the usage and exits 1 without a username', async () => {
    const r = await run([], { DATABASE_URL: 'postgres://nobody@127.0.0.1:1/none' });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('Usage: pnpm --filter @manila/server reset-sign-in <username>');
  }, 90_000);
});
