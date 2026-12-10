import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import {
  ATTACHMENT_NOT_IN_EMAIL_MESSAGE,
  ATTACHMENT_TOO_LARGE_MESSAGE,
  EMAIL_ALREADY_FILED_MESSAGE,
  EMAIL_ITSELF_HAS_ATTACHMENTS_MESSAGE,
  EMAIL_ITSELF_KINDS_MESSAGE,
  EMAIL_MOVED_MESSAGE,
  fileFromEmailInput,
  MAILBOX_UNAVAILABLE_MESSAGE,
  SPLIT_UNREADABLE_MESSAGE,
} from '@manila/shared';
import { documents, folders, mailFilings, mailItems, organizations, users, vendors, years } from '../../db/schema.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';
import { adminUrl } from '../../test/real-postgres.ts';
import { objectStreamBomb, selfRepeatingPageTree } from '../../test/hostile-pdfs.ts';
import { MailUnavailable } from '../mail/connector.ts';
import type { FakeMailbox, SeedEmail } from '../mail/test/fake-mailbox.ts';
import { clearReadings } from '../reader/cache.ts';
import { fileFromEmail } from './file.ts';
import {
  allDocuments,
  allFilings,
  allItems,
  audits,
  done,
  fileFrom,
  inv,
  moveNow,
  pdf,
  rcpt,
  readFrom,
  sha256,
  SLOW,
  trayMailbox,
  whereIs,
} from './test/tray.ts';

// Counts the advisory locks a filing already holds when it takes the content lock (the mail-item lock comes first), and
// lets a test hold one filing right after it has taken the content lock, so two filings really overlap on PostgreSQL.
const locks = vi.hoisted(() => ({
  heldAtContentLock: [] as number[],
  holdAfter: undefined as undefined | { until: Promise<void>; reached: () => void },
}));
vi.mock('../files/lock.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../files/lock.ts')>();
  return {
    ...real,
    lockContent: async (...args: Parameters<typeof real.lockContent>) => {
      const res = await args[0].execute(
        sql`select count(*)::int as n from pg_locks where locktype = 'advisory' and pid = pg_backend_pid()`,
      );
      locks.heldAtContentLock.push(Number((res as unknown as { rows: { n: number }[] }).rows[0]!.n));
      await real.lockContent(...args);
      const hold = locks.holdAfter;
      if (hold) {
        locks.holdAfter = undefined;
        hold.reached();
        await hold.until;
      }
    },
  };
});

type T = Awaited<ReturnType<typeof createTestApp>>;
type Who = Awaited<ReturnType<T['as']>>;
let t: T;
let fake: FakeMailbox;
let filer: Who;

async function start(o: { received?: boolean } = {}) {
  fake = trayMailbox(o);
  t = await createTestApp({ mail: { connector: fake, address: 'accounting@example.com' } });
  filer = await t.as('filer');
}

beforeEach(async () => {
  locks.heldAtContentLock.length = 0;
  locks.holdAfter = undefined;
  clearReadings();
  await start();
}, SLOW);
afterEach(async () => {
  await t.close();
});

async function invoiceEmail(o: Partial<SeedEmail> = {}) {
  const bytes = await pdf();
  const ref = fake.addEmail('INBOX', {
    from: 'billing@cedar-ridge.example',
    subject: 'Invoice 2044',
    text: 'Please find invoice 2044 attached.',
    attachments: [{ filename: 'Invoice 2044.pdf', mime: 'application/pdf', bytes }],
    ...o,
  });
  return { ref, bytes };
}

const filesOnDisk = () => {
  const root = join(t.dataDir, 'files');
  if (!existsSync(root)) return [];
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => e.name);
};

describe('File this on an invoice attachment (spec 6.2)', () => {
  it(
    'saves it to Open Bills as from an email, names the email and the move in the audit trail, then moves the email to RECEIVED and marks it read',
    async () => {
      const { ref, bytes } = await invoiceEmail();
      const res = await fileFrom(filer, ref, '2', inv());
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.email).toBe('moved');
      expect(body.attachments).toEqual({ filed: 1, total: 1 });
      expect(body.document).toMatchObject({ type: 'invoice', location: 'open_bills', source: 'email', originalName: 'Invoice 2044.pdf' });
      // The stored original is exactly the attachment's bytes.
      const [doc] = await allDocuments(t.db);
      expect(doc!.sha256).toBe(sha256(bytes));
      expect(filesOnDisk()).toEqual([sha256(bytes)]);

      const [created] = await audits(t.db, 'document.create');
      expect(created!.summary).toBe('Test filer 1 added invoice 2044 from Cedar Ridge Supply (from an email)');
      expect(created!.after).toMatchObject({
        source: 'email',
        email: { from: 'billing@cedar-ridge.example', subject: 'Invoice 2044', move: { to: 'RECEIVED', when: 'now' } },
      });
      expect(await whereIs(fake, 'Invoice 2044')).toEqual([expect.objectContaining({ folder: 'RECEIVED', seen: true })]);
      const [moved] = await audits(t.db, 'mail.moved');
      expect(moved).toMatchObject({ userName: 'Test filer 1', entityType: 'mail_item' });
      expect(moved!.summary).toBe(
        'The email from billing@cedar-ridge.example "Invoice 2044" moved to RECEIVED and was marked as read after Test filer 1 filed it',
      );
      // Nothing is owed any more.
      expect(await allItems(t.db)).toEqual([expect.objectContaining({ moveTo: null, moveWhen: null, folder: 'INBOX' })]);
    },
    SLOW,
  );

  it(
    'takes the mail-item lock before any other lock of the save',
    async () => {
      const { ref } = await invoiceEmail();
      expect((await fileFrom(filer, ref, '2', inv())).statusCode).toBe(200);
      expect(locks.heldAtContentLock).toEqual([1]);
    },
    SLOW,
  );

  it(
    'tries the move only after the document is saved and committed',
    async () => {
      const { ref } = await invoiceEmail();
      const seenAtMove: string[] = [];
      const realMove = fake.move.bind(fake);
      vi.spyOn(fake, 'move').mockImplementation(async (...args) => {
        // Asked on its own connection: a document still inside the filing's transaction is not visible (or the
        // question waits for that transaction, on the in-memory database), so this only says "saved" after the commit.
        const count = t.db
          .select()
          .from(documents)
          .then((r) => `${r.length} saved`);
        seenAtMove.push(await Promise.race([count, new Promise<string>((r) => setTimeout(() => r('still in the filing'), 2000))]));
        return realMove(...args);
      });
      const res = await fileFrom(filer, ref, '2', inv());
      expect(res.json().email).toBe('moved');
      expect(seenAtMove).toEqual(['1 saved']);
    },
    SLOW,
  );

  it(
    'asks the usual questions in the usual order; a refused attempt saves nothing, owes no move and leaves the email as it was',
    async () => {
      const { ref } = await invoiceEmail();
      // An unknown vendor.
      let res = await fileFrom(filer, ref, '2', inv({ confirmNewVendor: undefined }));
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('VENDOR_NOT_FOUND');
      // Filing away a dollar amount, then the folder.
      res = await fileFrom(filer, ref, '2', inv({ destination: 'direct' }));
      expect(res.json().error.code).toBe('FILE_WITH_AMOUNT');
      res = await fileFrom(
        filer,
        ref,
        '2',
        inv({ destination: 'direct', confirmFileWithAmount: true, noPaymentReason: { code: 'card_refund' } }),
      );
      expect(res.json().error.code).toBe('FOLDER_NOT_FOUND');
      expect(await allDocuments(t.db)).toEqual([]);
      expect(await allFilings(t.db)).toEqual([]);
      for (const item of await allItems(t.db)) expect(item.moveTo).toBeNull();
      expect(await whereIs(fake, 'Invoice 2044')).toEqual([expect.objectContaining({ folder: 'INBOX', seen: false })]);
      // Answered, it files once.
      res = await fileFrom(
        filer,
        ref,
        '2',
        inv({ destination: 'direct', confirmFileWithAmount: true, noPaymentReason: { code: 'card_refund' }, confirmCreateFolder: true }),
      );
      expect(res.statusCode).toBe(200);
      expect(res.json().document).toMatchObject({ location: 'folder', noPayment: true });
      expect(await allDocuments(t.db)).toHaveLength(1);
      expect(await allFilings(t.db)).toHaveLength(1);
    },
    SLOW,
  );

  it(
    'asks about a possible duplicate as an upload does',
    async () => {
      const first = await invoiceEmail();
      expect((await fileFrom(filer, first.ref, '2', inv())).statusCode).toBe(200);
      const second = await invoiceEmail({ subject: 'Invoice 2044 (again)' });
      const res = await fileFrom(filer, second.ref, '2', inv());
      expect(res.json().error.code).toBe('DUPLICATE_INVOICE');
      expect(await allFilings(t.db)).toHaveLength(1);
      expect((await fileFrom(filer, second.ref, '2', inv({ confirmDuplicate: true }))).statusCode).toBe(200);
    },
    SLOW,
  );
});

describe('an email already filed cannot be filed again (spec 11.4)', () => {
  it(
    'refuses the same attachment again with EMAIL_ALREADY_FILED, even from the folder it moved to',
    async () => {
      const { ref } = await invoiceEmail();
      expect((await fileFrom(filer, ref, '2', inv())).statusCode).toBe(200);
      const [now] = await whereIs(fake, 'Invoice 2044');
      const res = await fileFrom(filer, now!.ref, '2', rcpt());
      expect(res.statusCode).toBe(409);
      expect(res.json().error).toMatchObject({ code: 'EMAIL_ALREADY_FILED', message: EMAIL_ALREADY_FILED_MESSAGE });
      expect(await allDocuments(t.db)).toHaveLength(1);
      expect(await allFilings(t.db)).toHaveLength(1);
    },
    SLOW,
  );

  it(
    'files each attachment on its own; the email moves only when every attachment is filed (owner, answer 3)',
    async () => {
      const ref = fake.addEmail('INBOX', {
        from: 'billing@cedar-ridge.example',
        subject: 'Two invoices',
        attachments: [
          { filename: 'Invoice 2044.pdf', mime: 'application/pdf', bytes: await pdf() },
          { filename: 'Invoice 2045.pdf', mime: 'application/pdf', bytes: await pdf() },
        ],
      });
      let res = await fileFrom(filer, ref, '2', inv());
      expect(res.json()).toMatchObject({ email: 'stays', attachments: { filed: 1, total: 2 } });
      expect(await whereIs(fake, 'Two invoices')).toEqual([expect.objectContaining({ folder: 'INBOX', seen: false })]);
      expect((await allItems(t.db))[0]!.moveTo).toBeNull();
      expect((await audits(t.db, 'document.create'))[0]!.after).toMatchObject({ email: { move: null } });
      expect((await fileFrom(filer, ref, '2', inv({ invoiceNumber: '9' }))).json().error.code).toBe('EMAIL_ALREADY_FILED');
      res = await fileFrom(filer, ref, '3', inv({ invoiceNumber: '2045' }));
      expect(res.json()).toMatchObject({ email: 'moved', attachments: { filed: 2, total: 2 } });
      expect(await whereIs(fake, 'Two invoices')).toEqual([expect.objectContaining({ folder: 'RECEIVED', seen: true })]);
    },
    SLOW,
  );

  it(
    'files a split PDF attachment part by part, refuses a part twice, and moves the email once every page is filed',
    async () => {
      const bytes = await pdf(4);
      const ref = fake.addEmail('INBOX', {
        from: 'billing@cedar-ridge.example',
        subject: 'Credit and invoice',
        attachments: [{ filename: 'Documents.pdf', mime: 'application/pdf', bytes }],
      });
      let res = await fileFrom(filer, ref, '2', inv({ split: { first: 1, last: 2 } }));
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ email: 'stays', attachments: { filed: 0, total: 1 } });
      expect(res.json().document).toMatchObject({
        source: 'email',
        originalName: 'Documents, pages 1 to 2.pdf',
        splitFrom: { first: 1, last: 2 },
      });
      res = await fileFrom(filer, ref, '2', inv({ split: { first: 1, last: 2 }, invoiceNumber: '77' }));
      expect(res.json().error.code).toBe('EMAIL_ALREADY_FILED');
      res = await fileFrom(filer, ref, '2', inv({ split: { first: 3, last: 4 }, invoiceNumber: '2045' }));
      expect(res.json()).toMatchObject({ email: 'moved', attachments: { filed: 1, total: 1 } });
      const filings = await allFilings(t.db);
      expect(filings.map((f) => [f.splitFirst, f.splitLast, f.splitOf]).sort()).toEqual([
        [1, 2, 4],
        [3, 4, 4],
      ]);
      // Each part keeps its original, which is the attachment exactly as sent.
      const docs = await allDocuments(t.db);
      expect(docs.map((d) => d.splitFromSha256)).toEqual([sha256(bytes), sha256(bytes)]);
      expect(filesOnDisk()).toContain(sha256(bytes));
    },
    SLOW,
  );

  it(
    "does not count another organization's filing of the same email",
    async () => {
      const { ref } = await invoiceEmail({ messageId: '<shared@cedar-ridge.example>' });
      const other = '00000000-0000-4000-8000-000000000002';
      await t.db.insert(organizations).values({ id: other, name: 'Other Organization' });
      const [u] = await t.db
        .insert(users)
        .values({ organizationId: other, username: 'o', displayName: 'O', passwordHash: 'x', role: 'filer' })
        .returning();
      await t.db.insert(years).values({ organizationId: other, year: 2027 });
      const [f] = await t.db.insert(folders).values({ organizationId: other, year: 2027, title: 'X' }).returning();
      const [d] = await t.db
        .insert(documents)
        .values({
          organizationId: other,
          sha256: 'a'.repeat(64),
          mime: 'application/pdf',
          sizeBytes: 1,
          originalName: 'x.pdf',
          source: 'email',
          type: 'misc',
          label: 'x',
          location: 'folder',
          folderId: f!.id,
          createdBy: u!.id,
        })
        .returning();
      const [item] = await t.db
        .insert(mailItems)
        .values({ organizationId: other, messageKey: 'shared@cedar-ridge.example', sender: 'x', folder: 'INBOX', uidValidity: '1', uid: 1 })
        .returning();
      await t.db
        .insert(mailFilings)
        .values({ organizationId: other, mailItemId: item!.id, part: '2', documentId: d!.id, createdBy: u!.id });
      const res = await fileFrom(filer, ref, '2', inv());
      expect(res.statusCode).toBe(200);
      expect((await allFilings(t.db)).length).toBe(1);
    },
    SLOW,
  );
});

describe('who may file, and what is refused before anything is stored', () => {
  it('a Viewer gets 403 on every filing route', async () => {
    const { ref } = await invoiceEmail();
    const viewer = await t.as('viewer');
    for (const res of [
      await fileFrom(viewer, ref, '2', inv()),
      await readFrom(viewer, ref, '2'),
      await moveNow(viewer, ref),
      await done(viewer, ref),
    ]) {
      expect(res.statusCode).toBe(403);
    }
    expect(await allDocuments(t.db)).toEqual([]);
  });

  it(
    'refuses an attachment over 50 MB before anything is stored',
    async () => {
      const ref = fake.addEmail('INBOX', {
        from: 'billing@cedar-ridge.example',
        subject: 'Huge',
        attachments: [
          {
            filename: 'Huge.pdf',
            mime: 'application/pdf',
            bytes: Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(60 * 1024 * 1024)]),
          },
        ],
      });
      const res = await fileFrom(filer, ref, '2', inv());
      expect(res.statusCode).toBe(413);
      expect(res.json().error).toMatchObject({ code: 'FILE_TOO_LARGE', message: ATTACHMENT_TOO_LARGE_MESSAGE });
      expect(filesOnDisk()).toEqual([]);
      expect(await allItems(t.db)).toEqual([]);
    },
    SLOW,
  );

  it(
    'refuses a "PDF" that is really a web page, as an upload is',
    async () => {
      const ref = fake.addEmail('INBOX', {
        from: 'billing@cedar-ridge.example',
        subject: 'Fake',
        attachments: [{ filename: 'Invoice.pdf', mime: 'application/pdf', bytes: Buffer.from('<html><script>alert(1)</script></html>') }],
      });
      const res = await fileFrom(filer, ref, '2', inv());
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('UNSUPPORTED_FILE');
      expect(await allDocuments(t.db)).toEqual([]);
      expect(await allFilings(t.db)).toEqual([]);
    },
    SLOW,
  );

  it(
    'stops a hostile PDF attachment in the guard, as an upload is, and reads it as nothing',
    async () => {
      for (const hostile of [objectStreamBomb(60), selfRepeatingPageTree(25)]) {
        const ref = fake.addEmail('INBOX', {
          from: 'billing@cedar-ridge.example',
          subject: 'Hostile',
          attachments: [{ filename: 'Invoice.pdf', mime: 'application/pdf', bytes: hostile }],
        });
        const res = await fileFrom(filer, ref, '2', inv({ split: { first: 1, last: 1 } }));
        expect(res.statusCode).toBe(400);
        expect(res.json().error.message).toBe(SPLIT_UNREADABLE_MESSAGE);
        expect((await readFrom(filer, ref, '2')).json()).toEqual({ status: 'nothing' });
      }
      expect(await allDocuments(t.db)).toEqual([]);
    },
    SLOW,
  );

  it(
    'says the email moved when the reference is stale, and that a part is not in the email when it is not listed',
    async () => {
      const ref = fake.addEmail('INBOX', {
        from: 'billing@cedar-ridge.example',
        subject: 'Logo only',
        html: '<p>Hi</p><img src="cid:logo">',
        // A small picture inside the email (a logo) is not listed, so it cannot be filed.
        inlineImages: [{ cid: 'logo', mime: 'image/png', bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]) }],
      });
      let res = await fileFrom(filer, ref, '2', rcpt());
      expect(res.statusCode).toBe(404);
      expect(res.json().error.message).toBe(ATTACHMENT_NOT_IN_EMAIL_MESSAGE);
      fake.changeUidValidity('INBOX', '99');
      res = await fileFrom(filer, ref, '2', rcpt());
      expect(res.statusCode).toBe(404);
      expect(res.json().error.message).toBe(EMAIL_MOVED_MESSAGE);
      expect(await allItems(t.db)).toEqual([]);
    },
    SLOW,
  );

  it(
    'refuses an upload key, a source or a scan part in the details',
    async () => {
      const { ref } = await invoiceEmail();
      for (const extra of [{ uploadKey: '0b6f3a52-6c1e-4f7a-9d2b-1a2b3c4d5e6f' }, { source: 'upload' }, { source: 'scan' }]) {
        expect((await fileFrom(filer, ref, '2', inv(extra))).statusCode).toBe(400);
      }
      expect(await allDocuments(t.db)).toEqual([]);
    },
    SLOW,
  );

  it(
    'saves nothing when the mailbox cannot be reached',
    async () => {
      const { ref } = await invoiceEmail();
      fake.unreachable = true;
      const res = await fileFrom(filer, ref, '2', inv());
      expect(res.statusCode).toBe(503);
      expect(res.json().error.message).toBe(MAILBOX_UNAVAILABLE_MESSAGE);
      expect(await allDocuments(t.db)).toEqual([]);
      expect(filesOnDisk()).toEqual([]);
    },
    SLOW,
  );
});

describe('a photo inside an email (owner, December 9) and the email itself as a PDF (spec 6.3)', () => {
  it(
    'files a large photo sent inside an email like any attachment',
    async () => {
      const photo = await sharp({
        create: { width: 900, height: 900, channels: 3, background: '#808080', noise: { type: 'gaussian', mean: 128, sigma: 60 } },
      })
        .jpeg({ quality: 95 })
        .toBuffer();
      expect(photo.length).toBeGreaterThan(50 * 1024);
      const ref = fake.addEmail('INBOX', {
        from: 'receipts@harbor-mobility.example',
        subject: 'Your receipt',
        html: '<p>Receipt</p><img src="cid:photo1">',
        inlineImages: [{ cid: 'photo1', mime: 'image/jpeg', bytes: photo }],
      });
      const res = await fileFrom(filer, ref, '2', rcpt({ vendorName: 'Harbor Mobility' }));
      expect(res.statusCode).toBe(200);
      expect(res.json().document).toMatchObject({ type: 'receipt', location: 'unattached', mime: 'image/jpeg', source: 'email' });
      expect((await allDocuments(t.db))[0]!.sha256).toBe(sha256(photo));
    },
    SLOW,
  );

  it(
    'saves a receipt that is only the email text as a PDF, the same bytes on every repeat, named after the sender and day',
    async () => {
      const ref = fake.addEmail('INBOX', {
        from: 'receipts@northwind-medical.example',
        subject: 'Payment received',
        date: '2027-01-20T15:04:00Z',
        text: 'Thank you for your payment of $120.00 for invoice 2044.',
      });
      // A refused question first: the file is made and checked, then the vendor question stops the save.
      let res = await fileFrom(filer, ref, 'body', rcpt({ vendorName: 'Northwind Medical', confirmNewVendor: undefined }));
      expect(res.json().error.code).toBe('VENDOR_NOT_FOUND');
      res = await fileFrom(filer, ref, 'body', rcpt({ vendorName: 'Northwind Medical' }));
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ email: 'stays', attachments: { filed: 1, total: 1 } });
      expect(res.json().document).toMatchObject({
        type: 'receipt',
        mime: 'application/pdf',
        originalName: 'Email from receipts@northwind-medical.example 2027-01-20.pdf',
      });
      // Both requests made the same file: one file on disk, and it is the document's.
      expect(filesOnDisk()).toEqual([(await allDocuments(t.db))[0]!.sha256]);
      expect((await fileFrom(filer, ref, 'body', rcpt({ vendorName: 'Northwind Medical' }))).json().error.code).toBe('EMAIL_ALREADY_FILED');
    },
    SLOW,
  );

  it(
    'saves the email itself only as a receipt or an other document',
    async () => {
      const ref = fake.addEmail('INBOX', {
        from: 'billing@cedar-ridge.example',
        subject: 'Invoice in the text',
        text: 'Invoice 2044: $120.00',
      });
      const res = await fileFrom(filer, ref, 'body', inv());
      expect(res.statusCode).toBe(400);
      expect(res.json().error.message).toBe(EMAIL_ITSELF_KINDS_MESSAGE);
      expect(filesOnDisk()).toEqual([]);
    },
    SLOW,
  );
});

describe('review of Task 4', () => {
  it(
    'saves the email itself only when it has no attachment (spec 6.3)',
    async () => {
      const { ref } = await invoiceEmail();
      const res = await fileFrom(filer, ref, 'body', rcpt({ vendorName: 'Cedar Ridge Supply' }));
      expect(res.statusCode).toBe(400);
      expect(res.json().error.message).toBe(EMAIL_ITSELF_HAS_ATTACHMENTS_MESSAGE);
      expect(filesOnDisk()).toEqual([]);
      expect(await allItems(t.db)).toEqual([]);
    },
    SLOW,
  );

  it(
    'names the email in the audit trail by a subject cut to 80 characters',
    async () => {
      const subject = `Invoice 2044 ${'for the January delivery of mobility aids '.repeat(4)}`;
      const { ref } = await invoiceEmail({ subject });
      expect((await fileFrom(filer, ref, '2', inv())).statusCode).toBe(200);
      const [created] = await audits(t.db, 'document.create');
      expect((created!.after as { email: { subject: string } }).email.subject).toBe(subject.slice(0, 80));
      expect((await allItems(t.db))[0]!.subject).toBe(subject.slice(0, 80));
      const [moved] = await audits(t.db, 'mail.moved');
      expect(moved!.summary).toContain(`"${subject.slice(0, 80)}"`);
    },
    SLOW,
  );

  it(
    'gives the mailbox one time limit for the whole filing before the save, not one per call',
    async () => {
      const { ref } = await invoiceEmail();
      const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
      const open = fake.open.bind(fake);
      const attachment = fake.attachment.bind(fake);
      vi.spyOn(fake, 'open').mockImplementation(async (r) => (await pause(250), open(r)));
      vi.spyOn(fake, 'attachment').mockImplementation(async (r, p) => (await pause(250), attachment(r, p)));
      vi.spyOn(fake, 'folders').mockImplementation(() => new Promise(() => {})); // the mailbox stops answering
      const input = fileFromEmailInput.parse({ ref, part: '2', meta: inv() });
      const t0 = performance.now();
      await expect(fileFromEmail(t.db, filer.ctx, { mail: fake, dataDir: t.dataDir, limitMs: 600 }, input)).rejects.toMatchObject({
        code: 'MAILBOX_UNAVAILABLE',
      });
      expect(performance.now() - t0).toBeLessThan(900);
      expect(await allDocuments(t.db)).toEqual([]);
      expect(filesOnDisk()).toEqual([]);
    },
    SLOW,
  );
});

describe('reading from the tray, and the read marker (owner, answer 6)', () => {
  it(
    'reads an attachment and the email itself as from an email, and changes nothing in the mailbox',
    async () => {
      const { ref } = await invoiceEmail();
      const res = await readFrom(filer, ref, '2');
      expect(res.statusCode).toBe(200);
      expect(['read', 'nothing']).toContain(res.json().status);
      const plain = fake.addEmail('INBOX', { from: 'receipts@northwind-medical.example', subject: 'Paid', text: 'Paid: $120.00' });
      expect((await readFrom(filer, plain, 'body')).statusCode).toBe(200);
      expect((await readFrom(filer, ref, 'body')).json().error.message).toBe(EMAIL_ITSELF_HAS_ATTACHMENTS_MESSAGE);
      expect((await readFrom(filer, ref, '9')).json().error.message).toBe(ATTACHMENT_NOT_IN_EMAIL_MESSAGE);
      expect(await whereIs(fake, 'Invoice 2044')).toEqual([expect.objectContaining({ folder: 'INBOX', seen: false })]);
      expect(await allItems(t.db)).toEqual([]);
    },
    SLOW,
  );

  it(
    'leaves the email unread when the filing is refused or the email stays',
    async () => {
      const ref = fake.addEmail('INBOX', {
        from: 'billing@cedar-ridge.example',
        subject: 'Receipt and invoice',
        attachments: [
          { filename: 'Receipt.pdf', mime: 'application/pdf', bytes: await pdf(1, 'Receipt') },
          { filename: 'Invoice.pdf', mime: 'application/pdf', bytes: await pdf() },
        ],
      });
      await fileFrom(filer, ref, '2', rcpt({ confirmNewVendor: undefined }));
      expect((await fileFrom(filer, ref, '2', rcpt())).json().email).toBe('stays');
      expect(await whereIs(fake, 'Receipt and invoice')).toEqual([expect.objectContaining({ folder: 'INBOX', seen: false })]);
    },
    SLOW,
  );
});

describe('when the email is not moved', () => {
  it(
    'owes no move when auto-move is off',
    async () => {
      const admin = await t.as('admin');
      expect((await admin.inject({ method: 'PUT', url: '/api/settings/mail_auto_move', payload: { value: false } })).statusCode).toBe(200);
      const { ref } = await invoiceEmail();
      expect((await fileFrom(filer, ref, '2', inv())).json().email).toBe('stays');
      expect((await allItems(t.db))[0]!.moveTo).toBeNull();
      expect((await audits(t.db, 'document.create'))[0]!.after).toMatchObject({ email: { move: null } });
      expect(await whereIs(fake, 'Invoice 2044')).toEqual([expect.objectContaining({ folder: 'INBOX', seen: false })]);
    },
    SLOW,
  );

  it(
    'owes no move when the mailbox has no RECEIVED folder (Manila never makes a mail folder)',
    async () => {
      await t.close();
      await start({ received: false });
      const { ref } = await invoiceEmail();
      expect((await fileFrom(filer, ref, '2', inv())).json().email).toBe('stays');
      expect((await allItems(t.db))[0]!.moveTo).toBeNull();
      expect((await fake.folders()).map((f) => f.path)).not.toContain('RECEIVED');
    },
    SLOW,
  );

  it(
    'owes no move when the email is filed from RECEIVED itself, and uses the folder the setting names',
    async () => {
      const ref = fake.addEmail('RECEIVED', {
        from: 'billing@cedar-ridge.example',
        subject: 'Already there',
        attachments: [{ filename: 'Invoice.pdf', mime: 'application/pdf', bytes: await pdf() }],
      });
      expect((await fileFrom(filer, ref, '2', inv())).json().email).toBe('stays');
      const admin = await t.as('admin');
      await admin.inject({ method: 'PUT', url: '/api/settings/mail_filed_folder', payload: { value: 'Archive' } });
      const second = await invoiceEmail({ subject: 'To the archive' });
      expect((await fileFrom(filer, second.ref, '2', inv({ invoiceNumber: '2050' }))).json().email).toBe('moved');
      expect(await whereIs(fake, 'To the archive')).toEqual([expect.objectContaining({ folder: 'Archive' })]);
    },
    SLOW,
  );

  it(
    'keeps the document and owes the move when the mailbox drops right after the save',
    async () => {
      const { ref } = await invoiceEmail();
      vi.spyOn(fake, 'find').mockRejectedValue(new MailUnavailable('connect'));
      const res = await fileFrom(filer, ref, '2', inv());
      expect(res.statusCode).toBe(200);
      expect(res.json().email).toBe('waiting_to_move');
      expect(await allDocuments(t.db)).toHaveLength(1);
      expect((await allItems(t.db))[0]).toMatchObject({ moveTo: 'RECEIVED', moveWhen: 'now', moveAttempts: 1 });
    },
    SLOW,
  );
});

describe('"Done with this email" (owner, answer 3)', () => {
  it(
    'marks the attachments not filed as not needed, in the audit trail, and lets the email move',
    async () => {
      const ref = fake.addEmail('INBOX', {
        from: 'billing@cedar-ridge.example',
        subject: 'Invoice and terms',
        attachments: [
          { filename: 'Invoice.pdf', mime: 'application/pdf', bytes: await pdf() },
          {
            filename: 'Terms.docx',
            mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            bytes: Buffer.from('PK'),
          },
        ],
      });
      expect((await fileFrom(filer, ref, '2', inv())).json()).toMatchObject({ email: 'stays', attachments: { filed: 1, total: 2 } });
      const listed = (await filer.inject({ method: 'GET', url: '/api/inbox/emails?folder=INBOX' })).json().emails[0];
      expect(listed).toMatchObject({ state: 'filed', done: false, filedParts: [{ part: '2', split: null }] });
      const res = await done(filer, ref);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ email: 'moved', attachments: { filed: 1, total: 2 } });
      const [entry] = await audits(t.db, 'mail.done');
      expect(entry!.summary).toBe(
        'Test filer 1 is done with the email from billing@cedar-ridge.example "Invoice and terms": 1 attachment not filed is not needed; it moves to RECEIVED',
      );
      expect(await whereIs(fake, 'Invoice and terms')).toEqual([expect.objectContaining({ folder: 'RECEIVED', seen: true })]);
      const [now] = await whereIs(fake, 'Invoice and terms');
      const after = (await filer.inject({ method: 'GET', url: '/api/inbox/emails?folder=RECEIVED' })).json().emails[0];
      expect(after).toMatchObject({ done: true, state: 'filed' });
      // Pressing it again changes nothing and writes nothing.
      expect((await done(filer, now!.ref)).statusCode).toBe(200);
      expect(await audits(t.db, 'mail.done')).toHaveLength(1);
    },
    SLOW,
  );

  it(
    'with nothing filed, only records it: Manila moves an email only after a filing',
    async () => {
      const { ref } = await invoiceEmail();
      expect((await done(filer, ref)).json()).toMatchObject({ email: 'stays', attachments: { filed: 0, total: 1 } });
      expect(await audits(t.db, 'mail.done')).toHaveLength(1);
      expect(await whereIs(fake, 'Invoice 2044')).toEqual([expect.objectContaining({ folder: 'INBOX', seen: false })]);
      // A later filing then moves it at once.
      expect((await fileFrom(filer, ref, '2', inv())).json().email).toBe('moved');
    },
    SLOW,
  );
});

describe('filing the same attachment twice at the same moment', () => {
  it(
    'makes one document; the other filing is told the email was already filed (a real race on PostgreSQL)',
    async () => {
      // A receipt: no invoice-number lock or duplicate question can stand in for the mail-item lock.
      const ref = fake.addEmail('INBOX', {
        from: 'receipts@harbor-mobility.example',
        subject: 'Receipt 88',
        attachments: [{ filename: 'Receipt.pdf', mime: 'application/pdf', bytes: await pdf(1, 'Receipt') }],
      });
      await t.db.insert(vendors).values({ organizationId: TEST_ORG_ID, name: 'Harbor Mobility', nameKey: 'harbor mobility' });
      const other = await t.as('filer');
      let release!: () => void;
      const reached = new Promise<void>((resolve) => {
        locks.holdAfter = { until: new Promise<void>((r) => (release = r)), reached: resolve };
      });
      const a = fileFrom(filer, ref, '2', rcpt({ vendorName: 'Harbor Mobility', confirmNewVendor: undefined }));
      await reached; // A holds its locks inside its transaction, past the already-filed check
      const b = fileFrom(other, ref, '2', rcpt({ vendorName: 'Harbor Mobility', confirmNewVendor: undefined }));
      await new Promise((r) => setTimeout(r, adminUrl ? 1500 : 50)); // B is now waiting (or, without the lock, past the check)
      release();
      const results = await Promise.all([a, b]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
      expect(results.find((r) => r.statusCode === 409)!.json().error.code).toBe('EMAIL_ALREADY_FILED');
      expect(await t.db.select().from(documents)).toHaveLength(1);
      expect(await allFilings(t.db)).toHaveLength(1);
    },
    SLOW,
  );
});

describe('the receipt moves its email only once it is attached (owner, answer 4)', () => {
  async function receiptEmail() {
    return fake.addEmail('INBOX', {
      from: 'receipts@harbor-mobility.example',
      subject: 'Payment receipt',
      attachments: [{ filename: 'Receipt.pdf', mime: 'application/pdf', bytes: await pdf(1, 'Receipt') }],
    });
  }

  it(
    'saves it to Receipts waiting, owes a move for when it is attached, and moves the email after the bundle is filed',
    async () => {
      const ref = await receiptEmail();
      const res = await fileFrom(filer, ref, '2', rcpt({ vendorName: 'Harbor Mobility' }));
      expect(res.json()).toMatchObject({ email: 'stays', document: { type: 'receipt', location: 'unattached' } });
      expect((await allItems(t.db))[0]).toMatchObject({ moveTo: 'RECEIVED', moveWhen: 'attached' });
      const listed = (await filer.inject({ method: 'GET', url: '/api/inbox/emails?folder=INBOX' })).json().emails[0];
      expect(listed.state).toBe('receipt_waiting');
      // Not attached yet: move-now does nothing.
      expect((await moveNow(filer, ref)).json()).toEqual({ email: 'stays' });
      expect(await whereIs(fake, 'Payment receipt')).toEqual([expect.objectContaining({ folder: 'INBOX' })]);

      const bill = await fileFrom(
        filer,
        (await invoiceEmail({ from: 'billing@harbor-mobility.example' })).ref,
        '2',
        inv({ vendorName: 'Harbor Mobility' }),
      );
      const bundled = await filer.inject({
        method: 'POST',
        url: '/api/bundles',
        payload: {
          invoiceIds: [bill.json().document.id],
          creditMemoIds: [],
          receiptIds: [res.json().document.id],
          confirmCreateFolder: true,
        },
      });
      expect(bundled.statusCode).toBe(200);
      expect((await moveNow(filer, ref)).json()).toEqual({ email: 'moved' });
      expect(await whereIs(fake, 'Payment receipt')).toEqual([expect.objectContaining({ folder: 'RECEIVED', seen: true })]);
    },
    SLOW,
  );

  it(
    'still refuses to attach that receipt to a bill on hold (DO NOT PAY)',
    async () => {
      const ref = await receiptEmail();
      const receipt = (await fileFrom(filer, ref, '2', rcpt({ vendorName: 'Harbor Mobility' }))).json().document;
      const bill = (await fileFrom(filer, (await invoiceEmail()).ref, '2', inv({ vendorName: 'Harbor Mobility' }))).json().document;
      expect(
        (await filer.inject({ method: 'POST', url: `/api/documents/${bill.id}/hold`, payload: { askedBy: 'the vendor' } })).statusCode,
      ).toBe(200);
      const bundled = await filer.inject({
        method: 'POST',
        url: '/api/bundles',
        payload: { invoiceIds: [bill.id], creditMemoIds: [], receiptIds: [receipt.id], confirmCreateFolder: true },
      });
      expect(bundled.json().error.code).toBe('BILL_ON_HOLD');
      expect((await moveNow(filer, ref)).json()).toEqual({ email: 'stays' });
    },
    SLOW,
  );

  it(
    'moves at once when the same email also gave an invoice: "now" wins',
    async () => {
      const ref = fake.addEmail('INBOX', {
        from: 'billing@harbor-mobility.example',
        subject: 'Invoice and receipt',
        attachments: [
          { filename: 'Receipt.pdf', mime: 'application/pdf', bytes: await pdf(1, 'Receipt') },
          { filename: 'Invoice.pdf', mime: 'application/pdf', bytes: await pdf() },
        ],
      });
      expect((await fileFrom(filer, ref, '2', rcpt({ vendorName: 'Harbor Mobility' }))).json().email).toBe('stays');
      expect((await fileFrom(filer, ref, '3', inv({ vendorName: 'Harbor Mobility' }))).json().email).toBe('moved');
      expect((await audits(t.db, 'document.create'))[1]!.after).toMatchObject({ email: { move: { to: 'RECEIVED', when: 'now' } } });
    },
    SLOW,
  );
});

it('keeps the mail rows of one email apart per organization in the database', async () => {
  await t.db.insert(organizations).values({ id: '00000000-0000-4000-8000-000000000003', name: 'Third' });
  const row = { messageKey: 'k@x.example', sender: 'a@x.example', folder: 'INBOX', uidValidity: '1', uid: 1 };
  await t.db.insert(mailItems).values({ organizationId: TEST_ORG_ID, ...row });
  await t.db.insert(mailItems).values({ organizationId: '00000000-0000-4000-8000-000000000003', ...row });
  await expect(t.db.insert(mailItems).values({ organizationId: TEST_ORG_ID, ...row })).rejects.toThrow();
  const [mine] = await t.db.select().from(mailItems).where(eq(mailItems.organizationId, TEST_ORG_ID));
  await expect(t.db.update(mailItems).set({ doneAt: new Date() }).where(eq(mailItems.id, mine!.id))).rejects.toThrow();
});
