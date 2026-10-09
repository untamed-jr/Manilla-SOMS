import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Role } from '@manila/shared';
import type { Db } from '../../db/client.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';
import { authenticate, login, logout, type Auth } from './service.ts';

export const SESSION_COOKIE = 'manila_session';

declare module 'fastify' {
  interface FastifyRequest {
    auth: Auth | null;
  }
  interface FastifyInstance {
    requireUser(req: FastifyRequest): Ctx;
    requireRole(req: FastifyRequest, ...roles: Role[]): Ctx;
  }
}

const loginBody = z.object({
  username: z.string().min(1).max(200),
  password: z.string().min(1).max(1000),
});

export function registerAuth(app: FastifyInstance, db: Db): void {
  app.decorateRequest('auth', null);

  // Runs before every route: a valid cookie identifies the user and refreshes the idle timer.
  app.addHook('onRequest', async (req) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token) req.auth = await authenticate(db, token);
  });

  app.decorate('requireUser', (req: FastifyRequest): Ctx => {
    if (!req.auth) throw new AppError('UNAUTHENTICATED', 'Please sign in.');
    return req.auth.ctx;
  });
  app.decorate('requireRole', (req: FastifyRequest, ...roles: Role[]): Ctx => {
    const ctx = app.requireUser(req);
    if (!roles.includes(ctx.user.role)) throw new AppError('FORBIDDEN', 'You do not have permission to do that.');
    return ctx;
  });

  app.post('/api/auth/login', async (req, reply) => {
    const body = loginBody.parse(req.body);
    const { token, user } = await login(db, body, req.ip, req.auth ?? undefined, (info, message) => req.log.warn(info, message));
    // No `secure` flag on purpose: Manila is served over plain HTTP on the office network and Tailscale.
    reply.setCookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', path: '/' });
    return { user };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    // No valid session (expired, unknown or none) means the person is already signed out: say so and clear the cookie.
    if (req.auth) await logout(db, req.auth.ctx, req.auth.sessionId);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/auth/me', async (req) => {
    const ctx = app.requireUser(req);
    return { user: { id: ctx.user.id, displayName: ctx.user.name, role: ctx.user.role } };
  });
}
