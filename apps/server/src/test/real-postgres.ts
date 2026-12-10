// Optional "real PostgreSQL" mode for the server tests.
// Set MANILA_TEST_PG_URL to an admin connection (for example postgres://postgres:pw@localhost:5432/postgres) and every
// test gets its own throwaway database on that server instead of the in-memory one. Not set means the in-memory one.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import type { Db } from '../db/client.ts';
import * as schema from '../db/schema.ts';

export const adminUrl = process.env.MANILA_TEST_PG_URL?.trim() || undefined;

const migrationsFolder = fileURLToPath(new URL('../db/migrations', import.meta.url));
const open = new Map<Db, { pool: pg.Pool; name: string }>();
let template: Promise<string> | undefined;
let counter = 0;

/** The same URL pointing at another database name. */
function urlFor(name: string): string {
  const u = new URL(adminUrl!);
  u.pathname = `/${name}`;
  return u.toString();
}

async function admin<T>(run: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: adminUrl });
  await c.connect();
  try {
    return await run(c);
  } finally {
    await c.end();
  }
}

/**
 * A migrated template database, built once and shared by every test file. Its name carries a fingerprint of the
 * migrations, so a changed migration builds a new one. A lock makes parallel test files build it only once.
 */
function ensureTemplate(seed: (db: Db) => Promise<void>): Promise<string> {
  template ??= (async () => {
    const hash = createHash('sha256');
    for (const f of readdirSync(migrationsFolder)
      .filter((n) => n.endsWith('.sql'))
      .sort()) {
      hash.update(f).update(readFileSync(`${migrationsFolder}/${f}`));
    }
    hash.update(seed.toString());
    const name = `manila_tpl_${hash.digest('hex').slice(0, 12)}`;
    await admin(async (c) => {
      await c.query('SELECT pg_advisory_lock(7770001)');
      try {
        const found = await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
        if (found.rowCount) return;
        const building = `${name}_building`;
        await c.query(`DROP DATABASE IF EXISTS ${building} WITH (FORCE)`);
        await c.query(`CREATE DATABASE ${building}`);
        const pool = new pg.Pool({ connectionString: urlFor(building), max: 1 });
        const db = drizzle(pool, { schema });
        await migrate(db, { migrationsFolder });
        await seed(db);
        await pool.end();
        await c.query(`ALTER DATABASE ${building} RENAME TO ${name}`);
      } finally {
        await c.query('SELECT pg_advisory_unlock(7770001)');
      }
    });
    return name;
  })();
  return template;
}

/** A fresh database copied from the template. Always give it back with closeRealDb. */
export async function createRealDb(seed: (db: Db) => Promise<void>): Promise<Db> {
  const tpl = await ensureTemplate(seed);
  const name = `manila_t_${process.pid}_${Date.now().toString(36)}_${++counter}`;
  await admin((c) => c.query(`CREATE DATABASE ${name} TEMPLATE ${tpl}`));
  const pool = new pg.Pool({ connectionString: urlFor(name), max: 5 });
  const db = drizzle(pool, { schema });
  open.set(db, { pool, name });
  return db;
}

/** Closes the connections and drops the database. Safe to call twice. */
export async function closeRealDb(db: Db): Promise<void> {
  const entry = open.get(db);
  if (!entry) return;
  open.delete(db);
  await entry.pool.end();
  await admin((c) => c.query(`DROP DATABASE IF EXISTS ${entry.name} WITH (FORCE)`));
}

// A test that forgets to close its database still gets it dropped when its file finishes.
// Loaded only in this mode, because the end-to-end server (e2e/server.ts) also imports the test helpers outside Vitest.
if (adminUrl) {
  const { afterAll } = await import('vitest');
  afterAll(async () => void (await Promise.all([...open.keys()].map(closeRealDb))));
}
