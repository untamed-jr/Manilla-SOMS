import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { normalizeVendorName } from '@manila/shared';
import { auditEntries, folders, organizations, vendorAliases, vendors, years } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';
import { findVendor, resolveVendor } from './vendors.ts';
import { resolveVendorFolder, type FolderChoice } from './vendor-folder.ts';

type T = Awaited<ReturnType<typeof createTestApp>>;
let t: T;
let c: Ctx;

beforeEach(async () => {
  t = await createTestApp();
  c = (await t.as('filer')).ctx;
});
afterEach(async () => {
  await t.close();
});

async function addVendor(name: string, orgId = TEST_ORG_ID, ...aliases: string[]) {
  const [v] = await t.db
    .insert(vendors)
    .values({ organizationId: orgId, name, nameKey: normalizeVendorName(name) })
    .returning();
  for (const a of aliases)
    await t.db.insert(vendorAliases).values({ organizationId: orgId, vendorId: v!.id, aliasKey: normalizeVendorName(a) });
  return v!;
}

async function addFolder(
  year: number,
  title: string,
  o: { vendorId?: string | null; archived?: boolean; status?: 'open' | 'closed'; orgId?: string } = {},
) {
  const organizationId = o.orgId ?? TEST_ORG_ID;
  await t.db
    .insert(years)
    .values({ organizationId, year, status: o.status ?? 'open' })
    .onConflictDoUpdate({ target: [years.organizationId, years.year], set: { status: o.status ?? 'open' } });
  const [f] = await t.db
    .insert(folders)
    .values({ organizationId, year, title, vendorId: o.vendorId ?? null, archivedAt: o.archived ? new Date() : null })
    .returning();
  return f!;
}

async function otherOrg() {
  const [org] = await t.db.insert(organizations).values({ name: 'Other Co' }).returning();
  return org!.id;
}

const resolve = (name: string, opts: { confirmNewVendor?: boolean } = {}) => t.db.transaction((tx) => resolveVendor(tx, c, name, opts));
const fileInto = (vendorId: string, year: number, choice: FolderChoice = {}) =>
  t.db.transaction((tx) => resolveVendorFolder(tx, c, vendorId, year, choice));
const folderRows = () => t.db.select().from(folders);
const actions = async () => (await t.db.select().from(auditEntries)).map((a) => a.action).filter((a) => !a.startsWith('auth.'));
const folderRow = async (id: string) => (await t.db.select().from(folders).where(eq(folders.id, id)))[0]!;

describe('a vendor Manila does not know', () => {
  it('is asked about, with close spellings suggested, and nothing is created', async () => {
    await addVendor('Palmwood');
    await addVendor('Ironbark');
    await expect(resolve('  Palmwodo ')).rejects.toMatchObject({
      code: 'VENDOR_NOT_FOUND',
      message: 'I don\'t know a vendor called "Palmwodo".',
      details: { typed: 'Palmwodo', suggestions: [{ name: 'Palmwood' }] },
    });
    await expect(resolve('Zebra Medical')).rejects.toMatchObject({
      code: 'VENDOR_NOT_FOUND',
      details: { typed: 'Zebra Medical', suggestions: [] },
    });
    expect(await t.db.select().from(vendors)).toHaveLength(2);
    expect(await actions()).not.toContain('vendor.create');
  });

  it('is created on confirmNewVendor with the name as typed, and recorded as vendor.create', async () => {
    const v = await resolve(' Zebra   Medical ', { confirmNewVendor: true });
    expect(v).toMatchObject({ name: 'Zebra Medical', nameKey: 'zebra medical', organizationId: TEST_ORG_ID });
    const [entry] = await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'vendor.create'));
    expect(entry).toMatchObject({
      entityType: 'vendor',
      entityId: v.id,
      vendorId: v.id,
      userId: c.user.id,
      after: { name: 'Zebra Medical' },
    });
    expect(entry!.summary).toBe(`${c.user.name} added the vendor Zebra Medical`);
  });

  it('is never asked about for a known spelling or an alias, flag or not', async () => {
    const p = await addVendor('Palmwood', TEST_ORG_ID, 'PMI');
    for (const name of ['Palmwood', 'PALMWOOD ', 'palmwood', 'Palmwood, Inc.', 'pmi']) {
      expect((await resolve(name)).id).toBe(p.id);
      expect((await resolve(name, { confirmNewVendor: true })).id).toBe(p.id);
      expect((await t.db.transaction((tx) => findVendor(tx, c, name)))?.id).toBe(p.id);
    }
    expect(await t.db.select().from(vendors)).toHaveLength(1);
    expect(await actions()).not.toContain('vendor.create');
  });

  it('never suggests or finds a vendor of another organization', async () => {
    const other = await otherOrg();
    await addVendor('Palmwood', other, 'pmi');
    // Another organization's alias row pointing at one of our vendors is never followed either.
    const mineZed = await addVendor('Zebra Medical');
    await t.db.insert(vendorAliases).values({ organizationId: other, vendorId: mineZed.id, aliasKey: 'qqqq' });
    await expect(resolve('qqqq')).rejects.toMatchObject({ code: 'VENDOR_NOT_FOUND', details: { suggestions: [] } });
    await expect(resolve('Palmwood')).rejects.toMatchObject({ code: 'VENDOR_NOT_FOUND', details: { suggestions: [] } });
    await expect(resolve('Palmwodo')).rejects.toMatchObject({ details: { suggestions: [] } });
    expect(await t.db.transaction((tx) => findVendor(tx, c, 'pmi'))).toBeUndefined();
    const mine = await resolve('Palmwood', { confirmNewVendor: true });
    expect(mine.organizationId).toBe(TEST_ORG_ID);
  });

  it('refuses a blank name before asking anything', async () => {
    await expect(resolve('   ', { confirmNewVendor: true })).rejects.toMatchObject({ code: 'VALIDATION' });
  });

  // The in-memory database runs one query at a time, so this proves the logic for overlapping requests; the lock
  // itself is proven on real PostgreSQL (Plan 1b, Task 12).
  it('makes one vendor when two confirmed requests with one spelling overlap', async () => {
    const got = await Promise.all(['Acme Supply', 'ACME SUPPLY, Inc.', 'acme supply'].map((n) => resolve(n, { confirmNewVendor: true })));
    expect(new Set(got.map((v) => v.id)).size).toBe(1);
    expect(await t.db.select().from(vendors)).toHaveLength(1);
    expect((await actions()).filter((a) => a === 'vendor.create')).toHaveLength(1);
  });
});

describe('a vendor with no folder in the year', () => {
  it("is asked about, offering hand-made folders that match the vendor's spellings, and nothing is made", async () => {
    const m = await addVendor('Marlowe', TEST_ORG_ID, 'Marlowe Industries');
    const match = await addFolder(2027, 'Marlowe');
    const archived = await addFolder(2027, 'Marlowe Industries, Inc.', { archived: true });
    await addFolder(2027, 'Contracts');
    await addFolder(2026, 'Marlowe'); // another year
    const before = await folderRows();
    await expect(fileInto(m.id, 2027)).rejects.toMatchObject({
      code: 'FOLDER_NOT_FOUND',
      message: 'Marlowe has no folder in 2027 yet.',
      details: {
        vendorId: m.id,
        vendorName: 'Marlowe',
        year: 2027,
        handMadeCandidates: [
          { id: match.id, title: 'Marlowe', archived: false },
          { id: archived.id, title: 'Marlowe Industries, Inc.', archived: true },
        ],
      },
    });
    expect(await folderRows()).toEqual(before);
    expect((await folderRow(match.id)).vendorId).toBeNull();
    expect(await actions()).toEqual([]);
  });

  it('leaves no year behind when it asks', async () => {
    const m = await addVendor('Marlowe');
    await expect(fileInto(m.id, 2031)).rejects.toMatchObject({ code: 'FOLDER_NOT_FOUND', details: { handMadeCandidates: [] } });
    expect(await t.db.select().from(years)).toEqual([]);
  });

  it("makes the folder, and the year's drawer by itself, on confirmCreateFolder", async () => {
    const m = await addVendor('Marlowe');
    const f = await fileInto(m.id, 2031, { confirmCreateFolder: true });
    expect(f).toMatchObject({ year: 2031, title: 'Marlowe', vendorId: m.id, archivedAt: null });
    expect((await t.db.select().from(years)).map((y) => y.year)).toEqual([2031]);
    const [entry] = await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'folder.create'));
    expect(entry).toMatchObject({ entityId: f.id, vendorId: m.id, after: { title: 'Marlowe', year: 2031, vendorId: m.id } });
    // Asked again, the same folder is used without a question.
    expect((await fileInto(m.id, 2031)).id).toBe(f.id);
    expect(await folderRows()).toHaveLength(1);
  });

  it("refuses to make a second folder with a hand-made folder's name, pointing to Use an existing folder", async () => {
    const m = await addVendor('Marlowe');
    await addFolder(2027, 'MARLOWE');
    await expect(fileInto(m.id, 2027, { confirmCreateFolder: true })).rejects.toMatchObject({
      code: 'VALIDATION',
      message: 'A folder called "Marlowe" already exists in 2027. Choose Use an existing folder.',
    });
    expect(await folderRows()).toHaveLength(1);
  });

  it("asks to bring back an archived hand-made folder with the vendor's name, and uses and links it on yes", async () => {
    const m = await addVendor('Marlowe');
    const old = await addFolder(2027, 'Marlowe', { archived: true });
    await expect(fileInto(m.id, 2027, { confirmCreateFolder: true })).rejects.toMatchObject({
      code: 'FOLDER_ARCHIVED',
      message: 'That folder is archived. Bring it back?',
      details: { folderId: old.id, title: 'Marlowe', year: 2027 },
    });
    const f = await fileInto(m.id, 2027, { confirmCreateFolder: true, confirmUnarchive: true });
    expect(f).toMatchObject({ id: old.id, vendorId: m.id, archivedAt: null });
    expect(await folderRows()).toHaveLength(1);
    expect(await actions()).toEqual(['folder.restore', 'folder.adopt']);
  });

  it("says plainly when the vendor's name is taken by another vendor's folder, active or archived", async () => {
    const m = await addVendor('Marlowe');
    const p = await addVendor('Palmwood');
    const taken = await addFolder(2027, 'MARLOWE', { vendorId: p.id });
    await expect(fileInto(m.id, 2027)).rejects.toMatchObject({ code: 'FOLDER_NOT_FOUND', details: { handMadeCandidates: [] } });
    const all = { confirmCreateFolder: true, confirmUnarchive: true };
    await expect(fileInto(m.id, 2027, all)).rejects.toMatchObject({
      code: 'VALIDATION',
      message: 'The folder "MARLOWE" in 2027 belongs to Palmwood. Rename that folder first, then try again.',
    });
    await t.db.update(folders).set({ archivedAt: new Date() }).where(eq(folders.id, taken.id));
    await expect(fileInto(m.id, 2027, all)).rejects.toMatchObject({
      code: 'VALIDATION',
      message: 'The archived folder "MARLOWE" in 2027 belongs to Palmwood. Rename that folder first, then try again.',
    });
    expect(await folderRow(taken.id)).toMatchObject({ vendorId: p.id });
    expect((await folderRow(taken.id)).archivedAt).not.toBeNull();
    // Once that folder is renamed, Create the folder works.
    await t.db.update(folders).set({ title: 'Palmwood' }).where(eq(folders.id, taken.id));
    expect(await fileInto(m.id, 2027, { confirmCreateFolder: true })).toMatchObject({ title: 'Marlowe', vendorId: m.id });
    expect(await actions()).toEqual(['folder.create']);
  });

  it('uses and links a chosen hand-made folder on useFolderId, recorded as folder.adopt', async () => {
    const m = await addVendor('Marlowe');
    const h = await addFolder(2027, 'Med supplies');
    const f = await fileInto(m.id, 2027, { useFolderId: h.id });
    expect(f).toMatchObject({ id: h.id, vendorId: m.id, title: 'Med supplies' });
    const [entry] = await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'folder.adopt'));
    expect(entry).toMatchObject({ entityId: h.id, vendorId: m.id, before: { vendorId: null }, after: { vendorId: m.id } });
    expect(entry!.summary).toBe(`${c.user.name} linked the folder Med supplies (2027) to the vendor Marlowe`);
    // Choosing the vendor's own folder is fine and records nothing more.
    expect((await fileInto(m.id, 2027, { useFolderId: h.id })).id).toBe(h.id);
    expect(await actions()).toEqual(['folder.adopt']);
  });

  it("refuses useFolderId for another vendor's folder, another year, another organization or no folder at all", async () => {
    const m = await addVendor('Marlowe');
    const other = await addVendor('Ironbark');
    const theirs = await addFolder(2027, 'Ironbark', { vendorId: other.id });
    const lastYear = await addFolder(2026, 'Spare');
    const orgId = await otherOrg();
    const foreign = await addFolder(2027, 'Foreign', { orgId });
    const cases: [string, string][] = [
      [theirs.id, 'That folder belongs to another vendor. Choose another folder.'],
      [lastYear.id, 'That folder is in 2026. Choose a folder in 2027.'],
      [foreign.id, 'That folder could not be found. Choose another folder.'],
      ['00000000-0000-4000-8000-0000000000ff', 'That folder could not be found. Choose another folder.'],
    ];
    for (const [id, message] of cases) {
      await expect(fileInto(m.id, 2027, { useFolderId: id, confirmUnarchive: true, confirmCreateFolder: true })).rejects.toMatchObject({
        code: 'VALIDATION',
        message,
      });
    }
    expect((await folderRow(theirs.id)).vendorId).toBe(other.id);
    expect((await folderRow(lastYear.id)).vendorId).toBeNull();
    expect((await folderRow(foreign.id)).vendorId).toBeNull();
    expect(await folderRows()).toHaveLength(3);
    expect(await actions()).toEqual([]);
  });

  it('refuses useFolderId for a hand-made folder when the vendor already has its own folder that year', async () => {
    const m = await addVendor('Marlowe');
    await addFolder(2027, 'Marlowe', { vendorId: m.id });
    const h = await addFolder(2027, 'Spare');
    await expect(fileInto(m.id, 2027, { useFolderId: h.id })).rejects.toMatchObject({
      code: 'VALIDATION',
      message: 'Marlowe already has a folder in 2027. Use that folder instead.',
    });
    expect((await folderRow(h.id)).vendorId).toBeNull();
  });

  it('asks before using a chosen archived folder, and brings it back and links it on yes', async () => {
    const m = await addVendor('Marlowe');
    const h = await addFolder(2027, 'Old Marlowe', { archived: true });
    await expect(fileInto(m.id, 2027, { useFolderId: h.id })).rejects.toMatchObject({
      code: 'FOLDER_ARCHIVED',
      details: { folderId: h.id, title: 'Old Marlowe', year: 2027 },
    });
    expect(await folderRow(h.id)).toMatchObject({ vendorId: null });
    expect((await folderRow(h.id)).archivedAt).not.toBeNull();
    const f = await fileInto(m.id, 2027, { useFolderId: h.id, confirmUnarchive: true });
    expect(f).toMatchObject({ id: h.id, vendorId: m.id, archivedAt: null });
    expect(await actions()).toEqual(['folder.restore', 'folder.adopt']);
  });

  it('refuses every answer in a closed year', async () => {
    const m = await addVendor('Marlowe');
    const h = await addFolder(2025, 'Spare', { status: 'closed' });
    const all = { confirmCreateFolder: true, confirmUnarchive: true };
    await expect(fileInto(m.id, 2025, all)).rejects.toMatchObject({ code: 'YEAR_CLOSED' });
    await expect(fileInto(m.id, 2025, { ...all, useFolderId: h.id })).rejects.toMatchObject({ code: 'YEAR_CLOSED' });
    expect(await folderRows()).toHaveLength(1);
    expect((await folderRow(h.id)).vendorId).toBeNull();
  });

  it('makes one folder when two confirmed requests overlap', async () => {
    const m = await addVendor('Marlowe');
    const got = await Promise.all([1, 2, 3].map(() => fileInto(m.id, 2027, { confirmCreateFolder: true })));
    expect(new Set(got.map((f) => f.id)).size).toBe(1);
    expect(await folderRows()).toHaveLength(1);
    expect((await actions()).filter((a) => a === 'folder.create')).toHaveLength(1);
  });

  it('uses a folder made between the question and the answer instead of making a second', async () => {
    const m = await addVendor('Marlowe');
    await expect(fileInto(m.id, 2027)).rejects.toMatchObject({ code: 'FOLDER_NOT_FOUND' });
    const made = await fileInto(m.id, 2027, { confirmCreateFolder: true }); // someone else answered first
    expect((await fileInto(m.id, 2027, { confirmCreateFolder: true })).id).toBe(made.id);
    expect(await folderRows()).toHaveLength(1);
  });

  it('refuses a hand-made folder that was linked to another vendor between the question and the answer', async () => {
    const m = await addVendor('Marlowe');
    const other = await addVendor('Marlowe Canada');
    const h = await addFolder(2027, 'Marlowe');
    await expect(fileInto(m.id, 2027)).rejects.toMatchObject({ details: { handMadeCandidates: [{ id: h.id }] } });
    await fileInto(other.id, 2027, { useFolderId: h.id }); // someone else chose it first
    await expect(fileInto(m.id, 2027, { useFolderId: h.id })).rejects.toMatchObject({ code: 'VALIDATION' });
    expect((await folderRow(h.id)).vendorId).toBe(other.id);
  });
});

describe('an archived vendor folder', () => {
  it('is asked about, and brought back on confirmUnarchive (folder.restore)', async () => {
    const m = await addVendor('Marlowe');
    const f = await addFolder(2027, 'Marlowe', { vendorId: m.id, archived: true });
    await expect(fileInto(m.id, 2027)).rejects.toMatchObject({
      code: 'FOLDER_ARCHIVED',
      details: { folderId: f.id, title: 'Marlowe', year: 2027 },
    });
    await expect(fileInto(m.id, 2027, { confirmCreateFolder: true })).rejects.toMatchObject({ code: 'FOLDER_ARCHIVED' });
    expect((await folderRow(f.id)).archivedAt).not.toBeNull();
    const back = await fileInto(m.id, 2027, { confirmUnarchive: true });
    expect(back).toMatchObject({ id: f.id, archivedAt: null });
    const [entry] = await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'folder.restore'));
    expect(entry).toMatchObject({ entityId: f.id, vendorId: m.id, before: { archived: true }, after: { archived: false } });
    expect(await folderRows()).toHaveLength(1);
  });

  it('changes nothing when confirmUnarchive answers a question that was not asked', async () => {
    const m = await addVendor('Marlowe');
    const f = await addFolder(2027, 'Marlowe', { vendorId: m.id });
    expect((await fileInto(m.id, 2027, { confirmUnarchive: true })).id).toBe(f.id);
    await expect(fileInto(m.id, 2028, { confirmUnarchive: true })).rejects.toMatchObject({ code: 'FOLDER_NOT_FOUND' });
    expect(await actions()).toEqual([]);
    expect(await folderRows()).toHaveLength(1);
  });

  it("never looks at another organization's folders", async () => {
    const m = await addVendor('Marlowe');
    const orgId = await otherOrg();
    await addFolder(2027, 'Marlowe', { orgId });
    await expect(fileInto(m.id, 2027)).rejects.toMatchObject({ code: 'FOLDER_NOT_FOUND', details: { handMadeCandidates: [] } });
    const theirVendor = await addVendor('Theirs', orgId);
    await expect(fileInto(theirVendor.id, 2027, { confirmCreateFolder: true })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(
      await t.db
        .select()
        .from(folders)
        .where(and(eq(folders.organizationId, TEST_ORG_ID))),
    ).toEqual([]);
  });
});

describe('"Use an existing folder" when the vendor already has its own folder', () => {
  it('refuses without locking the chosen folder row (two such requests cannot wait on each other)', async () => {
    const a = await addVendor('Alpha Supply');
    const b = await addVendor('Beta Supply');
    await addFolder(2027, 'Alpha Supply', { vendorId: a.id });
    const bFolder = await addFolder(2027, 'Beta Supply', { vendorId: b.id });
    // Every "select ... for update" goes through this method; the vendor's own folder is the only row that may be locked.
    const proto = Object.getPrototypeOf(t.db.select().from(folders));
    const spy = vi.spyOn(proto, 'for');
    try {
      await expect(fileInto(a.id, 2027, { useFolderId: bFolder.id })).rejects.toMatchObject({
        code: 'VALIDATION',
        message: 'Alpha Supply already has a folder in 2027. Use that folder instead.',
      });
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });
});
