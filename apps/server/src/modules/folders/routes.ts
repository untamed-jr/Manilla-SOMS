import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../db/client.ts';
import {
  createFolder,
  createFolderInput,
  deleteFolder,
  getFolder,
  listFolders,
  listVendors,
  listFoldersQuery,
  listYears,
  updateFolder,
  updateFolderInput,
  yearParams,
} from './service.ts';

const idParams = z.object({ id: z.uuid() });

export function registerFolders(app: FastifyInstance, db: Db): void {
  app.get('/api/years', async (req) => listYears(db, app.requireUser(req)));

  // For the vendor box's suggestions. Viewers never type a vendor.
  app.get('/api/vendors', async (req) => ({ vendors: await listVendors(db, app.requireRole(req, 'admin', 'filer')) }));

  app.get('/api/years/:year/folders', async (req) => {
    const ctx = app.requireUser(req);
    const { year } = yearParams.parse(req.params);
    return listFolders(db, ctx, year, listFoldersQuery.parse(req.query));
  });

  app.get('/api/folders/:id', async (req) => {
    const ctx = app.requireUser(req);
    const { id } = idParams.parse(req.params);
    return { folder: await getFolder(db, ctx, id) };
  });

  app.post('/api/folders', async (req) => {
    const ctx = app.requireRole(req, 'admin', 'filer');
    return { folder: await createFolder(db, ctx, createFolderInput.parse(req.body)) };
  });

  app.patch('/api/folders/:id', async (req) => {
    const ctx = app.requireRole(req, 'admin', 'filer');
    const { id } = idParams.parse(req.params);
    return { folder: await updateFolder(db, ctx, id, updateFolderInput.parse(req.body)) };
  });

  app.delete('/api/folders/:id', async (req) => {
    const ctx = app.requireRole(req, 'admin');
    const { id } = idParams.parse(req.params);
    await deleteFolder(db, ctx, id);
    return { ok: true };
  });
}
