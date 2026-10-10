import type { FastifyInstance } from 'fastify';
import { AppError } from './errors.ts';

const READ_ONLY = new Set(['GET', 'HEAD', 'OPTIONS']);

function hostOf(value: string, isOrigin: boolean): string | null {
  try {
    return new URL(isOrigin ? value : `http://${value}`).host;
  } catch {
    return null;
  }
}

/**
 * Refuses a change (anything but GET, HEAD or OPTIONS) that a browser sent from another website: its Origin header
 * names a different host or port than the request's own Host, or the browser says Sec-Fetch-Site is cross-site.
 * A request with neither header (curl, tests, some same-origin fetches) is allowed. Register before the routes.
 */
export function registerSameOriginGuard(app: FastifyInstance): void {
  app.addHook('onRequest', async (req) => {
    if (READ_ONLY.has(req.method)) return;
    const origin = req.headers.origin;
    const fetchSite = req.headers['sec-fetch-site'];
    const foreignOrigin =
      typeof origin === 'string' && (hostOf(origin, true) === null || hostOf(origin, true) !== hostOf(req.headers.host ?? '', false));
    if (foreignOrigin || fetchSite === 'cross-site') {
      throw new AppError('FORBIDDEN', 'This request came from another website.');
    }
  });
}
