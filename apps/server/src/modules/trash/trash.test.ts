import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { auditEntries, bundles, documents, folders, organizations, sessions, settings, users, vendors, years } from '../../db/schema.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';
import { putFile } from '../files/store.ts';
import type { FakeMailbox } from '../mail/test/fake-mailbox.ts';
import { runOwedMoves } from '../inbox/mover.ts';
import { allFilings, allItems, audits, fileFrom, inv, pdf, rcpt, SLOW, trayMailbox, whereIs } from '../inbox/test/tray.ts';

// Lets a test run something right after the first putFile call of an upload returns (once), to force an interleaving.
const hook = vi.hoisted(() => ({
  afterPutFile: undefined as undefined | (() => Promise<void>),
  calls: [] as { op: 'put' | 'lock' | 'delete'; sha: string }[],
}));
vi.mock('../files/lock.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../files/lock.ts')>();
  return {
    ...real,
    lockContent: async (...args: Parameters<typeof real.lockContent>) => {
      hook.calls.push({ op: 'lock', sha: args[1] });
      return real.lockContent(...args);
    },
  };
});
vi.mock('../files/store.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../files/store.ts')>();
  return {
    ...real,
    deleteFile: async (...args: Parameters<typeof real.deleteFile>) => {
      hook.calls.push({ op: 'delete', sha: args[1] });
      return real.deleteFile(...args);
    },
    putFile: async (...args: Parameters<typeof real.putFile>) => {
      const result = await real.putFile(...args);
      hook.calls.push({ op: 'put', sha: result.sha256 });
      const run = hook.afterPutFile;
      hook.afterPutFile = undefined;
      if (run) await run();
      return result;
    },
  };
});

type T = Awaited<ReturnType<typeof createTestApp>>;
type Who = Awaited<ReturnType<T['as']>>;
let t: T;
let admin: Who;
let filer: Who;
let viewer: Who;

const PDF = readFileSync(fileURLToPath(new URL('../../test/fixtures/one-page.pdf', import.meta.url)));
let counter = 0;
/** Different bytes every time, so each document has its own stored file unless a test passes the same content. */
const uniquePdf = () => Buffer.concat([PDF, Buffer.from(`\n% copy ${++counter}`)]);
const diskPath = (sha: string) => join(t.dataDir, 'files', sha.slice(0, 2), sha.slice(2, 4), sha);
const onDisk = (sha: string) => existsSync(diskPath(sha));

beforeEach(async () => {
  t = await createTestApp();
  admin = await t.as('admin');
  filer = await t.as('filer');
  viewer = await t.as('viewer');
});
afterEach(async () => {
  vi.useRealTimers();
  hook.afterPutFile = undefined;
  hook.calls.length = 0;
  await t.close();
});

async function makeVendor(name = 'Palmwood', orgId = TEST_ORG_ID) {
  const [v] = await t.db.insert(vendors).values({ organizationId: orgId, name, nameKey: name.toLowerCase() }).returning();
  return v!;
}

async function makeFolder(year: number, title: string, opts: { vendorId?: string | null; status?: 'open' | 'closed' } = {}) {
  await t.db
    .insert(years)
    .values({ organizationId: TEST_ORG_ID, year, status: opts.status ?? 'open' })
    .onConflictDoUpdate({ target: [years.organizationId, years.year], set: { status: opts.status ?? 'open' } });
  const [f] = await t.db
    .insert(folders)
    .values({ organizationId: TEST_ORG_ID, year, title, vendorId: opts.vendorId ?? null })
    .returning();
  return f!;
}

/** A real stored file plus a document row that uses it. */
async function addDoc(o: Partial<typeof documents.$inferInsert> & { content?: Buffer } = {}) {
  const { content, ...rest } = o;
  const stored = await putFile(t.dataDir, content ?? uniquePdf());
  const [row] = await t.db
    .insert(documents)
    .values({
      organizationId: TEST_ORG_ID,
      sha256: stored.sha256,
      mime: stored.mime,
      sizeBytes: stored.sizeBytes,
      originalName: 'bill.pdf',
      type: 'invoice',
      invoiceNumber: 'INV-1',
      invoiceNumberKey: 'inv1',
      docDate: '2026-10-01',
      source: 'upload',
      location: 'open_bills',
      createdBy: filer.ctx.user.id,
      ...rest,
    })
    .returning();
  return row!;
}

async function openBill(vendorId: string, extra: Partial<typeof documents.$inferInsert> & { content?: Buffer } = {}) {
  return addDoc({ vendorId, ...extra });
}

const row = async (id: string) => (await t.db.select().from(documents).where(eq(documents.id, id)))[0];
const trash = (who: Pick<Who, 'inject'>, id: string) => who.inject({ method: 'DELETE', url: `/api/documents/${id}` });
const restore = (who: Pick<Who, 'inject'>, id: string, payload?: Record<string, unknown>) =>
  who.inject({ method: 'POST', url: `/api/trash/${id}/restore`, ...(payload ? { payload } : {}) });
const CREATE = { confirmCreateFolder: true };
const purge = (who: Pick<Who, 'inject'>, id: string) => who.inject({ method: 'DELETE', url: `/api/trash/${id}` });
const empty = (who: Pick<Who, 'inject'>) => who.inject({ method: 'DELETE', url: '/api/trash' });
const list = (who: Pick<Who, 'inject'>) => who.inject({ method: 'GET', url: '/api/trash' });
const actions = async () => (await t.db.select().from(auditEntries)).map((a) => a.action).filter((a) => a.startsWith('trash.'));

async function otherOrgDoc(content: Buffer, location: 'trash' | 'open_bills' = 'trash') {
  const [org] = await t.db.insert(organizations).values({ name: 'Other Co' }).returning();
  const [user] = await t.db
    .insert(users)
    .values({ organizationId: org!.id, username: 'other', displayName: 'Other', passwordHash: 'x', role: 'admin' })
    .returning();
  const stored = await putFile(t.dataDir, content);
  const [doc] = await t.db
    .insert(documents)
    .values({
      organizationId: org!.id,
      sha256: stored.sha256,
      mime: stored.mime,
      sizeBytes: stored.sizeBytes,
      originalName: 'theirs.pdf',
      type: 'misc',
      source: 'upload',
      location,
      trashedFrom: location === 'trash' ? { location: 'unattached', folderId: null } : null,
      createdBy: user!.id,
    })
    .returning();
  return doc!;
}

describe('moving a document to the Trash', () => {
  it('moves an open bill to the Trash and out of Open Bills', async () => {
    const v = await makeVendor();
    const d = await openBill(v.id);
    expect((await filer.inject({ method: 'GET', url: '/api/open-bills' })).json().total).toBe(1);

    const res = await trash(filer, d.id);
    expect(res.statusCode).toBe(204);
    expect(res.body).toBe('');

    expect((await filer.inject({ method: 'GET', url: '/api/open-bills' })).json().total).toBe(0);
    const after = (await row(d.id))!;
    expect(after.location).toBe('trash');
    expect(after.folderId).toBeNull();
    expect(after.trashedFrom).toMatchObject({ location: 'open_bills', folderId: null, trashedBy: filer.ctx.user.id });
    const items = (await list(filer)).json().items;
    expect(items.map((i: { id: string }) => i.id)).toEqual([d.id]);
    expect(items[0]).toMatchObject({ id: d.id, location: 'trash', vendorName: 'Palmwood', trashedBy: filer.ctx.user.id });
    expect(typeof items[0].trashedAt).toBe('string');
    expect(onDisk(d.sha256)).toBe(true); // the file stays until it is deleted for good
  });

  it('accepts unattached receipts, filed misc documents and invoices filed directly', async () => {
    const v = await makeVendor();
    const f = await makeFolder(2026, 'Contracts');
    const receipt = await addDoc({ type: 'receipt', vendorId: v.id, location: 'unattached', invoiceNumber: null, invoiceNumberKey: null });
    const misc = await addDoc({
      type: 'misc',
      location: 'folder',
      folderId: f.id,
      invoiceNumber: null,
      invoiceNumberKey: null,
      permanent: true,
    });
    const direct = await addDoc({ vendorId: v.id, location: 'folder', folderId: f.id, noPayment: true });
    for (const d of [receipt, misc, direct]) expect((await trash(admin, d.id)).statusCode).toBe(204);
    expect((await row(misc.id))!.trashedFrom).toMatchObject({ location: 'folder', folderId: f.id, folderYear: 2026 });
    expect((await row(receipt.id))!.trashedFrom).toMatchObject({ location: 'unattached' });
  });

  it('refuses a document inside a bundle and says to unfile it first', async () => {
    const v = await makeVendor();
    const f = await makeFolder(2026, 'Palmwood', { vendorId: v.id });
    const [b] = await t.db
      .insert(bundles)
      .values({ organizationId: TEST_ORG_ID, vendorId: v.id, folderId: f.id, createdBy: filer.ctx.user.id })
      .returning();
    const d = await addDoc({ vendorId: v.id, location: 'bundle', bundleId: b!.id });
    const res = await trash(filer, d.id);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION');
    expect(res.json().error.message).toMatch(/unfile/i);
    expect(await row(d.id)).toMatchObject({ location: 'bundle', bundleId: b!.id });
    expect(await actions()).toEqual([]);
  });

  it('refuses a document that is already in the Trash', async () => {
    const d = await openBill((await makeVendor()).id);
    await trash(filer, d.id);
    const res = await trash(filer, d.id);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION');
    expect(await actions()).toEqual(['trash.move']);
  });

  it('refuses viewers, signed-out callers and unknown ids', async () => {
    const d = await openBill((await makeVendor()).id);
    expect((await trash(viewer, d.id)).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'DELETE', url: `/api/documents/${d.id}` })).statusCode).toBe(401);
    expect((await trash(filer, '00000000-0000-4000-8000-000000000009')).statusCode).toBe(404);
    expect((await row(d.id))!.location).toBe('open_bills');
  });

  it("cannot reach another organization's document", async () => {
    const theirs = await otherOrgDoc(uniquePdf(), 'open_bills');
    expect((await trash(admin, theirs.id)).statusCode).toBe(404);
    expect((await row(theirs.id))!.location).toBe('open_bills');
  });

  it('refuses to trash a document that lives in a closed year (YEAR_CLOSED)', async () => {
    const f = await makeFolder(2025, 'Old', { status: 'closed' });
    const d = await addDoc({ type: 'misc', location: 'folder', folderId: f.id, invoiceNumber: null, invoiceNumberKey: null });
    const res = await trash(admin, d.id);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('YEAR_CLOSED');
    expect(await row(d.id)).toMatchObject({ location: 'folder', folderId: f.id });
  });

  it('writes a trash.move audit entry', async () => {
    const d = await openBill((await makeVendor()).id);
    await trash(filer, d.id);
    const [e] = (await t.db.select().from(auditEntries)).filter((a) => a.action === 'trash.move');
    expect(e).toMatchObject({ entityType: 'document', entityId: d.id, userId: filer.ctx.user.id });
    expect(e!.summary).toContain('Trash');
    expect(e!.before).toMatchObject({ location: 'open_bills' });
    expect(e!.after).toMatchObject({ location: 'trash' });
  });
});

describe('restoring from the Trash', () => {
  it('restores an open bill exactly where it was, and the list is empty again', async () => {
    const v = await makeVendor();
    const d = await openBill(v.id, { poNumber: 'PO-7', totalCents: 1234 });
    await trash(filer, d.id);
    const res = await restore(filer, d.id);
    expect(res.statusCode).toBe(200);
    expect(res.json().document).toMatchObject({
      id: d.id,
      location: 'open_bills',
      folderId: null,
      invoiceNumber: 'INV-1',
      poNumber: 'PO-7',
      totalCents: 1234,
    });
    expect(await row(d.id)).toMatchObject({ location: 'open_bills', folderId: null, trashedFrom: null });
    expect((await list(filer)).json().items).toEqual([]);
    expect((await filer.inject({ method: 'GET', url: '/api/open-bills' })).json().total).toBe(1);
  });

  it('restores a receipt, a Permanent misc document and a direct-filed invoice as they were', async () => {
    const v = await makeVendor();
    const f = await makeFolder(2026, 'Palmwood', { vendorId: v.id });
    const receipt = await addDoc({ type: 'receipt', vendorId: v.id, location: 'unattached', invoiceNumber: null, invoiceNumberKey: null });
    const misc = await addDoc({
      type: 'misc',
      location: 'folder',
      folderId: f.id,
      permanent: true,
      invoiceNumber: null,
      invoiceNumberKey: null,
    });
    const direct = await addDoc({ vendorId: v.id, location: 'folder', folderId: f.id, noPayment: true });
    const before = await Promise.all([receipt, misc, direct].map((d) => row(d.id)));
    for (const d of [receipt, misc, direct]) {
      await trash(filer, d.id);
      expect((await restore(filer, d.id)).statusCode).toBe(200);
    }
    const after = await Promise.all([receipt, misc, direct].map((d) => row(d.id)));
    expect(after).toEqual(before);
  });

  it("sends a document to its vendor's folder for the right year when the original folder was deleted", async () => {
    const v = await makeVendor();
    const f = await makeFolder(2026, 'Palmwood', { vendorId: v.id });
    const d = await addDoc({ vendorId: v.id, location: 'folder', folderId: f.id, noPayment: true, docDate: '2026-12-30' });
    await trash(filer, d.id);
    // The folder cannot be removed through the app while the Trash holds this item, so remove it directly.
    await t.db.delete(folders).where(eq(folders.id, f.id));
    const res = await restore(filer, d.id, CREATE);
    expect(res.statusCode).toBe(200);
    const after = (await row(d.id))!;
    expect(after.location).toBe('folder');
    const [nf] = await t.db.select().from(folders).where(eq(folders.id, after.folderId!));
    expect(nf).toMatchObject({ year: 2026, vendorId: v.id, title: 'Palmwood' });
    expect(nf!.id).not.toBe(f.id);
  });

  it('uses the year of the original folder, not the date, when they differ', async () => {
    const v = await makeVendor();
    const f = await makeFolder(2025, 'Palmwood', { vendorId: v.id });
    const d = await addDoc({ vendorId: v.id, location: 'folder', folderId: f.id, noPayment: true, docDate: '2026-01-02' });
    await trash(filer, d.id);
    await t.db.delete(folders).where(eq(folders.id, f.id));
    await restore(filer, d.id, CREATE);
    const [nf] = await t.db
      .select()
      .from(folders)
      .where(eq(folders.id, (await row(d.id))!.folderId!));
    expect(nf!.year).toBe(2025);
  });

  it("falls back to the document's date year when the Trash entry has no year recorded", async () => {
    const v = await makeVendor();
    const gone = '00000000-0000-4000-8000-0000000000aa';
    const d = await addDoc({
      vendorId: v.id,
      location: 'trash',
      docDate: '2026-12-30',
      trashedFrom: { location: 'folder', folderId: gone },
    });
    expect((await restore(filer, d.id, CREATE)).statusCode).toBe(200);
    const [nf] = await t.db
      .select()
      .from(folders)
      .where(eq(folders.id, (await row(d.id))!.folderId!));
    expect(nf!.year).toBe(2026);
  });

  it("explains when a misc document's folder no longer exists", async () => {
    const f = await makeFolder(2026, 'Contracts');
    const d = await addDoc({ type: 'misc', location: 'folder', folderId: f.id, invoiceNumber: null, invoiceNumberKey: null });
    await trash(filer, d.id);
    await t.db.delete(folders).where(eq(folders.id, f.id));
    const res = await restore(filer, d.id);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION');
    expect(res.json().error.message).toMatch(/^The folder this came from no longer exists/);
    expect((await row(d.id))!.location).toBe('trash');
  });

  it('refuses to restore into a closed year (YEAR_CLOSED), whether the folder still exists or not', async () => {
    const v = await makeVendor();
    const f = await makeFolder(2026, 'Palmwood', { vendorId: v.id });
    const a = await addDoc({ vendorId: v.id, location: 'folder', folderId: f.id, noPayment: true });
    await trash(filer, a.id);
    await t.db
      .update(years)
      .set({ status: 'closed' })
      .where(and(eq(years.organizationId, TEST_ORG_ID), eq(years.year, 2026)));
    let res = await restore(admin, a.id);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('YEAR_CLOSED');
    expect((await row(a.id))!.location).toBe('trash');

    await t.db.delete(folders).where(eq(folders.id, f.id));
    res = await restore(admin, a.id, { ...CREATE, confirmUnarchive: true });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('YEAR_CLOSED');
    expect(await t.db.select().from(folders)).toEqual([]); // no folder was made in the closed year

    await t.db
      .update(years)
      .set({ status: 'open' })
      .where(and(eq(years.organizationId, TEST_ORG_ID), eq(years.year, 2026)));
    expect((await restore(admin, a.id, CREATE)).statusCode).toBe(200);
  });

  it('restores an invoice to Open Bills even if its number now duplicates another open invoice', async () => {
    const v = await makeVendor();
    const first = await openBill(v.id);
    await trash(filer, first.id);
    await openBill(v.id); // same vendor, same number INV-1
    expect((await restore(filer, first.id)).statusCode).toBe(200);
    expect(await t.db.select().from(documents).where(eq(documents.location, 'open_bills'))).toHaveLength(2);
  });

  it('lets a filer restore; refuses viewers, non-Trash items and other organizations', async () => {
    const d = await openBill((await makeVendor()).id);
    expect((await restore(filer, d.id)).statusCode).toBe(404); // not in the Trash
    await trash(filer, d.id);
    expect((await restore(viewer, d.id)).statusCode).toBe(403);
    const theirs = await otherOrgDoc(uniquePdf());
    expect((await restore(admin, theirs.id)).statusCode).toBe(404);
    expect((await row(theirs.id))!.location).toBe('trash');
    expect((await restore(filer, d.id)).statusCode).toBe(200);
  });

  it('writes a trash.restore audit entry', async () => {
    const d = await openBill((await makeVendor()).id);
    await trash(filer, d.id);
    await restore(admin, d.id);
    const [e] = (await t.db.select().from(auditEntries)).filter((a) => a.action === 'trash.restore');
    expect(e).toMatchObject({ entityId: d.id, userId: admin.ctx.user.id });
    expect(e!.before).toMatchObject({ location: 'trash' });
    expect(e!.after).toMatchObject({ location: 'open_bills' });
  });
});

describe('restoring asks before using a missing or archived folder', () => {
  it('asks before restoring into an archived folder, and brings it back on yes', async () => {
    const v = await makeVendor();
    const f = await makeFolder(2026, 'Palmwood', { vendorId: v.id });
    const d = await addDoc({ vendorId: v.id, location: 'folder', folderId: f.id, noPayment: true });
    await trash(filer, d.id);
    await t.db.update(folders).set({ archivedAt: new Date() }).where(eq(folders.id, f.id));
    const asked = await restore(filer, d.id, { confirmCreateFolder: true });
    expect(asked.statusCode).toBe(409);
    expect(asked.json().error).toMatchObject({
      code: 'FOLDER_ARCHIVED',
      message: 'That folder is archived. Bring it back?',
      details: { folderId: f.id, title: 'Palmwood', year: 2026 },
    });
    expect((await row(d.id))!.location).toBe('trash');
    const ok = await restore(filer, d.id, { confirmUnarchive: true });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().document).toMatchObject({ location: 'folder', folderId: f.id });
    expect((await t.db.select().from(folders).where(eq(folders.id, f.id)))[0]!.archivedAt).toBeNull();
    expect((await t.db.select().from(auditEntries)).map((a) => a.action).filter((a) => !a.startsWith('auth.'))).toEqual([
      'trash.move',
      'folder.restore',
      'trash.restore',
    ]);
  });

  it('asks before restoring into a missing vendor folder, offering hand-made ones, and uses the chosen one', async () => {
    const v = await makeVendor();
    const f = await makeFolder(2026, 'Palmwood', { vendorId: v.id });
    const d = await addDoc({ vendorId: v.id, location: 'folder', folderId: f.id, noPayment: true });
    await trash(filer, d.id);
    await t.db.delete(folders).where(eq(folders.id, f.id));
    const custom = await makeFolder(2026, 'palmwood');
    const asked = await restore(filer, d.id);
    expect(asked.json().error).toMatchObject({
      code: 'FOLDER_NOT_FOUND',
      message: 'Palmwood has no folder in 2026 yet.',
      details: { vendorId: v.id, year: 2026, handMadeCandidates: [{ id: custom.id, title: 'palmwood', archived: false }] },
    });
    expect((await row(d.id))!.location).toBe('trash');
    expect(await t.db.select().from(folders)).toHaveLength(1);
    const ok = await restore(filer, d.id, { useFolderId: custom.id });
    expect(ok.json().document).toMatchObject({ location: 'folder', folderId: custom.id });
    expect((await t.db.select().from(folders))[0]!.vendorId).toBe(v.id);
  });

  it('restores to Open Bills and Receipts waiting without any folder question', async () => {
    const v = await makeVendor();
    const d = await openBill(v.id);
    await trash(filer, d.id);
    expect((await restore(filer, d.id, {})).statusCode).toBe(200);
    expect(await t.db.select().from(folders)).toEqual([]);
  });
});

describe('deleting from the Trash for good', () => {
  it('lets a filer restore but not permanently delete or empty', async () => {
    const d = await openBill((await makeVendor()).id);
    await trash(filer, d.id);
    for (const who of [filer, viewer]) {
      const res = await purge(who, d.id);
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('FORBIDDEN');
      expect((await empty(who)).statusCode).toBe(403);
    }
    expect(await row(d.id)).toBeDefined();
    expect(onDisk(d.sha256)).toBe(true);
    expect((await restore(filer, d.id)).statusCode).toBe(200);
  });

  it('permanently deletes one item, removes its file from disk, and leaves the rest', async () => {
    const v = await makeVendor();
    const a = await openBill(v.id);
    const b = await openBill(v.id, { invoiceNumber: 'INV-2', invoiceNumberKey: 'inv2' });
    await trash(admin, a.id);
    await trash(admin, b.id);
    const res = await purge(admin, a.id);
    expect(res.statusCode).toBe(204);
    expect(await row(a.id)).toBeUndefined();
    expect(onDisk(a.sha256)).toBe(false);
    expect((await row(b.id))!.location).toBe('trash');
    expect(onDisk(b.sha256)).toBe(true);
    expect((await list(admin)).json().items.map((i: { id: string }) => i.id)).toEqual([b.id]);
    expect((await purge(admin, a.id)).statusCode).toBe(404);
  });

  it('only deletes things that are in the Trash', async () => {
    const d = await openBill((await makeVendor()).id);
    expect((await purge(admin, d.id)).statusCode).toBe(404);
    expect(await row(d.id)).toBeDefined();
    expect(onDisk(d.sha256)).toBe(true);
  });

  it('keeps the file while another document in the same organization uses the same content', async () => {
    const same = uniquePdf();
    const v = await makeVendor();
    const a = await openBill(v.id, { content: same });
    const b = await openBill(v.id, { content: same, invoiceNumber: 'INV-2', invoiceNumberKey: 'inv2' });
    expect(a.sha256).toBe(b.sha256);
    await trash(admin, a.id);
    expect((await purge(admin, a.id)).statusCode).toBe(204);
    expect(onDisk(b.sha256)).toBe(true);
    // The other copy is still readable.
    expect((await admin.inject({ method: 'GET', url: `/api/documents/${b.id}/file` })).statusCode).toBe(200);
    // It also stays while the other copy is itself in the Trash, and goes with the last one.
    await trash(admin, b.id);
    expect((await purge(admin, b.id)).statusCode).toBe(204);
    expect(onDisk(b.sha256)).toBe(false);
  });

  it('keeps the file while a document in a DIFFERENT organization uses the same content', async () => {
    const same = uniquePdf();
    const mine = await openBill((await makeVendor()).id, { content: same });
    const theirs = await otherOrgDoc(same, 'open_bills');
    await trash(admin, mine.id);
    expect((await purge(admin, mine.id)).statusCode).toBe(204);
    expect(onDisk(mine.sha256)).toBe(true);
    expect(await row(theirs.id)).toBeDefined();
    // The same holds when emptying the whole Trash.
    const mine2 = await openBill((await makeVendor('Other vendor')).id, { content: same });
    await trash(admin, mine2.id);
    expect((await empty(admin)).statusCode).toBe(200);
    expect(onDisk(mine2.sha256)).toBe(true);
  });

  it("cannot reach another organization's Trash", async () => {
    const theirs = await otherOrgDoc(uniquePdf());
    expect((await purge(admin, theirs.id)).statusCode).toBe(404);
    expect((await list(admin)).json().items).toEqual([]);
    expect((await empty(admin)).json()).toMatchObject({ deleted: 0 });
    expect(await row(theirs.id)).toBeDefined();
    expect(onDisk(theirs.sha256)).toBe(true);
  });

  it('empties the Trash: every item and its file, nothing else', async () => {
    const v = await makeVendor();
    const kept = await openBill(v.id, { invoiceNumber: 'KEEP', invoiceNumberKey: 'keep' });
    const gone: Awaited<ReturnType<typeof openBill>>[] = [];
    for (let i = 0; i < 25; i++) {
      const d = await openBill(v.id, { invoiceNumber: `N-${i}`, invoiceNumberKey: `n${i}` });
      gone.push(d);
      await trash(filer, d.id);
    }
    const res = await empty(admin);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ deleted: 25 });
    expect((await list(admin)).json()).toMatchObject({ items: [] });
    expect(await t.db.select().from(documents)).toHaveLength(1);
    expect(gone.some((d) => onDisk(d.sha256))).toBe(false);
    expect(onDisk(kept.sha256)).toBe(true);
    expect((await empty(admin)).json()).toEqual({ deleted: 0 });
  });

  it('lets a folder be deleted once its only Trash item is gone for good', async () => {
    const f = await makeFolder(2026, 'Was full');
    const d = await addDoc({ type: 'misc', location: 'folder', folderId: f.id, invoiceNumber: null, invoiceNumberKey: null });
    await trash(admin, d.id);
    const blocked = await admin.inject({ method: 'DELETE', url: `/api/folders/${f.id}` });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error.code).toBe('FOLDER_NOT_EMPTY');
    await purge(admin, d.id);
    expect((await admin.inject({ method: 'DELETE', url: `/api/folders/${f.id}` })).statusCode).toBe(200);
    expect(await t.db.select().from(folders)).toEqual([]);
  });

  it('writes trash.delete for every item deleted (singly or by emptying) and one trash.empty summary', async () => {
    const v = await makeVendor();
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const d = await openBill(v.id, { invoiceNumber: `N-${i}`, invoiceNumberKey: `n${i}` });
      ids.push(d.id);
      await trash(filer, d.id);
    }
    await purge(admin, ids[0]!);
    await empty(admin);
    const entries = (await t.db.select().from(auditEntries)).filter((a) => a.action.startsWith('trash.'));
    expect(entries.map((e) => e.action).sort()).toEqual([
      'trash.delete',
      'trash.delete',
      'trash.delete',
      'trash.empty',
      'trash.move',
      'trash.move',
      'trash.move',
    ]);
    const deletes = entries.filter((e) => e.action === 'trash.delete');
    expect(deletes.map((e) => e.entityId).sort()).toEqual([...ids].sort());
    for (const e of deletes) {
      expect(e.userId).toBe(admin.ctx.user.id);
      expect(e.before).toMatchObject({ vendorName: 'Palmwood', type: 'invoice' });
      expect(e.summary).toContain('Palmwood');
    }
    expect(deletes.map((e) => (e.before as { invoiceNumber: string }).invoiceNumber).sort()).toEqual(['N-0', 'N-1', 'N-2']);
    const emptied = entries.find((e) => e.action === 'trash.empty')!;
    expect(emptied.summary).toContain('2');
    expect(emptied.after).toMatchObject({ count: 2 });
    expect((emptied.after as { ids: string[] }).ids.sort()).toEqual([ids[1], ids[2]].sort());
  });

  it('records trash.move and trash.restore too', async () => {
    const d = await openBill((await makeVendor()).id);
    await trash(filer, d.id);
    await restore(filer, d.id);
    expect(await actions()).toEqual(['trash.move', 'trash.restore']);
  });

  it('does not lose the file when an identical upload races a permanent delete of the last other copy', async () => {
    const same = uniquePdf();
    const first = await openBill((await makeVendor()).id, { content: same });
    await trash(admin, first.id);
    // Right after the upload finds the file already stored, the admin deletes the only other copy for good.
    hook.calls.length = 0;
    hook.afterPutFile = async () => {
      expect((await purge(admin, first.id)).statusCode).toBe(204);
    };
    const boundary = '----race';
    const meta = JSON.stringify({
      kind: 'invoice',
      vendorName: 'Palmwood',
      confirmNewVendor: true,
      invoiceNumber: 'INV-NEW',
      invoiceDate: '2026-10-01',
      totalCents: 1000,
      destination: 'open_bills',
    });
    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="meta"\r\n\r\n${meta}\r\n`),
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="bill.pdf"\r\nContent-Type: application/pdf\r\n\r\n`,
      ),
      same,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const res = await filer.inject({
      method: 'POST',
      url: '/api/documents',
      payload,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    });
    expect(res.statusCode).toBe(200);
    // The single-connection test database cannot prove the lock itself, so check the order the calls are made in:
    // upload saves, purge locks then deletes, upload locks then saves again.
    expect(hook.calls.filter((c) => c.sha === first.sha256).map((c) => c.op)).toEqual(['put', 'lock', 'delete', 'lock', 'put']);
    const doc = res.json().document;
    expect(await row(first.id)).toBeUndefined();
    expect(onDisk(first.sha256)).toBe(true);
    const file = await filer.inject({ method: 'GET', url: `/api/documents/${doc.id}/file` });
    expect(file.statusCode).toBe(200);
    expect(file.rawPayload.equals(same)).toBe(true);
  });

  describe('when the database step fails', () => {
    beforeEach(async () => {
      // Makes the audit insert for a permanent delete or an empty fail, as a crash in the middle would.
      await t.db.execute(sql`create function fail_trash_audit() returns trigger language plpgsql as $$
        begin raise exception 'simulated failure'; end $$`);
      await t.db.execute(sql`create trigger fail_trash_audit before insert on audit_entries
        for each row when (new.action in ('trash.delete', 'trash.empty')) execute function fail_trash_audit()`);
    });

    it('keeps the row and the file when a permanent delete fails', async () => {
      const d = await openBill((await makeVendor()).id);
      await trash(admin, d.id);
      const res = await purge(admin, d.id);
      expect(res.statusCode).toBe(500);
      expect((await row(d.id))!.location).toBe('trash');
      expect(onDisk(d.sha256)).toBe(true);
    });

    it('keeps every row and file when emptying fails', async () => {
      const v = await makeVendor();
      const ds = [await openBill(v.id), await openBill(v.id, { invoiceNumber: 'N-2', invoiceNumberKey: 'n2' })];
      for (const d of ds) await trash(admin, d.id);
      expect((await empty(admin)).statusCode).toBe(500);
      expect(await t.db.select().from(documents).where(eq(documents.location, 'trash'))).toHaveLength(2);
      expect(ds.every((d) => onDisk(d.sha256))).toBe(true);
    });
  });
});

describe('the Trash list', () => {
  it('lists newest trashed first, with who and when', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const v = await makeVendor();
    const a = await openBill(v.id, { invoiceNumber: 'A', invoiceNumberKey: 'a' });
    const b = await openBill(v.id, { invoiceNumber: 'B', invoiceNumberKey: 'b' });
    const c = await openBill(v.id, { invoiceNumber: 'C', invoiceNumberKey: 'c' });
    const base = Date.now();
    vi.setSystemTime(base + 1000);
    await trash(filer, a.id);
    vi.setSystemTime(base + 2000);
    await trash(admin, c.id);
    vi.setSystemTime(base + 3000);
    await trash(filer, b.id);
    const { items } = (await list(admin)).json();
    expect(items.map((i: { invoiceNumber: string }) => i.invoiceNumber)).toEqual(['B', 'C', 'A']);
    expect(items[0].trashedAt).toBe(new Date(base + 3000).toISOString());
    expect(items[1].trashedBy).toBe(admin.ctx.user.id);
    expect(items[1].trashedByName).toBe(admin.ctx.user.name);
    expect(items[0].trashedByName).toBe(filer.ctx.user.name);
  });

  it('is for admins and filers only', async () => {
    const res = await list(viewer);
    expect(res.statusCode).toBe(403);
    expect((await t.app.inject({ method: 'GET', url: '/api/trash' })).statusCode).toBe(401);
    expect((await list(filer)).statusCode).toBe(200);
  });
});

describe('the 90-day prompt', () => {
  const T0 = () => new Date(2027, 0, 15, 12, 0, 0);
  const prompt = async (who: Pick<Who, 'inject'> = admin) => (await list(who)).json().promptToClear as boolean;
  /** The clock moves, so keep the signed-in sessions fresh rather than letting them time out. */
  const setNow = async (d: Date) => {
    vi.setSystemTime(d);
    await t.db.update(sessions).set({ lastSeenAt: d });
  };
  const days = (n: number) => new Date(2027, 0, 15 + n, 12, 0, 0);

  async function trashOne() {
    const d = await openBill((await makeVendor()).id);
    await trash(filer, d.id);
    return d;
  }

  it('prompts the admin when the Trash has items and the question was never answered', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await setNow(T0());
    expect(await prompt()).toBe(false); // nothing in the Trash
    await trashOne();
    expect(await prompt()).toBe(true);
  });

  it('prompts again 90 days after the last answer and not before, counted from the day it was answered', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await setNow(T0());
    await trashOne();
    const answered = await admin.inject({ method: 'POST', url: '/api/trash/prompt-answered' });
    expect(answered.statusCode).toBe(204);
    expect((await t.db.select().from(settings).where(eq(settings.key, 'trash_prompt_last_answered')))[0]!.value).toBe('2027-01-15');
    expect(await prompt()).toBe(false);
    await setNow(days(89));
    expect(await prompt()).toBe(false);
    await setNow(days(90));
    expect(await prompt()).toBe(true); // every 90 days: day 90 asks again
    await setNow(days(91));
    expect(await prompt()).toBe(true);
    // Answering again starts the 90 days over.
    await admin.inject({ method: 'POST', url: '/api/trash/prompt-answered' });
    expect(await prompt()).toBe(false);
  });

  it('counts days across month and year ends and leap days', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await setNow(T0());
    await trashOne();
    for (const [answered, today, expected] of [
      ['2026-12-31', '2027-03-30', false], // 89 days
      ['2026-12-31', '2027-03-31', true], // 90 days
      ['2028-01-01', '2028-03-30', false], // 89 days across a leap day
      ['2028-01-01', '2028-03-31', true], // 90 days
    ] as const) {
      await t.db.delete(settings);
      await t.db.insert(settings).values({ organizationId: TEST_ORG_ID, key: 'trash_prompt_last_answered', value: answered });
      const [y, m, d] = today.split('-').map(Number);
      await setNow(new Date(y!, m! - 1, d!, 12));
      expect(await prompt(), `${answered} -> ${today}`).toBe(expected);
    }
  });

  it('never prompts a filer, and not when the Trash is empty', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await setNow(T0());
    expect(await prompt(admin)).toBe(false);
    await trashOne();
    expect(await prompt(filer)).toBe(false);
    expect(await prompt(admin)).toBe(true);
    await empty(admin);
    expect(await prompt(admin)).toBe(false);
  });

  it('only an admin can answer, and the answer is audited', async () => {
    expect((await filer.inject({ method: 'POST', url: '/api/trash/prompt-answered' })).statusCode).toBe(403);
    expect((await viewer.inject({ method: 'POST', url: '/api/trash/prompt-answered' })).statusCode).toBe(403);
    expect(await t.db.select().from(settings)).toEqual([]);
    await admin.inject({ method: 'POST', url: '/api/trash/prompt-answered' });
    const e = (await t.db.select().from(auditEntries)).filter((a) => a.action === 'setting.update');
    expect(e).toHaveLength(1);
    expect(e[0]!.summary).toContain('trash_prompt_last_answered');
  });

  it("ignores another organization's answer", async () => {
    const [org] = await t.db.insert(organizations).values({ name: 'Other' }).returning();
    await t.db.insert(settings).values({ organizationId: org!.id, key: 'trash_prompt_last_answered', value: '2099-01-01' });
    await trashOne();
    expect(await prompt()).toBe(true);
  });
});

describe('documents filed from an email (Plan 4, plan D5)', () => {
  let fake: FakeMailbox;
  beforeEach(async () => {
    await t.close();
    fake = trayMailbox();
    t = await createTestApp({ mail: { connector: fake, address: 'accounting@example.com' } });
    admin = await t.as('admin');
    filer = await t.as('filer');
  }, SLOW);

  async function filedInvoice() {
    const ref = fake.addEmail('INBOX', {
      from: 'billing@cedar-ridge.example',
      subject: 'Invoice 2044',
      attachments: [{ filename: 'Invoice.pdf', mime: 'application/pdf', bytes: await pdf() }],
    });
    const res = await fileFrom(filer, ref, '2', inv());
    expect(res.json().email).toBe('moved');
    const [now] = await whereIs(fake, 'Invoice 2044');
    return { id: res.json().document.id as string, ref: now!.ref };
  }

  it(
    'frees the attachment to be filed again when its document goes to the Trash',
    async () => {
      const { id, ref } = await filedInvoice();
      expect((await fileFrom(filer, ref, '2', inv())).json().error.code).toBe('EMAIL_ALREADY_FILED');
      expect((await trash(filer, id)).statusCode).toBe(204);
      const listed = (await filer.inject({ method: 'GET', url: '/api/inbox/emails?folder=RECEIVED' })).json().emails[0];
      expect(listed).toMatchObject({ state: 'new', filedParts: [] });
      const again = await fileFrom(filer, ref, '2', inv());
      expect(again.statusCode).toBe(200);
      expect(again.json().email).toBe('stays'); // filed from RECEIVED itself: nothing to move
    },
    SLOW,
  );

  it(
    'lets a filed document be deleted for good, singly and by emptying the Trash, taking its filing with it',
    async () => {
      const first = await filedInvoice();
      expect((await trash(filer, first.id)).statusCode).toBe(204);
      expect((await purge(admin, first.id)).statusCode).toBe(204);
      expect(await allFilings(t.db)).toEqual([]);

      const second = await fileFrom(filer, first.ref, '2', inv());
      expect(second.statusCode).toBe(200);
      expect(await allFilings(t.db)).toHaveLength(1);
      expect((await trash(filer, second.json().document.id)).statusCode).toBe(204);
      expect((await empty(admin)).statusCode).toBe(200);
      expect(await allFilings(t.db)).toEqual([]);
      expect(await allItems(t.db)).toHaveLength(1); // what Manila remembers about the email itself stays
    },
    SLOW,
  );

  it(
    'cancels, with mail.not_done, the owed move of an email whose only receipt went to the Trash before it was attached',
    async () => {
      const ref = fake.addEmail('INBOX', {
        from: 'receipts@harbor-mobility.example',
        subject: 'Payment receipt',
        attachments: [{ filename: 'Receipt.pdf', mime: 'application/pdf', bytes: await pdf(1, 'Receipt') }],
      });
      const res = await fileFrom(filer, ref, '2', rcpt({ vendorName: 'Harbor Mobility' }));
      expect((await allItems(t.db))[0]).toMatchObject({ moveWhen: 'attached' });
      expect((await trash(filer, res.json().document.id)).statusCode).toBe(204);
      expect(await runOwedMoves(t.db, fake, TEST_ORG_ID)).toEqual(['stopped']);
      const [stopped] = await audits(t.db, 'mail.not_done');
      expect(stopped!.summary).toBe(
        'The email from receipts@harbor-mobility.example "Payment receipt" was not moved to RECEIVED after Test filer 2 filed it: its receipt was moved to the Trash',
      );
      expect((await allItems(t.db))[0]!.moveTo).toBeNull();
      expect(await whereIs(fake, 'Payment receipt')).toEqual([expect.objectContaining({ folder: 'INBOX', seen: false })]);
    },
    SLOW,
  );

  it(
    'cancels, with mail.not_done, the owed move of an email when everything filed from it went to the Trash',
    async () => {
      const ref = fake.addEmail('INBOX', {
        from: 'billing@cedar-ridge.example',
        subject: 'Invoice 2044',
        attachments: [{ filename: 'Invoice.pdf', mime: 'application/pdf', bytes: await pdf() }],
      });
      fake.failNextMove = true;
      const res = await fileFrom(filer, ref, '2', inv());
      expect(res.json().email).toBe('waiting_to_move');
      expect((await allItems(t.db))[0]).toMatchObject({ moveTo: 'RECEIVED', moveWhen: 'now' });
      expect((await trash(filer, res.json().document.id)).statusCode).toBe(204);
      expect(await runOwedMoves(t.db, fake, TEST_ORG_ID, new Date(Date.now() + 24 * 60 * 60_000))).toEqual(['stopped']);
      const stopped = await audits(t.db, 'mail.not_done');
      expect(stopped).toHaveLength(1);
      expect(stopped[0]!.summary).toBe(
        'The email from billing@cedar-ridge.example "Invoice 2044" was not moved to RECEIVED after Test filer 2 filed it: what was filed from it was moved to the Trash',
      );
      expect((await allItems(t.db))[0]!.moveTo).toBeNull();
      expect(await whereIs(fake, 'Invoice 2044')).toEqual([expect.objectContaining({ folder: 'INBOX', seen: false })]);
      expect(await runOwedMoves(t.db, fake, TEST_ORG_ID, new Date(Date.now() + 24 * 60 * 60_000))).toEqual([]);
      expect(await audits(t.db, 'mail.not_done')).toHaveLength(1);
    },
    SLOW,
  );
});
