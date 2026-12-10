import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import {
  DELETE_ALREADY_THERE_MESSAGE,
  DELETE_FOREVER_REFUSED_MESSAGE,
  EMAIL_MOVED_MESSAGE,
  FORWARD_FAILED_MESSAGE,
  FORWARD_TOO_LARGE_MESSAGE,
  MAILBOX_UNAVAILABLE_MESSAGE,
  MOVE_FOLDER_UNKNOWN_MESSAGE,
  MOVE_SAME_FOLDER_MESSAGE,
  NO_DELETED_ITEMS_MESSAGE,
  REHAB_ADDRESS_NOT_SET_MESSAGE,
  REHAB_NOT_AN_INVOICE_MESSAGE,
  type MailRef,
} from '@manila/shared';
import { auditEntries, documents, organizations, vendors } from '../../db/schema.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';
import { MailUnavailable } from '../mail/connector.ts';
import { FakeMailbox } from '../mail/test/fake-mailbox.ts';
import { allDocuments, allItems, audits, fileFrom, inv, pdf, rcpt, SLOW, trayMailbox, whereIs } from './test/tray.ts';

type T = Awaited<ReturnType<typeof createTestApp>>;
type Who = Awaited<ReturnType<T['as']>>;
let t: T;
let fake: FakeMailbox;
let filer: Who;
let admin: Who;
let viewer: Who;

async function start(mailbox?: FakeMailbox) {
  fake = mailbox ?? trayMailbox();
  t = await createTestApp({ mail: { connector: fake, address: 'accounting@example.com' } });
  filer = await t.as('filer');
  admin = await t.as('admin');
  viewer = await t.as('viewer');
}
beforeEach(() => start(), SLOW);
afterEach(async () => {
  vi.restoreAllMocks();
  await t.close();
});

const mail = (subject: string, o: Partial<Parameters<FakeMailbox['addEmail']>[1]> = {}, folder = 'INBOX') =>
  fake.addEmail(folder, { from: 'sales@northwind.example', subject, text: `Text of ${subject}`, messageId: `${subject}@x.example`, ...o });
const post = (who: Who, url: string, payload: object) => who.inject({ method: 'POST', url, payload });
const moveTo = (who: Who, refs: MailRef[], to: string) => post(who, '/api/inbox/move', { refs, to });
const del = (who: Who, refs: MailRef[], permanently = false) => post(who, '/api/inbox/delete', { refs, permanently });
const forward = (who: Who, ref: MailRef, to = 'colleague@example.com') => post(who, '/api/inbox/forward', { ref, to });
const rehab = (who: Who, documentId: string) => post(who, '/api/inbox/forward-rehab', { documentId });
const setRehabAddress = (address: string | null) =>
  admin.inject({ method: 'PUT', url: '/api/settings/rehab_forward_address', payload: { value: address } });
const allAudits = () => t.db.select().from(auditEntries).where(eq(auditEntries.organizationId, TEST_ORG_ID));
const mailAudits = async () =>
  (await allAudits()).filter((a) => a.action.startsWith('mail.')).sort((a, b) => a.at.getTime() - b.at.getTime());

describe('move (spec 6.5)', () => {
  it(
    'moves emails to a mail folder, writing one entry for each before the mailbox is touched',
    async () => {
      const one = mail('Statement May');
      const two = mail('Statement June');
      const seenInAudit: number[] = [];
      const real = fake.move.bind(fake);
      vi.spyOn(fake, 'move').mockImplementation(async (ref, to) => {
        seenInAudit.push((await audits(t.db, 'mail.move')).length);
        return real(ref, to);
      });
      const res = await moveTo(filer, [one, two], 'Archive');
      expect(res.json()).toEqual({ done: 2, notDone: 0 });
      // When the first email was moved its entry was written already, and when the second was moved, both were.
      expect(seenInAudit).toEqual([1, 2]);
      expect((await whereIs(fake, 'Statement May'))[0]!.folder).toBe('Archive');
      expect((await whereIs(fake, 'Statement June'))[0]!.folder).toBe('Archive');
      const entries = await audits(t.db, 'mail.move');
      expect(entries).toHaveLength(2);
      const first = entries.find((e) => e.summary.includes('Statement May'))!;
      expect(first).toMatchObject({ userName: 'Test filer 1', entityType: 'mail_item', entityId: 'statement may@x.example' });
      expect(first.summary).toBe('Test filer 1 moved the email from sales@northwind.example "Statement May" from INBOX to Archive');
      expect(first.before).toEqual({ folder: 'INBOX' });
      expect(first.after).toEqual({ folder: 'Archive' });
      expect(await mailAudits()).toHaveLength(2);
    },
    SLOW,
  );

  it(
    'leaves no row of its own for an email Manila knows nothing else about',
    async () => {
      await moveTo(filer, [mail('Statement May')], 'Archive');
      expect(await allItems(t.db)).toEqual([]);
    },
    SLOW,
  );

  it(
    'writes "not done" for an email the mailbox did not move, which stays where it was',
    async () => {
      const one = mail('Statement May');
      const two = mail('Statement June');
      fake.failNextMove = true;
      const res = await moveTo(filer, [one, two], 'Archive');
      expect(res.json()).toEqual({ done: 1, notDone: 1 });
      expect((await whereIs(fake, 'Statement May'))[0]!.folder).toBe('INBOX');
      expect((await whereIs(fake, 'Statement June'))[0]!.folder).toBe('Archive');
      const log = await mailAudits();
      expect(log.map((a) => a.action)).toEqual(['mail.move', 'mail.not_done', 'mail.move']);
      expect(log[1]!.summary).toBe(
        'The email from sales@northwind.example "Statement May" was not moved to Archive: the mailbox did not answer',
      );
      expect(log[1]!.userName).toBe('Test filer 1');
    },
    SLOW,
  );

  it(
    'cancels the move a filing owed, and says so in the same entry',
    async () => {
      const ref = fake.addEmail('INBOX', {
        from: 'billing@cedar-ridge.example',
        subject: 'Invoice 2044',
        attachments: [{ filename: 'Invoice.pdf', mime: 'application/pdf', bytes: await pdf() }],
      });
      fake.failNextMove = true;
      expect((await fileFrom(filer, ref, '2', inv())).json().email).toBe('waiting_to_move');
      expect((await allItems(t.db))[0]).toMatchObject({ moveTo: 'RECEIVED' });

      expect((await moveTo(filer, [ref], 'Archive')).json()).toEqual({ done: 1, notDone: 0 });
      const [item] = await allItems(t.db);
      expect(item).toMatchObject({ moveTo: null, moveWhen: null, moveBy: null, moveByName: null, moveAttempts: 0, moveNextTryAt: null });
      const [entry] = await audits(t.db, 'mail.move');
      expect(entry!.entityId).toBe(item!.id);
      expect(entry!.after).toEqual({ folder: 'Archive', cancelledMove: { to: 'RECEIVED', when: 'now' } });
      expect(entry!.summary).toContain('the move to RECEIVED that Manila owed is cancelled');
      expect((await whereIs(fake, 'Invoice 2044'))[0]!.folder).toBe('Archive');
    },
    SLOW,
  );

  it(
    'counts an email that has moved since as not done, with nothing to write about it',
    async () => {
      const ref = mail('Statement May');
      fake.changeUidValidity('INBOX', '999');
      const res = await moveTo(filer, [ref], 'Archive');
      expect(res.json()).toEqual({ done: 0, notDone: 1 });
      expect(await mailAudits()).toEqual([]);
    },
    SLOW,
  );

  it(
    'refuses a folder that does not exist, and an email already in the folder, before anything is written',
    async () => {
      const ref = mail('Statement May');
      const nope = await moveTo(filer, [ref], 'Nowhere');
      expect(nope.statusCode).toBe(400);
      expect(nope.json().error).toMatchObject({ code: 'VALIDATION', message: MOVE_FOLDER_UNKNOWN_MESSAGE });
      const same = await moveTo(filer, [ref], 'INBOX');
      expect(same.json().error).toMatchObject({ code: 'VALIDATION', message: MOVE_SAME_FOLDER_MESSAGE });
      expect(await mailAudits()).toEqual([]);
    },
    SLOW,
  );

  it(
    'takes 1 to 100 emails, and Admins and Filers only',
    async () => {
      const ref = mail('Statement May');
      expect((await moveTo(filer, [], 'Archive')).statusCode).toBe(400);
      expect(
        (
          await moveTo(
            filer,
            Array.from({ length: 101 }, () => ref),
            'Archive',
          )
        ).statusCode,
      ).toBe(400);
      expect((await moveTo(viewer, [ref], 'Archive')).statusCode).toBe(403);
      expect((await moveTo(admin, [ref], 'Archive')).statusCode).toBe(200);
      expect((await post(filer, '/api/inbox/move', { refs: [ref], to: 'Archive', extra: 1 })).statusCode).toBe(400);
      expect((await mailAudits()).length).toBe(1);
    },
    SLOW,
  );

  it(
    'answers MAILBOX_UNAVAILABLE and writes nothing when the mailbox cannot be reached',
    async () => {
      const ref = mail('Statement May');
      fake.unreachable = true;
      const res = await moveTo(filer, [ref], 'Archive');
      expect(res.statusCode).toBe(503);
      expect(res.json().error).toMatchObject({ code: 'MAILBOX_UNAVAILABLE', message: MAILBOX_UNAVAILABLE_MESSAGE });
      expect(await mailAudits()).toEqual([]);
    },
    SLOW,
  );
});

describe('delete (spec 6.5, owner answer 5)', () => {
  it(
    'moves emails to the deleted items, one entry each before the mailbox is touched',
    async () => {
      const ref = mail('Win a prize');
      let before = -1;
      const real = fake.remove.bind(fake);
      vi.spyOn(fake, 'remove').mockImplementation(async (r, o) => {
        before = (await audits(t.db, 'mail.delete')).length;
        return real(r, o);
      });
      expect((await del(filer, [ref])).json()).toEqual({ done: 1, notDone: 0 });
      expect(before).toBe(1);
      expect((await whereIs(fake, 'Win a prize'))[0]!.folder).toBe('Trash');
      const [entry] = await audits(t.db, 'mail.delete');
      expect(entry!.summary).toBe('Test filer 1 deleted the email from sales@northwind.example "Win a prize" (to the deleted items)');
      expect(entry!.before).toEqual({ folder: 'INBOX' });
    },
    SLOW,
  );

  it(
    'removes an email for good only from the deleted items',
    async () => {
      const outside = mail('In the inbox');
      const refused = await del(filer, [outside], true);
      expect(refused.statusCode).toBe(400);
      expect(refused.json().error).toMatchObject({ code: 'VALIDATION', message: DELETE_FOREVER_REFUSED_MESSAGE });
      expect(await mailAudits()).toEqual([]);
      expect((await whereIs(fake, 'In the inbox'))[0]!.folder).toBe('INBOX');

      const inTrash = mail('In the trash', {}, 'Trash');
      expect((await del(filer, [inTrash], true)).json()).toEqual({ done: 1, notDone: 0 });
      expect(await whereIs(fake, 'In the trash')).toEqual([]);
      const [entry] = await audits(t.db, 'mail.delete');
      expect(entry!.summary).toBe('Test filer 1 deleted the email from sales@northwind.example "In the trash" for good');
    },
    SLOW,
  );

  it(
    'does not "delete" an email that is already in the deleted items',
    async () => {
      const inTrash = mail('In the trash', {}, 'Trash');
      const res = await del(filer, [inTrash], false);
      expect(res.json().error).toMatchObject({ code: 'VALIDATION', message: DELETE_ALREADY_THERE_MESSAGE });
    },
    SLOW,
  );

  it(
    'is always for good, and must say so, when the mailbox has no deleted items folder',
    async () => {
      await t.close();
      await start(new FakeMailbox({ folders: [{ path: 'INBOX', special: 'inbox' }, { path: 'RECEIVED' }] }));
      const ref = mail('Win a prize');
      expect((await del(filer, [ref], false)).json().error).toMatchObject({ code: 'VALIDATION', message: NO_DELETED_ITEMS_MESSAGE });
      expect((await del(filer, [ref], true)).json()).toEqual({ done: 1, notDone: 0 });
      expect(await whereIs(fake, 'Win a prize')).toEqual([]);
    },
    SLOW,
  );

  it(
    'writes "not done" when the mailbox did not delete, and cancels a move the email owed',
    async () => {
      const ref = fake.addEmail('INBOX', {
        from: 'billing@cedar-ridge.example',
        subject: 'Invoice 2044',
        attachments: [{ filename: 'Invoice.pdf', mime: 'application/pdf', bytes: await pdf() }],
      });
      fake.failNextMove = true;
      await fileFrom(filer, ref, '2', inv());
      vi.spyOn(fake, 'remove').mockRejectedValueOnce(new MailUnavailable('refused'));
      expect((await del(filer, [ref])).json()).toEqual({ done: 0, notDone: 1 });
      expect((await whereIs(fake, 'Invoice 2044'))[0]!.folder).toBe('INBOX');
      const log = (await mailAudits()).map((a) => a.action);
      expect(log).toEqual(['mail.delete', 'mail.not_done']);
      expect((await audits(t.db, 'mail.delete'))[0]!.after).toMatchObject({ cancelledMove: { to: 'RECEIVED', when: 'now' } });
      expect((await allItems(t.db))[0]).toMatchObject({ moveTo: null });
      const [nd] = await audits(t.db, 'mail.not_done');
      expect(nd!.summary).toBe(
        'The email from billing@cedar-ridge.example "Invoice 2044" was not deleted: the mailbox did not answer (the move Manila owed was cancelled)',
      );
    },
    SLOW,
  );

  it(
    'takes 1 to 100 emails, and Admins and Filers only',
    async () => {
      const ref = mail('Win a prize');
      expect((await del(filer, [])).statusCode).toBe(400);
      expect(
        (
          await del(
            filer,
            Array.from({ length: 101 }, () => ref),
          )
        ).statusCode,
      ).toBe(400);
      expect((await del(viewer, [ref])).statusCode).toBe(403);
      expect((await post(filer, '/api/inbox/delete', { refs: [ref] })).statusCode).toBe(400);
      expect(await mailAudits()).toEqual([]);
    },
    SLOW,
  );
});

describe('forward (spec 6.5, owner answer 12)', () => {
  it(
    'sends "Fwd:" with the original text and attachments, saved in Sent, after writing the entry',
    async () => {
      const bytes = await pdf();
      const ref = mail('Quote 77', {
        fromName: 'Northwind Sales',
        to: 'accounting@example.com',
        date: '2027-01-14T10:32:00.000Z',
        text: 'Here is the quote.\nThanks.',
        attachments: [{ filename: 'Quote 77.pdf', mime: 'application/pdf', bytes }],
      });
      let before = -1;
      const real = fake.send.bind(fake);
      vi.spyOn(fake, 'send').mockImplementation(async (m) => {
        before = (await audits(t.db, 'mail.forward')).length;
        return real(m);
      });
      const res = await forward(filer, ref);
      expect(res.json()).toEqual({ sent: true });
      expect(before).toBe(1);
      expect(fake.sent).toHaveLength(1);
      const sent = fake.sent[0]!;
      expect(sent).toMatchObject({ to: 'colleague@example.com', subject: 'Fwd: Quote 77', saveToSent: true });
      expect(sent.text).toBe(
        [
          '---------- Forwarded message ----------',
          'From: Northwind Sales <sales@northwind.example>',
          'Date: 2027-01-14T10:32:00.000Z',
          'Subject: Quote 77',
          'To: accounting@example.com',
          '',
          'Here is the quote.\nThanks.',
        ].join('\n'),
      );
      expect(sent.attachments).toHaveLength(1);
      expect(sent.attachments[0]).toMatchObject({ filename: 'Quote 77.pdf', mime: 'application/pdf' });
      expect(Buffer.compare(sent.attachments[0]!.bytes, bytes)).toBe(0);
      expect((await whereIs(fake, 'Fwd: Quote 77'))[0]!.folder).toBe('Sent');
      const [entry] = await audits(t.db, 'mail.forward');
      expect(entry!.summary).toBe('Test filer 1 forwarded the email from sales@northwind.example "Quote 77" to colleague@example.com');
      // Names only: no text, no attachment, nothing from the mailbox login.
      expect(JSON.stringify(entry)).not.toContain('Here is the quote');
      expect(await audits(t.db, 'mail.not_done')).toEqual([]);
      // The original is untouched.
      expect((await whereIs(fake, 'Quote 77'))[0]!.folder).toBe('INBOX');
    },
    SLOW,
  );

  it(
    'writes the pair (asked, not done) and answers MAILBOX_UNAVAILABLE with its own words when the send fails',
    async () => {
      const ref = mail('Quote 77');
      fake.failNextSend = true;
      const res = await forward(filer, ref);
      expect(res.statusCode).toBe(503);
      expect(res.json().error).toMatchObject({ code: 'MAILBOX_UNAVAILABLE', message: FORWARD_FAILED_MESSAGE });
      expect(fake.sent).toEqual([]);
      expect((await mailAudits()).map((a) => a.action)).toEqual(['mail.forward', 'mail.not_done']);
      expect((await audits(t.db, 'mail.not_done'))[0]!.summary).toBe(
        'The forward of the email from sales@northwind.example "Quote 77" to colleague@example.com was not done: the mail server did not confirm it',
      );
      // Trying again works.
      expect((await forward(filer, ref)).json()).toEqual({ sent: true });
    },
    SLOW,
  );

  it(
    'refuses attachments over 25 MB together, before downloading or writing anything',
    async () => {
      const big = Buffer.alloc(13 * 1024 * 1024, 1);
      const ref = mail('Two big files', {
        attachments: [
          { filename: 'a.pdf', mime: 'application/pdf', bytes: big },
          { filename: 'b.pdf', mime: 'application/pdf', bytes: big },
        ],
      });
      const fetched = vi.spyOn(fake, 'attachments');
      const res = await forward(filer, ref);
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toMatchObject({ code: 'VALIDATION', message: FORWARD_TOO_LARGE_MESSAGE });
      expect(fetched).not.toHaveBeenCalled();
      expect(fake.sent).toEqual([]);
      expect(await mailAudits()).toEqual([]);
    },
    SLOW,
  );

  it(
    'refuses a bad address, a stale email, a Viewer and an unreachable mailbox',
    async () => {
      const ref = mail('Quote 77');
      expect((await forward(filer, ref, 'not an address')).statusCode).toBe(400);
      expect((await post(filer, '/api/inbox/forward', { ref, to: 'a@example.com', extra: 1 })).statusCode).toBe(400);
      expect((await forward(viewer, ref)).statusCode).toBe(403);
      const stale = await forward(filer, { ...ref, uid: 99 });
      expect(stale.statusCode).toBe(404);
      expect(stale.json().error.message).toBe(EMAIL_MOVED_MESSAGE);
      fake.unreachable = true;
      expect((await forward(filer, ref)).json().error.message).toBe(MAILBOX_UNAVAILABLE_MESSAGE);
      expect(fake.sent).toEqual([]);
      expect(await mailAudits()).toEqual([]);
    },
    SLOW,
  );
});

describe('forward to rehab (spec 6.4)', () => {
  async function fileInvoice(o: Record<string, unknown> = {}, subject = 'Invoice 2044') {
    const bytes = await pdf();
    const ref = fake.addEmail('INBOX', {
      from: 'billing@cedar-ridge.example',
      subject,
      attachments: [{ filename: `${subject}.pdf`, mime: 'application/pdf', bytes }],
    });
    const res = await fileFrom(filer, ref, '2', inv(o));
    expect(res.statusCode).toBe(200);
    return { bytes, id: res.json().document.id as string, name: `${subject}.pdf` };
  }

  it(
    'sends the invoice file with the capitals subject, never with the PO, to the address the Admin set',
    async () => {
      await setRehabAddress('rehab@example.com');
      const { bytes, id, name } = await fileInvoice({ poNumber: '12345pm' });
      let before = -1;
      const real = fake.send.bind(fake);
      vi.spyOn(fake, 'send').mockImplementation(async (m) => {
        before = (await audits(t.db, 'mail.forward')).length;
        return real(m);
      });
      const res = await rehab(filer, id);
      expect(res.json()).toEqual({ sent: true });
      expect(before).toBe(1);
      const sent = fake.sent.at(-1)!;
      expect(sent).toMatchObject({ to: 'rehab@example.com', subject: 'CEDAR RIDGE SUPPLY INVOICE # 2044', text: 'Invoice attached.' });
      expect(sent.attachments).toHaveLength(1);
      expect(sent.attachments[0]).toMatchObject({ filename: name, mime: 'application/pdf' });
      expect(Buffer.compare(sent.attachments[0]!.bytes, bytes)).toBe(0);
      const [entry] = await audits(t.db, 'mail.forward');
      expect(entry).toMatchObject({ entityType: 'document', entityId: id });
      expect(entry!.vendorId).not.toBeNull();
      expect(entry!.summary).toBe('Test filer 1 forwarded invoice 2044 from Cedar Ridge Supply to rehab@example.com');
    },
    SLOW,
  );

  it(
    'has no PO in the subject without a PO or with an ordinary one',
    async () => {
      await setRehabAddress('rehab@example.com');
      const a = await fileInvoice({ invoiceNumber: 'A-1' }, 'Invoice A-1');
      const b = await fileInvoice({ invoiceNumber: 'B-2', poNumber: 'PO 998' }, 'Invoice B-2');
      await rehab(filer, a.id);
      await rehab(admin, b.id);
      expect(fake.sent.map((m) => m.subject)).toEqual(['CEDAR RIDGE SUPPLY INVOICE # A-1', 'CEDAR RIDGE SUPPLY INVOICE # B-2']);
    },
    SLOW,
  );

  it(
    'is shown as sent only after the mail server accepts it',
    async () => {
      await setRehabAddress('rehab@example.com');
      const { id } = await fileInvoice();
      fake.failNextSend = true;
      const res = await rehab(filer, id);
      expect(res.statusCode).toBe(503);
      expect(res.json().error).toMatchObject({ code: 'MAILBOX_UNAVAILABLE', message: FORWARD_FAILED_MESSAGE });
      expect(fake.sent).toEqual([]);
      expect((await mailAudits()).filter((a) => a.action !== 'mail.moved').map((a) => a.action)).toEqual(['mail.forward', 'mail.not_done']);
      expect((await rehab(filer, id)).json()).toEqual({ sent: true });
    },
    SLOW,
  );

  it(
    'is refused when the address is not set',
    async () => {
      const { id } = await fileInvoice();
      const res = await rehab(filer, id);
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toMatchObject({ code: 'VALIDATION', message: REHAB_ADDRESS_NOT_SET_MESSAGE });
      expect(fake.sent).toEqual([]);
    },
    SLOW,
  );

  it(
    "is refused for a receipt, a credit memo, a document in the Trash and another organization's invoice",
    async () => {
      await setRehabAddress('rehab@example.com');
      const receiptRef = fake.addEmail('INBOX', {
        from: 'pay@cedar-ridge.example',
        subject: 'Receipt',
        attachments: [{ filename: 'Receipt.pdf', mime: 'application/pdf', bytes: await pdf() }],
      });
      const receipt = (await fileFrom(filer, receiptRef, '2', rcpt())).json().document.id as string;
      const creditRef = fake.addEmail('INBOX', {
        from: 'billing@cedar-ridge.example',
        subject: 'Credit CM-1',
        attachments: [{ filename: 'Credit.pdf', mime: 'application/pdf', bytes: await pdf() }],
      });
      const credit = {
        id: (
          await fileFrom(filer, creditRef, '2', {
            ...inv(),
            kind: 'credit_memo',
            invoiceNumber: undefined,
            invoiceDate: undefined,
            creditMemoNumber: 'CM-1',
            creditMemoDate: '2027-01-14',
            totalCents: -500,
          })
        ).json().document.id as string,
      };
      const trashed = await fileInvoice({ invoiceNumber: '3' }, 'Invoice 3');
      expect((await filer.inject({ method: 'DELETE', url: `/api/documents/${trashed.id}` })).statusCode).toBe(204);

      const other = '00000000-0000-4000-8000-0000000000aa';
      await t.db.insert(organizations).values({ id: other, name: 'Other Clinic' });
      const [v] = await t.db.insert(vendors).values({ organizationId: other, name: 'Elsewhere', nameKey: 'elsewhere' }).returning();
      const [foreign] = await t.db
        .insert(documents)
        .values({
          organizationId: other,
          sha256: 'c'.repeat(64),
          mime: 'application/pdf',
          sizeBytes: 10,
          originalName: 'x.pdf',
          type: 'invoice',
          vendorId: v!.id,
          invoiceNumber: '9',
          invoiceNumberKey: '9',
          docDate: '2027-02-01',
          totalCents: 100,
          source: 'upload',
          location: 'open_bills',
          createdBy: filer.ctx.user.id,
        })
        .returning();

      for (const id of [receipt, credit.id, trashed.id, foreign!.id, crypto.randomUUID()]) {
        const res = await rehab(filer, id);
        expect(res.statusCode).toBe(404);
        expect(res.json().error.message).toBe(REHAB_NOT_AN_INVOICE_MESSAGE);
      }
      expect(fake.sent).toEqual([]);
      expect(await audits(t.db, 'mail.forward')).toEqual([]);
    },
    SLOW,
  );

  it(
    'takes only the document: the address cannot be chosen by the request; Viewers get 403',
    async () => {
      await setRehabAddress('rehab@example.com');
      const { id } = await fileInvoice();
      expect((await post(filer, '/api/inbox/forward-rehab', { documentId: id, to: 'me@example.com' })).statusCode).toBe(400);
      expect((await post(filer, '/api/inbox/forward-rehab', { documentId: 'nope' })).statusCode).toBe(400);
      expect((await rehab(viewer, id)).statusCode).toBe(403);
      expect(fake.sent).toEqual([]);
      const [doc] = await allDocuments(t.db);
      expect(doc!.type).toBe('invoice');
    },
    SLOW,
  );
});

describe('only this organization', () => {
  it(
    "cancels an owed move only on this organization's row of the same email",
    async () => {
      const ref = fake.addEmail('INBOX', {
        from: 'billing@cedar-ridge.example',
        subject: 'Invoice 2044',
        messageId: 'same@x.example',
        attachments: [{ filename: 'Invoice.pdf', mime: 'application/pdf', bytes: await pdf() }],
      });
      fake.failNextMove = true;
      await fileFrom(filer, ref, '2', inv());
      const other = '00000000-0000-4000-8000-0000000000bb';
      await t.db.insert(organizations).values({ id: other, name: 'Other Clinic' });
      const { mailItems } = await import('../../db/schema.ts');
      const [mine] = await allItems(t.db);
      const [theirs] = await t.db
        .insert(mailItems)
        .values({
          organizationId: other,
          messageKey: mine!.messageKey,
          sender: mine!.sender,
          folder: 'INBOX',
          uidValidity: '1',
          uid: 1,
          moveTo: 'RECEIVED',
          moveWhen: 'now',
          moveBy: filer.ctx.user.id,
          moveByName: 'Someone',
        })
        .returning();
      await moveTo(filer, [ref], 'Archive');
      const [after] = await t.db
        .select()
        .from(mailItems)
        .where(and(eq(mailItems.organizationId, other), eq(mailItems.id, theirs!.id)));
      expect(after!.moveTo).toBe('RECEIVED');
    },
    SLOW,
  );
});
