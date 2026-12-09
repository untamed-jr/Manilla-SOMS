import { asc } from 'drizzle-orm';
import { pathToFileURL } from 'node:url';
import type { Db } from '../db/client.ts';
import { createDb } from '../db/client.ts';
import { organizations } from '../db/schema.ts';
import { AppError } from '../lib/errors.ts';
import { hashPassword } from '../modules/auth/service.ts';
import { createUserInput, insertUser, MIN_PASSWORD_LENGTH } from '../modules/users/service.ts';

/** Creates an admin in the first organization (making the organization if there is none). */
export async function createAdmin(
  db: Db,
  input: { username: string; displayName: string; password: string; organizationName?: string },
): Promise<{ id: string; username: string }> {
  const parsed = createUserInput.safeParse({ ...input, role: 'admin' });
  if (!parsed.success) {
    const message = parsed.error.issues.map((i) => i.message).join(' ');
    throw new AppError('VALIDATION', message, parsed.error.issues);
  }
  const passwordHash = await hashPassword(parsed.data.password);
  return db.transaction(async (tx) => {
    let [org] = await tx
      .select({ id: organizations.id })
      .from(organizations)
      .orderBy(asc(organizations.createdAt), asc(organizations.id))
      .limit(1);
    if (!org) {
      [org] = await tx
        .insert(organizations)
        .values({ name: input.organizationName?.trim() || 'My Company' })
        .returning({ id: organizations.id });
    }
    const user = await insertUser(tx, org!.id, parsed.data, passwordHash);
    return { id: user.id, username: user.username };
  });
}

/** Reads one line from the terminal without showing what is typed. */
function askHidden(question: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    if (!stdin.isTTY)
      return reject(
        new AppError('VALIDATION', 'This command needs a keyboard to ask for the password. Run it in a terminal window you can type in.'),
      );
    process.stdout.write(question);
    let value = '';
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n' || ch === '\u0004') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', onData);
          process.stdout.write('\n');
          return resolve(value);
        }
        if (ch === '\u0003') {
          stdin.setRawMode(false);
          process.stdout.write('\n');
          process.exit(130);
        }
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

async function main(): Promise<void> {
  const [username, displayName] = process.argv.slice(2);
  if (!username || !displayName) {
    console.error('Usage: pnpm --filter @manila/server create-admin <username> <displayName>');
    process.exit(1);
  }
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('DATABASE_URL is not set.');
    process.exit(1);
  }
  let password: string;
  try {
    password = await askHidden('Password: ');
  } catch (e) {
    console.error(e instanceof AppError ? e.message : 'Could not read the password.');
    process.exit(1);
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    console.error(`The password needs at least ${MIN_PASSWORD_LENGTH} characters.`);
    process.exit(1);
  }
  if (password !== (await askHidden('Type the password again: '))) {
    console.error('The two passwords do not match.');
    process.exit(1);
  }
  const db = createDb(databaseUrl);
  try {
    const created = await createAdmin(db, { username, displayName, password, organizationName: process.env.ORGANIZATION_NAME });
    console.log(`Created the admin "${created.username}". They can sign in now.`);
  } catch (e) {
    console.error(e instanceof AppError ? e.message : e);
    process.exitCode = 1;
  } finally {
    await (db as unknown as { $client: { end(): Promise<void> } }).$client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
