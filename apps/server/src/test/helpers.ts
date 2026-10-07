import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp, type Db } from '../app.ts';

export async function createTestApp(): Promise<{
  app: FastifyInstance;
  db: Db;
  dataDir: string;
  close(): Promise<void>;
}> {
  const dataDir = await mkdtemp(join(tmpdir(), 'manila-test-'));
  const db: Db = undefined; // stub until Task 2
  const app = await buildApp({ db, dataDir });
  return {
    app,
    db,
    dataDir,
    async close() {
      await app.close();
      await rm(dataDir, { recursive: true, force: true });
    },
  };
}
