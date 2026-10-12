import type { FastifyInstance } from 'fastify';
import { readRequest, type Reading } from '@manila/shared';
import type { Db } from '../../db/client.ts';
import { AppError } from '../../lib/errors.ts';
import { readDocument } from './service.ts';

/**
 * POST /api/reader/read: reads a file the person has just chosen or scanned and answers what it found. It stores nothing
 * and writes nothing (plan 3, D1). The multipart plugin is registered once by the documents routes, with the 50 MB limit
 * of an upload; these routes are registered after them.
 */
export function registerReader(app: FastifyInstance, db: Db): void {
  app.post('/api/reader/read', async (req): Promise<Reading> => {
    const ctx = app.requireRole(req, 'admin', 'filer');
    if (!req.isMultipart()) throw new AppError('VALIDATION', 'Send the file as a form upload.');
    let file: Buffer | undefined;
    let metaText = '{}';
    for await (const part of req.parts()) {
      if (part.type === 'file') file = await part.toBuffer();
      else if (part.fieldname === 'meta') {
        if (part.valueTruncated) throw new AppError('VALIDATION', 'The details of this request are too long.');
        metaText = String(part.value);
      }
    }
    if (!file) throw new AppError('VALIDATION', 'Choose a file to read.');
    let raw: unknown;
    try {
      raw = JSON.parse(metaText);
    } catch {
      throw new AppError('VALIDATION', 'The details of this request could not be read.');
    }
    const meta = readRequest.parse(raw);
    return readDocument(db, ctx, file, meta.source ? { source: meta.source } : {});
  });
}
