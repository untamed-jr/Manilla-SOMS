import { sql } from 'drizzle-orm';
import type { Tx } from '../../db/client.ts';

/**
 * Takes a lock on one stored file's content, held until the transaction ends. A stored file is shared by every
 * document with the same fingerprint, so "save the file, then add a row" (upload) and "remove the row, then maybe
 * remove the file" (Trash) must take turns on it. Both sides take this lock first. Without it an upload of
 * identical content could find the file, skip writing it, and have a permanent delete remove it before the new row
 * exists. (The in-memory test database has one connection, so only the ordering logic can be tested, not the lock.)
 */
export async function lockContent(tx: Tx, sha256: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`file:${sha256}`}, 0))`);
}
