import { readFileSync } from 'node:fs';
import Fastify, { type FastifyInstance } from 'fastify';
import { displayVersion } from '@manila/shared';

/** Placeholder until Task 2 adds the real database client. */
export type Db = unknown;

const rootPackage = JSON.parse(
  readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'),
) as { version: string };

export async function buildApp(opts: { db: Db; dataDir: string }): Promise<FastifyInstance> {
  void opts;
  const app = Fastify();
  app.get('/api/health', async () => ({ ok: true, version: displayVersion(rootPackage.version) }));
  return app;
}
