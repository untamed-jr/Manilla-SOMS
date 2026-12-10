import type { DocumentDto, UploadMeta, UploadResult } from '@manila/shared';
import type { Db, Tx } from '../../db/client.ts';
import type { Ctx } from '../../lib/context.ts';
import { putFile } from '../files/store.ts';
import { storeOriginal, storeOriginals } from '../files/store-original.ts';
import { checkScan, checkScanPart } from './scan.ts';
import { cleanFileName, createDocument, type DocumentOrigin } from './service.ts';
import { makeSplitPart, partName } from './split.ts';
import { earlierUpload } from './upload-key.ts';

/** What the file is known to be once it has been checked: its fingerprint, and for a scan its pages. */
export type CheckedFile = { sha256: string; pages: number | null };

/**
 * Saving a file as a document, the one path for an upload (`POST /api/documents`) and for filing from the Inbox tray.
 * Before anything is stored: a scan is checked (a PDF that opens, 1 to 50 pages) and a part of a PDF that holds several
 * documents is made, both in the guard; then `putFile` refuses a bad file early. Then one transaction: `before` (the
 * tray's mail-item lock and its already-filed check, first in the lock order), the upload key, `storeOriginal(s)` (the
 * content locks), `createDocument`, and `after` (the tray's filing row). `origin` says where the file came from, once it
 * is checked.
 */
export async function saveUpload(
  db: Db,
  ctx: Ctx,
  dataDir: string,
  file: { buffer: Buffer; name: string },
  meta: UploadMeta,
  origin: (checked: CheckedFile) => DocumentOrigin,
  hooks: { before?: (tx: Tx) => Promise<void>; after?: (tx: Tx, document: DocumentDto) => Promise<void> } = {},
): Promise<UploadResult> {
  checkScanPart(meta);
  const pages = meta.source === 'scan' ? (await checkScan(file.buffer)).pages : null;
  const part = meta.split ? await makeSplitPart(file.buffer, meta.split) : null;

  // The file is saved first, so a bad file is refused before anything else happens. If the transaction below
  // fails the stored copy stays, which is harmless (it is named by its fingerprint), but no document row is made.
  const { sha256 } = await putFile(dataDir, file.buffer); // early refusal of a bad file; storeOriginal below saves it for real
  const from = origin({ sha256, pages });
  return db.transaction(async (tx): Promise<UploadResult> => {
    await hooks.before?.(tx);
    // A repeat of an upload that was already saved (its reply was lost) gets that document back and saves nothing.
    // The upload-key lock comes before the content lock that storeOriginal takes.
    if (meta.uploadKey) {
      const earlier = await earlierUpload(tx, ctx, meta.uploadKey, sha256, meta.split ?? null);
      if (earlier) return { document: earlier, alreadySaved: true };
    }
    // Locks the content, then saves the file again, so a permanent delete in the Trash cannot remove it from under this row.
    // A part keeps its original too: both are locked and saved, and the row records where the part came from.
    let document: DocumentDto;
    if (part && meta.split) {
      const [, stored] = await storeOriginals(tx, dataDir, [file.buffer, part]);
      document = await createDocument(tx, ctx, stored!, partName(cleanFileName(file.name), meta.split.first, meta.split.last), meta, from);
    } else {
      const stored = await storeOriginal(tx, dataDir, file.buffer);
      document = await createDocument(tx, ctx, stored, file.name, meta, from);
    }
    await hooks.after?.(tx, document);
    return { document };
  });
}
