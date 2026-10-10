import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as argon2 from '@node-rs/argon2';
import { users } from '../../db/schema.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';
import { hashPassword } from './service.ts';

// Counts password checks.
vi.mock('@node-rs/argon2', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@node-rs/argon2')>();
  return { ...actual, verify: vi.fn(actual.verify) };
});
// Counting a wrong password takes 30 ms here. If a try could check its password while an earlier try is still being
// counted, a burst would get more than 5 checks even on the fast in-memory test database.
vi.mock('./throttle.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./throttle.ts')>();
  return {
    ...actual,
    recordWrongPassword: async (...args: Parameters<typeof actual.recordWrongPassword>) => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      return actual.recordWrongPassword(...args);
    },
  };
});
const checks = () => vi.mocked(argon2.verify).mock.calls.length;

let t: Awaited<ReturnType<typeof createTestApp>>;
beforeEach(async () => {
  t = await createTestApp();
});
afterEach(async () => {
  await t.close();
});

describe('sign-in slowdown: a burst when counting is slow', () => {
  it('still checks at most 5 passwords for a username, and 20 for an address', async () => {
    await t.db.insert(users).values({
      organizationId: TEST_ORG_ID,
      username: 'pat',
      displayName: 'Pat Example',
      passwordHash: await hashPassword('correct horse battery'),
      role: 'filer',
    });
    const send = (username: string, address: string) =>
      t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password: 'not the password' }, remoteAddress: address });

    let before = checks();
    const byUsername = await Promise.all(Array.from({ length: 30 }, () => send('pat', '10.0.0.1')));
    expect(checks() - before).toBe(5);
    expect(byUsername.filter((r) => r.statusCode === 401)).toHaveLength(4);
    expect(byUsername.filter((r) => r.statusCode === 429)).toHaveLength(26);

    before = checks();
    const byAddress = await Promise.all(Array.from({ length: 40 }, (_, i) => send(`g${i}`, '10.0.0.2')));
    expect(checks() - before).toBe(20);
    expect(byAddress.filter((r) => r.statusCode === 429)).toHaveLength(21);
  });
});
