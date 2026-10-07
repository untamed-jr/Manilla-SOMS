import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { auditEntries, bundles, documents, folders, organizations, vendorAliases, vendors, years } from '../../db/schema.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';
import { ensureVendorFolder, ensureYear, isFolderEmpty, resolveVendor } from './service.ts';

type T = Awaited<ReturnType<typeof createTestApp>>;
let t: T;

beforeEach(async () => {
  t = await createTestApp();
});
afterEach(async () => {
  await t.close();
});

async function ctx() {
  return (await t.as('admin')).ctx;
}

async function makeFolder(year: number, title: string, vendorId: string | null = null) {
  await t.db.insert(years).values({ organizationId: TEST_ORG_ID, year }).onConflictDoNothing();
  const [row] = await t.db.insert(folders).values({ organizationId: TEST_ORG_ID, year, title, vendorId }).returning();
  return row!;
}

async function makeDoc(
  userId: string,
  folderId: string | null,
  extra: Partial<typeof documents.$inferInsert> = {},
) {
  const [row] = await t.db
    .insert(documents)
    .values({
      organizationId: TEST_ORG_ID,
      sha256: 'a'.repeat(64),
      mime: 'application/pdf',
      sizeBytes: 10,
      originalName: 'x.pdf',
      type: 'misc',
      source: 'upload',
      location: 'folder',
      folderId,
      createdBy: userId,
      ...extra,
    })
    .returning();
  return row!;
}

describe('vendors, years and folders', () => {
  it('resolves name variants to one vendor and one folder per year', async () => {
    const c = await ctx();
    const ids = new Set<string>();
    const folderIds = new Set<string>();
    for (const name of ['Permobil', 'PERMOBIL ', 'permobil', 'Permobil, Inc.', 'Permobil  Inc']) {
      await t.db.transaction(async (tx) => {
        const v = await resolveVendor(tx, c, name);
        ids.add(v.id);
        folderIds.add((await ensureVendorFolder(tx, c, v.id, 2026)).id);
      });
    }
    expect(ids.size).toBe(1);
    expect(folderIds.size).toBe(1);
    const [v] = await t.db.select().from(vendors);
    expect(v!.name).toBe('Permobil'); // the name as first typed
    expect(v!.nameKey).toBe('permobil');
    expect(await t.db.select().from(folders)).toHaveLength(1);
  });

  it('resolves through an alias and keeps vendors separate per organization key', async () => {
    const c = await ctx();
    const { vendorAliases } = await import('../../db/schema.ts');
    const v = await t.db.transaction((tx) => resolveVendor(tx, c, 'Permobil'));
    await t.db.insert(vendorAliases).values({ organizationId: TEST_ORG_ID, vendorId: v.id, aliasKey: 'pmi' });
    const again = await t.db.transaction((tx) => resolveVendor(tx, c, 'PMI '));
    expect(again.id).toBe(v.id);
    const other = await t.db.transaction((tx) => resolveVendor(tx, c, 'Other Vendor'));
    expect(other.id).not.toBe(v.id);
  });

  it('refuses an empty vendor name', async () => {
    const c = await ctx();
    await expect(t.db.transaction((tx) => resolveVendor(tx, c, '   '))).rejects.toMatchObject({ code: 'VALIDATION' });
  });

  // The in-memory database runs one query at a time, so this checks the find-or-create logic for repeated and
  // overlapping calls, not true parallelism. Real parallel behaviour is covered only by the carry-over to run on PostgreSQL.
  it('finds the same vendor and folder for many overlapping requests with name variants', async () => {
    const c = await ctx();
    const names = ['Acme Supply', 'ACME SUPPLY ', 'acme supply, Inc.', 'Acme  Supply', 'acme supply'];
    const results = await Promise.all(
      names.flatMap((n) =>
        [0, 1].map(() =>
          t.db.transaction(async (tx) => {
            const v = await resolveVendor(tx, c, n);
            const f = await ensureVendorFolder(tx, c, v.id, 2026);
            return { v: v.id, f: f.id };
          }),
        ),
      ),
    );
    expect(new Set(results.map((r) => r.v)).size).toBe(1);
    expect(new Set(results.map((r) => r.f)).size).toBe(1);
    expect(await t.db.select().from(vendors)).toHaveLength(1);
    expect(await t.db.select().from(folders)).toHaveLength(1);
    expect(await t.db.select().from(years)).toHaveLength(1);
  });

  it('creates the year the first time something needs it', async () => {
    const c = await ctx();
    expect(await t.db.select().from(years)).toHaveLength(0);
    await t.db.transaction((tx) => ensureYear(tx, c, 2027));
    await t.db.transaction((tx) => ensureYear(tx, c, 2027));
    const rows = await t.db.select().from(years);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ year: 2027, status: 'open' });

    const v = await t.db.transaction((tx) => resolveVendor(tx, c, 'Zed'));
    await t.db.transaction((tx) => ensureVendorFolder(tx, c, v.id, 2028));
    expect((await t.db.select().from(years)).map((y) => y.year).sort()).toEqual([2027, 2028]);
  });

  it('does not create a new folder in a closed year but returns an existing one', async () => {
    const c = await ctx();
    const v = await t.db.transaction((tx) => resolveVendor(tx, c, 'Zed'));
    const existing = await t.db.transaction((tx) => ensureVendorFolder(tx, c, v.id, 2025));
    await t.db.update(years).set({ status: 'closed' }).where(eq(years.year, 2025));
    expect((await t.db.transaction((tx) => ensureVendorFolder(tx, c, v.id, 2025))).id).toBe(existing.id);
    const v2 = await t.db.transaction((tx) => resolveVendor(tx, c, 'New Vendor'));
    await expect(t.db.transaction((tx) => ensureVendorFolder(tx, c, v2.id, 2025))).rejects.toMatchObject({
      code: 'YEAR_CLOSED',
    });
  });

  it('lists years newest first with folder counts', async () => {
    const a = await t.as('viewer');
    await makeFolder(2025, 'A');
    await makeFolder(2026, 'B');
    await makeFolder(2026, 'C');
    const res = await a.inject({ method: 'GET', url: '/api/years' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([
      { year: 2026, status: 'open', folderCount: 2 },
      { year: 2025, status: 'open', folderCount: 1 },
    ]);
  });

  it('lists folders A to Z, ignoring case, and filters by q and letter', async () => {
    const a = await t.as('viewer');
    for (const title of ['zeta', 'Alpha Co', 'beta', 'Apex', 'ALPHA', 'Gamma Alpha']) await makeFolder(2026, title);
    await makeFolder(2025, 'Other year');
    const get = async (qs = '') => {
      const res = await a.inject({ method: 'GET', url: `/api/years/2026/folders${qs}` });
      expect(res.statusCode).toBe(200);
      return res.json().map((f: { title: string }) => f.title);
    };
    expect(await get()).toEqual(['Alpha Co', 'ALPHA', 'Apex', 'beta', 'Gamma Alpha', 'zeta'].sort((x, y) => x.toLowerCase().localeCompare(y.toLowerCase())));
    expect((await get()).map((s: string) => s.toLowerCase())).toEqual(['alpha', 'alpha co', 'apex', 'beta', 'gamma alpha', 'zeta']);
    expect((await get('?q=ALPHA')).map((s: string) => s.toLowerCase())).toEqual(['alpha', 'alpha co', 'gamma alpha']);
    expect(await get('?q=%25')).toEqual([]);
    expect((await get('?letter=a')).map((s: string) => s.toLowerCase())).toEqual(['alpha', 'alpha co', 'apex']);
    expect(await get('?letter=Z')).toEqual(['zeta']);
  });

  it('reports item counts, last filed date and archived flag', async () => {
    const a = await t.as('admin');
    const f = await makeFolder(2026, 'Counted');
    const empty = await makeFolder(2026, 'Empty');
    await makeDoc(a.ctx.user.id, f.id, { docDate: '2026-03-05' });
    await makeDoc(a.ctx.user.id, f.id, { docDate: '2026-12-31' });
    const [b] = await t.db
      .insert(bundles)
      .values({ organizationId: TEST_ORG_ID, vendorId: (await t.db.insert(vendors).values({ organizationId: TEST_ORG_ID, name: 'V', nameKey: 'v' }).returning())[0]!.id, folderId: f.id, createdBy: a.ctx.user.id })
      .returning();
    await makeDoc(a.ctx.user.id, null, { location: 'bundle', bundleId: b!.id, type: 'invoice', docDate: '2026-04-01' });
    const res = await a.inject({ method: 'GET', url: '/api/years/2026/folders' });
    const rows = res.json();
    expect(rows.find((r: { id: string }) => r.id === f.id)).toMatchObject({
      title: 'Counted',
      vendorId: null,
      itemCount: 3,
      lastFiledOn: '2026-12-31',
      archived: false,
    });
    expect(rows.find((r: { id: string }) => r.id === empty.id)).toMatchObject({ itemCount: 0, lastFiledOn: null });
  });

  it('reads one folder with its year, for any signed-in role', async () => {
    const a = await t.as('admin');
    const f = await makeFolder(2026, 'Counted');
    await makeFolder(2026, 'Hidden');
    await makeDoc(a.ctx.user.id, f.id, { docDate: '2026-03-05' });
    await t.db.update(folders).set({ archivedAt: new Date() }).where(eq(folders.title, 'Hidden'));
    for (const role of ['admin', 'filer', 'viewer'] as const) {
      const who = await t.as(role);
      const res = await who.inject({ method: 'GET', url: `/api/folders/${f.id}` });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ folder: { id: f.id, title: 'Counted', year: 2026, vendorId: null, archived: false, itemCount: 1 } });
    }
    // An archived folder can still be read, so it can be restored.
    const [hidden] = await t.db.select().from(folders).where(eq(folders.title, 'Hidden'));
    const res = await a.inject({ method: 'GET', url: `/api/folders/${hidden!.id}` });
    expect(res.json().folder).toMatchObject({ archived: true, itemCount: 0 });
  });

  it('answers 404 for an unknown folder or one in another organization, and 401 when signed out', async () => {
    const OTHER = '00000000-0000-4000-8000-000000000002';
    await t.db.insert(organizations).values({ id: OTHER, name: 'Other Org' });
    await t.db.insert(years).values({ organizationId: OTHER, year: 2026 });
    const [theirs] = await t.db.insert(folders).values({ organizationId: OTHER, year: 2026, title: 'Theirs' }).returning();
    const a = await t.as('viewer');
    for (const id of [theirs!.id, '11111111-1111-4111-8111-111111111111']) {
      const res = await a.inject({ method: 'GET', url: `/api/folders/${id}` });
      expect(res.statusCode).toBe(404);
      expect(res.json().error.code).toBe('NOT_FOUND');
    }
    expect((await a.inject({ method: 'GET', url: '/api/folders/not-an-id' })).statusCode).toBe(400);
    expect((await t.app.inject({ method: 'GET', url: `/api/folders/${theirs!.id}` })).statusCode).toBe(401);
  });

  it('hides archived folders unless asked', async () => {
    const a = await t.as('filer');
    const f = await makeFolder(2026, 'Old');
    await makeFolder(2026, 'Current');
    const patch = await a.inject({ method: 'PATCH', url: `/api/folders/${f.id}`, payload: { archived: true } });
    expect(patch.statusCode).toBe(200);
    const shown = await a.inject({ method: 'GET', url: '/api/years/2026/folders' });
    expect(shown.json().map((x: { title: string }) => x.title)).toEqual(['Current']);
    const arch = await a.inject({ method: 'GET', url: '/api/years/2026/folders?archived=true' });
    expect(arch.json().map((x: { title: string; archived: boolean }) => [x.title, x.archived])).toEqual([['Old', true]]);
  });

  it('lets a filer create, rename and archive but not delete', async () => {
    const a = await t.as('filer');
    const created = await a.inject({ method: 'POST', url: '/api/folders', payload: { year: 2026, title: '  Contracts ' } });
    expect(created.statusCode).toBe(200);
    expect(created.json().folder).toMatchObject({ title: 'Contracts', vendorId: null, archived: false, itemCount: 0, lastFiledOn: null });
    const id = created.json().folder.id;
    const renamed = await a.inject({ method: 'PATCH', url: `/api/folders/${id}`, payload: { title: 'Leases' } });
    expect(renamed.json().folder.title).toBe('Leases');
    const archived = await a.inject({ method: 'PATCH', url: `/api/folders/${id}`, payload: { archived: true } });
    expect(archived.json().folder.archived).toBe(true);
    const del = await a.inject({ method: 'DELETE', url: `/api/folders/${id}` });
    expect(del.statusCode).toBe(403);
    expect(await t.db.select().from(folders).where(eq(folders.id, id))).toHaveLength(1);
  });

  it('trims titles and refuses empty or duplicate ones', async () => {
    const a = await t.as('filer');
    const post = (title: string, year = 2026) => a.inject({ method: 'POST', url: '/api/folders', payload: { year, title } });
    expect((await post('   ')).statusCode).toBe(400);
    expect((await post('Leases')).statusCode).toBe(200);
    const dup = await post(' LEASES ');
    expect(dup.statusCode).toBe(400);
    expect(dup.json().error.code).toBe('VALIDATION');
    expect(dup.json().error.message).toBe('A folder called "LEASES" already exists in 2026.');
    expect((await post('Leases', 2027)).statusCode).toBe(200);
    const other = (await post('Other')).json().folder.id;
    const clash = await a.inject({ method: 'PATCH', url: `/api/folders/${other}`, payload: { title: 'leases' } });
    expect(clash.statusCode).toBe(400);
    expect((await a.inject({ method: 'PATCH', url: `/api/folders/${other}`, payload: { title: '  ' } })).statusCode).toBe(400);
    expect((await a.inject({ method: 'PATCH', url: `/api/folders/${other}`, payload: {} })).statusCode).toBe(400);
    // Renaming to a different case of its own title is allowed.
    expect((await a.inject({ method: 'PATCH', url: `/api/folders/${other}`, payload: { title: 'OTHER' } })).statusCode).toBe(200);
  });

  it('creates the year when a folder is made in a new year', async () => {
    const a = await t.as('filer');
    await a.inject({ method: 'POST', url: '/api/folders', payload: { year: 2031, title: 'New' } });
    expect((await t.db.select().from(years)).map((y) => y.year)).toEqual([2031]);
  });

  it('refuses changes to folders in a closed year', async () => {
    const a = await t.as('admin');
    const f = await makeFolder(2025, 'Locked');
    await t.db.update(years).set({ status: 'closed' }).where(eq(years.year, 2025));
    const expectClosed = (res: { statusCode: number; json(): { error: { code: string } } }) => {
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('YEAR_CLOSED');
    };
    expectClosed(await a.inject({ method: 'POST', url: '/api/folders', payload: { year: 2025, title: 'New' } }));
    expectClosed(await a.inject({ method: 'PATCH', url: `/api/folders/${f.id}`, payload: { title: 'Renamed' } }));
    expectClosed(await a.inject({ method: 'PATCH', url: `/api/folders/${f.id}`, payload: { archived: true } }));
    expectClosed(await a.inject({ method: 'DELETE', url: `/api/folders/${f.id}` }));
    // Browsing still works.
    expect((await a.inject({ method: 'GET', url: '/api/years/2025/folders' })).statusCode).toBe(200);
  });

  it('deletes an empty folder', async () => {
    const a = await t.as('admin');
    const f = await makeFolder(2026, 'Empty');
    const res = await a.inject({ method: 'DELETE', url: `/api/folders/${f.id}` });
    expect(res.statusCode).toBe(200);
    expect(await t.db.select().from(folders)).toHaveLength(0);
    expect((await a.inject({ method: 'DELETE', url: `/api/folders/${f.id}` })).statusCode).toBe(404);
  });

  it('refuses to delete a folder holding a document', async () => {
    const a = await t.as('admin');
    const f = await makeFolder(2026, 'Full');
    await makeDoc(a.ctx.user.id, f.id);
    const res = await a.inject({ method: 'DELETE', url: `/api/folders/${f.id}` });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('FOLDER_NOT_EMPTY');
  });

  it('refuses to delete a folder whose only document is in the Trash', async () => {
    const a = await t.as('admin');
    const f = await makeFolder(2026, 'Was full');
    await makeDoc(a.ctx.user.id, null, { location: 'trash', trashedFrom: { location: 'folder', folderId: f.id } });
    expect(await t.db.transaction((tx) => isFolderEmpty(tx, a.ctx, f.id))).toBe(false);
    const res = await a.inject({ method: 'DELETE', url: `/api/folders/${f.id}` });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('FOLDER_NOT_EMPTY');
  });

  it('refuses to delete a folder holding a bundle or a Permanent document', async () => {
    const a = await t.as('admin');
    const [v] = await t.db.insert(vendors).values({ organizationId: TEST_ORG_ID, name: 'V', nameKey: 'v' }).returning();
    const withBundle = await makeFolder(2026, 'Bundled', v!.id);
    await t.db.insert(bundles).values({ organizationId: TEST_ORG_ID, vendorId: v!.id, folderId: withBundle.id, createdBy: a.ctx.user.id });
    const withPermanent = await makeFolder(2026, 'Permanent');
    await makeDoc(a.ctx.user.id, withPermanent.id, { permanent: true });
    for (const f of [withBundle, withPermanent]) {
      const res = await a.inject({ method: 'DELETE', url: `/api/folders/${f.id}` });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('FOLDER_NOT_EMPTY');
    }
    const unrelated = await makeFolder(2026, 'Unrelated');
    await makeDoc(a.ctx.user.id, null, { location: 'trash', trashedFrom: { location: 'folder', folderId: withBundle.id } });
    expect(await t.db.transaction((tx) => isFolderEmpty(tx, a.ctx, unrelated.id))).toBe(true);
  });

  describe('Permanent documents carried into later years', () => {
    async function setup() {
      const a = await t.as('admin');
      const [v] = await t.db.insert(vendors).values({ organizationId: TEST_ORG_ID, name: 'Permobil', nameKey: 'permobil' }).returning();
      const old = await makeFolder(2027, 'Permobil', v!.id);
      const later = await makeFolder(2028, 'Permobil', v!.id);
      return { a, v: v!, old, later };
    }
    const countIn = async (a: Awaited<ReturnType<typeof setup>>['a'], year: number, title: string) =>
      ((await a.inject({ method: 'GET', url: `/api/years/${year}/folders` })).json() as { title: string; itemCount: number }[]).find(
        (f) => f.title === title,
      )?.itemCount;

    it('counts a Permanent document shown from an earlier year, refuses Delete, and frees the folder when it is gone', async () => {
      const { a, v, old, later } = await setup();
      const w9 = await makeDoc(a.ctx.user.id, old.id, { permanent: true, vendorId: v.id });
      expect(await countIn(a, 2028, 'Permobil')).toBe(1);
      expect((await a.inject({ method: 'GET', url: `/api/folders/${later.id}` })).json().folder.itemCount).toBe(1);
      expect(await t.db.transaction((tx) => isFolderEmpty(tx, a.ctx, later.id))).toBe(false);
      const res = await a.inject({ method: 'DELETE', url: `/api/folders/${later.id}` });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('FOLDER_NOT_EMPTY');
      expect(await t.db.select().from(folders).where(eq(folders.id, later.id))).toHaveLength(1);
      await t.db.delete(documents).where(eq(documents.id, w9.id));
      expect(await countIn(a, 2028, 'Permobil')).toBe(0);
      expect((await a.inject({ method: 'DELETE', url: `/api/folders/${later.id}` })).statusCode).toBe(200);
    });

    it('counts a document untagged earlier only up to the year the tag came off', async () => {
      const { a, v, old, later } = await setup();
      const w9 = await makeDoc(a.ctx.user.id, old.id, { permanent: false, permanentUntilYear: 2028, vendorId: v.id });
      expect(await countIn(a, 2028, 'Permobil')).toBe(1);
      expect((await a.inject({ method: 'DELETE', url: `/api/folders/${later.id}` })).statusCode).toBe(409);
      await t.db.update(documents).set({ permanentUntilYear: 2027 }).where(eq(documents.id, w9.id));
      expect(await countIn(a, 2028, 'Permobil')).toBe(0);
      expect((await a.inject({ method: 'DELETE', url: `/api/folders/${later.id}` })).statusCode).toBe(200);
    });

    it('carries by title for a folder without a vendor, never into the same or an earlier year, and ignores the Trash', async () => {
      const a = await t.as('admin');
      const old = await makeFolder(2027, 'Contracts');
      const same = await makeFolder(2027, 'contracts');
      const earlier = await makeFolder(2026, 'Contracts');
      const later = await makeFolder(2028, 'CONTRACTS');
      const other = await makeFolder(2028, 'Other');
      await makeDoc(a.ctx.user.id, old.id, { permanent: true });
      expect(await countIn(a, 2028, 'CONTRACTS')).toBe(1);
      expect(await countIn(a, 2028, 'Other')).toBe(0);
      expect(await countIn(a, 2027, 'contracts')).toBe(0);
      expect(await countIn(a, 2026, 'Contracts')).toBe(0);
      expect(await t.db.transaction((tx) => isFolderEmpty(tx, a.ctx, other.id))).toBe(true);
      expect(await t.db.transaction((tx) => isFolderEmpty(tx, a.ctx, same.id))).toBe(true);
      expect(await t.db.transaction((tx) => isFolderEmpty(tx, a.ctx, earlier.id))).toBe(true);
      await t.db.update(documents).set({ location: 'trash', folderId: null, trashedFrom: { location: 'folder', folderId: old.id } });
      expect(await t.db.transaction((tx) => isFolderEmpty(tx, a.ctx, later.id))).toBe(true);
    });
  });

  describe('one vendor, one folder per year', () => {
    const fileFor = (c: Awaited<ReturnType<typeof ctx>>, name: string, year: number) =>
      t.db.transaction(async (tx) => {
        const v = await resolveVendor(tx, c, name);
        return { vendor: v, folder: await ensureVendorFolder(tx, c, v.id, year) };
      });

    it('treats the new title of a renamed vendor folder as another spelling of the same vendor', async () => {
      const a = await t.as('admin');
      const first = await fileFor(a.ctx, 'Invacare', 2026);
      const res = await a.inject({ method: 'PATCH', url: `/api/folders/${first.folder.id}`, payload: { title: 'Invacare Corporation USA' } });
      expect(res.statusCode).toBe(200);
      const [alias] = await t.db.select().from(vendorAliases);
      expect(alias).toMatchObject({ vendorId: first.vendor.id, aliasKey: 'invacare corporation usa' });
      const again = await fileFor(a.ctx, 'Invacare Corporation USA', 2026);
      expect(again.vendor.id).toBe(first.vendor.id);
      expect(again.folder.id).toBe(first.folder.id);
      expect(await t.db.select().from(vendors)).toHaveLength(1);
      expect(await t.db.select().from(folders)).toHaveLength(1);
      // The old spelling still works, and later years open a folder under the vendor's own name.
      expect((await fileFor(a.ctx, 'INVACARE', 2026)).folder.id).toBe(first.folder.id);
      const next = await fileFor(a.ctx, 'Invacare Corporation USA', 2027);
      expect(next.vendor.id).toBe(first.vendor.id);
      expect(next.folder.title).toBe('Invacare');
      const [entry] = await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'folder.rename'));
      expect(entry).toMatchObject({ before: { title: 'Invacare' }, after: { title: 'Invacare Corporation USA', alias: 'invacare corporation usa' } });
    });

    it('adds no alias when the new title is the vendor\'s own spelling, and none for a custom folder', async () => {
      const a = await t.as('admin');
      const first = await fileFor(a.ctx, 'Invacare', 2026);
      await a.inject({ method: 'PATCH', url: `/api/folders/${first.folder.id}`, payload: { title: 'Invacare, Inc.' } });
      const custom = await makeFolder(2026, 'Notes');
      await a.inject({ method: 'PATCH', url: `/api/folders/${custom.id}`, payload: { title: 'Notes 2' } });
      expect(await t.db.select().from(vendorAliases)).toHaveLength(0);
    });

    it('refuses to rename a vendor folder to a name that belongs to another vendor', async () => {
      const a = await t.as('admin');
      const one = await fileFor(a.ctx, 'Invacare', 2026);
      await a.inject({ method: 'PATCH', url: `/api/folders/${one.folder.id}`, payload: { title: 'Invacare USA' } });
      const two = await fileFor(a.ctx, 'Medline', 2026);
      for (const title of ['Invacare Inc', 'INVACARE USA, Inc.']) {
        const res = await a.inject({ method: 'PATCH', url: `/api/folders/${two.folder.id}`, payload: { title } });
        expect(res.statusCode).toBe(400);
        expect(res.json().error.code).toBe('VALIDATION');
        expect(res.json().error.message).toMatch(/another vendor/);
      }
      expect((await t.db.select().from(folders).where(eq(folders.id, two.folder.id)))[0]!.title).toBe('Medline');
      expect(await t.db.select().from(vendorAliases)).toHaveLength(1);
      expect(await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'folder.rename'))).toHaveLength(1);
    });

    it('files a vendor invoice into a custom folder with the same title instead of making a second one', async () => {
      const a = await t.as('admin');
      const custom = await makeFolder(2026, 'Medline');
      const archivedCustom = await makeFolder(2026, 'Archived Co');
      await t.db.update(folders).set({ archivedAt: new Date() }).where(eq(folders.id, archivedCustom.id));
      const m = await fileFor(a.ctx, 'MEDLINE ', 2026);
      expect(m.folder.id).toBe(custom.id);
      expect(m.folder.vendorId).toBe(m.vendor.id);
      expect((await fileFor(a.ctx, 'archived co', 2026)).folder.id).toBe(archivedCustom.id);
      expect(await t.db.select().from(folders)).toHaveLength(2);
      expect((await fileFor(a.ctx, 'Medline', 2026)).folder.id).toBe(custom.id);
      const [entry] = await t.db.select().from(auditEntries).where(and(eq(auditEntries.action, 'folder.adopt'), eq(auditEntries.entityId, custom.id)));
      expect(entry).toMatchObject({ vendorId: m.vendor.id, before: { vendorId: null }, after: { vendorId: m.vendor.id, title: 'Medline' } });
      // Another year has no such folder, so it gets its own.
      const next = await fileFor(a.ctx, 'Medline', 2027);
      expect(next.folder.id).not.toBe(custom.id);
      expect(await t.db.select().from(folders)).toHaveLength(3);
    });

    it('adopts only one of several same-titled custom folders, and never in a closed year', async () => {
      const a = await t.as('admin');
      const first = await makeFolder(2026, 'Dup');
      await makeFolder(2026, 'dup');
      expect((await fileFor(a.ctx, 'Dup', 2026)).folder.id).toBe(first.id);
      expect((await t.db.select().from(folders).where(eq(folders.year, 2026))).filter((f) => f.vendorId !== null)).toHaveLength(1);
      await makeFolder(2025, 'Old Co');
      await t.db.update(years).set({ status: 'closed' }).where(eq(years.year, 2025));
      const v = await t.db.transaction((tx) => resolveVendor(tx, a.ctx, 'Old Co'));
      await expect(t.db.transaction((tx) => ensureVendorFolder(tx, a.ctx, v.id, 2025))).rejects.toMatchObject({ code: 'YEAR_CLOSED' });
      expect((await t.db.select().from(folders).where(eq(folders.year, 2025)))[0]!.vendorId).toBeNull();
    });

    it('adopts the custom folder even when another vendor\'s folder in that year has the same title', async () => {
      const a = await t.as('admin');
      const [other] = await t.db.insert(vendors).values({ organizationId: TEST_ORG_ID, name: 'Other', nameKey: 'other' }).returning();
      await makeFolder(2026, 'Zed', other!.id);
      const custom = await makeFolder(2026, 'Zed');
      expect((await fileFor(a.ctx, 'Zed', 2026)).folder.id).toBe(custom.id);
      expect(await t.db.select().from(folders)).toHaveLength(2);
    });

    it('adopts a hand-made folder by the vendor\'s spelling, not only its exact name', async () => {
      const a = await t.as('admin');
      // (A) the invoice is typed with a suffix the folder does not have.
      const sunrise = await makeFolder(2026, 'Sunrise');
      expect((await fileFor(a.ctx, 'Sunrise Inc.', 2026)).folder.id).toBe(sunrise.id);
      // (B) the hand-made folder has the suffix, the vendor was typed without it.
      const first = await fileFor(a.ctx, 'Drive', 2026);
      const drive = await makeFolder(2027, 'Drive, Inc.');
      const second = await fileFor(a.ctx, 'Drive', 2027);
      expect(second.vendor.id).toBe(first.vendor.id);
      expect(second.folder.id).toBe(drive.id);
      expect(await t.db.select().from(folders).where(eq(folders.year, 2027))).toHaveLength(1);
      expect(await t.db.select().from(folders).where(eq(folders.year, 2026))).toHaveLength(2);
    });

    it('adopts a hand-made folder named like a renamed vendor folder (an alias)', async () => {
      const a = await t.as('admin');
      const inv = await fileFor(a.ctx, 'Invacare', 2026);
      await a.inject({ method: 'PATCH', url: `/api/folders/${inv.folder.id}`, payload: { title: 'Invacare Corporation USA' } });
      const custom = await makeFolder(2027, 'Invacare Corporation USA');
      const next = await fileFor(a.ctx, 'Invacare Corporation USA', 2027);
      expect(next.vendor.id).toBe(inv.vendor.id);
      expect(next.folder.id).toBe(custom.id);
      expect(await t.db.select().from(folders).where(eq(folders.year, 2027))).toHaveLength(1);
    });

    it('refuses a new folder whose name is a vendor that already has a folder that year', async () => {
      const a = await t.as('admin');
      const m = await fileFor(a.ctx, 'Medline', 2026);
      for (const title of ['Medline, Inc.', 'MEDLINE Inc']) {
        const res = await a.inject({ method: 'POST', url: '/api/folders', payload: { year: 2026, title } });
        expect(res.statusCode).toBe(400);
        expect(res.json().error.code).toBe('VALIDATION');
        expect(res.json().error.message).toBe('Medline already has a folder in 2026. Use that folder instead.');
      }
      // Another year has no Medline folder yet, so a hand-made one is fine (and is adopted later).
      expect((await a.inject({ method: 'POST', url: '/api/folders', payload: { year: 2027, title: 'Medline, Inc.' } })).statusCode).toBe(200);
      expect(m.folder.title).toBe('Medline');
    });

    it('lets a rename and a filing that claim the same new name run together without two vendors sharing it', async () => {
      const a = await t.as('admin');
      const inv = await fileFor(a.ctx, 'Invacare', 2026);
      const [rename, filed] = await Promise.all([
        a.inject({ method: 'PATCH', url: `/api/folders/${inv.folder.id}`, payload: { title: 'Invacare USA' } }),
        fileFor(a.ctx, 'Invacare USA', 2026).catch(() => null),
      ]);
      const vendorRows = await t.db.select().from(vendors);
      const aliasRows = await t.db.select().from(vendorAliases);
      if (rename.statusCode === 200) {
        expect(vendorRows).toHaveLength(1);
        expect(aliasRows).toHaveLength(1);
      } else {
        expect(rename.statusCode).toBe(400);
        expect(vendorRows).toHaveLength(2);
        expect(aliasRows).toHaveLength(0);
      }
      expect(filed).not.toBeNull();
    });

    it('stays at one folder when the same vendor is filed many times at once into a same-titled custom folder', async () => {
      const a = await t.as('admin');
      await makeFolder(2026, 'Acme');
      const ids = await Promise.all(
        ['Acme', 'ACME', 'acme, inc.', 'Acme'].map(async (n) => (await fileFor(a.ctx, n, 2026)).folder.id),
      );
      expect(new Set(ids).size).toBe(1);
      expect(await t.db.select().from(folders)).toHaveLength(1);
    });
  });

  it('gives viewers read-only access', async () => {
    const v = await t.as('viewer');
    const f = await makeFolder(2026, 'Seen');
    expect((await v.inject({ method: 'GET', url: '/api/years' })).statusCode).toBe(200);
    expect((await v.inject({ method: 'GET', url: '/api/years/2026/folders' })).statusCode).toBe(200);
    expect((await v.inject({ method: 'POST', url: '/api/folders', payload: { year: 2026, title: 'X' } })).statusCode).toBe(403);
    expect((await v.inject({ method: 'PATCH', url: `/api/folders/${f.id}`, payload: { title: 'Y' } })).statusCode).toBe(403);
    expect((await v.inject({ method: 'DELETE', url: `/api/folders/${f.id}` })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'GET', url: '/api/years' })).statusCode).toBe(401);
  });

  it('validates the year and ids', async () => {
    const a = await t.as('admin');
    expect((await a.inject({ method: 'GET', url: '/api/years/abc/folders' })).statusCode).toBe(400);
    expect((await a.inject({ method: 'POST', url: '/api/folders', payload: { year: 'x', title: 'T' } })).statusCode).toBe(400);
    expect((await a.inject({ method: 'PATCH', url: '/api/folders/not-a-uuid', payload: { title: 'T' } })).statusCode).toBe(400);
    const missing = await a.inject({ method: 'PATCH', url: '/api/folders/00000000-0000-4000-8000-0000000000aa', payload: { title: 'T' } });
    expect(missing.statusCode).toBe(404);
  });

  it('audits folder.create, folder.rename, folder.archive, folder.restore, folder.delete', async () => {
    const a = await t.as('admin');
    const id = (await a.inject({ method: 'POST', url: '/api/folders', payload: { year: 2026, title: 'Leases' } })).json().folder.id;
    await a.inject({ method: 'PATCH', url: `/api/folders/${id}`, payload: { title: 'Contracts' } });
    await a.inject({ method: 'PATCH', url: `/api/folders/${id}`, payload: { archived: true } });
    await a.inject({ method: 'PATCH', url: `/api/folders/${id}`, payload: { archived: false } });
    await a.inject({ method: 'DELETE', url: `/api/folders/${id}` });
    const rows = (await t.db.select().from(auditEntries).where(and(eq(auditEntries.entityType, 'folder'), eq(auditEntries.entityId, id)))).sort(
      (x, y) => x.createdAt.getTime() - y.createdAt.getTime(),
    );
    expect(rows.map((r) => r.action)).toEqual(['folder.create', 'folder.rename', 'folder.archive', 'folder.restore', 'folder.delete']);
    expect(rows[0]).toMatchObject({ userId: a.ctx.user.id, before: null, after: { title: 'Leases', year: 2026, archived: false } });
    expect(rows[1]).toMatchObject({ before: { title: 'Leases' }, after: { title: 'Contracts' } });
    expect(rows[2]).toMatchObject({ before: { archived: false }, after: { archived: true } });
    expect(rows[3]).toMatchObject({ before: { archived: true }, after: { archived: false } });
    expect(rows[4]).toMatchObject({ before: { title: 'Contracts' }, after: null });
  });

  it('writes no audit entry and keeps the folder when a change is refused', async () => {
    const a = await t.as('admin');
    const f = await makeFolder(2026, 'Keep');
    await makeDoc(a.ctx.user.id, f.id);
    await a.inject({ method: 'DELETE', url: `/api/folders/${f.id}` });
    expect(await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'folder.delete'))).toHaveLength(0);
  });

  it('keeps organizations apart', async () => {
    const OTHER = '00000000-0000-4000-8000-000000000002';
    await t.db.insert(organizations).values({ id: OTHER, name: 'Other Org' });
    await t.db.insert(years).values({ organizationId: OTHER, year: 2024 });
    await t.db.insert(years).values({ organizationId: OTHER, year: 2026 });
    const [bv] = await t.db.insert(vendors).values({ organizationId: OTHER, name: 'Permobil', nameKey: 'permobil' }).returning();
    const [bf] = await t.db.insert(folders).values({ organizationId: OTHER, year: 2026, title: 'Theirs', vendorId: bv!.id }).returning();

    const a = await t.as('admin');
    await makeFolder(2026, 'Ours');
    const yearsRes = await a.inject({ method: 'GET', url: '/api/years' });
    expect(yearsRes.json().map((y: { year: number }) => y.year)).toEqual([2026]);
    expect(yearsRes.json()[0].folderCount).toBe(1);
    const list = await a.inject({ method: 'GET', url: '/api/years/2026/folders' });
    expect(list.json().map((f: { title: string }) => f.title)).toEqual(['Ours']);

    const mine = await t.db.transaction((tx) => resolveVendor(tx, a.ctx, 'PERMOBIL'));
    expect(mine.id).not.toBe(bv!.id);
    expect(mine.organizationId).toBe(TEST_ORG_ID);
    const theirs = await t.db.select().from(vendors).where(eq(vendors.id, bv!.id));
    expect(theirs[0]).toMatchObject({ name: 'Permobil', nameKey: 'permobil', organizationId: OTHER });
    expect(await t.db.select().from(vendors)).toHaveLength(2);

    // Aliases never cross organizations, whichever side of the alias row is wrong.
    const alias = (organizationId: string, vendorId: string, aliasKey: string) =>
      t.db.insert(vendorAliases).values({ organizationId, vendorId, aliasKey });
    await alias(OTHER, bv!.id, 'pmi'); // their alias, their vendor
    await alias(TEST_ORG_ID, bv!.id, 'corrupt'); // our alias row pointing at their vendor
    await alias(OTHER, mine.id, 'zzz'); // their alias row pointing at our vendor
    for (const name of ['PMI', 'Corrupt', 'ZZZ']) {
      const v = await t.db.transaction((tx) => resolveVendor(tx, a.ctx, name));
      expect(v.organizationId).toBe(TEST_ORG_ID);
      expect(v.id).not.toBe(bv!.id);
      if (name === 'ZZZ') expect(v.id).not.toBe(mine.id);
    }

    const patch = await a.inject({ method: 'PATCH', url: `/api/folders/${bf!.id}`, payload: { title: 'Mine now' } });
    expect(patch.statusCode).toBe(404);
    const del = await a.inject({ method: 'DELETE', url: `/api/folders/${bf!.id}` });
    expect(del.statusCode).toBe(404);
    expect((await t.db.select().from(folders).where(eq(folders.id, bf!.id)))[0]!.title).toBe('Theirs');
  });
});
