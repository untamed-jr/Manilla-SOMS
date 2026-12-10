import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { auditEntries, bundles, documents, folders, organizations, vendorAliases, vendors, years } from '../../db/schema.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';
import { ensureYear, isFolderEmpty, resolveVendor, resolveVendorFolder, type FolderChoice } from './service.ts';

// Most calls here answer the vendor and folder questions up front; the questions are tested in vendor-folder.test.ts.
const NEW_VENDOR = { confirmNewVendor: true };
const CREATE = { confirmCreateFolder: true };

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

async function makeDoc(userId: string, folderId: string | null, extra: Partial<typeof documents.$inferInsert> = {}) {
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
    for (const name of ['Palmwood', 'PALMWOOD ', 'palmwood', 'Palmwood, Inc.', 'Palmwood  Inc']) {
      await t.db.transaction(async (tx) => {
        const v = await resolveVendor(tx, c, name, NEW_VENDOR);
        ids.add(v.id);
        folderIds.add((await resolveVendorFolder(tx, c, v.id, 2026, CREATE)).id);
      });
    }
    expect(ids.size).toBe(1);
    expect(folderIds.size).toBe(1);
    const [v] = await t.db.select().from(vendors);
    expect(v!.name).toBe('Palmwood'); // the name as first typed
    expect(v!.nameKey).toBe('palmwood');
    expect(await t.db.select().from(folders)).toHaveLength(1);
  });

  it('resolves through an alias and keeps vendors separate per organization key', async () => {
    const c = await ctx();
    const { vendorAliases } = await import('../../db/schema.ts');
    const v = await t.db.transaction((tx) => resolveVendor(tx, c, 'Palmwood', NEW_VENDOR));
    await t.db.insert(vendorAliases).values({ organizationId: TEST_ORG_ID, vendorId: v.id, aliasKey: 'pmi' });
    const again = await t.db.transaction((tx) => resolveVendor(tx, c, 'PMI ', {}));
    expect(again.id).toBe(v.id);
    const other = await t.db.transaction((tx) => resolveVendor(tx, c, 'Other Vendor', NEW_VENDOR));
    expect(other.id).not.toBe(v.id);
  });

  it('refuses an empty vendor name', async () => {
    const c = await ctx();
    await expect(t.db.transaction((tx) => resolveVendor(tx, c, '   ', NEW_VENDOR))).rejects.toMatchObject({ code: 'VALIDATION' });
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
            const v = await resolveVendor(tx, c, n, NEW_VENDOR);
            const f = await resolveVendorFolder(tx, c, v.id, 2026, CREATE);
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

    const v = await t.db.transaction((tx) => resolveVendor(tx, c, 'Zed', NEW_VENDOR));
    await t.db.transaction((tx) => resolveVendorFolder(tx, c, v.id, 2028, CREATE));
    expect((await t.db.select().from(years)).map((y) => y.year).sort()).toEqual([2027, 2028]);
  });

  it("files nothing into a closed year, whether the vendor's folder exists or not", async () => {
    const c = await ctx();
    const v = await t.db.transaction((tx) => resolveVendor(tx, c, 'Zed', NEW_VENDOR));
    await t.db.transaction((tx) => resolveVendorFolder(tx, c, v.id, 2025, CREATE));
    await t.db.update(years).set({ status: 'closed' }).where(eq(years.year, 2025));
    await expect(t.db.transaction((tx) => resolveVendorFolder(tx, c, v.id, 2025, {}))).rejects.toMatchObject({ code: 'YEAR_CLOSED' });
    const v2 = await t.db.transaction((tx) => resolveVendor(tx, c, 'New Vendor', NEW_VENDOR));
    await expect(t.db.transaction((tx) => resolveVendorFolder(tx, c, v2.id, 2025, CREATE))).rejects.toMatchObject({
      code: 'YEAR_CLOSED',
    });
    expect(await t.db.select().from(folders)).toHaveLength(1);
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
    expect(await get()).toEqual(
      ['Alpha Co', 'ALPHA', 'Apex', 'beta', 'Gamma Alpha', 'zeta'].sort((x, y) => x.toLowerCase().localeCompare(y.toLowerCase())),
    );
    expect((await get()).map((s: string) => s.toLowerCase())).toEqual(['alpha', 'alpha co', 'apex', 'beta', 'gamma alpha', 'zeta']);
    expect((await get('?q=ALPHA')).map((s: string) => s.toLowerCase())).toEqual(['alpha', 'alpha co', 'gamma alpha']);
    expect(await get('?q=%25')).toEqual([]);
    expect((await get('?letter=a')).map((s: string) => s.toLowerCase())).toEqual(['alpha', 'alpha co', 'apex']);
    expect(await get('?letter=Z')).toEqual(['zeta']);
  });

  it('lists folders in natural order, ignoring capitals', async () => {
    const a = await t.as('viewer');
    for (const title of ['vendor 10', 'Vendor 2', 'Apex', 'Vendor 1', 'VENDOR 100', 'Össur', 'Émile Medical', 'Zeta Parts', '~Misc'])
      await makeFolder(2026, title);
    const res = await a.inject({ method: 'GET', url: '/api/years/2026/folders' });
    expect(res.json().map((f: { title: string }) => f.title)).toEqual([
      '~Misc',
      'Apex',
      'Émile Medical',
      'Össur',
      'Vendor 1',
      'Vendor 2',
      'vendor 10',
      'VENDOR 100',
      'Zeta Parts',
    ]);
  });

  it('reports item counts, last filed date and archived flag', async () => {
    const a = await t.as('admin');
    const f = await makeFolder(2026, 'Counted');
    const empty = await makeFolder(2026, 'Empty');
    await makeDoc(a.ctx.user.id, f.id, { docDate: '2026-03-05' });
    await makeDoc(a.ctx.user.id, f.id, { docDate: '2026-12-31' });
    const [b] = await t.db
      .insert(bundles)
      .values({
        organizationId: TEST_ORG_ID,
        vendorId: (await t.db.insert(vendors).values({ organizationId: TEST_ORG_ID, name: 'V', nameKey: 'v' }).returning())[0]!.id,
        folderId: f.id,
        createdBy: a.ctx.user.id,
      })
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
    // A rename is refused even when it is sent together with archived.
    expectClosed(await a.inject({ method: 'PATCH', url: `/api/folders/${f.id}`, payload: { title: 'Renamed', archived: true } }));
    expectClosed(await a.inject({ method: 'PATCH', url: `/api/folders/${f.id}`, payload: { title: 'Locked', archived: true } }));
    expectClosed(await a.inject({ method: 'DELETE', url: `/api/folders/${f.id}` }));
    // Nothing changed.
    const [still] = await t.db.select().from(folders).where(eq(folders.id, f.id));
    expect(still).toMatchObject({ title: 'Locked', archivedAt: null });
    // Browsing still works.
    expect((await a.inject({ method: 'GET', url: '/api/years/2025/folders' })).statusCode).toBe(200);
  });

  it('archives and restores a folder in a closed year, audited, for an admin and a filer but not a viewer', async () => {
    const f = await makeFolder(2025, 'Locked');
    await t.db.update(years).set({ status: 'closed' }).where(eq(years.year, 2025));
    const a = await t.as('admin');
    const patch = (who: typeof a, archived: boolean) => who.inject({ method: 'PATCH', url: `/api/folders/${f.id}`, payload: { archived } });
    const archived = await patch(a, true);
    expect(archived.statusCode).toBe(200);
    expect(archived.json().folder.archived).toBe(true);
    expect((await patch(await t.as('viewer'), false)).statusCode).toBe(403);
    const restored = await patch(await t.as('filer'), false);
    expect(restored.statusCode).toBe(200);
    expect(restored.json().folder.archived).toBe(false);
    const rows = await t.db.select().from(auditEntries).where(eq(auditEntries.entityId, f.id)).orderBy(auditEntries.createdAt);
    expect(rows.map((r) => r.action)).toEqual(['folder.archive', 'folder.restore']);
    expect(rows[0]).toMatchObject({ before: { archived: false }, after: { archived: true } });
    // The year stays closed.
    const [y] = await t.db.select().from(years).where(eq(years.year, 2025));
    expect(y!.status).toBe('closed');
  });

  it("keeps a closed-year archive of another organization's folder out of reach", async () => {
    const a = await t.as('admin');
    const [other] = await t.db.insert(organizations).values({ name: 'Other Co' }).returning();
    await t.db.insert(years).values({ organizationId: other!.id, year: 2025, status: 'closed' });
    const [theirs] = await t.db.insert(folders).values({ organizationId: other!.id, year: 2025, title: 'Theirs' }).returning();
    const res = await a.inject({ method: 'PATCH', url: `/api/folders/${theirs!.id}`, payload: { archived: true } });
    expect(res.statusCode).toBe(404);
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
      const [v] = await t.db.insert(vendors).values({ organizationId: TEST_ORG_ID, name: 'Palmwood', nameKey: 'palmwood' }).returning();
      const old = await makeFolder(2027, 'Palmwood', v!.id);
      const later = await makeFolder(2028, 'Palmwood', v!.id);
      return { a, v: v!, old, later };
    }
    const countIn = async (a: Awaited<ReturnType<typeof setup>>['a'], year: number, title: string) =>
      ((await a.inject({ method: 'GET', url: `/api/years/${year}/folders` })).json() as { title: string; itemCount: number }[]).find(
        (f) => f.title === title,
      )?.itemCount;

    it('counts a Permanent document shown from an earlier year, refuses Delete, and frees the folder when it is gone', async () => {
      const { a, v, old, later } = await setup();
      const w9 = await makeDoc(a.ctx.user.id, old.id, { permanent: true, vendorId: v.id });
      expect(await countIn(a, 2028, 'Palmwood')).toBe(1);
      expect((await a.inject({ method: 'GET', url: `/api/folders/${later.id}` })).json().folder.itemCount).toBe(1);
      expect(await t.db.transaction((tx) => isFolderEmpty(tx, a.ctx, later.id))).toBe(false);
      const res = await a.inject({ method: 'DELETE', url: `/api/folders/${later.id}` });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('FOLDER_NOT_EMPTY');
      expect(await t.db.select().from(folders).where(eq(folders.id, later.id))).toHaveLength(1);
      await t.db.delete(documents).where(eq(documents.id, w9.id));
      expect(await countIn(a, 2028, 'Palmwood')).toBe(0);
      expect((await a.inject({ method: 'DELETE', url: `/api/folders/${later.id}` })).statusCode).toBe(200);
    });

    it('counts a document untagged earlier only up to the year the tag came off', async () => {
      const { a, v, old, later } = await setup();
      const w9 = await makeDoc(a.ctx.user.id, old.id, { permanent: false, permanentUntilYear: 2028, vendorId: v.id });
      expect(await countIn(a, 2028, 'Palmwood')).toBe(1);
      expect((await a.inject({ method: 'DELETE', url: `/api/folders/${later.id}` })).statusCode).toBe(409);
      await t.db.update(documents).set({ permanentUntilYear: 2027 }).where(eq(documents.id, w9.id));
      expect(await countIn(a, 2028, 'Palmwood')).toBe(0);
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
    const fileFor = (c: Awaited<ReturnType<typeof ctx>>, name: string, year: number, choice: FolderChoice = CREATE) =>
      t.db.transaction(async (tx) => {
        const v = await resolveVendor(tx, c, name, NEW_VENDOR);
        return { vendor: v, folder: await resolveVendorFolder(tx, c, v.id, year, choice) };
      });
    /** The hand-made folders Manila offers when this vendor has no folder in the year. */
    const offered = async (c: Awaited<ReturnType<typeof ctx>>, name: string, year: number) => {
      const err = await fileFor(c, name, year, {}).then(
        () => null,
        (e: { code: string; details: { handMadeCandidates: { id: string }[] } }) => e,
      );
      expect(err?.code).toBe('FOLDER_NOT_FOUND');
      return err!.details.handMadeCandidates.map((f) => f.id);
    };

    it('treats the new title of a renamed vendor folder as another spelling of the same vendor', async () => {
      const a = await t.as('admin');
      const first = await fileFor(a.ctx, 'Ironbark', 2026);
      const res = await a.inject({
        method: 'PATCH',
        url: `/api/folders/${first.folder.id}`,
        payload: { title: 'Ironbark Corporation USA' },
      });
      expect(res.statusCode).toBe(200);
      const [alias] = await t.db.select().from(vendorAliases);
      expect(alias).toMatchObject({ vendorId: first.vendor.id, aliasKey: 'ironbark corporation usa' });
      const again = await fileFor(a.ctx, 'Ironbark Corporation USA', 2026);
      expect(again.vendor.id).toBe(first.vendor.id);
      expect(again.folder.id).toBe(first.folder.id);
      expect(await t.db.select().from(vendors)).toHaveLength(1);
      expect(await t.db.select().from(folders)).toHaveLength(1);
      // The old spelling still works, and later years open a folder under the vendor's own name.
      expect((await fileFor(a.ctx, 'IRONBARK', 2026)).folder.id).toBe(first.folder.id);
      const next = await fileFor(a.ctx, 'Ironbark Corporation USA', 2027);
      expect(next.vendor.id).toBe(first.vendor.id);
      expect(next.folder.title).toBe('Ironbark');
      const [entry] = await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'folder.rename'));
      expect(entry).toMatchObject({
        before: { title: 'Ironbark' },
        after: { title: 'Ironbark Corporation USA', alias: 'ironbark corporation usa' },
      });
    });

    it("adds no alias when the new title is the vendor's own spelling, and none for a custom folder", async () => {
      const a = await t.as('admin');
      const first = await fileFor(a.ctx, 'Ironbark', 2026);
      await a.inject({ method: 'PATCH', url: `/api/folders/${first.folder.id}`, payload: { title: 'Ironbark, Inc.' } });
      const custom = await makeFolder(2026, 'Notes');
      await a.inject({ method: 'PATCH', url: `/api/folders/${custom.id}`, payload: { title: 'Notes 2' } });
      expect(await t.db.select().from(vendorAliases)).toHaveLength(0);
    });

    it('refuses to rename a vendor folder to a name that belongs to another vendor', async () => {
      const a = await t.as('admin');
      const one = await fileFor(a.ctx, 'Ironbark', 2026);
      await a.inject({ method: 'PATCH', url: `/api/folders/${one.folder.id}`, payload: { title: 'Ironbark USA' } });
      const two = await fileFor(a.ctx, 'Marlowe', 2026);
      for (const title of ['Ironbark Inc', 'IRONBARK USA, Inc.']) {
        const res = await a.inject({ method: 'PATCH', url: `/api/folders/${two.folder.id}`, payload: { title } });
        expect(res.statusCode).toBe(400);
        expect(res.json().error.code).toBe('VALIDATION');
        expect(res.json().error.message).toMatch(/another vendor/);
      }
      expect((await t.db.select().from(folders).where(eq(folders.id, two.folder.id)))[0]!.title).toBe('Marlowe');
      expect(await t.db.select().from(vendorAliases)).toHaveLength(1);
      expect(await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'folder.rename'))).toHaveLength(1);
    });

    it("offers a hand-made folder with the vendor's name instead of taking it over, and links it only when chosen", async () => {
      const a = await t.as('admin');
      const custom = await makeFolder(2026, 'Marlowe');
      const archivedCustom = await makeFolder(2026, 'Archived Co');
      await t.db.update(folders).set({ archivedAt: new Date() }).where(eq(folders.id, archivedCustom.id));
      expect(await offered(a.ctx, 'MARLOWE ', 2026)).toEqual([custom.id]);
      expect(await offered(a.ctx, 'archived co', 2026)).toEqual([archivedCustom.id]);
      expect((await t.db.select().from(folders)).every((f) => f.vendorId === null)).toBe(true);
      const m = await fileFor(a.ctx, 'Marlowe', 2026, { useFolderId: custom.id });
      expect(m.folder).toMatchObject({ id: custom.id, vendorId: m.vendor.id });
      expect((await fileFor(a.ctx, 'Marlowe', 2026, {})).folder.id).toBe(custom.id);
      const [entry] = await t.db
        .select()
        .from(auditEntries)
        .where(and(eq(auditEntries.action, 'folder.adopt'), eq(auditEntries.entityId, custom.id)));
      expect(entry).toMatchObject({
        vendorId: m.vendor.id,
        before: { vendorId: null },
        after: { vendorId: m.vendor.id, title: 'Marlowe' },
      });
      // Another year has no such folder, so it gets its own when asked to.
      const next = await fileFor(a.ctx, 'Marlowe', 2027);
      expect(next.folder.id).not.toBe(custom.id);
      expect(await t.db.select().from(folders)).toHaveLength(3);
    });

    it('offers every matching hand-made folder, and none in a closed year', async () => {
      const a = await t.as('admin');
      const first = await makeFolder(2026, 'Dup');
      const second = await makeFolder(2026, 'dup');
      expect((await offered(a.ctx, 'Dup', 2026)).sort()).toEqual([first.id, second.id].sort());
      await makeFolder(2025, 'Old Co');
      await t.db.update(years).set({ status: 'closed' }).where(eq(years.year, 2025));
      await expect(fileFor(a.ctx, 'Old Co', 2025, {})).rejects.toMatchObject({ code: 'YEAR_CLOSED' });
      expect((await t.db.select().from(folders).where(eq(folders.year, 2025)))[0]!.vendorId).toBeNull();
    });

    it("never offers another vendor's folder, even with the same title", async () => {
      const a = await t.as('admin');
      const [other] = await t.db.insert(vendors).values({ organizationId: TEST_ORG_ID, name: 'Other', nameKey: 'other' }).returning();
      await makeFolder(2026, 'Zed', other!.id);
      const custom = await makeFolder(2026, 'Zed');
      expect(await offered(a.ctx, 'Zed', 2026)).toEqual([custom.id]);
    });

    it("offers a hand-made folder by the vendor's spelling, not only its exact name", async () => {
      const a = await t.as('admin');
      // (A) the invoice is typed with a suffix the folder does not have.
      const sunrise = await makeFolder(2026, 'Sunrise');
      expect(await offered(a.ctx, 'Sunrise Inc.', 2026)).toEqual([sunrise.id]);
      // (B) the hand-made folder has the suffix, the vendor was typed without it.
      await fileFor(a.ctx, 'Drive', 2026);
      const drive = await makeFolder(2027, 'Drive, Inc.');
      expect(await offered(a.ctx, 'Drive', 2027)).toEqual([drive.id]);
    });

    it('offers a hand-made folder named like a renamed vendor folder (an alias)', async () => {
      const a = await t.as('admin');
      const inv = await fileFor(a.ctx, 'Ironbark', 2026);
      await a.inject({ method: 'PATCH', url: `/api/folders/${inv.folder.id}`, payload: { title: 'Ironbark Corporation USA' } });
      const custom = await makeFolder(2027, 'Ironbark Corporation USA');
      expect(await offered(a.ctx, 'Ironbark', 2027)).toEqual([custom.id]);
      const next = await fileFor(a.ctx, 'Ironbark Corporation USA', 2027, { useFolderId: custom.id });
      expect(next.vendor.id).toBe(inv.vendor.id);
      expect(next.folder.id).toBe(custom.id);
      expect(await t.db.select().from(folders).where(eq(folders.year, 2027))).toHaveLength(1);
    });

    it('refuses a new folder whose name is a vendor that already has a folder that year', async () => {
      const a = await t.as('admin');
      const m = await fileFor(a.ctx, 'Marlowe', 2026);
      for (const title of ['Marlowe, Inc.', 'MARLOWE Inc']) {
        const res = await a.inject({ method: 'POST', url: '/api/folders', payload: { year: 2026, title } });
        expect(res.statusCode).toBe(400);
        expect(res.json().error.code).toBe('VALIDATION');
        expect(res.json().error.message).toBe('Marlowe already has a folder in 2026. Use that folder instead.');
      }
      // Another year has no Marlowe folder yet, so a hand-made one is fine (and is offered later).
      expect((await a.inject({ method: 'POST', url: '/api/folders', payload: { year: 2027, title: 'Marlowe, Inc.' } })).statusCode).toBe(
        200,
      );
      expect(m.folder.title).toBe('Marlowe');
    });

    it('lets a rename and a filing that claim the same new name run together without two vendors sharing it', async () => {
      const a = await t.as('admin');
      const inv = await fileFor(a.ctx, 'Ironbark', 2026);
      const [rename, filed] = await Promise.all([
        a.inject({ method: 'PATCH', url: `/api/folders/${inv.folder.id}`, payload: { title: 'Ironbark USA' } }),
        fileFor(a.ctx, 'Ironbark USA', 2026).catch(() => null),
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

    it('stays at one folder when the same vendor chooses a same-titled custom folder many times at once', async () => {
      const a = await t.as('admin');
      const acme = await makeFolder(2026, 'Acme');
      const ids = await Promise.all(
        ['Acme', 'ACME', 'acme, inc.', 'Acme'].map(async (n) => (await fileFor(a.ctx, n, 2026, { useFolderId: acme.id })).folder.id),
      );
      expect(new Set(ids)).toEqual(new Set([acme.id]));
      expect(await t.db.select().from(folders)).toHaveLength(1);
      expect(await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'folder.adopt'))).toHaveLength(1);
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
    const rows = (
      await t.db
        .select()
        .from(auditEntries)
        .where(and(eq(auditEntries.entityType, 'folder'), eq(auditEntries.entityId, id)))
    ).sort((x, y) => x.createdAt.getTime() - y.createdAt.getTime());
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
    const [bv] = await t.db.insert(vendors).values({ organizationId: OTHER, name: 'Palmwood', nameKey: 'palmwood' }).returning();
    const [bf] = await t.db.insert(folders).values({ organizationId: OTHER, year: 2026, title: 'Theirs', vendorId: bv!.id }).returning();

    const a = await t.as('admin');
    await makeFolder(2026, 'Ours');
    const yearsRes = await a.inject({ method: 'GET', url: '/api/years' });
    expect(yearsRes.json().map((y: { year: number }) => y.year)).toEqual([2026]);
    expect(yearsRes.json()[0].folderCount).toBe(1);
    const list = await a.inject({ method: 'GET', url: '/api/years/2026/folders' });
    expect(list.json().map((f: { title: string }) => f.title)).toEqual(['Ours']);

    const mine = await t.db.transaction((tx) => resolveVendor(tx, a.ctx, 'PALMWOOD', NEW_VENDOR));
    expect(mine.id).not.toBe(bv!.id);
    expect(mine.organizationId).toBe(TEST_ORG_ID);
    const theirs = await t.db.select().from(vendors).where(eq(vendors.id, bv!.id));
    expect(theirs[0]).toMatchObject({ name: 'Palmwood', nameKey: 'palmwood', organizationId: OTHER });
    expect(await t.db.select().from(vendors)).toHaveLength(2);

    // Aliases never cross organizations, whichever side of the alias row is wrong.
    const alias = (organizationId: string, vendorId: string, aliasKey: string) =>
      t.db.insert(vendorAliases).values({ organizationId, vendorId, aliasKey });
    await alias(OTHER, bv!.id, 'pmi'); // their alias, their vendor
    await alias(TEST_ORG_ID, bv!.id, 'corrupt'); // our alias row pointing at their vendor
    await alias(OTHER, mine.id, 'zzz'); // their alias row pointing at our vendor
    for (const name of ['PMI', 'Corrupt', 'ZZZ']) {
      const v = await t.db.transaction((tx) => resolveVendor(tx, a.ctx, name, NEW_VENDOR));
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

describe('folder names and archived folders', () => {
  const archive = (id: string) => t.db.update(folders).set({ archivedAt: new Date() }).where(eq(folders.id, id));

  it('offers to bring back an archived folder when a new folder takes its name', async () => {
    const a = await t.as('filer');
    const old = await makeFolder(2027, 'Marlowe');
    await archive(old.id);
    const asked = await a.inject({ method: 'POST', url: '/api/folders', payload: { year: 2027, title: ' MARLOWE ' } });
    expect(asked.statusCode).toBe(409);
    expect(asked.json().error).toMatchObject({
      code: 'FOLDER_ARCHIVED',
      message: 'That folder is archived. Bring it back?',
      details: { folderId: old.id, title: 'Marlowe', year: 2027 },
    });
    expect(await t.db.select().from(folders)).toHaveLength(1);
    const back = await a.inject({ method: 'POST', url: '/api/folders', payload: { year: 2027, title: 'MARLOWE', confirmUnarchive: true } });
    expect(back.statusCode).toBe(200);
    expect(back.json().folder).toMatchObject({ id: old.id, title: 'Marlowe', archived: false });
    expect(await t.db.select().from(folders)).toHaveLength(1);
    expect((await t.db.select().from(auditEntries)).map((e) => e.action).filter((a) => a.startsWith('folder.'))).toEqual([
      'folder.restore',
    ]);
    // A name that is free is made as before; the flag answers nothing there.
    const fresh = await a.inject({ method: 'POST', url: '/api/folders', payload: { year: 2027, title: 'Leases', confirmUnarchive: true } });
    expect(fresh.json().folder).toMatchObject({ title: 'Leases', archived: false });
  });

  it("offers to bring back a vendor's archived folder when a new folder is named like the vendor", async () => {
    const a = await t.as('filer');
    const [v] = await t.db.insert(vendors).values({ organizationId: TEST_ORG_ID, name: 'Marlowe', nameKey: 'marlowe' }).returning();
    const mine = await makeFolder(2027, 'Marlowe Supplies', v!.id);
    await archive(mine.id);
    const asked = await a.inject({ method: 'POST', url: '/api/folders', payload: { year: 2027, title: 'Marlowe, Inc.' } });
    expect(asked.json().error).toMatchObject({ code: 'FOLDER_ARCHIVED', details: { folderId: mine.id, title: 'Marlowe Supplies' } });
    const back = await a.inject({
      method: 'POST',
      url: '/api/folders',
      payload: { year: 2027, title: 'Marlowe, Inc.', confirmUnarchive: true },
    });
    expect(back.json().folder).toMatchObject({ id: mine.id, archived: false });
    expect(await t.db.select().from(folders)).toHaveLength(1);
  });

  it("refuses to rename a folder onto an archived folder's name, saying so", async () => {
    const a = await t.as('filer');
    const old = await makeFolder(2027, 'Marlowe');
    await archive(old.id);
    const f = await makeFolder(2027, 'Notes');
    const res = await a.inject({ method: 'PATCH', url: `/api/folders/${f.id}`, payload: { title: 'marlowe' } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatchObject({
      code: 'VALIDATION',
      message: 'An archived folder in 2027 is already called "Marlowe". Bring it back from Show archived folders, or choose another name.',
    });
    expect((await t.db.select().from(folders).where(eq(folders.id, f.id)))[0]!.title).toBe('Notes');
  });

  it('refuses to rename a hand-made folder to a vendor that already has a folder', async () => {
    const a = await t.as('filer');
    const [v] = await t.db.insert(vendors).values({ organizationId: TEST_ORG_ID, name: 'Marlowe', nameKey: 'marlowe' }).returning();
    await makeFolder(2027, 'Marlowe', v!.id);
    const f = await makeFolder(2027, 'Notes');
    for (const title of ['Marlowe, Inc.', 'MARLOWE Inc']) {
      const res = await a.inject({ method: 'PATCH', url: `/api/folders/${f.id}`, payload: { title } });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.message).toBe('Marlowe already has a folder in 2027. Use that folder instead.');
    }
    // The vendor's folder being archived does not free its name: the refusal points to bringing it back.
    const [inv] = await t.db.insert(vendors).values({ organizationId: TEST_ORG_ID, name: 'Ironbark', nameKey: 'ironbark' }).returning();
    const archived = await makeFolder(2027, 'Ironbark Supplies', inv!.id);
    await archive(archived.id);
    const res = await a.inject({ method: 'PATCH', url: `/api/folders/${f.id}`, payload: { title: 'Ironbark, Inc.' } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe(
      'Ironbark already has a folder in 2027, "Ironbark Supplies", and it is archived. Bring it back from Show archived folders, or choose another name.',
    );
    // Another year has no Marlowe folder, so the same rename is allowed there, and links nothing.
    const g = await makeFolder(2028, 'Notes');
    expect((await a.inject({ method: 'PATCH', url: `/api/folders/${g.id}`, payload: { title: 'Marlowe, Inc.' } })).statusCode).toBe(200);
    expect((await t.db.select().from(folders).where(eq(folders.id, g.id)))[0]!.vendorId).toBeNull();
  });
});

describe('the vendor list', () => {
  it("lists this organization's vendors A to Z for admins and filers only", async () => {
    const OTHER = '00000000-0000-4000-8000-000000000002';
    await t.db.insert(organizations).values({ id: OTHER, name: 'Other Org' });
    await t.db.insert(vendors).values([
      { organizationId: TEST_ORG_ID, name: 'marlowe', nameKey: 'marlowe' },
      { organizationId: TEST_ORG_ID, name: 'Acme', nameKey: 'acme' },
      { organizationId: TEST_ORG_ID, name: 'Ironbark', nameKey: 'ironbark' },
      { organizationId: OTHER, name: 'Theirs', nameKey: 'theirs' },
    ]);
    for (const role of ['admin', 'filer'] as const) {
      const res = await (await t.as(role)).inject({ method: 'GET', url: '/api/vendors' });
      expect(res.statusCode).toBe(200);
      expect(res.json().vendors.map((v: { name: string }) => v.name)).toEqual(['Acme', 'Ironbark', 'marlowe']);
      expect(Object.keys(res.json().vendors[0]).sort()).toEqual(['id', 'name']);
    }
    expect((await (await t.as('viewer')).inject({ method: 'GET', url: '/api/vendors' })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'GET', url: '/api/vendors' })).statusCode).toBe(401);
  });
});
