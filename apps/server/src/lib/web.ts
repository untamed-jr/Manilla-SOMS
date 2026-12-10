import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';

// The open email is a sandboxed srcdoc frame, which inherits this policy and can only tighten it. So the page allows style
// attributes and the hash of the frame's one fixed <style> block (from inbox/html.ts; web.test.ts checks they match), never
// any other inline <style>. Pictures stay 'self' and data: only.
const FRAME_STYLE_HASH = "'sha256-ZzrulrFF+YlYqeInRirCUGDxWoErsQGDa5ZDi3HjhGM='";

// The site runs over plain HTTP on the office network, so no HSTS and no upgrade-insecure-requests.
const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data:; " +
    `style-src 'self' ${FRAME_STYLE_HASH}; style-src-attr 'unsafe-inline'; ` +
    "object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
};

/** True for a page address a browser navigates to: no file extension, and the browser asked for HTML. */
function isPageRequest(url: string, accept: string | undefined): boolean {
  const path = url.split('?')[0] ?? '';
  const last = path.slice(path.lastIndexOf('/') + 1);
  return !last.includes('.') && (accept ?? '').includes('text/html');
}

/**
 * Serves the built web app. A page address such as /folders/123 gets index.html, so a reload still works.
 * Anything else that is not a real file, and every unknown /api path, gets the normal JSON not-found message.
 */
export async function registerWeb(app: FastifyInstance, webDir: string): Promise<void> {
  app.addHook('onSend', async (_req, reply) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) reply.header(name, value);
  });
  await app.register(fastifyStatic, {
    root: webDir,
    wildcard: false,
    cacheControl: false,
    setHeaders(res, path) {
      // Built files carry a hash in their name, so they can be kept for good; index.html must always be re-checked.
      const hashed = /[\\/]assets[\\/]/.test(path);
      res.header('Cache-Control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  });
  app.get('/*', (req, reply) => {
    const isApi = req.url === '/api' || req.url.startsWith('/api/') || req.url.startsWith('/api?');
    if (isApi || !isPageRequest(req.url, req.headers.accept)) return reply.callNotFound();
    return reply.header('Cache-Control', 'no-cache').sendFile('index.html');
  });
}
