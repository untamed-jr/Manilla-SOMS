import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { auditEntries, mailItems, organizations, senderHints } from '../../db/schema.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';
import { FakeMailbox, type SeedEmail } from '../mail/test/fake-mailbox.ts';
import type { MailRef } from '@manila/shared';

const SLOW = 30_000;
type T = Awaited<ReturnType<typeof createTestApp>>;
let t: T;
let fake: FakeMailbox;

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
const VENDOR = 'billing@cedar-ridge.example';
const invoiceMail = (o: Partial<SeedEmail> = {}): SeedEmail => ({
  from: VENDOR,
  subject: 'Invoice 2044',
  text: 'Attached.',
  attachments: [{ filename: 'inv.pdf', mime: 'application/pdf', bytes: PDF }],
  ...o,
});
const askMail = (o: Partial<SeedEmail> = {}): SeedEmail => ({ from: VENDOR, subject: 'Hello', text: 'Hi.', ...o });

beforeEach(async () => {
  fake = new FakeMailbox({ folders: [{ path: 'INBOX', special: 'inbox' }, { path: 'RECEIVED' }, { path: 'Trash', special: 'trash' }] });
  t = await createTestApp({ mail: { connector: fake, address: 'accounting@example.com' } });
}, SLOW);
afterEach(async () => {
  await t.close();
});

const q = (o: Record<string, string | number>) => '?' + new URLSearchParams(Object.entries(o).map(([k, v]) => [k, String(v)])).toString();
async function tray(folder = 'INBOX') {
  const f = await t.as('filer');
  return (await f.inject({ method: 'GET', url: `/api/inbox/emails${q({ folder })}` })).json().emails as {
    subject: string;
    label: string;
    labelBy: string;
  }[];
}
async function relabel(ref: MailRef, label: string, role: 'admin' | 'filer' | 'viewer' = 'filer') {
  const u = await t.as(role);
  return u.inject({ method: 'POST', url: '/api/inbox/label', payload: { ref, label } });
}
const byOrder = (emails: { subject: string; label: string; labelBy: string }[], subject: string) =>
  emails.find((e) => e.subject === subject)!;

describe('labels shown in the tray', () => {
  it('come from the rules, on listing and on opening alike', async () => {
    const inv = fake.addEmail('INBOX', invoiceMail());
    fake.addEmail('INBOX', askMail({ subject: 'Payment receipt', text: 'Thank you for your payment.' }));
    fake.addEmail('INBOX', askMail({ subject: 'Big sale', bulk: true }));
    fake.addEmail('INBOX', askMail({ subject: 'Your statement' }));
    fake.addEmail('INBOX', askMail({ subject: 'Invoice 7' }));
    const emails = await tray();
    expect(emails.map((e) => [e.subject, e.label, e.labelBy])).toEqual([
      ['Invoice 7', 'ask', 'manila'],
      ['Your statement', 'other', 'manila'],
      ['Big sale', 'junk', 'manila'],
      ['Payment receipt', 'receipt', 'manila'],
      ['Invoice 2044', 'invoice', 'manila'],
    ]);
    const f = await t.as('filer');
    const opened = (await f.inject({ method: 'GET', url: `/api/inbox/email${q(inv)}` })).json();
    expect(opened).toMatchObject({ label: 'invoice', labelBy: 'manila' });
  });

  it('classify from the preview only, the same as listing, when the email is long', async () => {
    fake.addEmail('INBOX', askMail({ subject: 'Hello', text: 'x'.repeat(2500) + ' receipt' }));
    expect((await tray())[0]!.label).toBe('ask');
  });
});

describe('changing a label', () => {
  it('stores it, answers with the email, writes one audit entry, and changes nothing in the mailbox', async () => {
    const ref = fake.addEmail('INBOX', askMail({ subject: 'Invoice 2044' }));
    const before = JSON.stringify(await fake.folders());
    const res = await relabel(ref, 'invoice');
    expect(res.statusCode).toBe(200);
    expect(res.json().email).toMatchObject({ label: 'invoice', labelBy: 'person', subject: 'Invoice 2044' });
    expect(JSON.stringify(await fake.folders())).toBe(before);
    expect((await fake.open(ref))!.seen).toBe(false);
    expect(fake.sent).toEqual([]);
    const audits = await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'mail.label'));
    expect(audits).toHaveLength(1);
    expect(audits[0]!.entityType).toBe('mail_item');
    expect(audits[0]!.summary).toBe(
      `${audits[0]!.userName} labelled the email from ${VENDOR} "Invoice 2044" as Invoice (Manila said Ask the Accountant)`,
    );
    expect(JSON.stringify(audits[0])).not.toContain('Hi.');
    expect((await tray())[0]).toMatchObject({ label: 'invoice', labelBy: 'person' });
  });

  it('cuts a long subject in the audit entry to 80 characters and never writes email text', async () => {
    const ref = fake.addEmail('INBOX', askMail({ subject: 'S'.repeat(300), text: 'secret words' }));
    await relabel(ref, 'other');
    const [a] = await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'mail.label'));
    expect(a!.summary).toContain(`"${'S'.repeat(80)}"`);
    expect(a!.summary).not.toContain('S'.repeat(81));
    expect(JSON.stringify(a)).not.toContain('secret words');
  });

  it('takes the key, the sender and what Manila said from the mailbox, never from the request', async () => {
    const ref = fake.addEmail('INBOX', invoiceMail());
    const u = await t.as('filer');
    const res = await u.inject({
      method: 'POST',
      url: '/api/inbox/label',
      payload: { ref, label: 'other', key: 'forged', sender: 'evil@x.example', manilaLabel: 'junk' },
    });
    expect(res.statusCode).toBe(400);
    expect(await t.db.select().from(mailItems)).toEqual([]);
    await relabel(ref, 'other');
    const [item] = await t.db.select().from(mailItems);
    const [hint] = await t.db.select().from(senderHints);
    expect(item).toMatchObject({ messageKey: (await fake.open(ref))!.key, sender: VENDOR, label: 'other', organizationId: TEST_ORG_ID });
    expect(hint).toMatchObject({ sender: VENDOR, manilaLabel: 'invoice', personLabel: 'other', organizationId: TEST_ORG_ID });
  });

  it('keeps an owed move and where the email was filed from when the label changes again', async () => {
    const ref = fake.addEmail('INBOX', askMail());
    const key = (await fake.open(ref))!.key;
    const [user] = [(await t.as('filer')).ctx.user];
    await t.db.insert(mailItems).values({
      organizationId: TEST_ORG_ID,
      messageKey: key,
      sender: VENDOR,
      folder: 'INBOX',
      uidValidity: ref.uidValidity,
      uid: ref.uid,
      moveTo: 'RECEIVED',
      moveWhen: 'now',
      moveBy: user.id,
      moveByName: user.name,
    });
    expect((await relabel(ref, 'invoice')).statusCode).toBe(200);
    const [item] = await t.db.select().from(mailItems);
    expect(item).toMatchObject({ label: 'invoice', moveTo: 'RECEIVED', moveWhen: 'now', folder: 'INBOX', uid: ref.uid });
  });

  it('a second change updates the same rows and writes a second entry', async () => {
    const ref = fake.addEmail('INBOX', askMail());
    await relabel(ref, 'invoice');
    await relabel(ref, 'other');
    expect(await t.db.select().from(mailItems)).toHaveLength(1);
    expect(await t.db.select().from(senderHints)).toMatchObject([{ manilaLabel: 'ask', personLabel: 'other' }]);
    expect(await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'mail.label'))).toHaveLength(2);
  });

  it('refuses a Viewer, an unknown label and a bad reference, and writes nothing', async () => {
    const ref = fake.addEmail('INBOX', askMail());
    expect((await relabel(ref, 'invoice', 'viewer')).statusCode).toBe(403);
    expect((await relabel(ref, 'bogus')).statusCode).toBe(400);
    const u = await t.as('filer');
    expect(
      (await u.inject({ method: 'POST', url: '/api/inbox/label', payload: { ref: { ...ref, uid: 0 }, label: 'invoice' } })).statusCode,
    ).toBe(400);
    expect((await t.app.inject({ method: 'POST', url: '/api/inbox/label', payload: { ref, label: 'invoice' } })).statusCode).toBe(401);
    expect(await t.db.select().from(mailItems)).toEqual([]);
    expect(await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'mail.label'))).toEqual([]);
  });

  it('an email that has moved answers 404 with the moved message and writes nothing', async () => {
    const ref = fake.addEmail('INBOX', askMail());
    expect((await relabel({ ...ref, uid: ref.uid + 50 }, 'invoice')).json().error).toMatchObject({
      code: 'NOT_FOUND',
      message: 'That email has moved. Refresh the tray.',
    });
    expect(await t.db.select().from(senderHints)).toEqual([]);
  });

  it('answers MAILBOX_UNAVAILABLE when the mailbox is down', async () => {
    const ref = fake.addEmail('INBOX', askMail());
    fake.unreachable = true;
    expect((await relabel(ref, 'invoice')).statusCode).toBe(503);
  });
});

describe('corrections are remembered per sender', () => {
  it("a change to Invoice on an Ask email makes the sender's next Ask email Invoice, while that sender's receipt stays Receipt", async () => {
    const first = fake.addEmail('INBOX', askMail({ subject: 'Invoice 1' }));
    await relabel(first, 'invoice');
    fake.addEmail('INBOX', askMail({ subject: 'Invoice 2' }));
    fake.addEmail('INBOX', askMail({ subject: 'Payment receipt', text: 'Thank you for your payment.' }));
    const emails = await tray();
    expect(byOrder(emails, 'Invoice 2')).toMatchObject({ label: 'invoice', labelBy: 'person' });
    expect(byOrder(emails, 'Payment receipt')).toMatchObject({ label: 'receipt', labelBy: 'manila' });
  });

  it('does not touch another sender', async () => {
    await relabel(fake.addEmail('INBOX', askMail({ subject: 'Invoice 1' })), 'invoice');
    fake.addEmail('INBOX', askMail({ from: 'ar@harbor.example', subject: 'Invoice 9' }));
    expect(byOrder(await tray(), 'Invoice 9')).toMatchObject({ label: 'ask', labelBy: 'manila' });
  });

  it('does not touch another organization', async () => {
    const [orgB] = await t.db.insert(organizations).values({ name: 'Other Clinic' }).returning();
    const user = (await t.as('filer')).ctx.user;
    await t.db
      .insert(senderHints)
      .values({ organizationId: orgB!.id, sender: VENDOR, manilaLabel: 'ask', personLabel: 'invoice', updatedBy: user.id });
    fake.addEmail('INBOX', askMail({ subject: 'Invoice 3' }));
    expect(byOrder(await tray(), 'Invoice 3')).toMatchObject({ label: 'ask', labelBy: 'manila' });
    expect(
      await t.db
        .select()
        .from(senderHints)
        .where(and(eq(senderHints.organizationId, TEST_ORG_ID), eq(senderHints.sender, VENDOR))),
    ).toEqual([]);
  });

  it('matches the sender whatever the letter case', async () => {
    await relabel(fake.addEmail('INBOX', askMail({ from: 'Billing@Cedar-Ridge.example', subject: 'Invoice 1' })), 'invoice');
    fake.addEmail('INBOX', askMail({ subject: 'Invoice 2' }));
    expect(byOrder(await tray(), 'Invoice 2').label).toBe('invoice');
  });

  it("a person's label on one email beats the sender's hint", async () => {
    await relabel(fake.addEmail('INBOX', askMail({ subject: 'Invoice 1' })), 'invoice');
    const two = fake.addEmail('INBOX', askMail({ subject: 'Invoice 2' }));
    await relabel(two, 'junk');
    expect(byOrder(await tray(), 'Invoice 2')).toMatchObject({ label: 'junk', labelBy: 'person' });
  });

  it('applies when the email is opened, the same as in the list', async () => {
    await relabel(fake.addEmail('INBOX', askMail({ subject: 'Invoice 1' })), 'invoice');
    const two = fake.addEmail('INBOX', askMail({ subject: 'Invoice 2' }));
    const f = await t.as('filer');
    expect((await f.inject({ method: 'GET', url: `/api/inbox/email${q(two)}` })).json()).toMatchObject({
      label: 'invoice',
      labelBy: 'person',
    });
  });
});
