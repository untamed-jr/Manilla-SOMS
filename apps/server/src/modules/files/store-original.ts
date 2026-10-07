import { createHash } from 'node:crypto';
import type { Tx } from '../../db/client.ts';
import { lockContent } from './lock.ts';
import { putFile } from './store.ts';

/**
 * Saves an original for a document row that is about to be created in this transaction. Every caller that stores a
 * file and then adds a row for it (upload now; scans and the Inbox tray later) must use this inside its transaction.
 *
 * Take the content lock first, then save. putFile is safe to repeat and writes the file again if a permanent delete
 * from the Trash removed it after an earlier call, and the lock is held until the transaction ends, so a permanent
 * delete cannot remove the file before the new row exists. Callers may still call putFile before the transaction to
 * refuse a bad file early.
 */
export async function storeOriginal(tx: Tx, dataDir: string, buf: Buffer): Promise<Awaited<ReturnType<typeof putFile>>> {
  await lockContent(tx, createHash('sha256').update(buf).digest('hex'));
  return putFile(dataDir, buf);
}
