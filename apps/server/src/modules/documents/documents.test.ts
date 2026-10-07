import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { auditEntries, documents, folders, organizations, sessions, users, vendors, years } from '../../db/schema.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';
import { SESSION_COOKIE } from '../auth/routes.ts';
import { hashPassword, hashToken } from '../auth/service.ts';

type T = Awaited<ReturnType<typeof createTestApp>>;
type Who = Awaited<ReturnType<T['as']>>;
let t: T;
let filer: Who;

const fixture = (name: string) => readFileSync(fileURLToPath(new URL(`../../test/fixtures/${name}`, import.meta.url)));
const PDF = fixture('one-page.pdf');

beforeEach(async () => {
  t = await createTestApp();
  filer = await t.as('filer');
});
afterEach(async () => {
  await t.close();
});

/** Builds a multipart body by hand so tests can send odd shapes (no file, two files, no meta). */
function multipart(parts: { name: string; value: string | Buffer; filename?: string }[]) {
  const boundary = '----manilatest';
  const chunks: Buffer[] = [];
  for (const p of parts) {
    const disp = `form-data; name="${p.name}"${p.filename !== undefined ? `; filename="${p.filename}"` : ''}`;
    const type = p.filename !== undefined ? '\r\nContent-Type: application/octet-stream' : '';
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: ${disp}${type}\r\n\r\n`), Buffer.from(p.value), Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(chunks), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

const inv = (o: Record<string, unknown> = {}) => ({
  kind: 'invoice',
  vendorName: 'Permobil',
  invoiceNumber: 'INV-100',
  invoiceDate: '2026-10-01',
  destination: 'open_bills',
  ...o,
});

function upload(meta: unknown, file: Buffer = PDF, who: Pick<Who, 'inject'> = filer, filename = 'bill.pdf') {
  const { payload, headers } = multipart([
    { name: 'meta', value: JSON.stringify(meta) },
    { name: 'file', value: file, filename },
  ]);
  return who.inject({ method: 'POST', url: '/api/documents', payload, headers });
}

const allDocs = () => t.db.select().from(documents);
const auditActions = async () =>
  (await t.db.select().from(auditEntries)).map((a) => a.action).filter((a) => a.startsWith('document.'));

async function makeFolder(year: number, title = 'Contracts', status: 'open' | 'closed' = 'open') {
  await t.db.insert(years).values({ organizationId: TEST_ORG_ID, year, status }).onConflictDoUpdate({
    target: [years.organizationId, years.year],
    set: { status },
  });
  const [f] = await t.db.insert(folders).values({ organizationId: TEST_ORG_ID, year, title }).returning();
  return f!;
}

describe('uploading documents', () => {
  it('files an invoice into Open Bills and creates the vendor', async () => {
    const res = await upload(inv({ poNumber: 'PO-7', totalCents: 421000 }));
    expect(res.statusCode).toBe(200);
    const d = res.json().document;
    expect(d).toMatchObject({
      type: 'invoice',
      vendorName: 'Permobil',
      invoiceNumber: 'INV-100',
      docDate: '2026-10-01',
      poNumber: 'PO-7',
      totalCents: 421000,
      location: 'open_bills',
      folderId: null,
      bundleId: null,
      noPayment: false,
      permanent: false,
      source: 'upload',
      originalName: 'bill.pdf',
      mime: 'application/pdf',
    });
    expect(await t.db.select().from(vendors)).toHaveLength(1);
  });

  it('warns on a duplicate invoice number for the same vendor, whatever the spacing or case', async () => {
    expect((await upload(inv({ invoiceNumber: 'INV-100' }))).statusCode).toBe(200);
    for (const n of ['INV-100', 'inv-100', ' INV-100 ', 'INV 100']) {
      const res = await upload(inv({ invoiceNumber: n }));
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('DUPLICATE_INVOICE');
    }
    expect(await allDocs()).toHaveLength(1);
  });

  it('accepts the duplicate when confirmDuplicate is true', async () => {
    await upload(inv());
    const res = await upload(inv({ invoiceNumber: 'inv 100', confirmDuplicate: true }));
    expect(res.statusCode).toBe(200);
    expect(await allDocs()).toHaveLength(2);
  });

  it('allows the same invoice number for a different vendor', async () => {
    await upload(inv());
    expect((await upload(inv({ vendorName: 'Invacare' }))).statusCode).toBe(200);
  });

  it('does not count a document in the Trash as a duplicate', async () => {
    const first = (await upload(inv())).json().document;
    await t.db.update(documents).set({ location: 'trash' }).where(eq(documents.id, first.id));
    expect((await upload(inv())).statusCode).toBe(200);
  });

  it('files directly into the folder for the invoice year, marked no payment', async () => {
    const res = await upload(inv({ destination: 'direct', invoiceDate: '2026-12-30', totalCents: 0 }));
    expect(res.statusCode).toBe(200);
    const d = res.json().document;
    expect(d).toMatchObject({ noPayment: true, location: 'folder', totalCents: 0 });
    const [folder] = await t.db.select().from(folders).where(eq(folders.id, d.folderId));
    expect(folder).toMatchObject({ year: 2026, title: 'Permobil' });
  });

  it('files a direct invoice dated 2027-01-01 into 2027', async () => {
    const d = (await upload(inv({ destination: 'direct', invoiceDate: '2027-01-01' }))).json().document;
    const [folder] = await t.db.select().from(folders).where(eq(folders.id, d.folderId));
    expect(folder!.year).toBe(2027);
  });

  it('stores a receipt as unattached, dated by its payment date', async () => {
    const res = await upload({ kind: 'receipt', vendorName: 'Permobil', paymentDate: '2027-01-14', totalCents: 5000 });
    expect(res.statusCode).toBe(200);
    expect(res.json().document).toMatchObject({
      type: 'receipt',
      location: 'unattached',
      docDate: '2027-01-14',
      invoiceNumber: null,
      folderId: null,
      totalCents: 5000,
    });
  });

  it('adds a misc document to a folder', async () => {
    const f = await makeFolder(2026);
    const res = await upload({ kind: 'misc', folderId: f.id, title: 'W-9' });
    expect(res.statusCode).toBe(200);
    expect(res.json().document).toMatchObject({ type: 'misc', location: 'folder', folderId: f.id, vendorId: null, permanent: false });
  });

  it('refuses a misc document for a folder that does not exist or belongs to another organization', async () => {
    expect((await upload({ kind: 'misc', folderId: '00000000-0000-4000-8000-000000000009' })).statusCode).toBe(404);
    const other = await otherOrg();
    const [f] = await t.db.insert(folders).values({ organizationId: other.orgId, year: 2026, title: 'Theirs' }).returning();
    expect((await upload({ kind: 'misc', folderId: f!.id })).statusCode).toBe(404);
    expect(await allDocs()).toHaveLength(0);
  });

  it('refuses uploads from viewers', async () => {
    const viewer = await t.as('viewer');
    const res = await upload(inv(), PDF, viewer);
    expect(res.statusCode).toBe(403);
    expect(await allDocs()).toHaveLength(0);
  });

  it('refuses uploads when nobody is signed in', async () => {
    const { payload, headers } = multipart([{ name: 'file', value: PDF, filename: 'a.pdf' }]);
    const res = await t.app.inject({ method: 'POST', url: '/api/documents', payload, headers });
    expect(res.statusCode).toBe(401);
  });

  it('refuses a closed year for direct filing and misc, and creates nothing', async () => {
    await makeFolder(2025, 'Permobil', 'closed');
    const res = await upload(inv({ destination: 'direct', invoiceDate: '2025-06-01' }));
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('YEAR_CLOSED');
    const f = await makeFolder(2024, 'Contracts', 'closed');
    const res2 = await upload({ kind: 'misc', folderId: f.id });
    expect(res2.json().error.code).toBe('YEAR_CLOSED');
    expect(await allDocs()).toHaveLength(0);
  });

  it('refuses a direct filing into a closed year even when the vendor folder already exists', async () => {
    const f = await makeFolder(2025, 'Permobil');
    await upload(inv({ destination: 'direct', invoiceDate: '2025-06-01', invoiceNumber: 'A1' }));
    await t.db.update(years).set({ status: 'closed' }).where(eq(years.year, 2025));
    const res = await upload(inv({ destination: 'direct', invoiceDate: '2025-07-01', invoiceNumber: 'A2' }));
    expect(res.json().error.code).toBe('YEAR_CLOSED');
    expect(f.id).toBeTruthy();
    expect(await allDocs()).toHaveLength(1);
  });

  it('rejects bad meta with VALIDATION and stores nothing', async () => {
    for (const meta of [
      inv({ invoiceDate: '2026-02-30' }),
      inv({ totalCents: -5 }),
      inv({ vendorName: '  ' }),
      inv({ destination: 'sideways' }),
      { kind: 'memo' },
    ]) {
      const res = await upload(meta);
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION');
    }
    const notJson = multipart([
      { name: 'meta', value: '{nope' },
      { name: 'file', value: PDF, filename: 'a.pdf' },
    ]);
    const res = await filer.inject({ method: 'POST', url: '/api/documents', ...notJson });
    expect(res.json().error.code).toBe('VALIDATION');
    expect(await allDocs()).toHaveLength(0);
    expect(existsSync(join(t.dataDir, 'files'))).toBe(false);
  });

  it('rejects a missing file part, a missing meta field, two files, and a non-multipart request', async () => {
    const noFile = multipart([{ name: 'meta', value: JSON.stringify(inv()) }]);
    const a = await filer.inject({ method: 'POST', url: '/api/documents', ...noFile });
    expect(a.statusCode).toBe(400);
    expect(a.json().error.code).toBe('VALIDATION');
    const noMeta = multipart([{ name: 'file', value: PDF, filename: 'a.pdf' }]);
    expect((await filer.inject({ method: 'POST', url: '/api/documents', ...noMeta })).statusCode).toBe(400);
    const two = multipart([
      { name: 'meta', value: JSON.stringify(inv()) },
      { name: 'file', value: PDF, filename: 'a.pdf' },
      { name: 'file', value: PDF, filename: 'b.pdf' },
    ]);
    const c = await filer.inject({ method: 'POST', url: '/api/documents', ...two });
    expect(c.statusCode).toBe(400);
    expect(c.json().error.code).toBe('VALIDATION');
    const json = await filer.inject({ method: 'POST', url: '/api/documents', payload: inv() });
    expect(json.statusCode).toBe(400);
    expect(await allDocs()).toHaveLength(0);
  });

  it('rejects an empty file, a fake PDF and a 51 MB file, storing nothing', async () => {
    const empty = await upload(inv(), Buffer.alloc(0));
    expect(empty.statusCode).toBe(400);
    expect(empty.json().error).toMatchObject({ code: 'UNSUPPORTED_FILE', message: 'That file is empty.' });

    const fake = await upload(inv(), fixture('fake.pdf'), filer, 'fake.pdf');
    expect(fake.statusCode).toBe(400);
    expect(fake.json().error.code).toBe('UNSUPPORTED_FILE');

    const big = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(51 * 1024 * 1024)]);
    const huge = await upload(inv(), big);
    expect(huge.statusCode).toBe(413);
    expect(huge.json().error).toMatchObject({ code: 'FILE_TOO_LARGE', message: 'That file is too large (limit 50 MB).' });

    expect(await allDocs()).toHaveLength(0);
    expect(await t.db.select().from(vendors)).toHaveLength(0);
    expect(existsSync(join(t.dataDir, 'files'))).toBe(false);
  }, 60_000);

  it('accepts a valid 5 MB upload and serves it back', async () => {
    const big = Buffer.concat([PDF, Buffer.alloc(5 * 1024 * 1024)]);
    const res = await upload(inv({ destination: 'direct' }), big);
    expect(res.statusCode).toBe(200);
    const got = await filer.inject({ method: 'GET', url: `/api/documents/${res.json().document.id}/file` });
    expect(got.rawPayload.equals(big)).toBe(true);
  }, 30_000);

  it('audits document.create with the details and no file contents', async () => {
    const d = (await upload(inv({ totalCents: 100 }))).json().document;
    const [entry] = await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'document.create'));
    expect(entry).toMatchObject({ entityType: 'document', entityId: d.id, userId: filer.ctx.user.id, before: null });
    expect(entry!.after).toMatchObject({ type: 'invoice', invoiceNumber: 'INV-100', totalCents: 100, location: 'open_bills' });
  });
});

describe('editing documents', () => {
  it('corrects an invoice, keeps the duplicate key in step, and audits before and after', async () => {
    const d = (await upload(inv())).json().document;
    const res = await filer.inject({
      method: 'PATCH',
      url: `/api/documents/${d.id}`,
      payload: { invoiceNumber: 'inv-200', docDate: '2026-10-02', poNumber: 'PO-9', totalCents: 0 },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().document).toMatchObject({ invoiceNumber: 'inv-200', docDate: '2026-10-02', poNumber: 'PO-9', totalCents: 0 });
    const [row] = await t.db.select().from(documents).where(eq(documents.id, d.id));
    expect(row!.invoiceNumberKey).toBe('INV200');
    const [entry] = await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'document.update'));
    expect(entry!.before).toMatchObject({ invoiceNumber: 'INV-100', docDate: '2026-10-01' });
    expect(entry!.after).toMatchObject({ invoiceNumber: 'inv-200', docDate: '2026-10-02', totalCents: 0 });
    expect(await auditActions()).toEqual(['document.create', 'document.update']);
  });

  it('re-runs the duplicate check when the invoice number changes', async () => {
    await upload(inv({ invoiceNumber: 'A-1' }));
    const b = (await upload(inv({ invoiceNumber: 'B-1' }))).json().document;
    const res = await filer.inject({ method: 'PATCH', url: `/api/documents/${b.id}`, payload: { invoiceNumber: 'a 1' } });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('DUPLICATE_INVOICE');
    const ok = await filer.inject({ method: 'PATCH', url: `/api/documents/${b.id}`, payload: { invoiceNumber: 'a 1', confirmDuplicate: true } });
    expect(ok.statusCode).toBe(200);
  });

  it('does not call a document a duplicate of itself', async () => {
    const d = (await upload(inv())).json().document;
    const res = await filer.inject({ method: 'PATCH', url: `/api/documents/${d.id}`, payload: { invoiceNumber: ' inv-100', poNumber: 'X' } });
    expect(res.statusCode).toBe(200);
  });

  it('changing the vendor re-runs the duplicate check against the new vendor', async () => {
    await upload(inv({ vendorName: 'Invacare' }));
    const d = (await upload(inv())).json().document;
    const res = await filer.inject({ method: 'PATCH', url: `/api/documents/${d.id}`, payload: { vendorName: 'invacare' } });
    expect(res.json().error.code).toBe('DUPLICATE_INVOICE');
  });

  it('lets a filer tag a misc document permanent and refuses it on an invoice', async () => {
    const f = await makeFolder(2026);
    const m = (await upload({ kind: 'misc', folderId: f.id })).json().document;
    const on = await filer.inject({ method: 'PATCH', url: `/api/documents/${m.id}`, payload: { permanent: true } });
    expect(on.statusCode).toBe(200);
    expect(on.json().document.permanent).toBe(true);
    const off = await filer.inject({ method: 'PATCH', url: `/api/documents/${m.id}`, payload: { permanent: false } });
    expect(off.json().document.permanent).toBe(false);

    const i = (await upload(inv())).json().document;
    const bad = await filer.inject({ method: 'PATCH', url: `/api/documents/${i.id}`, payload: { permanent: true } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('VALIDATION');
    expect((await t.db.select().from(documents).where(eq(documents.id, i.id)))[0]!.permanent).toBe(false);
  });

  it('refuses edits that make no sense for the document type', async () => {
    const f = await makeFolder(2026);
    const m = (await upload({ kind: 'misc', folderId: f.id })).json().document;
    const res = await filer.inject({ method: 'PATCH', url: `/api/documents/${m.id}`, payload: { invoiceNumber: 'X' } });
    expect(res.json().error.code).toBe('VALIDATION');
    const r = (await upload({ kind: 'receipt', vendorName: 'Permobil', paymentDate: '2026-10-05' })).json().document;
    const res2 = await filer.inject({ method: 'PATCH', url: `/api/documents/${r.id}`, payload: { invoiceNumber: 'X' } });
    expect(res2.json().error.code).toBe('VALIDATION');
  });

  it('refuses edits once the document sits in a closed year', async () => {
    const d = (await upload(inv({ destination: 'direct', invoiceDate: '2026-06-01' }))).json().document;
    await t.db.update(years).set({ status: 'closed' }).where(eq(years.year, 2026));
    const res = await filer.inject({ method: 'PATCH', url: `/api/documents/${d.id}`, payload: { poNumber: 'late' } });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('YEAR_CLOSED');
    expect((await t.db.select().from(documents).where(eq(documents.id, d.id)))[0]!.poNumber).toBeNull();
  });

  it('refuses to edit a document in the Trash and leaves it unchanged', async () => {
    const d = (await upload(inv())).json().document;
    await t.db.update(documents).set({ location: 'trash' }).where(eq(documents.id, d.id));
    const res = await filer.inject({ method: 'PATCH', url: `/api/documents/${d.id}`, payload: { poNumber: 'late' } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION');
    expect((await t.db.select().from(documents).where(eq(documents.id, d.id)))[0]!.poNumber).toBeNull();
  });

  it('refuses to change the vendor of a filed document and leaves it unchanged', async () => {
    const d = (await upload(inv({ destination: 'direct' }))).json().document;
    const res = await filer.inject({ method: 'PATCH', url: `/api/documents/${d.id}`, payload: { vendorName: 'Invacare' } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION');
    const [row] = await t.db.select().from(documents).where(eq(documents.id, d.id));
    expect(row!.vendorId).toBe(d.vendorId);
    expect(await t.db.select().from(vendors)).toHaveLength(1);
  });

  it('refuses a date change that would move a filed document to another year, but allows one within the year', async () => {
    const d = (await upload(inv({ destination: 'direct', invoiceDate: '2026-06-01' }))).json().document;
    const bad = await filer.inject({ method: 'PATCH', url: `/api/documents/${d.id}`, payload: { docDate: '2027-01-02' } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('VALIDATION');
    expect((await t.db.select().from(documents).where(eq(documents.id, d.id)))[0]!.docDate).toBe('2026-06-01');
    const ok = await filer.inject({ method: 'PATCH', url: `/api/documents/${d.id}`, payload: { docDate: '2026-12-31' } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().document.docDate).toBe('2026-12-31');
  });

  it('allows vendor and date edits on an open bill that is not filed yet', async () => {
    const d = (await upload(inv())).json().document;
    const res = await filer.inject({
      method: 'PATCH',
      url: `/api/documents/${d.id}`,
      payload: { vendorName: 'Invacare', docDate: '2027-02-03' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().document).toMatchObject({ vendorName: 'Invacare', docDate: '2027-02-03', location: 'open_bills' });
  });

  it('refuses viewers, bad input and unknown documents', async () => {
    const d = (await upload(inv())).json().document;
    const viewer = await t.as('viewer');
    expect((await viewer.inject({ method: 'PATCH', url: `/api/documents/${d.id}`, payload: { poNumber: 'x' } })).statusCode).toBe(403);
    for (const payload of [{}, { docDate: '2026-02-30' }, { totalCents: -1 }, { totalCents: 1.5 }]) {
      const res = await filer.inject({ method: 'PATCH', url: `/api/documents/${d.id}`, payload });
      expect(res.statusCode).toBe(400);
    }
    const missing = await filer.inject({ method: 'PATCH', url: '/api/documents/00000000-0000-4000-8000-000000000009', payload: { poNumber: 'x' } });
    expect(missing.statusCode).toBe(404);
    expect((await filer.inject({ method: 'PATCH', url: '/api/documents/not-an-id', payload: { poNumber: 'x' } })).statusCode).toBe(400);
  });
});

describe('downloading documents', () => {
  it('serves the original bytes back, unchanged, with a safe filename', async () => {
    const d = (await upload(inv({ destination: 'direct' }), PDF, filer, 'dir/../na me é.pdf')).json().document;
    const res = await filer.inject({ method: 'GET', url: `/api/documents/${d.id}/file` });
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.equals(PDF)).toBe(true);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    const cd = String(res.headers['content-disposition']);
    expect(cd.startsWith('inline;')).toBe(true);
    expect(cd).not.toMatch(/[\r\n]/);
    expect(cd).toContain('filename*=UTF-8\'\'na%20me%20%C3%A9.pdf');
    expect(cd).not.toContain('..');
    expect(cd).not.toContain('/');
  });

  it('downloads fine when the stored name is very long and ends in an emoji, and hides direction tricks', async () => {
    const long = `${'a'.repeat(254)}😀.pdf`;
    const d = (await upload(inv({ destination: 'direct', invoiceNumber: 'L1' }), PDF, filer, long)).json().document;
    expect(d.originalName).toBe(`${'a'.repeat(254)}😀`);
    const res = await filer.inject({ method: 'GET', url: `/api/documents/${d.id}/file` });
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.equals(PDF)).toBe(true);

    const sneaky = (await upload(inv({ destination: 'direct', invoiceNumber: 'L2' }), PDF, filer, 'in\u202evoice\u200b.pdf')).json().document;
    expect(sneaky.originalName).toBe('invoice.pdf');
  });

  it('keeps quotes and backslashes out of the Content-Disposition filename', async () => {
    const d = (await upload(inv({ destination: 'direct', invoiceNumber: 'Q1' }))).json().document;
    await t.db.update(documents).set({ originalName: 'a"b\\c.pdf' }).where(eq(documents.id, d.id));
    const res = await filer.inject({ method: 'GET', url: `/api/documents/${d.id}/file` });
    expect(res.statusCode).toBe(200);
    expect(String(res.headers['content-disposition'])).toContain('filename="a_b_c.pdf"');
  });

  it('lets a viewer fetch a filed document but refuses an open bill, unattached receipt and trashed file', async () => {
    const viewer = await t.as('viewer');
    const filed = (await upload(inv({ destination: 'direct', invoiceNumber: 'F1' }))).json().document;
    const open = (await upload(inv({ invoiceNumber: 'O1' }))).json().document;
    const receipt = (await upload({ kind: 'receipt', vendorName: 'Permobil', paymentDate: '2026-10-05' })).json().document;
    expect((await viewer.inject({ method: 'GET', url: `/api/documents/${filed.id}/file` })).statusCode).toBe(200);
    expect((await viewer.inject({ method: 'GET', url: `/api/documents/${open.id}/file` })).statusCode).toBe(403);
    expect((await viewer.inject({ method: 'GET', url: `/api/documents/${receipt.id}/file` })).statusCode).toBe(403);
    await t.db.update(documents).set({ location: 'trash' }).where(eq(documents.id, filed.id));
    expect((await viewer.inject({ method: 'GET', url: `/api/documents/${filed.id}/file` })).statusCode).toBe(403);
    // A filer can still open the open bill.
    expect((await filer.inject({ method: 'GET', url: `/api/documents/${open.id}/file` })).statusCode).toBe(200);
  });

  it('needs a sign-in and returns 404 for unknown ids', async () => {
    const d = (await upload(inv())).json().document;
    expect((await t.app.inject({ method: 'GET', url: `/api/documents/${d.id}/file` })).statusCode).toBe(401);
    expect((await filer.inject({ method: 'GET', url: '/api/documents/00000000-0000-4000-8000-000000000009/file' })).statusCode).toBe(404);
  });
});

describe('deleting documents', () => {
  it('moves the document to the Trash (204) and still refuses viewers', async () => {
    const d = (await upload(inv())).json().document;
    const viewer = await t.as('viewer');
    expect((await viewer.inject({ method: 'DELETE', url: `/api/documents/${d.id}` })).statusCode).toBe(403);
    expect((await allDocs())[0]!.location).toBe('open_bills');
    expect((await filer.inject({ method: 'DELETE', url: `/api/documents/${d.id}` })).statusCode).toBe(204);
    expect((await allDocs())[0]!.location).toBe('trash');
  });
});

async function otherOrg() {
  const [org] = await t.db.insert(organizations).values({ name: 'Other Co' }).returning();
  const password = 'other-password-123';
  const [user] = await t.db
    .insert(users)
    .values({ organizationId: org!.id, username: 'other', displayName: 'Other Filer', passwordHash: await hashPassword(password), role: 'admin' })
    .returning();
  // Sign-in serves the first organization only, so this second one's session is made directly.
  const token = 'other-org-session-token';
  await t.db.insert(sessions).values({ organizationId: org!.id, userId: user!.id, tokenHash: hashToken(token), lastSeenAt: new Date() });
  const cookie = { value: token };
  return {
    orgId: org!.id,
    userId: user!.id,
    inject: (opts: { method: 'GET' | 'POST' | 'PATCH'; url: string; payload?: unknown; headers?: Record<string, string> }) =>
      t.app.inject({ ...opts, headers: { ...opts.headers, cookie: `${SESSION_COOKIE}=${cookie.value}` } } as never),
  };
}

describe('organization isolation', () => {
  it('stops a second organization fetching, editing or duplicate-matching the first one\'s documents', async () => {
    const d = (await upload(inv())).json().document;
    const other = await otherOrg();
    expect((await other.inject({ method: 'GET', url: `/api/documents/${d.id}/file` })).statusCode).toBe(404);
    const patch = await other.inject({ method: 'PATCH', url: `/api/documents/${d.id}`, payload: { poNumber: 'hacked' } });
    expect(patch.statusCode).toBe(404);
    expect((await t.db.select().from(documents).where(eq(documents.id, d.id)))[0]!.poNumber).toBeNull();
    // The same vendor and number in the other organization is not a duplicate of ours.
    const { payload, headers } = multipart([
      { name: 'meta', value: JSON.stringify(inv()) },
      { name: 'file', value: PDF, filename: 'bill.pdf' },
    ]);
    const up = await other.inject({ method: 'POST', url: '/api/documents', payload, headers });
    expect(up.statusCode).toBe(200);
    const mine = await t.db.select().from(vendors).where(and(eq(vendors.organizationId, TEST_ORG_ID)));
    expect(mine).toHaveLength(1);
  });
});
