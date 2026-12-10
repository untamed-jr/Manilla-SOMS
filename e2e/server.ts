/**
 * The server the end-to-end tests run against. FOR TESTS ONLY: it is not part of any build, it uses a throwaway
 * in-memory database and a throwaway data folder, and it refuses to start when NODE_ENV is "production".
 *
 * It has a shared mailbox in memory (FakeMailbox, invented emails) and test-only switches at /api/__e2e/mail.
 *
 * It serves the built screens from apps/web/dist (run `pnpm --filter @manila/web build` first, or use `pnpm e2e`)
 * on http://127.0.0.1:4317, with three people already set up. These passwords are test-only and mean nothing elsewhere:
 *
 *   e2e-admin   Admin    password: e2e-test-password-1
 *   e2e-filer   Filer    password: e2e-test-password-1
 *   e2e-viewer  Viewer   password: e2e-test-password-1
 */
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../apps/server/src/app.ts';
import * as schema from '../apps/server/src/db/schema.ts';
import { hashPassword } from '../apps/server/src/modules/auth/service.ts';
import { closeTestDb, createTestDb, TEST_ORG_ID } from '../apps/server/src/test/helpers.ts';
import { runOwedMoves } from '../apps/server/src/modules/inbox/mover.ts';
import { FakeMailbox } from '../apps/server/src/modules/mail/test/fake-mailbox.ts';
import { PDFDocument } from 'pdf-lib';
import { invoicePage, invoicePdf } from './reader-fixtures.ts';

if (process.env.NODE_ENV === 'production') {
  console.error('The end-to-end test server must never run in production.');
  process.exit(1);
}

const PORT = 4317;
const PASSWORD = 'e2e-test-password-1';
const webDir = fileURLToPath(new URL('../apps/web/dist', import.meta.url));
if (!existsSync(join(webDir, 'index.html'))) {
  console.error('The screens are not built. Run "pnpm --filter @manila/web build" first.');
  process.exit(1);
}

/** One blank page: a receipt the reader finds nothing in, so the journey types the details. */
async function blankPdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.addPage([300, 200]);
  return Buffer.from(await doc.save());
}

/** The shared mailbox: invented emails only (invented people, example.com addresses, invented amounts). */
async function seededMailbox(): Promise<FakeMailbox> {
  const pdfOf = async (vendor: string, number: string, po: string, total: string, name: string) => {
    const f = await invoicePdf([invoicePage(vendor, number, po, total)], name);
    return { filename: f.name, mime: f.mimeType, bytes: f.buffer };
  };
  const box = new FakeMailbox({
    address: 'accounting@example.com',
    folders: [
      { path: 'INBOX', special: 'inbox' },
      { path: 'RECEIVED' },
      { path: 'Archive' },
      { path: 'Sent', special: 'sent' },
      { path: 'Trash', special: 'trash' },
    ],
  });
  const pinecrest = { from: 'billing@pinecrest.example.com', fromName: 'Pinecrest Billing' };
  const add = (email: Parameters<FakeMailbox['addEmail']>[1]) => box.addEmail('INBOX', email);
  add({
    ...pinecrest,
    subject: 'Invoice PC-4410 from Pinecrest Supply',
    text: 'Hello, the invoice for your last order is attached. Thank you.',
    date: '2027-03-09T14:00:00.000Z',
    attachments: [await pdfOf('Pinecrest Supply', 'PC-4410', '12345-PM', '$812.00', 'invoice-pc-4410.pdf')],
  });
  add({
    from: 'accounts@marlowe.example.com',
    fromName: 'Marlowe Accounts',
    subject: 'Invoice MR-300 from Marlowe Supply',
    text: 'Please see the attached invoice.',
    date: '2027-03-08T10:00:00.000Z',
    attachments: [await pdfOf('Marlowe Supply', 'MR-300', 'Z-9', '$150.00', 'invoice-mr-300.pdf')],
  });
  // Left alone by the computer journeys, so the phone journeys have an email to open (they never file or delete it).
  add({
    from: 'billing@fernhill.example.com',
    fromName: 'Fernhill Billing',
    subject: 'Invoice FH-100 from Fernhill Supply',
    text: 'Your invoice is attached.',
    date: '2027-03-04T09:00:00.000Z',
    attachments: [await pdfOf('Fernhill Supply', 'FH-100', 'F-1', '$75.00', 'invoice-fh-100.pdf')],
  });
  add({
    ...pinecrest,
    subject: 'Payment receipt from Pinecrest Supply',
    text: 'Thank you for your payment. The receipt is attached.',
    date: '2027-03-10T09:00:00.000Z',
    attachments: [{ filename: 'receipt-pc.pdf', mime: 'application/pdf', bytes: await blankPdf() }],
  });
  add({
    from: 'orders@harborlane.example.com',
    fromName: 'Harbor Lane Linens',
    subject: 'Payment confirmation from Harbor Lane Linens',
    text: 'Thank you for your payment of $64.00 received on March 11. Your payment confirmation is below. Nothing else is attached.',
    date: '2027-03-11T09:00:00.000Z',
  });
  add({
    from: 'news@gadgetweekly.example.com',
    fromName: 'Gadget Weekly',
    subject: 'Weekly deals on seat cushions',
    text: 'Big savings this week. To stop these emails, click unsubscribe.',
    bulk: true,
    date: '2027-03-07T08:00:00.000Z',
  });
  add({
    from: 'sam@example.org',
    fromName: 'Sam Rivera',
    subject: 'Quick question about Thursday',
    text: 'Can we talk about Thursday before noon?',
    date: '2027-03-06T08:00:00.000Z',
  });
  add({
    from: 'promo@brightdesk.example.com',
    fromName: 'Brightdesk Promotions',
    subject: 'Spring price list',
    html: [
      '<html><body style="font-family: Georgia, serif">',
      '<h1 style="color: rgb(200, 16, 46)">Spring price list</h1>',
      '<table id="prices" style="border-collapse: collapse; border: 2px solid rgb(0, 0, 128)"><tr>',
      '<th style="background: rgb(255, 236, 179)">Item</th><th>Price</th></tr><tr><td>Seat cushion</td><td>$24.00</td></tr></table>',
      '<img src="https://images.example.net/logo.png" alt="Brightdesk logo">',
      '<script>document.body.setAttribute("data-ran", "script"); try { window.parent.__emailScriptRan = true; } catch (e) {}</script>',
      '<img src="x" onerror="document.body.setAttribute(\'data-ran\', \'onerror\')">',
      "<a href=\"javascript:document.body.setAttribute('data-ran', 'link')\">Run something</a>",
      '</body></html>',
    ].join(''),
    date: '2027-03-05T08:00:00.000Z',
  });
  return box;
}

const db = await createTestDb();
const dataDir = await mkdtemp(join(tmpdir(), 'manila-e2e-'));
const passwordHash = await hashPassword(PASSWORD);
await db.insert(schema.users).values(
  (['admin', 'filer', 'viewer'] as const).map((role) => ({
    organizationId: TEST_ORG_ID,
    username: `e2e-${role}`,
    displayName: `E2E ${role[0]!.toUpperCase()}${role.slice(1)}`,
    passwordHash,
    role,
  })),
);

const mailbox = await seededMailbox();
const app = await buildApp({ db, dataDir, webDir, mail: { connector: mailbox, address: 'accounting@example.com' } });

// Test-only switches for the mailbox (never part of Manila): the journeys make it fail on purpose and read what it sent.
app.post('/api/__e2e/mail', async (req) => {
  const o = (req.body ?? {}) as { unreachable?: boolean; failNextMove?: boolean; failNextSend?: boolean; runMoves?: boolean };
  if (o.unreachable !== undefined) mailbox.unreachable = o.unreachable;
  if (o.failNextMove) mailbox.failNextMove = true;
  if (o.failNextSend) mailbox.failNextSend = true;
  // The owed-move retrier, as the server runs it every minute, asked to run now and treat every wait as over.
  if (o.runMoves) await runOwedMoves(db, mailbox, TEST_ORG_ID, new Date(Date.now() + 24 * 60 * 60 * 1000));
  return { ok: true };
});
app.get('/api/__e2e/mail', async () => ({
  sent: mailbox.sent.map((m) => ({ to: m.to, subject: m.subject, attachments: m.attachments.map((a) => a.filename) })),
}));
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await app.close();
  await closeTestDb(db);
  await rm(dataDir, { recursive: true, force: true });
  process.exit(0);
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void stop());
await app.listen({ port: PORT, host: '127.0.0.1' });
console.log(`E2E server ready on http://127.0.0.1:${PORT}`);
