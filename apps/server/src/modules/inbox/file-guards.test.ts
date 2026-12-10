import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { EMAIL_ALREADY_FILED_MESSAGE, EMAIL_ITSELF_KINDS_MESSAGE, EMAIL_MOVED_MESSAGE, SPLIT_UNREADABLE_MESSAGE } from '@manila/shared';
import { folders, years } from '../../db/schema.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';
import type { FakeMailbox } from '../mail/test/fake-mailbox.ts';
import { clearReadings } from '../reader/cache.ts';
import { fileFromEmail, readFromEmail } from './file.ts';
import { allDocuments, allFilings, allItems, done, fileFrom, inv, pdf, rcpt, SLOW, trayMailbox, whereIs } from './test/tray.ts';

// Guards of filing from the tray that the main filing tests do not pin down: who may file (checked in the service, not
// only in the routes), what is refused before anything is saved, and which filings count as the same one.

type T = Awaited<ReturnType<typeof createTestApp>>;
type Who = Awaited<ReturnType<T['as']>>;
let t: T;
let fake: FakeMailbox;
let filer: Who;

beforeEach(async () => {
  clearReadings();
  fake = trayMailbox();
  t = await createTestApp({ mail: { connector: fake, address: 'accounting@example.com' } });
  filer = await t.as('filer');
}, SLOW);
afterEach(async () => {
  vi.restoreAllMocks();
  await t.close();
});

const deps = () => ({ mail: fake, dataDir: t.dataDir });
async function oneInvoice(subject = 'Invoice 2044', pages = 1) {
  return fake.addEmail('INBOX', {
    from: 'billing@cedar-ridge.example',
    subject,
    attachments: [{ filename: 'Invoice.pdf', mime: 'application/pdf', bytes: await pdf(pages) }],
  });
}

describe('who may file (checked by the service itself)', () => {
  it(
    'refuses a Viewer, before the mailbox is asked and before anything is saved',
    async () => {
      const ref = await oneInvoice();
      const viewer = await t.as('viewer');
      const open = vi.spyOn(fake, 'open');
      const input = { ref, part: '2', meta: inv() } as never;
      await expect(fileFromEmail(t.db, viewer.ctx, deps(), input)).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(readFromEmail(t.db, viewer.ctx, fake, { ref, part: '2' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
      expect(open).not.toHaveBeenCalled();
      expect(await allDocuments(t.db)).toEqual([]);
      expect(await allItems(t.db)).toEqual([]);
    },
    SLOW,
  );
});

describe('reading and fetching an attachment', () => {
  it(
    'says the email moved when the mailbox lists an attachment but cannot give it, and saves nothing',
    async () => {
      const ref = await oneInvoice();
      vi.spyOn(fake, 'attachment').mockResolvedValueOnce(null);
      const res = await fileFrom(filer, ref, '2', inv());
      expect(res.statusCode).toBe(404);
      expect(res.json().error.message).toBe(EMAIL_MOVED_MESSAGE);
      expect(await allDocuments(t.db)).toEqual([]);
    },
    SLOW,
  );

  it(
    'names the file as the mailbox sent it, or as the email lists it when the mailbox gives no name',
    async () => {
      const ref = await oneInvoice();
      const real = fake.attachment.bind(fake);
      vi.spyOn(fake, 'attachment').mockImplementationOnce(async (r, p) => {
        const got = await real(r, p);
        return got && got !== 'too_large' ? { ...got, filename: 'Sent as.pdf' } : got;
      });
      let res = await fileFrom(filer, ref, '2', inv());
      expect(res.json().document.originalName).toBe('Sent as.pdf');

      const other = await oneInvoice('Invoice 2045');
      vi.spyOn(fake, 'attachment').mockImplementationOnce(async (r, p) => {
        const got = await real(r, p);
        return got && got !== 'too_large' ? { ...got, filename: '' } : got;
      });
      res = await fileFrom(filer, other, '2', inv({ invoiceNumber: '2045' }));
      expect(res.json().document.originalName).toBe('Invoice.pdf');
    },
    SLOW,
  );
});

describe('a split of a PDF attachment', () => {
  it(
    'refuses a PDF with no page, in the words used for any PDF that cannot be split',
    async () => {
      const empty = Buffer.from(await (await PDFDocument.create()).save({ useObjectStreams: false, addDefaultPage: false }));
      const ref = fake.addEmail('INBOX', {
        from: 'billing@cedar-ridge.example',
        subject: 'Empty',
        attachments: [{ filename: 'Invoice.pdf', mime: 'application/pdf', bytes: empty }],
      });
      const res = await fileFrom(filer, ref, '2', inv({ split: { first: 1, last: 1 } }));
      expect(res.statusCode).toBe(400);
      expect(res.json().error.message).toBe(SPLIT_UNREADABLE_MESSAGE);
      expect(await allDocuments(t.db)).toEqual([]);
      expect(await allItems(t.db)).toEqual([]);
    },
    SLOW,
  );

  it(
    'accepts the one page of a one-page PDF as a split, and counts the attachment as filed',
    async () => {
      const ref = await oneInvoice();
      const res = await fileFrom(filer, ref, '2', inv({ split: { first: 1, last: 1 } }));
      expect(res.statusCode).toBe(200);
      expect(res.json().attachments).toEqual({ filed: 1, total: 1 });
      expect((await allFilings(t.db))[0]).toMatchObject({ splitFirst: 1, splitLast: 1, splitOf: 1 });
    },
    SLOW,
  );

  it(
    "refuses a split of a picture with the upload's own words, not the PDF ones",
    async () => {
      const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);
      const ref = fake.addEmail('INBOX', {
        from: 'billing@cedar-ridge.example',
        subject: 'Photo',
        attachments: [{ filename: 'Photo.jpg', mime: 'image/jpeg', bytes: jpeg }],
      });
      const res = await fileFrom(filer, ref, '2', inv({ split: { first: 1, last: 1 } }));
      expect(res.statusCode).toBe(400);
      expect(res.json().error.message).not.toBe(SPLIT_UNREADABLE_MESSAGE);
      expect(await allDocuments(t.db)).toEqual([]);
    },
    SLOW,
  );

  it(
    'treats a filing as the same only when the attachment and both ends of its pages match',
    async () => {
      const ref = fake.addEmail('INBOX', {
        from: 'billing@cedar-ridge.example',
        subject: 'Two files',
        attachments: [
          { filename: 'A.pdf', mime: 'application/pdf', bytes: await pdf(4) },
          { filename: 'B.pdf', mime: 'application/pdf', bytes: await pdf(4) },
        ],
      });
      const file = async (part: string, first: number, last: number, n: string) =>
        fileFrom(filer, ref, part, inv({ split: { first, last }, invoiceNumber: n }));
      expect((await file('2', 1, 2, '1')).statusCode).toBe(200);
      // Same first page, different last page; same last page, different first page; the same pages of the other attachment.
      expect((await file('2', 1, 1, '2')).statusCode).toBe(200);
      expect((await file('2', 2, 2, '3')).statusCode).toBe(200);
      expect((await file('3', 1, 2, '4')).statusCode).toBe(200);
      // A whole-file filing is not the same as a filing of pages.
      expect((await fileFrom(filer, ref, '2', inv({ invoiceNumber: '5' }))).statusCode).toBe(200);
      // Each of those, again, is refused.
      for (const [part, first, last, n] of [
        ['2', 1, 2, '6'],
        ['2', 1, 1, '7'],
        ['2', 2, 2, '8'],
        ['3', 1, 2, '9'],
      ] as const) {
        const res = await file(part, first, last, n);
        expect(res.statusCode).toBe(409);
        expect(res.json().error.message).toBe(EMAIL_ALREADY_FILED_MESSAGE);
      }
      expect((await fileFrom(filer, ref, '2', inv({ invoiceNumber: '10' }))).statusCode).toBe(409);
      expect(await allFilings(t.db)).toHaveLength(5);
    },
    SLOW,
  );
});

describe('the email itself as the document (spec 6.3)', () => {
  const textOnly = (subject: string) =>
    fake.addEmail('INBOX', { from: 'receipts@northwind-medical.example', subject, text: 'Thank you for your payment of $120.00.' });

  it(
    'is saved as a receipt or as an other document, never as an invoice, and the refusal comes before the attachment check',
    async () => {
      const a = textOnly('Paid');
      expect((await fileFrom(filer, a, 'body', rcpt())).statusCode).toBe(200);
      const b = textOnly('Notice');
      await t.db.insert(years).values({ organizationId: TEST_ORG_ID, year: 2027 });
      const [folder] = await t.db.insert(folders).values({ organizationId: TEST_ORG_ID, year: 2027, title: 'Notices' }).returning();
      const misc = await fileFrom(filer, b, 'body', { kind: 'misc', folderId: folder!.id, label: 'Notice' });
      expect(misc.statusCode).toBe(200);
      expect(misc.json().document).toMatchObject({ type: 'misc', source: 'email' });

      const c = textOnly('Bill in text');
      const invoice = await fileFrom(filer, c, 'body', inv());
      expect(invoice.statusCode).toBe(400);
      expect(invoice.json().error.message).toBe(EMAIL_ITSELF_KINDS_MESSAGE);
      // An email with an attachment: the invoice kind is what is refused first.
      const withFile = await oneInvoice('Has a file');
      const second = await fileFrom(filer, withFile, 'body', inv());
      expect(second.json().error.message).toBe(EMAIL_ITSELF_KINDS_MESSAGE);
      // And an invoice is fine for an attachment.
      expect((await fileFrom(filer, withFile, '2', inv())).statusCode).toBe(200);
      expect(await allDocuments(t.db)).toHaveLength(3);
    },
    SLOW,
  );
});

describe('when "Done with this email" came first', () => {
  it(
    'moves the email with the filing of one of two attachments, because the person already said the rest is not needed',
    async () => {
      const ref = fake.addEmail('INBOX', {
        from: 'billing@cedar-ridge.example',
        subject: 'Invoice and terms',
        attachments: [
          { filename: 'Invoice.pdf', mime: 'application/pdf', bytes: await pdf() },
          { filename: 'Terms.pdf', mime: 'application/pdf', bytes: await pdf() },
        ],
      });
      expect((await done(filer, ref)).json().email).toBe('stays');
      const res = await fileFrom(filer, ref, '2', inv());
      expect(res.json()).toMatchObject({ email: 'moved', attachments: { filed: 1, total: 2 } });
      expect(await whereIs(fake, 'Invoice and terms')).toEqual([expect.objectContaining({ folder: 'RECEIVED', seen: true })]);
    },
    SLOW,
  );

  it(
    'leaves the email where it is while an attachment is neither filed nor given up',
    async () => {
      const ref = fake.addEmail('INBOX', {
        from: 'billing@cedar-ridge.example',
        subject: 'Two files',
        attachments: [
          { filename: 'A.pdf', mime: 'application/pdf', bytes: await pdf() },
          { filename: 'B.pdf', mime: 'application/pdf', bytes: await pdf() },
        ],
      });
      expect((await fileFrom(filer, ref, '2', inv())).json().email).toBe('stays');
      expect(await whereIs(fake, 'Two files')).toEqual([expect.objectContaining({ folder: 'INBOX', seen: false })]);
    },
    SLOW,
  );
});
