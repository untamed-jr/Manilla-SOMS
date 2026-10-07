import { readFileSync } from 'node:fs';
import Fastify, { type FastifyInstance } from 'fastify';
import { displayVersion } from '@manila/shared';

import type { Db } from './db/client.ts';
import { registerErrorHandler } from './lib/errors.ts';

export type { Db };

const rootPackage = JSON.parse(
  readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'),
) as { version: string };

export async function buildApp(opts: { db: Db; dataDir: string }): Promise<FastifyInstance> {
  void opts;
  const app = Fastify();
  registerErrorHandler(app);
  app.get('/api/health', async () => ({ ok: true, version: displayVersion(rootPackage.version) }));
  return app;
}
