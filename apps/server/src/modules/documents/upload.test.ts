import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { PDFDocument } from 'pdf-lib';
import {
  SCAN_NOT_PDF_MESSAGE,
  SCAN_PART_LABEL_TOO_LONG_MESSAGE,
  SCAN_PART_NOT_SCAN_MESSAGE,
  SCAN_TOO_MANY_PAGES_MESSAGE,
  SCAN_UNREADABLE_MESSAGE,
  UPLOAD_KEY_REUSED_MESSAGE,
} from '@manila/shared';
import { auditEntries, documents, folders, organizations, sessions, users, years } from '../../db/schema.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';
import { SESSION_COOKIE } from '../auth/routes.ts';
import { hashToken } from '../auth/service.ts';
import { storeOriginal } from '../files/store-original.ts';
import { createDocument, type DocumentOrigin } from './service.ts';
import { MAX_SCAN_OBJECTS } from './scan.ts';
import { PDF_CHECK_TIMEOUT_MS, PDF_QUEUE_WAIT_MS, pdfSlots, pdfWorkerFiles } from '../files/pdf-guard.ts';
import { buildApp } from '../../app.ts';
import {
  crossReferenceStreamDecoy,
  hugePlainArray,
  manyTinyObjects,
  objectStreamBomb,
  pdfWithDeclaredCount,
  selfRepeatingPageTree,
} from '../../test/hostile-pdfs.ts';
import type { UploadMeta } from '@manila/shared';

// Records how many advisory locks this transaction already holds when the content lock is taken, so the lock order
// (upload key before content) is checked here; the real overlap of two requests is checked on PostgreSQL itself.
const seen = vi.hoisted(() => ({ heldAtContentLock: [] as number[] }));
vi.mock('../files/lock.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../files/lock.ts')>();
  return {
    ...real,
    lockContent: async (...args: Parameters<typeof real.lockContent>) => {
      const res = await args[0].execute(
        sql`select count(*)::int as n from pg_locks where locktype = 'advisory' and pid = pg_backend_pid()`,
      );
      seen.heldAtContentLock.push(Number((res as unknown as { rows: { n: number }[] }).rows[0]!.n));
      return real.lockContent(...args);
    },
  };
});

type T = Awaited<ReturnType<typeof createTestApp>>;
type Who = Awaited<ReturnType<T['as']>>;
let t: T;
let filer: Who;

beforeEach(async () => {
  seen.heldAtContentLock.length = 0;
  t = await createTestApp();
  filer = await t.as('filer');
});
afterEach(async () => {
  await t.close();
});

const KEY_A = '0b6f3a52-6c1e-4f7a-9d2b-1a2b3c4d5e6f';
const KEY_B = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const KEY_C = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';
const PHOTO = readFileSync(fileURLToPath(new URL('../../test/fixtures/photo.jpg', import.meta.url)));

let made = 0;
/** A PDF with this many Letter pages, made the way the phone makes a scan. Each call gives different bytes. */
async function scanPdf(pages: number, opts: { objectStreams?: boolean } = {}): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`scan ${++made}`);
  for (let i = 0; i < pages; i++) pdf.addPage([612, 792]);
  // The phone saves scans without object streams (plan Task 6), as the server requires.
  return Buffer.from(await pdf.save({ useObjectStreams: opts.objectStreams ?? false }));
}

const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

function multipart(parts: { name: string; value: string | Buffer; filename?: string }[]) {
  const boundary = '----manilascan';
  const chunks: Buffer[] = [];
  for (const p of parts) {
    const disp = `form-data; name="${p.name}"${p.filename !== undefined ? `; filename="${p.filename}"` : ''}`;
    const type = p.filename !== undefined ? '\r\nContent-Type: application/octet-stream' : '';
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: ${disp}${type}\r\n\r\n`), Buffer.from(p.value), Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(chunks), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

function upload(meta: unknown, file: Buffer, filename = 'Scan 2027-01-14 10.32.pdf', who: Pick<Who, 'inject'> = filer) {
  const { payload, headers } = multipart([
    { name: 'meta', value: JSON.stringify(meta) },
    { name: 'file', value: file, filename },
  ]);
  return who.inject({ method: 'POST', url: '/api/documents', payload, headers });
}

const inv = (o: Record<string, unknown> = {}) => ({
  kind: 'invoice',
  vendorName: 'Palmwood',
  confirmNewVendor: true,
  invoiceNumber: '100',
  invoiceDate: '2027-01-14',
  totalCents: 5000,
  destination: 'open_bills',
  ...o,
});
const cm = (o: Record<string, unknown> = {}) => ({
  kind: 'credit_memo',
  vendorName: 'Palmwood',
  confirmNewVendor: true,
  creditMemoNumber: 'CM-7',
  creditMemoDate: '2027-01-14',
  totalCents: -2500,
  destination: 'open_bills',
  ...o,
});
const rcpt = (o: Record<string, unknown> = {}) => ({
  kind: 'receipt',
  vendorName: 'Palmwood',
  confirmNewVendor: true,
  paymentDate: '2027-01-14',
  totalCents: 5000,
  ...o,
});

async function makeFolder(year = 2027, title = 'Statements') {
  await t.db.insert(years).values({ organizationId: TEST_ORG_ID, year }).onConflictDoNothing();
  const [f] = await t.db.insert(folders).values({ organizationId: TEST_ORG_ID, year, title }).returning();
  return f!;
}
const misc = (folderId: string, o: Record<string, unknown> = {}) => ({ kind: 'misc', folderId, label: 'Statement', ...o });

const allDocs = () => t.db.select().from(documents);
const creates = async () => (await t.db.select().from(auditEntries)).filter((a) => a.action === 'document.create');
const lastAudit = async () => (await creates()).at(-1);
const storedFiles = (): string[] => {
  const root = join(t.dataDir, 'files');
  if (!existsSync(root)) return [];
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) e.isDirectory() ? walk(join(d, e.name)) : out.push(e.name);
  };
  walk(root);
  return out;
};
const readStored = (sha: string) => readFileSync(join(t.dataDir, 'files', sha.slice(0, 2), sha.slice(2, 4), sha));

/** A 400 VALIDATION refusal, with this exact message when one is given. */
async function expectRefused(res: Awaited<ReturnType<typeof upload>>, status: 400, message?: string) {
  expect(res.statusCode).toBe(status);
  expect(res.json().error.code).toBe('VALIDATION');
  if (message) expect(res.json().error.message).toBe(message);
}

/** A second organization with its own signed-in admin. */
async function otherOrg() {
  const [org] = await t.db.insert(organizations).values({ name: 'Other Co' }).returning();
  const [user] = await t.db
    .insert(users)
    .values({ organizationId: org!.id, username: 'other', displayName: 'Other Filer', passwordHash: 'x', role: 'admin' })
    .returning();
  const token = 'other-org-upload-token';
  await t.db.insert(sessions).values({ organizationId: org!.id, userId: user!.id, tokenHash: hashToken(token), lastSeenAt: new Date() });
  return {
    orgId: org!.id,
    inject: (opts: Parameters<Who['inject']>[0]) =>
      t.app.inject({ ...opts, headers: { ...opts.headers, cookie: `${SESSION_COOKIE}=${token}` } }),
  };
}

describe('scans', () => {
  it('stores a scan exactly as sent, marked scan, and names its pages in the audit trail', async () => {
    const bytes = await scanPdf(3);
    const res = await upload(inv({ source: 'scan', uploadKey: KEY_A }), bytes);
    expect(res.statusCode).toBe(200);
    const doc = res.json().document;
    expect(doc).toMatchObject({ source: 'scan', mime: 'application/pdf', originalName: 'Scan 2027-01-14 10.32.pdf' });
    expect(res.json().alreadySaved).toBeUndefined();
    expect(sha256(readStored((await allDocs())[0]!.sha256))).toBe(sha256(bytes));
    const entry = await lastAudit();
    expect(entry).toMatchObject({
      summary: 'Test filer 1 added invoice 100 from Palmwood (scanned, 3 pages)',
      after: expect.objectContaining({ pages: 3, source: 'scan' }),
    });
    expect((entry!.after as Record<string, unknown>).part).toBeUndefined();
    // The upload key is never shown: not in the answer, not in the audit trail.
    expect(JSON.stringify(res.json())).not.toContain(KEY_A);
    expect(JSON.stringify(entry)).not.toContain(KEY_A);
    expect((await allDocs())[0]!.uploadKey).toBe(KEY_A);
  });

  it('says "1 page" for a one-page scan, also when filing directly with a reason', async () => {
    const res = await upload(
      cm({
        source: 'scan',
        destination: 'direct',
        confirmCreateFolder: true,
        confirmFileWithAmount: true,
        noPaymentReason: { code: 'card_refund' },
      }),
      await scanPdf(1),
    );
    expect(res.statusCode).toBe(200);
    expect((await lastAudit())!.summary).toBe(
      'Test filer 1 filed credit memo CM-7 from Palmwood directly, no payment: refunded to our credit card (scanned, 1 page)',
    );
    expect((await lastAudit())!.after).toMatchObject({ pages: 1, source: 'scan' });
  });

  it('refuses a scan that is not a PDF, storing nothing and adding no row', async () => {
    await expectRefused(await upload(rcpt({ source: 'scan' }), PHOTO, 'image.jpg'), 400, SCAN_NOT_PDF_MESSAGE);
    await expectRefused(await upload(rcpt({ source: 'scan' }), Buffer.from('just some text')), 400, SCAN_NOT_PDF_MESSAGE);
    expect(await allDocs()).toHaveLength(0);
    expect(storedFiles()).toEqual([]);
    expect(await creates()).toHaveLength(0);
  });

  it('refuses a scan it cannot open, a locked PDF, and a PDF with no pages', async () => {
    const broken = Buffer.from('%PDF-1.4\nthis is not really a pdf\n');
    const locked = Buffer.from(
      (await scanPdf(2)).toString('latin1').replace('/Root', '/Encrypt << /Filter /Standard /V 1 /R 2 /O (x) /U (y) /P -1 >> /Root'),
      'latin1',
    );
    const empty = Buffer.from(await (await PDFDocument.create()).save({ addDefaultPage: false }));
    for (const bad of [broken, locked, empty]) {
      await expectRefused(await upload(rcpt({ source: 'scan' }), bad), 400, SCAN_UNREADABLE_MESSAGE);
    }
    expect(await allDocs()).toHaveLength(0);
    expect(storedFiles()).toEqual([]);
    // The same locked PDF chosen with Choose a file is stored as it is, as before.
    expect((await upload(rcpt(), locked, 'locked.pdf')).statusCode).toBe(200);
  });

  it('accepts a scan of 50 pages and refuses 51', async () => {
    await expectRefused(await upload(rcpt({ source: 'scan' }), await scanPdf(51)), 400, SCAN_TOO_MANY_PAGES_MESSAGE);
    expect(await allDocs()).toHaveLength(0);
    expect(storedFiles()).toEqual([]);
    const res = await upload(rcpt({ source: 'scan' }), await scanPdf(50));
    expect(res.statusCode).toBe(200);
    expect((await lastAudit())!.summary).toMatch(/\(scanned, 50 pages\)$/);
    // An ordinary upload of a long PDF is not a scan and has no page limit.
    expect((await upload(rcpt(), await scanPdf(51), 'long.pdf')).statusCode).toBe(200);
  });

  it('treats a request without source as an ordinary upload', async () => {
    const res = await upload(rcpt(), await scanPdf(2), 'bill.pdf');
    expect(res.json().document.source).toBe('upload');
    expect((await lastAudit())!.summary).toBe('Test filer 1 added a receipt from Palmwood');
    expect((await lastAudit())!.after).not.toHaveProperty('pages');
    expect((await upload(rcpt({ source: 'upload' }), PHOTO, 'image.jpg')).json().document).toMatchObject({
      source: 'upload',
      mime: 'image/jpeg',
    });
  });

  it('refuses source "email" from a screen', async () => {
    await expectRefused(await upload(rcpt({ source: 'email' }), await scanPdf(1)), 400);
    expect(await allDocs()).toHaveLength(0);
  });

  it('refuses a scan from a viewer before reading it', async () => {
    const viewer = await t.as('viewer');
    const res = await upload(rcpt({ source: 'scan' }), await scanPdf(1), 'scan.pdf', viewer);
    expect(res.statusCode).toBe(403);
    expect(await allDocs()).toHaveLength(0);
    expect(storedFiles()).toEqual([]);
  });

  it('still asks every question for a scan, in the usual order', async () => {
    expect((await upload(inv(), await scanPdf(1), 'first.pdf')).statusCode).toBe(200); // Palmwood invoice 100 exists
    const bytes = await scanPdf(2);
    const ask = async (extra: Record<string, unknown>) => {
      const res = await upload(
        inv({ source: 'scan', uploadKey: KEY_A, confirmNewVendor: undefined, destination: 'direct', invoiceDate: '2026-12-01', ...extra }),
        bytes,
      );
      return res.statusCode === 200 ? 'saved' : res.json().error.code;
    };
    expect(await ask({ vendorName: 'Permobl' })).toBe('VENDOR_NOT_FOUND');
    expect(await ask({})).toBe('DUPLICATE_INVOICE');
    expect(await ask({ confirmDuplicate: true })).toBe('FILE_WITH_AMOUNT');
    const answered = { confirmDuplicate: true, confirmFileWithAmount: true, noPaymentReason: { code: 'other', text: 'Sample' } };
    expect(await ask(answered)).toBe('FOLDER_NOT_FOUND');
    expect(await allDocs()).toHaveLength(1);
    expect(await ask({ ...answered, confirmCreateFolder: true })).toBe('saved');
    const docs = await allDocs();
    expect(docs).toHaveLength(2);
    expect(docs.find((d) => d.uploadKey === KEY_A)).toMatchObject({ source: 'scan', location: 'folder', noPayment: true });
  });
});

describe('hostile or odd scans never freeze the server', () => {
  const SLOW = { timeout: 30_000 };
  const timed = async (p: Promise<Awaited<ReturnType<typeof upload>>>) => {
    const t0 = performance.now();
    const res = await p;
    return { res, ms: performance.now() - t0 };
  };

  it('refuses quickly a scan with object streams, though the same file chosen with Choose a file is stored', async () => {
    const withStreams = await scanPdf(2, { objectStreams: true });
    const { res, ms } = await timed(upload(rcpt({ source: 'scan' }), withStreams));
    await expectRefused(res, 400, SCAN_UNREADABLE_MESSAGE);
    expect(ms).toBeLessThan(1500);
    expect(storedFiles()).toEqual([]);
    expect((await upload(rcpt(), withStreams, 'from-the-phone-app.pdf')).statusCode).toBe(200);
  });

  it('refuses quickly a compressed bomb sent as a scan, also when its type is written with escapes', async () => {
    for (const bomb of [objectStreamBomb(60), objectStreamBomb(60, 'zeros', { escapedName: true }), crossReferenceStreamDecoy()]) {
      const { res, ms } = await timed(upload(rcpt({ source: 'scan' }), bomb));
      await expectRefused(res, 400, SCAN_UNREADABLE_MESSAGE);
      expect(ms).toBeLessThan(1500);
    }
    expect(await allDocs()).toHaveLength(0);
  });

  it('accepts a phone scan whose picture bytes happen to contain /XRef, /ObjStm and over a thousand "obj"', async () => {
    const pdf = await PDFDocument.create();
    const text = Buffer.from(`/XRef /ObjStm ${'obj endobj '.repeat(1200)}`, 'latin1');
    const jpeg = Buffer.concat([
      PHOTO.subarray(0, 2),
      Buffer.from([0xff, 0xfe, (text.length + 2) >> 8, (text.length + 2) & 0xff]),
      text,
      PHOTO.subarray(2),
    ]);
    pdf.addPage([612, 792]).drawImage(await pdf.embedJpg(new Uint8Array(jpeg)), { x: 0, y: 0, width: 612, height: 792 });
    const res = await upload(rcpt({ source: 'scan' }), Buffer.from(await pdf.save({ useObjectStreams: false })));
    expect(res.statusCode).toBe(200);
  });

  it('refuses quickly a scan with far more objects than its pages need', async () => {
    expect(MAX_SCAN_OBJECTS).toBe(520);
    const { res, ms } = await timed(upload(rcpt({ source: 'scan' }), manyTinyObjects(MAX_SCAN_OBJECTS)));
    await expectRefused(res, 400, SCAN_UNREADABLE_MESSAGE);
    expect(ms).toBeLessThan(1500);
    expect(await allDocs()).toHaveLength(0);
  });

  it(
    'answers 503 with Retry-After when the PDF checks stay busy too long, saving nothing',
    { timeout: PDF_QUEUE_WAIT_MS + 10_000 },
    async () => {
      let release!: () => void;
      const held = new Promise<void>((r) => (release = r));
      // Both PDF slots are taken, as by two slow checks.
      const holders = [pdfSlots.run(() => held), pdfSlots.run(() => held)];
      try {
        const res = await upload(rcpt({ source: 'scan' }), await scanPdf(1));
        expect(res.statusCode).toBe(503);
        expect(res.headers['retry-after']).toBe('5');
        expect(res.json().error).toMatchObject({
          code: 'SERVICE_BUSY',
          message: 'Manila is busy checking other files. Please try again in a moment.',
        });
        expect(await allDocs()).toHaveLength(0);
      } finally {
        release();
        await Promise.all(holders);
      }
      expect((await upload(rcpt({ source: 'scan' }), await scanPdf(1))).statusCode).toBe(200);
    },
  );

  it('logs a PDF worker that cannot start and answers a plain server error, not "could not be read"', async () => {
    const lines: string[] = [];
    const app = await buildApp({
      db: t.db,
      dataDir: t.dataDir,
      logger: { level: 'error', stream: { write: (l: string) => void lines.push(l) } },
    });
    const real = pdfWorkerFiles.pages;
    try {
      pdfWorkerFiles.pages = new URL('./missing.worker.ts', import.meta.url);
      const login = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { username: 'filer-1', password: 'test-password-123' },
      });
      const cookie = login.cookies.find((c) => c.name === SESSION_COOKIE)!.value;
      const { payload, headers } = multipart([
        { name: 'meta', value: JSON.stringify(rcpt({ source: 'scan' })) },
        { name: 'file', value: await scanPdf(1), filename: 'scan.pdf' },
      ]);
      const res = await app.inject({
        method: 'POST',
        url: '/api/documents',
        payload,
        headers: { ...headers, cookie: `${SESSION_COOKIE}=${cookie}` },
      });
      expect(res.statusCode).toBe(500);
      expect(res.json().error).toMatchObject({ code: 'INTERNAL', message: 'Something went wrong on the server.' });
      expect(lines.join('\n')).toContain('missing.worker.ts');
      expect(await allDocs()).toHaveLength(0);
    } finally {
      pdfWorkerFiles.pages = real;
      await app.close();
    }
  });

  it('refuses a page tree that lists the same pages again and again', async () => {
    await expectRefused(await upload(rcpt({ source: 'scan' }), selfRepeatingPageTree(25)), 400, SCAN_UNREADABLE_MESSAGE);
  });

  it('counts the pages really there: 60 pages declaring 1 are too many, 1 page declaring 999 is fine', async () => {
    await expectRefused(await upload(rcpt({ source: 'scan' }), pdfWithDeclaredCount(60, 1)), 400, SCAN_TOO_MANY_PAGES_MESSAGE);
    const ok = await upload(rcpt({ source: 'scan' }), pdfWithDeclaredCount(1, 999));
    expect(ok.statusCode).toBe(200);
    expect((await lastAudit())!.summary).toMatch(/\(scanned, 1 page\)$/);
  });

  it('stops a slow scan within the time limit, answering other requests meanwhile', SLOW, async () => {
    const slow = timed(upload(rcpt({ source: 'scan' }), hugePlainArray(30)));
    let answered = 0;
    const t0 = performance.now();
    let longest = 0;
    for (let i = 0; i < 5; i++) {
      const s = performance.now();
      expect((await filer.inject({ method: 'GET', url: '/api/auth/me' })).statusCode).toBe(200);
      longest = Math.max(longest, performance.now() - s);
      answered++;
    }
    const otherDone = performance.now() - t0;
    const { res, ms } = await slow;
    await expectRefused(res, 400, SCAN_UNREADABLE_MESSAGE);
    expect(answered).toBe(5);
    expect(otherDone).toBeLessThan(ms);
    expect(longest).toBeLessThan(250);
    expect(ms).toBeLessThan(PDF_CHECK_TIMEOUT_MS + 1500);
    expect(await allDocs()).toHaveLength(0);
  });
});

describe('scan parts (long scans, Other documents only)', () => {
  it('saves Part 1 and Part 2 of an Other document with the part in the label and the audit entry', async () => {
    const f = await makeFolder();
    const one = await upload(
      misc(f.id, { source: 'scan', uploadKey: KEY_A, scanPart: { index: 1, of: 2 } }),
      await scanPdf(50),
      'Scan 2027-01-14 10.32, part 1 of 2.pdf',
    );
    expect(one.statusCode).toBe(200);
    expect(one.json().document).toMatchObject({ type: 'misc', label: 'Statement, part 1 of 2', folderId: f.id, source: 'scan' });
    expect(await lastAudit()).toMatchObject({
      summary: 'Test filer 1 added the document Statement, part 1 of 2 (scanned, 50 pages)',
      after: expect.objectContaining({ pages: 50, part: { index: 1, of: 2 }, label: 'Statement, part 1 of 2' }),
    });
    const two = await upload(misc(f.id, { source: 'scan', uploadKey: KEY_B, scanPart: { index: 2, of: 2 } }), await scanPdf(3));
    expect(two.json().document.label).toBe('Statement, part 2 of 2');
    expect((await lastAudit())!.after).toMatchObject({ pages: 3, part: { index: 2, of: 2 } });
    expect(await allDocs()).toHaveLength(2);
  });

  it('refuses scanPart on an invoice, credit memo or receipt', async () => {
    for (const meta of [inv(), cm(), rcpt()]) {
      await expectRefused(await upload({ ...meta, source: 'scan', scanPart: { index: 1, of: 2 } }, await scanPdf(2)), 400);
    }
    expect(await allDocs()).toHaveLength(0);
  });

  it('refuses scanPart without source scan, and a label too long for the part number', async () => {
    const f = await makeFolder();
    const part = { index: 1, of: 2 };
    await expectRefused(await upload(misc(f.id, { scanPart: part }), await scanPdf(2)), 400, SCAN_PART_NOT_SCAN_MESSAGE);
    await expectRefused(await upload(misc(f.id, { source: 'upload', scanPart: part }), await scanPdf(2)), 400, SCAN_PART_NOT_SCAN_MESSAGE);
    await expectRefused(
      await upload(misc(f.id, { source: 'scan', scanPart: part, label: 'x'.repeat(68) }), await scanPdf(2)),
      400,
      SCAN_PART_LABEL_TOO_LONG_MESSAGE,
    );
    expect(await allDocs()).toHaveLength(0);
    expect(storedFiles()).toEqual([]);
    // 67 characters, with spaces around them, still fit.
    const ok = await upload(misc(f.id, { source: 'scan', scanPart: part, label: ` ${'x'.repeat(67)} ` }), await scanPdf(2));
    expect(ok.statusCode).toBe(200);
    expect(ok.json().document.label).toBe(`${'x'.repeat(67)}, part 1 of 2`);
    // An Other document without parts keeps its 80 characters.
    expect((await upload(misc(f.id, { source: 'scan', label: 'y'.repeat(80) }), await scanPdf(2))).statusCode).toBe(200);
  });
});

describe('the service checks scan parts itself, whatever calls it', () => {
  const direct = async (meta: unknown, origin: DocumentOrigin) => {
    const bytes = await scanPdf(2);
    return t.db.transaction(async (tx) =>
      createDocument(tx, filer.ctx, await storeOriginal(tx, t.dataDir, bytes), 'scan.pdf', meta as UploadMeta, origin),
    );
  };
  const part = { source: 'scan' as const, pages: 2, part: { index: 1, of: 2 } };

  it('refuses a part on an invoice, credit memo or receipt, and a label with no room for the part number', async () => {
    for (const meta of [inv(), cm(), rcpt()]) await expect(direct(meta, part)).rejects.toMatchObject({ code: 'VALIDATION' });
    const f = await makeFolder();
    await expect(direct(misc(f.id, { label: 'x'.repeat(68) }), part)).rejects.toMatchObject({
      code: 'VALIDATION',
      message: SCAN_PART_LABEL_TOO_LONG_MESSAGE,
    });
    expect(await allDocs()).toHaveLength(0);
    expect((await direct(misc(f.id), part)).label).toBe('Statement, part 1 of 2');
  });
});

describe('upload keys: a retry never files twice', () => {
  it('answers a repeat with the same upload key with the document it already saved', async () => {
    const bytes = await scanPdf(1);
    const first = await upload(rcpt({ uploadKey: KEY_B }), bytes, 'receipt.pdf');
    expect(first.statusCode).toBe(200);
    const again = await upload(rcpt({ uploadKey: KEY_B }), bytes, 'receipt.pdf');
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual({ document: first.json().document, alreadySaved: true });
    expect(await allDocs()).toHaveLength(1);
    expect(await creates()).toHaveLength(1);
    // Answers added on a repeat change nothing either: a known key only reports what was already saved.
    const late = await upload(rcpt({ uploadKey: KEY_B, totalCents: 1 }), bytes, 'other-name.pdf');
    expect(late.json()).toEqual({ document: first.json().document, alreadySaved: true });
    expect(await allDocs()).toHaveLength(1);
    expect(await creates()).toHaveLength(1);
  });

  it('finds the earlier document wherever it now is, even in the Trash', async () => {
    const bytes = await scanPdf(1);
    const first = (await upload(inv({ uploadKey: KEY_A }), bytes)).json().document;
    expect((await filer.inject({ method: 'DELETE', url: `/api/documents/${first.id}` })).statusCode).toBe(204);
    const again = await upload(inv({ uploadKey: KEY_A }), bytes);
    expect(again.json()).toMatchObject({ document: { id: first.id, location: 'trash' }, alreadySaved: true });
    expect(await allDocs()).toHaveLength(1);
  });

  it('answers a repeat that arrives while the first is still saving with the same document', async () => {
    const bytes = await scanPdf(2);
    const [a, b] = await Promise.all([
      upload(inv({ source: 'scan', uploadKey: KEY_A }), bytes),
      upload(inv({ source: 'scan', uploadKey: KEY_A }), bytes),
    ]);
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    const saved = [a.json(), b.json()];
    expect(saved.filter((r) => r.alreadySaved === true)).toHaveLength(1);
    expect(saved[0].document.id).toBe(saved[1].document.id);
    expect(await allDocs()).toHaveLength(1);
    expect(await creates()).toHaveLength(1);
  });

  it('refuses an upload key used again with a different file, or by another person', async () => {
    const bytes = await scanPdf(1);
    expect((await upload(rcpt({ uploadKey: KEY_A }), bytes)).statusCode).toBe(200);
    await expectRefused(await upload(rcpt({ uploadKey: KEY_A }), await scanPdf(1)), 400, UPLOAD_KEY_REUSED_MESSAGE);
    const colleague = await t.as('filer');
    await expectRefused(await upload(rcpt({ uploadKey: KEY_A }), bytes, 'receipt.pdf', colleague), 400, UPLOAD_KEY_REUSED_MESSAGE);
    expect(await allDocs()).toHaveLength(1);
    expect(await creates()).toHaveLength(1);
  });

  it('never finds an upload key of another organization', async () => {
    const bytes = await scanPdf(1);
    const other = await otherOrg();
    const theirs = await upload(rcpt({ uploadKey: KEY_C }), bytes, 'receipt.pdf', other);
    expect(theirs.statusCode).toBe(200);
    // Our first upload with the same key and even the same file is new for us, never their document.
    const ours = await upload(rcpt({ uploadKey: KEY_C }), bytes);
    expect(ours.statusCode).toBe(200);
    expect(ours.json().alreadySaved).toBeUndefined();
    expect(ours.json().document.id).not.toBe(theirs.json().document.id);
    // And a different file with that key is not refused because of their document.
    const mine2 = await upload(rcpt({ uploadKey: KEY_B }), await scanPdf(1));
    expect(mine2.statusCode).toBe(200);
    const theirs2 = await upload(rcpt({ uploadKey: KEY_B }), await scanPdf(1), 'receipt.pdf', other);
    expect(theirs2.statusCode).toBe(200);
    expect(theirs2.json().alreadySaved).toBeUndefined();
    const rows = await allDocs();
    expect(rows.filter((r) => r.organizationId === TEST_ORG_ID)).toHaveLength(2);
    expect(rows.filter((r) => r.organizationId === other.orgId)).toHaveLength(2);
  });

  it('keeps the key free when the first try ended in a question', async () => {
    const bytes = await scanPdf(1);
    const asked = await upload(rcpt({ uploadKey: KEY_A, confirmNewVendor: undefined }), bytes);
    expect(asked.statusCode).toBe(409);
    expect(asked.json().error.code).toBe('VENDOR_NOT_FOUND');
    expect(await allDocs()).toHaveLength(0);
    const answered = await upload(rcpt({ uploadKey: KEY_A, confirmNewVendor: true }), bytes);
    expect(answered.statusCode).toBe(200);
    expect(answered.json().alreadySaved).toBeUndefined();
    expect((await upload(rcpt({ uploadKey: KEY_A, confirmNewVendor: true }), bytes)).json().alreadySaved).toBe(true);
    expect(await allDocs()).toHaveLength(1);
  });

  it('treats an upload key in capitals as the same key', async () => {
    const bytes = await scanPdf(1);
    const first = await upload(rcpt({ uploadKey: KEY_A.toUpperCase() }), bytes);
    expect(first.statusCode).toBe(200);
    expect((await allDocs())[0]!.uploadKey).toBe(KEY_A);
    expect((await upload(rcpt({ uploadKey: KEY_A }), bytes)).json()).toEqual({ document: first.json().document, alreadySaved: true });
    const [a, b] = await Promise.all([upload(rcpt({ uploadKey: KEY_B.toUpperCase() }), bytes), upload(rcpt({ uploadKey: KEY_B }), bytes)]);
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    expect([a.json().alreadySaved, b.json().alreadySaved].filter(Boolean)).toHaveLength(1);
    expect(await allDocs()).toHaveLength(2);
  });

  it('takes the upload-key lock before the content lock, and none without a key', async () => {
    expect((await upload(rcpt({ uploadKey: KEY_A }), await scanPdf(1))).statusCode).toBe(200);
    expect((await upload(rcpt(), await scanPdf(1))).statusCode).toBe(200);
    expect(seen.heldAtContentLock).toEqual([1, 0]);
  });

  it('stores nothing and adds no row when the upload is cut off part way', async () => {
    const { payload, headers } = multipart([
      { name: 'meta', value: JSON.stringify(rcpt({ source: 'scan', uploadKey: KEY_A })) },
      { name: 'file', value: await scanPdf(3), filename: 'scan.pdf' },
    ]);
    const cut = payload.subarray(0, Math.floor(payload.length * 0.6));
    const res = await filer.inject({ method: 'POST', url: '/api/documents', payload: cut, headers });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(await allDocs()).toHaveLength(0);
    expect(await creates()).toHaveLength(0);
    expect(storedFiles()).toEqual([]);
    // The same key works when the whole file is sent again.
    const whole = await filer.inject({ method: 'POST', url: '/api/documents', payload, headers });
    expect(whole.statusCode).toBe(200);
    expect(whole.json().alreadySaved).toBeUndefined();
  });

  it('keeps upload keys unique per organization in the database', async () => {
    const bytes = await scanPdf(1);
    await upload(rcpt({ uploadKey: KEY_A }), bytes);
    const [row] = await allDocs();
    const { id: _id, createdAt: _c, ...copy } = row!;
    await expect(t.db.insert(documents).values(copy)).rejects.toThrow();
    // Rows without a key are not limited.
    await t.db.update(documents).set({ uploadKey: null }).where(eq(documents.id, row!.id));
    await t.db.insert(documents).values({ ...copy, uploadKey: null });
    expect(await allDocs()).toHaveLength(2);
  });
});
