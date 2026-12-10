import { pathToFileURL } from 'node:url';
import type { Db } from '../db/client.ts';
import { createDb } from '../db/client.ts';
import { users } from '../db/schema.ts';
import { and, eq } from 'drizzle-orm';
import { AppError } from '../lib/errors.ts';
import { loginOrgId } from '../modules/auth/service.ts';
import { resetEverything, resetUsername, usernameKey } from '../modules/auth/throttle.ts';
import { recordSystemAudit } from '../modules/audit/service.ts';

const USAGE =
  'Usage: pnpm --filter @manila/server reset-sign-in <username>   (or --all to clear every wait; -- <username> for a username that starts with a dash)';

/**
 * The emergency way out of a sign-in wait (for example when the only Admin is waiting). Run on the server.
 * Writes an audit entry from "Server command". Returns the sentence to print.
 */
export async function resetSignIn(db: Db, target: { username: string } | { all: true }): Promise<string> {
  const orgId = await loginOrgId(db);
  if (!orgId) throw new AppError('NOT_FOUND', 'Manila has no organization yet, so there is nothing to reset.');
  return db.transaction(async (tx) => {
    if ('all' in target) {
      const cleared = await resetEverything(tx, orgId);
      if (cleared === 0) return 'There were no sign-in waits to clear.';
      await recordSystemAudit(tx, orgId, {
        action: 'user.reset_sign_in',
        entityType: 'organization',
        entityId: orgId,
        summary: 'The server command cleared every sign-in wait',
      });
      return 'Every sign-in wait is cleared.';
    }
    const username = usernameKey(target.username);
    const cleared = await resetUsername(tx, orgId, username);
    if (cleared === 0) return `There were no sign-in attempts to reset for ${username}.`;
    const [person] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.organizationId, orgId), eq(users.username, username)));
    await recordSystemAudit(tx, orgId, {
      action: 'user.reset_sign_in',
      entityType: 'user',
      entityId: person?.id ?? username,
      summary: `The server command reset the sign-in attempts for ${username}`,
    });
    return `Sign-in attempts reset for ${username}.`;
  });
}

/** Reads the command line (`<username>` or `--all`) and runs the reset. */
export async function runResetSignIn(db: Db, args: string[]): Promise<string> {
  if (args.length === 1 && args[0] === '--all') return resetSignIn(db, { all: true });
  if (args.length === 1 && args[0] && !args[0].startsWith('-')) return resetSignIn(db, { username: args[0] });
  // A username that starts with a dash is written after "--", so it is not mistaken for an option.
  if (args.length === 2 && args[0] === '--' && args[1]) return resetSignIn(db, { username: args[1] });
  throw new AppError('VALIDATION', USAGE);
}

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('DATABASE_URL is not set.');
    process.exit(1);
  }
  let db: Db | undefined;
  try {
    db = createDb(databaseUrl);
    console.log(await runResetSignIn(db, process.argv.slice(2)));
  } catch (e) {
    // A plain sentence, never a stack trace (a database that cannot be reached is the usual cause of the second kind).
    console.error(e instanceof AppError ? e.message : 'Could not reset sign-in attempts. Is the database running and DATABASE_URL right?');
    process.exitCode = 1;
  } finally {
    await (db as unknown as { $client?: { end(): Promise<void> } } | undefined)?.$client?.end().catch(() => undefined);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
