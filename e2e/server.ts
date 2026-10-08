/**
 * The server the end-to-end tests run against. FOR TESTS ONLY: it is not part of any build, it uses a throwaway
 * in-memory database and a throwaway data folder, and it refuses to start when NODE_ENV is "production".
 *
 * It serves the built screens from apps/web/dist (run `pnpm --filter @manila/web build` first, or use `pnpm e2e`)
 * on http://127.0.0.1:4317, with three people already set up. These passwords are test-only and mean nothing elsewhere:
 *
 *   e2e-admin   Admin    password: e2e-test-password-1
 *   e2e-filer   Filer    password: e2e-test-password-1
 *   e2e-viewer  Viewer   password: e2e-test-password-1
 */
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../apps/server/src/app.ts';
import * as schema from '../apps/server/src/db/schema.ts';
import { hashPassword } from '../apps/server/src/modules/auth/service.ts';
import { closeTestDb, createTestDb, TEST_ORG_ID } from '../apps/server/src/test/helpers.ts';

if (process.env.NODE_ENV === 'production') {
  console.error('The end-to-end test server must never run in production.');
  process.exit(1);
}

const PORT = 4317;
const PASSWORD = 'e2e-test-password-1';
const webDir = fileURLToPath(new URL('../apps/web/dist', import.meta.url));
if (!existsSync(join(webDir, 'index.html'))) {
  console.error('The screens are not built. Run "pnpm --filter @manila/web build" first.');
  process.exit(1);
}

const db = await createTestDb();
const dataDir = await mkdtemp(join(tmpdir(), 'manila-e2e-'));
const passwordHash = await hashPassword(PASSWORD);
await db.insert(schema.users).values(
  (['admin', 'filer', 'viewer'] as const).map((role) => ({
    organizationId: TEST_ORG_ID,
    username: `e2e-${role}`,
    displayName: `E2E ${role[0]!.toUpperCase()}${role.slice(1)}`,
    passwordHash,
    role,
  })),
);

// Manila asks before it creates a vendor or a folder (spec 5.7). Until the screens ask those questions (Plan 1b,
// Task 4), the journeys file under vendors and a folder that already exist.
const [permobil] = await db
  .insert(schema.vendors)
  .values([
    { organizationId: TEST_ORG_ID, name: 'Permobil', nameKey: 'permobil' },
    { organizationId: TEST_ORG_ID, name: 'Trash Test Co', nameKey: 'trash test' },
  ])
  .returning();
await db.insert(schema.years).values({ organizationId: TEST_ORG_ID, year: 2027 });
await db.insert(schema.folders).values({ organizationId: TEST_ORG_ID, year: 2027, title: 'Permobil', vendorId: permobil!.id });

const app = await buildApp({ db, dataDir, webDir });
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await app.close();
  await closeTestDb(db);
  await rm(dataDir, { recursive: true, force: true });
  process.exit(0);
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void stop());
await app.listen({ port: PORT, host: '127.0.0.1' });
console.log(`E2E server ready on http://127.0.0.1:${PORT}`);
