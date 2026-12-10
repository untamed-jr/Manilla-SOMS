// Test-only helpers for filing from the Inbox tray: a test mailbox with invented emails, invented PDFs, and the requests.
import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import type { MailRef } from '@manila/shared';
import type { Db } from '../../../db/client.ts';
import { auditEntries, documents, mailFilings, mailItems } from '../../../db/schema.ts';
import { TEST_ORG_ID } from '../../../test/helpers.ts';
import { FakeMailbox } from '../../mail/test/fake-mailbox.ts';

export const SLOW = 60_000;

/** A mailbox with an Inbox, the filed folder, a folder people file things in by hand, Sent and deleted items. */
export function trayMailbox(o: { received?: boolean } = {}): FakeMailbox {
  return new FakeMailbox({
    folders: [
      { path: 'INBOX', special: 'inbox' },
      ...(o.received === false ? [] : [{ path: 'RECEIVED' }]),
      { path: 'Archive' },
      { path: 'Sent', special: 'sent' },
      { path: 'Trash', special: 'trash' },
    ],
  });
}

let made = 0;
/** An invented PDF with this many pages; different bytes every call. */
export async function pdf(pages = 1, title = 'Invoice'): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.setTitle(`${title} ${++made}`);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= pages; i++) doc.addPage([612, 792]).drawText(`${title} page ${i}`, { x: 72, y: 700, size: 14, font });
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}

export const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

export const inv = (o: Record<string, unknown> = {}) => ({
  kind: 'invoice',
  vendorName: 'Cedar Ridge Supply',
  confirmNewVendor: true,
  invoiceNumber: '2044',
  invoiceDate: '2027-01-14',
  totalCents: 12000,
  destination: 'open_bills',
  ...o,
});
export const rcpt = (o: Record<string, unknown> = {}) => ({
  kind: 'receipt',
  vendorName: 'Cedar Ridge Supply',
  confirmNewVendor: true,
  paymentDate: '2027-01-20',
  totalCents: 12000,
  ...o,
});

type Injector = { inject(o: { method: 'POST'; url: string; payload: object }): Promise<import('fastify').LightMyRequestResponse> };

export const fileFrom = (who: Injector, ref: MailRef, part: string, meta: unknown) =>
  who.inject({ method: 'POST', url: '/api/inbox/file', payload: { ref, part, meta } });
export const readFrom = (who: Injector, ref: MailRef, part: string) =>
  who.inject({ method: 'POST', url: '/api/inbox/read', payload: { ref, part } });
export const moveNow = (who: Injector, ref: MailRef) => who.inject({ method: 'POST', url: '/api/inbox/move-now', payload: { ref } });
export const done = (who: Injector, ref: MailRef) => who.inject({ method: 'POST', url: '/api/inbox/done', payload: { ref } });

/** Where an email with this subject is now, and whether it is marked read. */
export async function whereIs(fake: FakeMailbox, subject: string): Promise<{ folder: string; seen: boolean; ref: MailRef }[]> {
  const out: { folder: string; seen: boolean; ref: MailRef }[] = [];
  for (const f of await fake.folders()) {
    const { messages } = await fake.list(f.path, { offset: 0, limit: 500 });
    for (const m of messages) if (m.subject === subject) out.push({ folder: f.path, seen: m.seen, ref: m.ref });
  }
  return out;
}

export const audits = (db: Db, action: string) =>
  db
    .select()
    .from(auditEntries)
    .where(and(eq(auditEntries.organizationId, TEST_ORG_ID), eq(auditEntries.action, action)));

export const allDocuments = (db: Db) => db.select().from(documents).where(eq(documents.organizationId, TEST_ORG_ID));
export const allFilings = (db: Db) => db.select().from(mailFilings).where(eq(mailFilings.organizationId, TEST_ORG_ID));
export const allItems = (db: Db) => db.select().from(mailItems).where(eq(mailItems.organizationId, TEST_ORG_ID));
