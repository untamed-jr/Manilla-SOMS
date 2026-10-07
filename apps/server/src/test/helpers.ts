import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { buildApp } from '../app.ts';
import type { InjectOptions, LightMyRequestResponse } from 'fastify';
import type { Role } from '@manila/shared';
import type { Ctx } from '../lib/context.ts';
import { SESSION_COOKIE } from '../modules/auth/routes.ts';
import { hashPassword } from '../modules/auth/service.ts';
import type { Db } from '../db/client.ts';
import * as schema from '../db/schema.ts';

export const TEST_ORG_ID = '00000000-0000-4000-8000-000000000001';

const TEST_PASSWORD = 'test-password-123';
const handles = new WeakMap<Db, PGlite>();

/** Closes the in-memory database made by createTestDb. Safe to call twice. */
export async function closeTestDb(db: Db): Promise<void> {
  const pg = handles.get(db);
  handles.delete(db);
  if (pg && !pg.closed) await pg.close();
}

let snapshot: Promise<File | Blob> | undefined;

/** Migrates and seeds one database per process, then keeps its files in memory as a template. */
function buildSnapshot(): Promise<File | Blob> {
  return (async () => {
    const pg = new PGlite();
    const db = drizzle(pg, { schema });
    await migrate(db, { migrationsFolder: fileURLToPath(new URL('../db/migrations', import.meta.url)) });
    await db.insert(schema.organizations).values({ id: TEST_ORG_ID, name: 'Test Organization' });
    const dump = await pg.dumpDataDir('none');
    await pg.close();
    return dump;
  })();
}

/** A fresh in-memory database with migrations applied and one organization seeded. */
export async function createTestDb(): Promise<Db> {
  snapshot ??= buildSnapshot();
  const pg = new PGlite({ loadDataDir: await snapshot });
  const db = drizzle(pg, { schema });
  handles.set(db, pg);
  return db;
}

// Hashing is deliberately slow, so the fixed test password is hashed once per process.
let testPasswordHash: Promise<string> | undefined;

export async function createTestApp(): Promise<{
  app: FastifyInstance;
  db: Db;
  dataDir: string;
  /** Makes a user with this role, signs them in, and returns an injector that sends their session cookie. */
  as(role: Role): Promise<{ inject(opts: InjectOptions): Promise<LightMyRequestResponse>; ctx: Ctx }>;
  close(): Promise<void>;
}> {
  const dataDir = await mkdtemp(join(tmpdir(), 'manila-test-'));
  const db = await createTestDb();
  const app = await buildApp({ db, dataDir });
  let userCount = 0;
  return {
    app,
    db,
    dataDir,
    async as(role) {
      const username = `${role}-${++userCount}`;
      const password = TEST_PASSWORD;
      const displayName = `Test ${role} ${userCount}`;
      const [user] = await db
        .insert(schema.users)
        .values({ organizationId: TEST_ORG_ID, username, displayName, passwordHash: await (testPasswordHash ??= hashPassword(password)), role })
        .returning();
      const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } });
      const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE);
      if (res.statusCode !== 200 || !cookie) throw new Error('Test sign-in failed');
      return {
        ctx: { orgId: TEST_ORG_ID, user: { id: user!.id, name: displayName, role } },
        // Always sends this user's session cookie, replacing any cookie header the caller passes.
        inject: (opts) =>
          app.inject({ ...opts, headers: { ...opts.headers, cookie: `${SESSION_COOKIE}=${cookie.value}` } }),
      };
    },
    async close() {
      await app.close();
      await closeTestDb(db);
      await rm(dataDir, { recursive: true, force: true });
    },
  };
}
