import { readFileSync } from 'node:fs';
import cookie from '@fastify/cookie';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { displayVersion } from '@manila/shared';

import type { Db } from './db/client.ts';
import { registerErrorHandler } from './lib/errors.ts';
import { registerSameOriginGuard } from './lib/same-origin.ts';
import { registerWeb } from './lib/web.ts';
import { registerAudit } from './modules/audit/routes.ts';
import { registerAuth } from './modules/auth/routes.ts';
import { registerBundles } from './modules/bundles/routes.ts';
import { registerDocuments } from './modules/documents/routes.ts';
import { registerInbox, type MailSetup } from './modules/inbox/routes.ts';
import { registerFolders } from './modules/folders/routes.ts';
import { registerOpenBills } from './modules/open-bills/routes.ts';
import { registerReader } from './modules/reader/routes.ts';
import { registerSettings } from './modules/settings/routes.ts';
import { registerTrash } from './modules/trash/routes.ts';
import { registerUsers } from './modules/users/routes.ts';

export type { Db };

const rootPackage = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')) as { version: string };

export async function buildApp(opts: {
  db: Db;
  dataDir: string;
  webDir?: string;
  /** Fastify logger settings; left out (no logging) in tests. */
  logger?: FastifyServerOptions['logger'];
  /** The shared mailbox of this installation (one per installation, not per organization). Left out: the tray says it is not set up. */
  mail?: MailSetup;
}): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts.logger ?? false });
  registerErrorHandler(app);
  registerSameOriginGuard(app);
  await app.register(cookie);
  registerAuth(app, opts.db);
  registerAudit(app, opts.db);
  registerUsers(app, opts.db);
  registerFolders(app, opts.db);
  await registerDocuments(app, opts.db, opts.dataDir);
  registerReader(app, opts.db);
  registerOpenBills(app, opts.db);
  registerBundles(app, opts.db, opts.dataDir, opts.mail?.connector ?? null);
  registerSettings(app, opts.db);
  registerInbox(app, opts.db, opts.mail ?? { connector: null }, opts.dataDir);
  registerTrash(app, opts.db, opts.dataDir);
  app.get('/api/health', async () => ({ ok: true, version: displayVersion(rootPackage.version) }));
  // Last, so the web app never shadows an /api route. Left out when there is no built web app (tests, development).
  if (opts.webDir) await registerWeb(app, opts.webDir);
  return app;
}
