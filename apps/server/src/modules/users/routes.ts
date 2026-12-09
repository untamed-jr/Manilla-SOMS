import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../db/client.ts';
import {
  createUser,
  createUserInput,
  listUsers,
  resetAllSignInWaits,
  resetSignInAttempts,
  updateUser,
  updateUserInput,
} from './service.ts';

const idParams = z.object({ id: z.uuid() });

export function registerUsers(app: FastifyInstance, db: Db): void {
  app.get('/api/users', async (req) => {
    const ctx = app.requireRole(req, 'admin');
    return await listUsers(db, ctx);
  });

  app.post('/api/users', async (req) => {
    const ctx = app.requireRole(req, 'admin');
    return { user: await createUser(db, ctx, createUserInput.parse(req.body)) };
  });

  app.patch('/api/users/:id', async (req) => {
    const ctx = app.requireRole(req, 'admin');
    const { id } = idParams.parse(req.params);
    return { user: await updateUser(db, ctx, id, updateUserInput.parse(req.body)) };
  });

  app.post('/api/users/reset-all-sign-in', async (req) => {
    const ctx = app.requireRole(req, 'admin');
    await resetAllSignInWaits(db, ctx);
    return { ok: true };
  });

  app.post('/api/users/:id/reset-sign-in', async (req) => {
    const ctx = app.requireRole(req, 'admin');
    const { id } = idParams.parse(req.params);
    await resetSignInAttempts(db, ctx, id);
    return { ok: true };
  });
}
