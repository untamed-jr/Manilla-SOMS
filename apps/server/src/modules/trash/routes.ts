import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { folderChoice } from '@manila/shared';
import type { Db } from '../../db/client.ts';
import { setSetting } from '../settings/service.ts';
import {
  TRASH_PROMPT_KEY,
  deleteFromTrash,
  emptyTrash,
  listTrash,
  removeUnusedFiles,
  restoreFromTrash,
  todayString,
} from './service.ts';

const idParams = z.object({ id: z.uuid() });

export function registerTrash(app: FastifyInstance, db: Db, dataDir: string): void {
  const cleanUp = async (req: { log: { warn: (o: object, m: string) => void } }, sha256s: string[]) => {
    const failed = await removeUnusedFiles(db, dataDir, sha256s);
    if (failed.length > 0) req.log.warn({ files: failed }, 'Some files could not be removed after a permanent delete');
  };

  app.get('/api/trash', async (req) => {
    const ctx = app.requireRole(req, 'admin', 'filer');
    return listTrash(db, ctx, todayString());
  });

  // Registered before the `:id` routes; the paths do not overlap.
  app.post('/api/trash/prompt-answered', async (req, reply) => {
    const ctx = app.requireRole(req, 'admin');
    await db.transaction((tx) => setSetting(tx, ctx, TRASH_PROMPT_KEY, todayString()));
    return reply.status(204).send();
  });

  app.post('/api/trash/:id/restore', async (req) => {
    const ctx = app.requireRole(req, 'admin', 'filer');
    const { id } = idParams.parse(req.params);
    // The body carries only the answers to the folder questions, so it may be empty.
    const choice = folderChoice.parse(req.body ?? {});
    return { document: await db.transaction((tx) => restoreFromTrash(tx, ctx, id, choice)) };
  });

  app.delete('/api/trash/:id', async (req, reply) => {
    const ctx = app.requireRole(req, 'admin');
    const { id } = idParams.parse(req.params);
    const { sha256s } = await db.transaction((tx) => deleteFromTrash(tx, ctx, id));
    await cleanUp(req, sha256s); // only after the commit
    return reply.status(204).send();
  });

  app.delete('/api/trash', async (req) => {
    const ctx = app.requireRole(req, 'admin');
    const { count, sha256s } = await db.transaction((tx) => emptyTrash(tx, ctx));
    await cleanUp(req, sha256s);
    return { deleted: count };
  });
}
