import { createHash } from 'node:crypto';
import type { Tx } from '../../db/client.ts';
import { lockContent } from './lock.ts';
import { putFile } from './store.ts';

declare const lockedBrand: unique symbol;

/**
 * A file saved by storeOriginal, under the content lock of the caller's transaction. Only storeOriginal makes one, so a
 * caller that adds a document row (createDocument) cannot be handed a file that was saved without the lock.
 */
export type StoredOriginal = Awaited<ReturnType<typeof putFile>> & { readonly [lockedBrand]: true };

/**
 * Saves an original for a document row that is about to be created in this transaction. Every caller that stores a
 * file and then adds a row for it (uploads and scans now; the Inbox tray later) must use this inside its transaction.
 *
 * Take the content lock first, then save. putFile is safe to repeat and writes the file again if a permanent delete
 * from the Trash removed it after an earlier call, and the lock is held until the transaction ends, so a permanent
 * delete cannot remove the file before the new row exists. Callers may still call putFile before the transaction to
 * refuse a bad file early.
 */
export async function storeOriginal(tx: Tx, dataDir: string, buf: Buffer): Promise<StoredOriginal> {
  await lockContent(tx, createHash('sha256').update(buf).digest('hex'));
  return (await putFile(dataDir, buf)) as StoredOriginal;
}
