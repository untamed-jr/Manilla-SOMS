import type { FastifyInstance } from 'fastify';
import multipart from '@fastify/multipart';
import { z } from 'zod';
import {
  clearHoldInput,
  fileDirectlyInput,
  patchDocumentInput,
  setHoldInput,
  setPermanentInput,
  uploadMeta,
  type UploadResult,
} from '@manila/shared';
import type { Db } from '../../db/client.ts';
import { AppError } from '../../lib/errors.ts';
import { MAX_UPLOAD_BYTES, openFile, putFile } from '../files/store.ts';
import { storeOriginal, storeOriginals } from '../files/store-original.ts';
import { moveToTrash } from '../trash/service.ts';
import { fileDirectly } from './file-directly.ts';
import { updateDocument } from './edit.ts';
import { clearHold, setHold } from './hold.ts';
import { setPermanent } from './permanent.ts';
import { checkScan, checkScanPart, originOf } from './scan.ts';
import { cleanFileName, createDocument, getDocumentFile } from './service.ts';
import { makeSplitPart, partName } from './split.ts';
import { earlierUpload } from './upload-key.ts';

const idParams = z.object({ id: z.uuid() });

/** Content-Disposition: a plain ASCII fallback plus the real name encoded (RFC 5987). Inline unless a download is asked for. */
export function contentDisposition(name: string, kind: 'inline' | 'attachment' = 'inline'): string {
  const ascii = name.replace(/[^ -~]/g, '_').replace(/["\\%;]/g, '_');
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

export async function registerDocuments(app: FastifyInstance, db: Db, dataDir: string): Promise<void> {
  await app.register(multipart, {
    // One file plus the `meta` field. fileSize makes a bigger file fail with 413 before anything is stored.
    limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 5, parts: 8, fieldSize: 64 * 1024 },
  });

  app.post('/api/documents', async (req): Promise<UploadResult> => {
    const ctx = app.requireRole(req, 'admin', 'filer');
    if (!req.isMultipart()) throw new AppError('VALIDATION', 'Send the file and its details as a form upload.');

    let file: { buffer: Buffer; name: string } | undefined;
    let metaText: string | undefined;
    for await (const part of req.parts()) {
      if (part.type === 'file') {
        file = { buffer: await part.toBuffer(), name: part.filename };
      } else if (part.fieldname === 'meta') {
        if (part.valueTruncated) throw new AppError('VALIDATION', 'The details of this document are too long.');
        metaText = String(part.value);
      }
    }
    if (!file) throw new AppError('VALIDATION', 'Choose a file to upload.');
    if (metaText === undefined) throw new AppError('VALIDATION', 'The details of this document are missing.');
    let raw: unknown;
    try {
      raw = JSON.parse(metaText);
    } catch {
      throw new AppError('VALIDATION', 'The details of this document could not be read.');
    }
    const meta = uploadMeta.parse(raw);
    checkScanPart(meta);
    // A scan is checked before anything is stored: a PDF that opens, not locked, 1 to 50 pages.
    const pages = meta.source === 'scan' ? (await checkScan(file.buffer)).pages : null;
    // A part of a PDF that holds several documents is made, in the guard, before anything is stored.
    const part = meta.split ? await makeSplitPart(file.buffer, meta.split) : null;

    // The file is saved first, so a bad file is refused before anything else happens. If the transaction below
    // fails the stored copy stays, which is harmless (it is named by its fingerprint), but no document row is made.
    const { sha256 } = await putFile(dataDir, file.buffer); // early refusal of a bad file; storeOriginal below saves it for real
    const origin = originOf(meta, pages, sha256);
    return db.transaction(async (tx): Promise<UploadResult> => {
      // A repeat of an upload that was already saved (its reply was lost) gets that document back and saves nothing.
      // The upload-key lock comes first, before the content lock that storeOriginal takes.
      if (meta.uploadKey) {
        const earlier = await earlierUpload(tx, ctx, meta.uploadKey, sha256, meta.split ?? null);
        if (earlier) return { document: earlier, alreadySaved: true };
      }
      // Locks the content, then saves the file again, so a permanent delete in the Trash cannot remove it from under this row.
      // A part keeps its original too: both are locked and saved, and the row records where the part came from.
      if (part && meta.split) {
        const [, stored] = await storeOriginals(tx, dataDir, [file.buffer, part]);
        return {
          document: await createDocument(
            tx,
            ctx,
            stored!,
            partName(cleanFileName(file.name), meta.split.first, meta.split.last),
            meta,
            origin,
          ),
        };
      }
      const stored = await storeOriginal(tx, dataDir, file.buffer);
      return { document: await createDocument(tx, ctx, stored, file.name, meta, origin) };
    });
  });

  app.patch('/api/documents/:id', async (req) => {
    const ctx = app.requireRole(req, 'admin', 'filer');
    const { id } = idParams.parse(req.params);
    const input = patchDocumentInput.parse(req.body);
    // { document, moved, bundleAmountsChanged }: where it moved, and whether a bundle's amounts changed unchecked.
    return db.transaction((tx) => updateDocument(tx, ctx, id, input));
  });

  // The Permanent tag has its own route: it is allowed in a closed year, and removing it needs both confirmations (spec 5.1a).
  app.post('/api/documents/:id/permanent', async (req) => {
    const ctx = app.requireRole(req, 'admin', 'filer');
    const { id } = idParams.parse(req.params);
    const input = setPermanentInput.parse(req.body);
    return db.transaction((tx) => setPermanent(tx, ctx, id, input));
  });

  // The DO NOT PAY hold on an open bill, and clearing it with how it was settled.
  app.post('/api/documents/:id/hold', async (req) => {
    const ctx = app.requireRole(req, 'admin', 'filer');
    const { id } = idParams.parse(req.params);
    const input = setHoldInput.parse(req.body);
    return db.transaction((tx) => setHold(tx, ctx, id, input));
  });

  app.post('/api/documents/:id/clear-hold', async (req) => {
    const ctx = app.requireRole(req, 'admin', 'filer');
    const { id } = idParams.parse(req.params);
    const input = clearHoldInput.parse(req.body);
    return db.transaction((tx) => clearHold(tx, ctx, id, input));
  });

  // One-click File directly from Open Bills. The body carries only the answers to the questions, so it may be empty.
  app.post('/api/documents/:id/file-directly', async (req) => {
    const ctx = app.requireRole(req, 'admin', 'filer');
    const { id } = idParams.parse(req.params);
    const input = fileDirectlyInput.parse(req.body ?? {});
    return db.transaction((tx) => fileDirectly(tx, ctx, id, input));
  });

  app.get('/api/documents/:id/file', async (req, reply) => {
    const ctx = app.requireUser(req);
    const { id } = idParams.parse(req.params);
    const doc = await getDocumentFile(db, ctx, id);
    // Headers are built before the file is opened, so a failure here cannot leave a file handle open.
    reply
      .header('content-type', doc.mime)
      .header('content-disposition', contentDisposition(doc.originalName))
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', 'private, no-store');
    return reply.send(openFile(dataDir, doc.sha256));
  });

  // The uploaded PDF a part was split from. Admins and Filers only: it holds every page of the upload, including pages of
  // documents a Viewer may not see (an open bill, the Trash). 404 for a document not split.
  app.get('/api/documents/:id/original', async (req, reply) => {
    const ctx = app.requireRole(req, 'admin', 'filer');
    const { id } = idParams.parse(req.params);
    const { original } = await getDocumentFile(db, ctx, id);
    if (!original) throw new AppError('NOT_FOUND', 'This document was not made from another file.');
    reply
      .header('content-type', 'application/pdf')
      .header('content-disposition', contentDisposition(original.originalName))
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', 'private, no-store');
    return reply.send(openFile(dataDir, original.sha256));
  });

  app.delete('/api/documents/:id', async (req, reply) => {
    const ctx = app.requireRole(req, 'admin', 'filer');
    const { id } = idParams.parse(req.params);
    await db.transaction((tx) => moveToTrash(tx, ctx, id));
    return reply.status(204).send();
  });
}
