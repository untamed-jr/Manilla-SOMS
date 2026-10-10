import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { fileURLToPath } from 'node:url';
import * as schema from './schema.ts';

/** A pooled database for the running server, with a way to close the pool. */
export function openDatabase(url: string): { db: NodePgDatabase<typeof schema>; close(): Promise<void> } {
  const pool = new pg.Pool({ connectionString: url });
  return { db: drizzle(pool, { schema }), close: () => pool.end() };
}

/** Brings the database up to date. Safe to run on every start: finished steps are skipped. */
export function migrateDatabase(db: NodePgDatabase<typeof schema>): Promise<void> {
  return migrate(db, { migrationsFolder: fileURLToPath(new URL('./migrations', import.meta.url)) });
}
