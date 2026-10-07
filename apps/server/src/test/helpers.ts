import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { buildApp } from '../app.ts';
import type { Db } from '../db/client.ts';
import * as schema from '../db/schema.ts';

export const TEST_ORG_ID = '00000000-0000-4000-8000-000000000001';

const handles = new WeakMap<Db, PGlite>();

/** Closes the in-memory database made by createTestDb. Safe to call twice. */
export async function closeTestDb(db: Db): Promise<void> {
  const pg = handles.get(db);
  handles.delete(db);
  if (pg && !pg.closed) await pg.close();
}

/** A fresh in-memory database with migrations applied and one organization seeded. */
export async function createTestDb(): Promise<Db> {
  const pg = new PGlite();
  const db = drizzle(pg, { schema });
  handles.set(db, pg);
  await migrate(db, { migrationsFolder: fileURLToPath(new URL('../db/migrations', import.meta.url)) });
  await db.insert(schema.organizations).values({ id: TEST_ORG_ID, name: 'Test Organization' });
  return db;
}

export async function createTestApp(): Promise<{
  app: FastifyInstance;
  db: Db;
  dataDir: string;
  close(): Promise<void>;
}> {
  const dataDir = await mkdtemp(join(tmpdir(), 'manila-test-'));
  const db = await createTestDb();
  const app = await buildApp({ db, dataDir });
  return {
    app,
    db,
    dataDir,
    async close() {
      await app.close();
      await closeTestDb(db);
      await rm(dataDir, { recursive: true, force: true });
    },
  };
}
