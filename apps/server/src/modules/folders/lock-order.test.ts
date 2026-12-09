import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeVendorName } from '@manila/shared';
import { folders, vendors, years } from '../../db/schema.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';
import { createFolder, updateFolder } from './service.ts';

// Records the order in which the two advisory locks are taken. Two transactions cannot overlap on the in-memory test
// database, so the order is what is checked here; the real overlap is checked against PostgreSQL itself (Plan 1b, Task 12).
const taken: string[] = [];
vi.mock('./vendor-folder.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./vendor-folder.ts')>();
  return {
    ...actual,
    lockVendorFolder: async (...args: Parameters<typeof actual.lockVendorFolder>) => {
      taken.push(`vendor-folder:${args[2]}:${args[3]}`);
      return actual.lockVendorFolder(...args);
    },
    lockFolderTitle: async (...args: Parameters<typeof actual.lockFolderTitle>) => {
      taken.push(`folder-name:${args[2]}:${args[3].toLowerCase()}`);
      return actual.lockFolderTitle(...args);
    },
  };
});

type T = Awaited<ReturnType<typeof createTestApp>>;
let t: T;
beforeEach(async () => {
  taken.length = 0;
  t = await createTestApp();
});
afterEach(async () => {
  await t.close();
});

async function marlowe() {
  await t.db.insert(years).values({ organizationId: TEST_ORG_ID, year: 2027 }).onConflictDoNothing();
  const [v] = await t.db
    .insert(vendors)
    .values({ organizationId: TEST_ORG_ID, name: 'Marlowe', nameKey: normalizeVendorName('Marlowe') })
    .returning();
  return v!;
}

describe('the order of the folder locks (vendor and year, then folder name)', () => {
  it('makes "+ New folder" with a vendor\'s spelling take the vendor\'s lock before the name lock', async () => {
    const { ctx } = await t.as('filer');
    const m = await marlowe();
    await createFolder(t.db, ctx, { year: 2027, title: 'Marlowe, Inc.' });
    expect(taken).toEqual([`vendor-folder:${m.id}:2027`, 'folder-name:2027:marlowe, inc.']);
  });

  it("takes no vendor lock for a name that is not a vendor's spelling", async () => {
    const { ctx } = await t.as('filer');
    await marlowe();
    await createFolder(t.db, ctx, { year: 2027, title: 'Tax papers' });
    expect(taken).toEqual(['folder-name:2027:tax papers']);
  });

  it("does the same when a hand-made folder is renamed to a vendor's spelling", async () => {
    const { ctx } = await t.as('admin');
    const m = await marlowe();
    const [f] = await t.db.insert(folders).values({ organizationId: TEST_ORG_ID, year: 2027, title: 'Misc' }).returning();
    await expect(updateFolder(t.db, ctx, f!.id, { title: 'Marlowe, Inc.' })).resolves.toMatchObject({ title: 'Marlowe, Inc.' });
    expect(taken).toEqual([`vendor-folder:${m.id}:2027`, 'folder-name:2027:marlowe, inc.']);
  });
});
