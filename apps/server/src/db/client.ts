import { drizzle } from 'drizzle-orm/node-postgres';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import pg from 'pg';
import * as schema from './schema.ts';

/** Works for both the real PostgreSQL client and the in-memory test database. */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
/** Services take `Tx` for anything that writes, so the change and its audit entry share one transaction. */
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export function createDb(url: string): Db {
  return drizzle(new pg.Pool({ connectionString: url }), { schema });
}
