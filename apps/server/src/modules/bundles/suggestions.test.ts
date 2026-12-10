// Plan 3 Task 6: which open invoices a receipt probably pays (spec 5.4). Suggestions are only advice: nothing is changed.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeInvoiceNumber } from '@manila/shared';
import { rmSync } from 'node:fs';
import { documents, organizations, vendors } from '../../db/schema.ts';
import { storedPath } from '../files/store.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';
import { clearReadings } from '../reader/cache.ts';
import { drawPages } from '../reader/test/fixtures.ts';
import { eq } from 'drizzle-orm';
import type { FakeMailbox } from '../mail/test/fake-mailbox.ts';
import { fileFrom, pdf as emailPdfBytes, rcpt, trayMailbox } from '../inbox/test/tray.ts';

const SLOW = { timeout: 60_000 };
type T = Awaited<ReturnType<typeof createTestApp>>;
let t: T;
let filer: Awaited<ReturnType<T['as']>>;
let viewer: Awaited<ReturnType<T['as']>>;
let vendorId: string;

beforeEach(async () => {
  clearReadings();
  t = await createTestApp();
  filer = await t.as('filer');
  viewer = await t.as('viewer');
  vendorId = await addVendor(TEST_ORG_ID, 'Cedar Ridge Supply');
});
afterEach(async () => {
  await t.close();
});

async function addVendor(orgId: string, name: string): Promise<string> {
  const [v] = await t.db.insert(vendors).values({ organizationId: orgId, name, nameKey: name.toLowerCase() }).returning();
  return v!.id;
}

/** A bill straight into the table: suggestions only look at rows. */
async function bill(
  type: 'invoice' | 'credit_memo',
  number: string,
  cents: number,
  o: { vendor?: string; orgId?: string; location?: 'open_bills' | 'folder' | 'bundle'; noPayment?: boolean } = {},
): Promise<string> {
  const [d] = await t.db
    .insert(documents)
    .values({
      organizationId: o.orgId ?? TEST_ORG_ID,
      sha256: 'b'.repeat(64),
      mime: 'application/pdf',
      sizeBytes: 10,
      originalName: `${number}.pdf`,
      type,
      vendorId: o.vendor ?? vendorId,
      invoiceNumber: number,
      invoiceNumberKey: normalizeInvoiceNumber(number),
      docDate: '2027-02-01',
      totalCents: cents,
      source: 'upload',
      location: o.location ?? 'open_bills',
      noPayment: o.noPayment ?? false,
      createdBy: filer.ctx.user.id,
    })
    .returning();
  return d!.id;
}

function multipart(meta: unknown, file: Buffer) {
  const boundary = '----manilasuggest';
  const chunks = [
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="meta"\r\n\r\n${JSON.stringify(meta)}\r\n`),
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="receipt.pdf"\r\nContent-Type: application/octet-stream\r\n\r\n`,
    ),
    file,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ];
  return { payload: Buffer.concat(chunks), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

/** Saves a receipt whose file says `lines`, for `cents`, and returns its id. */
async function receipt(lines: string[], cents: number, who = filer): Promise<string> {
  const pdf = await drawPages([
    [{ text: 'RECEIPT', x: 72, top: 110, size: 14, bold: true }, ...lines.map((text, i) => ({ text, x: 72, top: 150 + i * 24 }))],
  ]);
  const { payload, headers } = multipart(
    { kind: 'receipt', vendorName: 'Cedar Ridge Supply', paymentDate: '2027-03-01', totalCents: cents, uploadKey: crypto.randomUUID() },
    pdf,
  );
  const res = await who.inject({ method: 'POST', url: '/api/documents', payload, headers });
  expect(res.statusCode).toBe(200);
  return res.json().document.id;
}
const suggest = (id: string, who: Pick<typeof filer, 'inject'> = filer) =>
  who.inject({ method: 'GET', url: `/api/receipts/${id}/suggestions` });
const ids = async (id: string) => {
  const res = await suggest(id);
  expect(res.statusCode).toBe(200);
  return res.json() as { invoiceIds: string[]; creditMemoIds: string[] };
};

describe('suggestions by number', () => {
  it(
    'suggests both open invoices a receipt names',
    async () => {
      const a = await bill('invoice', 'CR-3001', 10000);
      const b = await bill('invoice', 'CR-3002', 25000);
      await bill('invoice', 'CR-3003', 5000);
      const r = await receipt(['Payment received. Invoices paid: CR-3001, CR-3002'], 35000);
      expect((await ids(r)).invoiceIds.sort()).toEqual([a, b].sort());
    },
    SLOW,
  );

  it(
    'suggests an invoice whose number is printed only in the receipt text, written with other spacing',
    async () => {
      const a = await bill('invoice', 'CR-4477', 12345);
      await bill('invoice', 'CR-4478', 12345);
      const r = await receipt(['Thank you for your payment.', 'Your reference cr 4477 was applied.'], 99999);
      expect((await ids(r)).invoiceIds).toEqual([a]);
    },
    SLOW,
  );

  it(
    'does not match a short number such as 1 that is just a word in the text',
    async () => {
      await bill('invoice', '1', 5000);
      const r = await receipt(['Page 1 of 1 payment receipt'], 77700);
      expect(await ids(r)).toEqual({ invoiceIds: [], creditMemoIds: [] });
    },
    SLOW,
  );
});

describe('suggestions by amount', () => {
  it(
    'suggests the one invoice that equals the receipt amount',
    async () => {
      const a = await bill('invoice', 'CR-5001', 41200);
      await bill('invoice', 'CR-5002', 10000);
      const r = await receipt(['Payment received, thank you'], 41200);
      expect(await ids(r)).toEqual({ invoiceIds: [a], creditMemoIds: [] });
    },
    SLOW,
  );

  it(
    'suggests invoices together with a credit memo when they add up after it',
    async () => {
      const a = await bill('invoice', 'CR-6001', 30000);
      const b = await bill('invoice', 'CR-6002', 12000);
      const c = await bill('credit_memo', 'CM-6001', -5000);
      await bill('invoice', 'CR-6003', 7);
      const r = await receipt(['Payment received, thank you'], 37000);
      const got = await ids(r);
      expect(got.invoiceIds.sort()).toEqual([a, b].sort());
      expect(got.creditMemoIds).toEqual([c]);
    },
    SLOW,
  );

  it(
    'suggests nothing by amount when two different choices fit',
    async () => {
      await bill('invoice', 'CR-7001', 10000);
      await bill('invoice', 'CR-7002', 10000);
      const r = await receipt(['Payment received, thank you'], 10000);
      expect(await ids(r)).toEqual({ invoiceIds: [], creditMemoIds: [] });
    },
    SLOW,
  );
});

describe('what is never suggested', () => {
  it(
    'a bill of another vendor, another organization, or one already filed or bundled',
    async () => {
      const other = await addVendor(TEST_ORG_ID, 'Other Supply');
      const [orgB] = await t.db.insert(organizations).values({ name: 'Other Clinic' }).returning();
      const vendorB = await addVendor(orgB!.id, 'Cedar Ridge Supply');
      await bill('invoice', 'CR-8001', 41200, { vendor: other });
      await bill('invoice', 'CR-8001', 41200, { vendor: vendorB, orgId: orgB!.id });
      await bill('invoice', 'CR-8001', 41200, { location: 'folder' });
      await bill('invoice', 'CR-8001', 41200, { location: 'bundle' });
      const r = await receipt(['Invoices paid: CR-8001'], 41200);
      expect(await ids(r)).toEqual({ invoiceIds: [], creditMemoIds: [] });
    },
    SLOW,
  );

  it(
    'suggestions change nothing',
    async () => {
      await bill('invoice', 'CR-9001', 41200);
      const r = await receipt(['Invoices paid: CR-9001'], 41200);
      const before = await t.db.select().from(documents).where(eq(documents.organizationId, TEST_ORG_ID));
      await ids(r);
      expect(await t.db.select().from(documents).where(eq(documents.organizationId, TEST_ORG_ID))).toEqual(before);
    },
    SLOW,
  );
});

describe('who may ask, and about what', () => {
  it(
    'refuses a Viewer, and answers not found for an invoice, a missing id, another organization or a receipt in the Trash',
    async () => {
      const r = await receipt(['Invoices paid: CR-9100'], 100);
      expect((await suggest(r, viewer)).statusCode).toBe(403);
      expect((await suggest(await bill('invoice', 'CR-9101', 100))).statusCode).toBe(404);
      expect((await suggest(crypto.randomUUID())).statusCode).toBe(404);
      const [orgB] = await t.db.insert(organizations).values({ name: 'Other Clinic' }).returning();
      const vendorB = await addVendor(orgB!.id, 'Elsewhere');
      const foreign = await bill('invoice', 'X-1', 1, { vendor: vendorB, orgId: orgB!.id });
      await t.db.update(documents).set({ type: 'receipt' }).where(eq(documents.id, foreign));
      expect((await suggest(foreign)).statusCode).toBe(404);
      await t.db.update(documents).set({ location: 'trash' }).where(eq(documents.id, r));
      expect((await suggest(r)).statusCode).toBe(404);
    },
    SLOW,
  );
});

describe('hard cases', () => {
  it(
    'still answers by amount when the stored file is gone and no reading is kept',
    async () => {
      const a = await bill('invoice', 'CR-5101', 41200);
      const r = await receipt(['Payment received, thank you'], 41200);
      const [row] = await t.db.select().from(documents).where(eq(documents.id, r));
      rmSync(storedPath(t.dataDir, row!.sha256));
      clearReadings();
      expect(await ids(r)).toEqual({ invoiceIds: [a], creditMemoIds: [] });
    },
    SLOW,
  );

  it(
    'uses the kept reading the second time: the answer is the same even if the file has gone',
    async () => {
      const a = await bill('invoice', 'CR-5201', 12345);
      const r = await receipt(['Invoices paid: CR-5201'], 99900);
      expect((await ids(r)).invoiceIds).toEqual([a]);
      const [row] = await t.db.select().from(documents).where(eq(documents.id, r));
      rmSync(storedPath(t.dataDir, row!.sha256));
      expect((await ids(r)).invoiceIds).toEqual([a]);
    },
    SLOW,
  );

  it(
    "never suggests another organization's bill, even one that points at this organization's vendor, nor a bill filed as No payment",
    async () => {
      const [orgB] = await t.db.insert(organizations).values({ name: 'Other Clinic' }).returning();
      await bill('invoice', 'CR-5301', 41200, { orgId: orgB!.id });
      await bill('invoice', 'CR-5301', 41200, { noPayment: true });
      const r = await receipt(['Invoices paid: CR-5301'], 41200);
      expect(await ids(r)).toEqual({ invoiceIds: [], creditMemoIds: [] });
    },
    SLOW,
  );

  it(
    'suggests nothing by amount when the vendor has more bills than are searched, since a hidden one could also fit',
    async () => {
      for (let i = 0; i < 31; i++) await bill('invoice', `CR-${6000 + i}`, 1000 + i);
      const r = await receipt(['Payment received, thank you'], 1005);
      expect(await ids(r)).toEqual({ invoiceIds: [], creditMemoIds: [] });
    },
    SLOW,
  );
});

describe('a receipt filed from an email: its text counts (spec 5.4, plan D12)', () => {
  let fake: FakeMailbox;

  beforeEach(async () => {
    // The file-level setup made an app without a mailbox; this group needs one.
    await t.close();
    fake = trayMailbox();
    t = await createTestApp({ mail: { connector: fake, address: 'accounting@example.com' } });
    filer = await t.as('filer');
    vendorId = await addVendor(TEST_ORG_ID, 'Cedar Ridge Supply');
  }, SLOW.timeout);

  /** A receipt whose attachment names no invoice (the email's text does), filed from the tray for `cents`. */
  async function fromEmail(text: string, cents = 99900) {
    const ref = fake.addEmail('INBOX', {
      from: 'pay@cedar-ridge.example',
      subject: 'Payment receipt',
      text,
      attachments: [{ filename: 'Receipt.pdf', mime: 'application/pdf', bytes: await emailPdfBytes(1, 'Receipt') }],
    });
    const res = await fileFrom(filer, ref, '2', rcpt({ totalCents: cents }));
    expect(res.statusCode).toBe(200);
    return { ref, id: res.json().document.id as string };
  }

  it(
    "suggests the invoice the email's text names",
    async () => {
      const a = await bill('invoice', 'CR-7001', 10000);
      await bill('invoice', 'CR-7002', 20000);
      const { id } = await fromEmail('Thank you. This pays invoice CR-7001 in full.');
      expect((await ids(id)).invoiceIds).toEqual([a]);
    },
    SLOW,
  );

  it(
    'finds the email where it was moved to, and still counts its text when the stored file has gone',
    async () => {
      const a = await bill('invoice', 'CR-7101', 10000);
      const { ref, id } = await fromEmail('Payment for CR-7101.');
      expect(await fake.move(ref, 'RECEIVED')).toBe(true);
      const [row] = await t.db.select().from(documents).where(eq(documents.id, id));
      rmSync(storedPath(t.dataDir, row!.sha256));
      clearReadings();
      expect((await ids(id)).invoiceIds).toEqual([a]);
    },
    SLOW,
  );

  it(
    'does not read the mailbox for a receipt that did not come from an email, and does not change it',
    async () => {
      await bill('invoice', 'CR-7201', 10000);
      const opened = vi.spyOn(fake, 'open');
      const r = await receipt(['Payment received, thank you'], 99900);
      await ids(r);
      expect(opened).not.toHaveBeenCalled();
    },
    SLOW,
  );

  it(
    "gives the receipt's own suggestions at once when the mailbox cannot be reached",
    async () => {
      const a = await bill('invoice', 'CR-7301', 12345);
      const { id } = await fromEmail('No number here.', 12345);
      fake.unreachable = true;
      expect((await ids(id)).invoiceIds).toEqual([a]);
    },
    SLOW,
  );

  it(
    "gives the receipt's own suggestions within 6 seconds when the mailbox does not answer",
    async () => {
      const a = await bill('invoice', 'CR-7401', 12345);
      const { id } = await fromEmail('No number here.', 12345);
      vi.spyOn(fake, 'open').mockImplementation(() => new Promise(() => {}));
      const started = Date.now();
      expect((await ids(id)).invoiceIds).toEqual([a]);
      expect(Date.now() - started).toBeLessThan(6000);
    },
    SLOW,
  );

  it(
    'still never suggests a bill on hold, whatever the email says',
    async () => {
      const held = await bill('invoice', 'CR-7501', 10000);
      await t.db
        .update(documents)
        .set({ holdAskedBy: 'Maria in purchasing', holdBy: filer.ctx.user.id, holdByName: filer.ctx.user.name, holdAt: new Date() })
        .where(eq(documents.id, held));
      const { id } = await fromEmail('Payment for CR-7501.');
      expect(await ids(id)).toEqual({ invoiceIds: [], creditMemoIds: [] });
    },
    SLOW,
  );
});
