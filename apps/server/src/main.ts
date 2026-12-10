import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.ts';
import { loggerOptions } from './lib/logging.ts';
import { ImapConnector } from './modules/mail/imap.ts';
import { mailConfigFromEnv } from './modules/mail/config.ts';
import { runOwedMoves } from './modules/inbox/mover.ts';
import type { MailSetup } from './modules/inbox/routes.ts';
import { migrateDatabase, openDatabase } from './db/migrate.ts';
import { organizations } from './db/schema.ts';

const port = Number(process.env.PORT ?? 3000);
const dataDir = process.env.MANILA_DATA_DIR ?? './data';
const databaseUrl = process.env.DATABASE_URL;

function stop(message: string, error?: unknown): never {
  console.error(`Manila did not start. ${message}`);
  if (error) console.error(error);
  process.exit(1);
}

if (!databaseUrl) stop('DATABASE_URL is not set. It must hold the address of the database.');

const database = openDatabase(databaseUrl);
try {
  await migrateDatabase(database.db);
} catch (error) {
  await database.close().catch(() => {});
  stop('The database could not be brought up to date. Check that it is running and that DATABASE_URL is right.', error);
}

// The mailbox login comes from the server's settings. Missing or incomplete settings never stop Manila (spec 6.6):
// the tray says so, and the error names only the missing variable, never a value.
let mail: MailSetup = { connector: null };
try {
  const config = mailConfigFromEnv(process.env);
  if (config) mail = { connector: new ImapConnector(config), address: config.address };
} catch (error) {
  console.error((error as Error).message);
  mail = { connector: null, incomplete: true };
}

// The built screens are served when they exist (after `pnpm --filter @manila/web build`).
const webDir = process.env.MANILA_WEB_DIR ?? fileURLToPath(new URL('../../web/dist', import.meta.url));
const app = await buildApp({
  db: database.db,
  dataDir,
  webDir: existsSync(webDir) ? webDir : undefined,
  logger: loggerOptions(process.env.LOG_LEVEL),
  mail,
});

// The moves owed after a person's filing, finished every 60 seconds (plan D5). Never started here: only a filing creates one.
// A failure is logged by its kind only, never a subject, sender or anything from the mailbox.
const connector = mail.connector;
const retrier = connector
  ? setInterval(() => {
      void (async () => {
        try {
          for (const org of await database.db.select({ id: organizations.id }).from(organizations)) {
            await runOwedMoves(database.db, connector, org.id, new Date(), (kind) =>
              app.log.warn({ kind }, 'An owed email move did not happen yet.'),
            );
          }
        } catch {
          app.log.warn('The owed email moves could not be checked.');
        }
      })();
    }, 60_000)
  : null;
retrier?.unref();

app.addHook('onClose', async () => {
  if (retrier) clearInterval(retrier);
  await mail.connector?.close().catch(() => {});
  await database.close();
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    app.close().then(
      () => process.exit(0),
      (error: unknown) => {
        console.error(error);
        process.exit(1);
      },
    );
  });
}

try {
  await app.listen({ port, host: '0.0.0.0' });
} catch (error) {
  await app.close().catch(() => {});
  stop(`Port ${port} could not be used.`, error);
}
