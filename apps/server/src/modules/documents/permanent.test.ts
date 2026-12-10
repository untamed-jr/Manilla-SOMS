import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { auditEntries, documents, folders, organizations, vendors, years } from '../../db/schema.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';

// The Permanent tag (spec 5.1a, 4.4, 11.4, Plan 1b Task 9): the one change a closed year still allows besides archiving.

type T = Awaited<ReturnType<typeof createTestApp>>;
type Who = Awaited<ReturnType<T['as']>>;
let t: T;
let admin: Who;
let filer: Who;
let viewer: Who;

// The year is read once and the date held still, so a run that crosses midnight on New Year's Eve cannot disagree with itself.
const NOW = new Date();
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  t = await createTestApp();
  admin = await t.as('admin');
  filer = await t.as('filer');
  viewer = await t.as('viewer');
});
afterEach(async () => {
  vi.useRealTimers();
  await t.close();
});

const THIS_YEAR = NOW.getFullYear();
const REMOVE = { permanent: false, confirmRemovePermanent: true };

async function makeFolder(year: number, status: 'open' | 'closed' = 'open', title = 'Contracts', orgId = TEST_ORG_ID) {
  await t.db
    .insert(years)
    .values({ organizationId: orgId, year, status })
    .onConflictDoUpdate({
      target: [years.organizationId, years.year],
      set: { status },
    });
  const [f] = await t.db.insert(folders).values({ organizationId: orgId, year, title }).returning();
  return f!;
}

async function makeDoc(o: Partial<typeof documents.$inferInsert> = {}) {
  const [d] = await t.db
    .insert(documents)
    .values({
      organizationId: TEST_ORG_ID,
      sha256: 'a'.repeat(64),
      mime: 'application/pdf',
      sizeBytes: 10,
      originalName: 'w9.pdf',
      type: 'misc',
      label: 'W-9',
      source: 'upload',
      location: 'folder',
      createdBy: filer.ctx.user.id,
      ...o,
    })
    .returning();
  return d!;
}

const post = (who: Pick<Who, 'inject'>, id: string, payload: Record<string, unknown>) =>
  who.inject({ method: 'POST', url: `/api/documents/${id}/permanent`, payload });
const row = async (id: string) => (await t.db.select().from(documents).where(eq(documents.id, id)))[0]!;
const permanentAudits = async () => (await t.db.select().from(auditEntries)).filter((a) => a.action.startsWith('document.permanent'));

describe('adding and removing the tag', () => {
  it('tags a document, clearing any earlier removal year, and answers with the document', async () => {
    const f = await makeFolder(2026);
    const d = await makeDoc({ folderId: f.id, permanentUntilYear: 2025 });
    const res = await post(filer, d.id, { permanent: true });
    expect(res.statusCode).toBe(200);
    expect(res.json().document).toMatchObject({ id: d.id, permanent: true });
    expect(await row(d.id)).toMatchObject({ permanent: true, permanentUntilYear: null });
  });

  it('removes the tag with the confirmation and records the current year', async () => {
    const f = await makeFolder(2026);
    const d = await makeDoc({ folderId: f.id, permanent: true });
    const res = await post(admin, d.id, REMOVE);
    expect(res.statusCode).toBe(200);
    expect(res.json().document.permanent).toBe(false);
    expect(await row(d.id)).toMatchObject({ permanent: false, permanentUntilYear: THIS_YEAR });
  });

  it('refuses removal without confirmRemovePermanent (absent or false) and changes nothing', async () => {
    const f = await makeFolder(2026);
    const d = await makeDoc({ folderId: f.id, permanent: true });
    for (const payload of [{ permanent: false }, { permanent: false, confirmRemovePermanent: false }]) {
      const res = await post(filer, d.id, payload);
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toMatchObject({ code: 'VALIDATION', message: 'Removing the Permanent tag needs both confirmations.' });
    }
    expect(await row(d.id)).toMatchObject({ permanent: true, permanentUntilYear: null });
    expect(await permanentAudits()).toHaveLength(0);
  });

  it('refuses an untagged document being "removed" without the flag too, so the flag is never optional for permanent:false', async () => {
    const f = await makeFolder(2026);
    const d = await makeDoc({ folderId: f.id });
    expect((await post(filer, d.id, { permanent: false })).statusCode).toBe(400);
  });

  it('tagging does not need the flag, and an extra flag on a tag changes nothing', async () => {
    const f = await makeFolder(2026);
    const d = await makeDoc({ folderId: f.id });
    expect((await post(filer, d.id, { permanent: true, confirmRemovePermanent: true })).statusCode).toBe(200);
    expect((await row(d.id)).permanent).toBe(true);
  });

  it('tagging again after a removal clears permanent_until_year', async () => {
    const f = await makeFolder(2026);
    const d = await makeDoc({ folderId: f.id, permanent: true });
    await post(filer, d.id, REMOVE);
    expect((await row(d.id)).permanentUntilYear).toBe(THIS_YEAR);
    await post(filer, d.id, { permanent: true });
    expect(await row(d.id)).toMatchObject({ permanent: true, permanentUntilYear: null });
  });

  it('tagging an already tagged document, or removing an untagged one with the flag, changes and records nothing', async () => {
    const f = await makeFolder(2026);
    const on = await makeDoc({ folderId: f.id, permanent: true });
    const off = await makeDoc({ folderId: f.id });
    expect((await post(filer, on.id, { permanent: true })).statusCode).toBe(200);
    expect((await post(filer, off.id, REMOVE)).statusCode).toBe(200);
    expect(await row(on.id)).toMatchObject({ permanent: true, permanentUntilYear: null });
    expect(await row(off.id)).toMatchObject({ permanent: false, permanentUntilYear: null });
    expect(await permanentAudits()).toHaveLength(0);
  });

  it('rejects unknown fields and a non-boolean permanent', async () => {
    const f = await makeFolder(2026);
    const d = await makeDoc({ folderId: f.id });
    expect((await post(filer, d.id, { permanent: true, label: 'x' })).statusCode).toBe(400);
    expect((await post(filer, d.id, { permanent: 'yes' })).statusCode).toBe(400);
    expect((await post(filer, d.id, {})).statusCode).toBe(400);
  });
});

describe('a closed year (Review Focus 7)', () => {
  it('adds and removes the tag in a closed year', async () => {
    const f = await makeFolder(2025, 'closed');
    const d = await makeDoc({ folderId: f.id });
    expect((await post(filer, d.id, { permanent: true })).statusCode).toBe(200);
    expect((await row(d.id)).permanent).toBe(true);
    expect((await post(filer, d.id, REMOVE)).statusCode).toBe(200);
    expect(await row(d.id)).toMatchObject({ permanent: false, permanentUntilYear: THIS_YEAR });
  });

  it('still refuses an edit and a move to the Trash in the same closed year', async () => {
    const f = await makeFolder(2025, 'closed');
    const d = await makeDoc({ folderId: f.id, permanent: true });
    const edit = await filer.inject({ method: 'PATCH', url: `/api/documents/${d.id}`, payload: { label: 'W-9 2025' } });
    expect(edit.statusCode).toBe(409);
    expect(edit.json().error.code).toBe('YEAR_CLOSED');
    const trash = await filer.inject({ method: 'DELETE', url: `/api/documents/${d.id}` });
    expect(trash.json().error.code).toBe('YEAR_CLOSED');
    expect(await row(d.id)).toMatchObject({ label: 'W-9', location: 'folder', permanent: true });
    // The tag may still change after those refusals.
    expect((await post(filer, d.id, REMOVE)).statusCode).toBe(200);
  });
});

describe('who and what', () => {
  it('refuses a viewer, and changes nothing', async () => {
    const f = await makeFolder(2026);
    const d = await makeDoc({ folderId: f.id, permanent: true });
    const a = await post(viewer, d.id, REMOVE);
    expect(a.statusCode).toBe(403);
    const b = await post(viewer, d.id, { permanent: true });
    expect(b.statusCode).toBe(403);
    expect(await row(d.id)).toMatchObject({ permanent: true, permanentUntilYear: null });
    expect(await permanentAudits()).toHaveLength(0);
  });

  it('refuses a request without a session', async () => {
    const f = await makeFolder(2026);
    const d = await makeDoc({ folderId: f.id });
    const res = await t.app.inject({ method: 'POST', url: `/api/documents/${d.id}/permanent`, payload: { permanent: true } });
    expect(res.statusCode).toBe(401);
  });

  it('refuses the tag on an invoice, a receipt and a credit memo', async () => {
    const [v] = await t.db.insert(vendors).values({ organizationId: TEST_ORG_ID, name: 'Palmwood', nameKey: 'palmwood' }).returning();
    for (const type of ['invoice', 'receipt', 'credit_memo'] as const) {
      const d = await makeDoc({
        type,
        label: null,
        vendorId: v!.id,
        invoiceNumber: type === 'receipt' ? null : 'X-1',
        invoiceNumberKey: type === 'receipt' ? null : 'x1',
        totalCents: type === 'credit_memo' ? -100 : 100,
        location: 'open_bills',
      });
      const res = await post(filer, d.id, { permanent: true });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION');
      expect((await row(d.id)).permanent).toBe(false);
    }
    expect(await permanentAudits()).toHaveLength(0);
  });

  it('refuses a document in the Trash', async () => {
    const f = await makeFolder(2026);
    const d = await makeDoc({ folderId: f.id, permanent: true, location: 'trash' });
    const res = await post(filer, d.id, REMOVE);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION');
    expect((await row(d.id)).permanent).toBe(true);
  });

  it("finds nothing for an unknown id or another organization's document", async () => {
    const [other] = await t.db.insert(organizations).values({ name: 'Other Co' }).returning();
    const of = await makeFolder(2026, 'open', 'Theirs', other!.id);
    const theirs = await makeDoc({ organizationId: other!.id, folderId: of.id, permanent: true });
    const res = await post(admin, theirs.id, REMOVE);
    expect(res.statusCode).toBe(404);
    expect((await post(admin, '00000000-0000-4000-8000-0000000000ff', { permanent: true })).statusCode).toBe(404);
    expect((await post(admin, 'not-an-id', { permanent: true })).statusCode).toBe(400);
    expect(await row(theirs.id)).toMatchObject({ permanent: true, permanentUntilYear: null });
  });
});

describe('what the tag does to later years', () => {
  it('keeps showing an untagged document up to the year it was untagged, then stops', async () => {
    const old = await makeFolder(2024, 'open', 'Contracts');
    const d = await makeDoc({ folderId: old.id, permanent: true });
    const itemIds = async (folder: { id: string }) =>
      ((await admin.inject({ method: 'GET', url: `/api/folders/${folder.id}/items` })).json().items as { document: { id: string } }[]).map(
        (i) => i.document.id,
      );
    const same = await makeFolder(THIS_YEAR, 'open', 'Contracts');
    const later = await makeFolder(THIS_YEAR + 1, 'open', 'Contracts');
    expect(await itemIds(same)).toContain(d.id);
    expect(await itemIds(later)).toContain(d.id);
    await post(filer, d.id, REMOVE);
    expect(await itemIds(same)).toContain(d.id);
    expect(await itemIds(later)).not.toContain(d.id);
    expect(await itemIds(old)).toContain(d.id);
    // Tagged again: shown in later years once more.
    await post(filer, d.id, { permanent: true });
    expect(await itemIds(later)).toContain(d.id);
  });
});

describe('the audit trail', () => {
  it('records document.permanent_on and document.permanent_off with permanentUntilYear, in plain words', async () => {
    const f = await makeFolder(2025, 'closed');
    const d = await makeDoc({ folderId: f.id });
    await post(filer, d.id, { permanent: true });
    await post(filer, d.id, REMOVE);
    const entries = (await permanentAudits()).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    expect(entries.map((e) => e.action)).toEqual(['document.permanent_on', 'document.permanent_off']);
    expect(entries[0]).toMatchObject({ entityType: 'document', entityId: d.id, organizationId: TEST_ORG_ID, userId: filer.ctx.user.id });
    expect(entries[0]!.summary).toBe(`${filer.ctx.user.name} marked the document W-9 Permanent`);
    expect(entries[0]!.after).toMatchObject({ permanent: true, permanentUntilYear: null });
    expect(entries[1]!.summary).toBe(`${filer.ctx.user.name} removed the Permanent tag from the document W-9`);
    expect(entries[1]!.before).toMatchObject({ permanent: true });
    expect(entries[1]!.after).toMatchObject({ permanent: false, permanentUntilYear: THIS_YEAR });
  });

  it('writes the entry in the same transaction: no entry when the change fails, no change when the entry fails', async () => {
    const f = await makeFolder(2026);
    const d = await makeDoc({ folderId: f.id });
    // A failing audit insert (an entry that cannot be stored) must roll the tag back.
    await t.db.execute(sql`create function fail_audit() returns trigger as $$ begin raise exception 'audit down'; end $$ language plpgsql`);
    await t.db.execute(sql`create trigger fail_audit before insert on audit_entries for each row execute function fail_audit()`);
    const res = await post(filer, d.id, { permanent: true });
    expect(res.statusCode).toBeGreaterThanOrEqual(500);
    expect((await row(d.id)).permanent).toBe(false);
  });

  it('records nothing for a refused request', async () => {
    const f = await makeFolder(2026);
    const d = await makeDoc({ folderId: f.id, permanent: true });
    await post(filer, d.id, { permanent: false });
    await post(viewer, d.id, REMOVE);
    expect(await permanentAudits()).toHaveLength(0);
    expect(
      await t.db
        .select()
        .from(auditEntries)
        .where(and(eq(auditEntries.entityId, d.id))),
    ).toHaveLength(0);
  });
});
