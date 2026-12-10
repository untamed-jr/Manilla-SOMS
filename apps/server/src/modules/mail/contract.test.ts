// One suite for every MailConnector: the in-memory FakeMailbox always, and ImapConnector against a real test mail server
// (GreenMail) when MANILA_TEST_MAIL_URL is set, e.g. imaps://boxuser:boxpass@localhost:3993?smtp=3465 (see README, "Checking the mail connector").
import { ImapFlow } from 'imapflow';
import nodemailer from 'nodemailer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_UPLOAD_BYTES } from '@manila/shared';
import { ImapConnector } from './imap.ts';
import { MailUnavailable, type MailConnector } from './connector.ts';
import { messageKey } from './message-key.ts';
import { FakeMailbox, type SeedEmail } from './test/fake-mailbox.ts';

type Backend = { connector: MailConnector; seed(folder: string, e: SeedEmail): Promise<void>; end(): Promise<void> };

const FOLDERS = [
  { path: 'INBOX', special: 'inbox' as const },
  { path: 'Sent', special: 'sent' as const },
  { path: 'Trash', special: 'trash' as const },
  { path: 'RECEIVED' },
];
const MAIL_URL = process.env.MANILA_TEST_MAIL_URL;
const ME = 'boxuser@example.com';

function makeFake(): Backend {
  const fake = new FakeMailbox({ folders: FOLDERS });
  return { connector: fake, seed: async (folder, e) => void fake.addEmail(folder, e), end: async () => {} };
}

function imapSettings() {
  const u = new URL(MAIL_URL!);
  return {
    user: decodeURIComponent(u.username),
    pass: decodeURIComponent(u.password),
    config: {
      address: ME,
      user: decodeURIComponent(u.username),
      password: decodeURIComponent(u.password),
      imap: { host: u.hostname, port: Number(u.port) },
      smtp: { host: u.hostname, port: Number(u.searchParams.get('smtp')) },
    },
  };
}

async function raw(e: SeedEmail): Promise<Buffer> {
  const r = await nodemailer.createTransport({ streamTransport: true, buffer: true, logger: false }).sendMail({
    from: e.fromName ? { name: e.fromName, address: e.from } : e.from,
    to: e.to ?? ME,
    subject: e.subject,
    text: e.text,
    html: e.html,
    date: e.date ? new Date(e.date) : undefined,
    messageId: e.messageId,
    headers: e.bulk ? { 'List-Unsubscribe': '<mailto:unsubscribe@example.com>' } : undefined,
    attachments: [
      ...(e.attachments ?? []).map((a) => ({ filename: a.filename, contentType: a.mime, content: a.bytes })),
      ...(e.inlineImages ?? []).map((i) => ({ filename: `${i.cid}.png`, contentType: i.mime, content: i.bytes, cid: i.cid })),
    ],
  });
  // nodemailer always adds a Message-ID; an email without one is made by taking that header out again.
  return e.noMessageId ? Buffer.from(r.message.toString().replace(/^Message-ID:.*\r?\n(?:[ \t].*\r?\n)*/im, '')) : (r.message as Buffer);
}

async function makeImap(): Promise<Backend> {
  const s = imapSettings();
  const admin = new ImapFlow({
    host: s.config.imap.host,
    port: s.config.imap.port,
    secure: true,
    auth: { user: s.user, pass: s.pass },
    tls: { rejectUnauthorized: false },
    logger: false,
  });
  admin.on('error', () => {});
  for (let attempt = 0; ; attempt++) {
    try {
      await admin.connect(); // the service container has no health check, so the first connection is retried
      break;
    } catch (e) {
      if (attempt >= 30) throw e;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  const have = new Set((await admin.list()).map((f) => f.path));
  for (const f of ['Sent', 'Trash', 'RECEIVED']) if (!have.has(f)) await admin.mailboxCreate(f); // (deleting a folder drops GreenMail's connection)
  for (const f of ['INBOX', 'Sent', 'Trash', 'RECEIVED']) {
    const lock = await admin.getMailboxLock(f);
    try {
      if (admin.mailbox && admin.mailbox.exists) await admin.messageDelete('1:*');
    } finally {
      lock.release();
    }
  }
  return {
    connector: new ImapConnector(s.config, { insecureTls: true }),
    seed: async (folder, e) => void (await admin.append(folder, await raw(e), e.seen ? ['\\Seen'] : [])),
    end: async () => void (await admin.logout().catch(() => {})),
  };
}

const backends: [string, () => Promise<Backend>][] = [['FakeMailbox', async () => makeFake()]];
if (MAIL_URL) backends.push(['ImapConnector on a real test mail server', makeImap]);

describe.each(backends)('mail connector contract: %s', (_name, make) => {
  const open: Backend[] = [];
  async function box(): Promise<Backend> {
    const b = await make();
    open.push(b);
    return b;
  }
  afterEach(async () => {
    for (const b of open.splice(0)) {
      await b.connector.close();
      await b.end();
    }
  });

  const first = async (b: Backend, folder = 'INBOX') => (await b.connector.list(folder, { offset: 0, limit: 10 })).messages[0]!;

  it('lists the folders with their special uses and counts', async () => {
    const b = await box();
    await b.seed('INBOX', { from: 'sales@cedar.example', subject: 'One' });
    await b.seed('INBOX', { from: 'sales@cedar.example', subject: 'Two', seen: true });
    const folders = await b.connector.folders();
    const by = (p: string) => folders.find((f) => f.path === p);
    expect(by('INBOX')).toMatchObject({ special: 'inbox', total: 2, unseen: 1 });
    expect(by('Sent')?.special).toBe('sent');
    expect(by('Trash')?.special).toBe('trash');
    expect(by('RECEIVED')).toMatchObject({ special: null, total: 0 });
  });

  it('lists newest first in pages, with bulk and preview filled', async () => {
    const b = await box();
    await b.seed('INBOX', { from: 'a@cedar.example', subject: 'First', text: 'hello one' });
    await b.seed('INBOX', { from: 'news@harbor.example', fromName: 'Harbor News', subject: 'Second', text: 'weekly news', bulk: true });
    await b.seed('INBOX', { from: 'c@cedar.example', subject: 'Third', html: '<p>third <b>mail</b></p>' });
    const page1 = await b.connector.list('INBOX', { offset: 0, limit: 2 });
    expect(page1.total).toBe(3);
    expect(page1.messages.map((m) => m.subject)).toEqual(['Third', 'Second']);
    expect((await b.connector.list('INBOX', { offset: 2, limit: 2 })).messages.map((m) => m.subject)).toEqual(['First']);
    const [third, second] = page1.messages;
    expect(third!.preview).toContain('third mail');
    expect(second).toMatchObject({ bulk: true, from: { name: 'Harbor News', address: 'news@harbor.example' }, seen: false });
    expect(second!.preview).toContain('weekly news');
    expect(third!.bulk).toBe(false);
    expect(await b.connector.list('NoSuchFolder', { offset: 0, limit: 5 })).toEqual({ total: 0, messages: [] });
  });

  it('searches by sender or subject', async () => {
    const b = await box();
    await b.seed('INBOX', { from: 'ar@northwind.example', subject: 'Invoice 4411' });
    await b.seed('INBOX', { from: 'x@cedar.example', subject: 'Statement for northwind' });
    await b.seed('INBOX', { from: 'y@cedar.example', subject: 'Unrelated' });
    // The test mail server matches a sender only by the whole address, a real server also by part of it.
    const bySender = await b.connector.list('INBOX', { offset: 0, limit: 10, search: 'ar@northwind.example' });
    expect(bySender.messages.map((m) => m.subject)).toEqual(['Invoice 4411']);
    const bySubject = await b.connector.list('INBOX', { offset: 0, limit: 10, search: 'Statement' });
    expect(bySubject.messages.map((m) => m.subject)).toEqual(['Statement for northwind']);
    expect((await b.connector.list('INBOX', { offset: 0, limit: 10, search: 'nothing-like-this' })).total).toBe(0);
  });

  it('opens a plain email, and an HTML-only email as text with no tag and no remote address', async () => {
    const b = await box();
    await b.seed('INBOX', { from: 'a@cedar.example', subject: 'Plain', text: 'Please pay by Friday.' });
    await b.seed('INBOX', {
      from: 'b@cedar.example',
      subject: 'Pretty',
      html: '<html><head><style>p{color:red}</style><script>alert(1)</script></head><body><p>Invoice <b>4411</b> is due</p><img src="http://tracker.example/pixel.gif"><a href="http://tracker.example/x">pay here</a></body></html>',
    });
    const [pretty, plain] = (await b.connector.list('INBOX', { offset: 0, limit: 5 })).messages;
    expect((await b.connector.open(plain!.ref))!.text).toContain('Please pay by Friday.');
    const text = (await b.connector.open(pretty!.ref))!.text;
    expect(text).toContain('Invoice 4411 is due');
    expect(text).toContain('pay here');
    expect(text).not.toMatch(/[<>]|tracker|alert|color:red/);
  });

  it('leaves the read marker alone when opening or reading an attachment', async () => {
    const b = await box();
    await b.seed('INBOX', {
      from: 'a@cedar.example',
      subject: 'With file',
      text: 'see attached',
      attachments: [{ filename: 'inv.pdf', mime: 'application/pdf', bytes: Buffer.from('%PDF-1.4 fake') }],
    });
    const m = await first(b);
    expect(m.seen).toBe(false);
    await b.connector.open(m.ref);
    await b.connector.attachment(m.ref, m.attachments[0]!.part);
    await b.connector.list('INBOX', { offset: 0, limit: 5 });
    await b.connector.find('INBOX', m.key);
    expect((await first(b)).seen).toBe(false);
  });

  it('marks an email read only when asked, and not a stale reference', async () => {
    const b = await box();
    await b.seed('INBOX', { from: 'a@cedar.example', subject: 'Read me', text: 'x' });
    const m = await first(b);
    expect(await b.connector.markSeen({ ...m.ref, uidValidity: '1' })).toBe(false);
    expect((await first(b)).seen).toBe(false);
    expect(await b.connector.markSeen(m.ref)).toBe(true);
    expect((await first(b)).seen).toBe(true);
  });

  it('opens an HTML email with its HTML as sent and its own pictures readable, and lists only real attachments', async () => {
    const b = await box();
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    await b.seed('INBOX', {
      from: 'a@cedar.example',
      subject: 'Rich',
      text: 'Plain words',
      html: '<p>Rich <b>words</b></p><img src="cid:logo@cedar.example">',
      inlineImages: [{ cid: 'logo@cedar.example', mime: 'image/png', bytes: png }],
      attachments: [{ filename: 'inv.pdf', mime: 'application/pdf', bytes: Buffer.from('%PDF-1.4 x') }],
    });
    const m = await b.connector.open((await first(b)).ref);
    expect(m!.html).toContain('<b>words</b>');
    expect(m!.inline).toHaveLength(1);
    expect(m!.inline[0]).toMatchObject({ cid: 'logo@cedar.example', mime: 'image/png' });
    expect(m!.attachments.map((a) => a.filename)).toEqual(['inv.pdf']);
    const got = await b.connector.attachment(m!.ref, m!.inline[0]!.part);
    expect(Buffer.compare((got as { bytes: Buffer }).bytes, png)).toBe(0);
    expect((await b.connector.open(m!.ref))!.seen).toBe(false);
  });

  it('reads several parts of one email in one call, leaves out a part that is not there, and refuses one over the limit', async () => {
    const b = await box();
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 8, 7]);
    const big = Buffer.from(Array.from({ length: 4000 }, (_, i) => (i * 31) % 256));
    await b.seed('INBOX', {
      from: 'a@cedar.example',
      subject: 'Many',
      text: 'x',
      html: '<img src="cid:a@cedar.example"><img src="cid:b@cedar.example">',
      inlineImages: [
        { cid: 'a@cedar.example', mime: 'image/png', bytes: png },
        { cid: 'b@cedar.example', mime: 'image/png', bytes: big },
      ],
    });
    const m = (await b.connector.open((await first(b)).ref))!;
    const [pa, pb] = m.inline.map((i) => i.part);
    const got = await b.connector.attachments(m.ref, [pa!, pb!, '99'], 1000);
    expect(Buffer.compare((got.get(pa!) as { bytes: Buffer }).bytes, png)).toBe(0);
    expect(got.get(pb!)).toBe('too_large');
    expect(got.has('99')).toBe(false);
    const all = await b.connector.attachments(m.ref, [pb!], 100_000);
    expect(Buffer.compare((all.get(pb!) as { bytes: Buffer }).bytes, big)).toBe(0);
    expect((await b.connector.attachments({ ...m.ref, uidValidity: '1' }, [pa!], 1000)).size).toBe(0);
    expect((await b.connector.open(m.ref))!.seen).toBe(false);
  });

  it('does not list a small logo sent inside the email, but lists a big photo sent inside it, and it can be read byte for byte', async () => {
    const b = await box();
    const logo = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    const photo = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
      Buffer.from(Array.from({ length: 80_000 }, (_, i) => (i * 17) % 256)),
    ]);
    await b.seed('INBOX', {
      from: 'a@cedar.example',
      subject: 'Receipt photo',
      text: 'see photo',
      html: '<p>Receipt</p><img src="cid:logo@cedar.example"><img src="cid:photo@cedar.example">',
      inlineImages: [
        { cid: 'logo@cedar.example', mime: 'image/png', bytes: logo },
        { cid: 'photo@cedar.example', mime: 'image/jpeg', bytes: photo },
      ],
    });
    const m = await b.connector.open((await first(b)).ref);
    expect(m!.attachments).toHaveLength(1);
    expect(m!.attachments[0]!.mime).toBe('image/jpeg');
    expect(m!.attachments[0]!.size).toBeGreaterThan(50 * 1024);
    expect(m!.inline).toHaveLength(2); // both can still be shown in the HTML
    const got = await b.connector.attachment(m!.ref, m!.attachments[0]!.part);
    expect(Buffer.compare((got as { bytes: Buffer }).bytes, photo)).toBe(0);
    expect((await first(b)).attachments).toHaveLength(1); // the tray list agrees
  });

  it('gives no html for a plain-text email', async () => {
    const b = await box();
    await b.seed('INBOX', { from: 'a@cedar.example', subject: 'Plain', text: 'Just words' });
    expect(await b.connector.open((await first(b)).ref)).toMatchObject({ text: 'Just words', html: null, inline: [] });
  });

  it('cuts a 10 MB body', async () => {
    const b = await box();
    await b.seed('INBOX', {
      from: 'a@cedar.example',
      subject: 'Huge',
      text: 'lorem ipsum dolor sit amet consectetur\n'.repeat(Math.ceil((10 * 1024 * 1024) / 39)),
    });
    const m = await b.connector.open((await first(b)).ref);
    expect(m!.textCut).toBe(true);
    expect(m!.text.length).toBeLessThanOrEqual(256 * 1024);
    expect(m!.text.length).toBeGreaterThan(200 * 1024);
  });

  it('returns an attachment byte for byte', async () => {
    const b = await box();
    const bytes = Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 7) % 256));
    await b.seed('INBOX', {
      from: 'a@cedar.example',
      subject: 'Binary',
      text: 'x',
      attachments: [{ filename: 'scan.png', mime: 'image/png', bytes }],
    });
    const m = await first(b);
    expect(m.attachments).toHaveLength(1);
    expect(m.attachments[0]).toMatchObject({ filename: 'scan.png', mime: 'image/png' });
    expect(Math.abs(m.attachments[0]!.size - bytes.length)).toBeLessThan(200);
    const got = await b.connector.attachment(m.ref, m.attachments[0]!.part);
    expect(got).toMatchObject({ filename: 'scan.png', mime: 'image/png' });
    expect(Buffer.compare((got as { bytes: Buffer }).bytes, bytes)).toBe(0);
    expect(await b.connector.attachment(m.ref, '99')).toBeNull();
  });

  it('refuses an attachment over the upload limit', async () => {
    const b = await box();
    await b.seed('INBOX', {
      from: 'a@cedar.example',
      subject: 'Big',
      text: 'x',
      attachments: [{ filename: 'big.pdf', mime: 'application/pdf', bytes: Buffer.alloc(MAX_UPLOAD_BYTES + 1024 * 1024, 7) }],
    });
    const m = await first(b);
    expect(await b.connector.attachment(m.ref, m.attachments[0]!.part)).toBe('too_large');
  }, 120_000);

  it('answers null or false for a stale reference and never acts on another email', async () => {
    const b = await box();
    await b.seed('INBOX', { from: 'a@cedar.example', subject: 'Stay', text: 'x' });
    const stale = { ...(await first(b)).ref, uidValidity: '1' };
    expect(await b.connector.open(stale)).toBeNull();
    expect(await b.connector.attachment(stale, '2')).toBeNull();
    expect(await b.connector.move(stale, 'RECEIVED')).toBe(false);
    expect(await b.connector.remove(stale, { permanently: true })).toBe(false);
    expect(await b.connector.remove({ ...stale, uid: 9999 }, { permanently: false })).toBe(false);
    expect((await b.connector.list('INBOX', { offset: 0, limit: 5 })).total).toBe(1);
  });

  it('finds an email by its key in one folder and not in another', async () => {
    const b = await box();
    await b.seed('INBOX', { from: 'a@cedar.example', subject: 'Find me', text: 'x', messageId: '<Find-Me-1@cedar.example>' });
    await b.seed('INBOX', { from: 'a@cedar.example', subject: 'Other', text: 'y', messageId: '<other-2@cedar.example>' });
    const key = messageKey({ messageId: '<Find-Me-1@cedar.example>', from: '', date: '', subject: '', size: 0 });
    const ref = await b.connector.find('INBOX', key);
    expect((await b.connector.open(ref!))!.subject).toBe('Find me');
    expect(await b.connector.find('RECEIVED', key)).toBeNull();
    expect(await b.connector.find('NoSuchFolder', key)).toBeNull();
    const m = await first(b);
    expect(await b.connector.find('INBOX', m.key)).toEqual(m.ref);
  });

  it('keeps finding an email that has no Message-ID, in the folder it was moved to', async () => {
    const b = await box();
    await b.seed('INBOX', { from: 'a@cedar.example', subject: 'No id', text: 'x', noMessageId: true, date: '2026-12-01T10:00:00Z' });
    const m = await first(b);
    expect(m.key).toMatch(/^h:[0-9a-f]{64}$/);
    expect(await b.connector.find('INBOX', m.key)).toEqual(m.ref);
    expect(await b.connector.find('RECEIVED', m.key)).toBeNull();
    expect(await b.connector.move(m.ref, 'RECEIVED')).toBe(true);
    expect(await b.connector.find('INBOX', m.key)).toBeNull();
    const moved = await b.connector.find('RECEIVED', m.key);
    expect(moved?.folder).toBe('RECEIVED');
    expect((await b.connector.open(moved!))!.subject).toBe('No id');
  });

  it('moves an email, and deletes to the deleted-items folder or permanently', async () => {
    const b = await box();
    for (const s of ['One', 'Two', 'Three']) await b.seed('INBOX', { from: 'a@cedar.example', subject: s, text: 'x' });
    const subjects = async (f: string) => (await b.connector.list(f, { offset: 0, limit: 10 })).messages.map((m) => m.subject).sort();
    const [three, two, one] = (await b.connector.list('INBOX', { offset: 0, limit: 10 })).messages;
    expect(await b.connector.move(one!.ref, 'RECEIVED')).toBe(true);
    expect(await subjects('RECEIVED')).toEqual(['One']);
    expect(await b.connector.remove(two!.ref, { permanently: false })).toBe(true);
    expect(await subjects('Trash')).toEqual(['Two']);
    expect(await b.connector.remove(three!.ref, { permanently: true })).toBe(true);
    expect(await subjects('INBOX')).toEqual([]);
    expect(await subjects('Trash')).toEqual(['Two']);
    await expect(b.connector.move((await first(b, 'RECEIVED')).ref, 'NoSuchFolder')).rejects.toBeInstanceOf(MailUnavailable);
    expect(await subjects('RECEIVED')).toEqual(['One']);
  });

  it('sends with attachments and saves a copy in Sent', async () => {
    const b = await box();
    const bytes = Buffer.from('%PDF-1.4 invented invoice');
    await b.connector.send({
      to: ME,
      subject: 'Fwd: Invoice 9',
      text: 'Forwarded text',
      attachments: [{ filename: 'inv9.pdf', mime: 'application/pdf', bytes }],
      saveToSent: true,
    });
    const sent = await first(b, 'Sent');
    expect(sent.subject).toBe('Fwd: Invoice 9');
    expect(sent.attachments[0]!.filename).toBe('inv9.pdf');
    // GreenMail delivers to its own login, so the forward also arrives in the Inbox; the fake keeps what it sent.
    if (b.connector instanceof FakeMailbox) expect(b.connector.sent[0]!.to).toBe(ME);
    else {
      let arrived = await b.connector.list('INBOX', { offset: 0, limit: 5 });
      for (let i = 0; i < 20 && !arrived.total; i++) {
        await new Promise((r) => setTimeout(r, 250));
        arrived = await b.connector.list('INBOX', { offset: 0, limit: 5 });
      }
      const got = await b.connector.attachment(arrived.messages[0]!.ref, arrived.messages[0]!.attachments[0]!.part);
      expect(Buffer.compare((got as { bytes: Buffer }).bytes, bytes)).toBe(0);
    }
  });

  it('a failed move does not stop an ordinary delete (fake only)', async () => {
    const b = await box();
    if (!(b.connector instanceof FakeMailbox)) return;
    await b.seed('INBOX', { from: 'a@cedar.example', subject: 'Bin me', text: 'x' });
    b.connector.failNextMove = true;
    expect(await b.connector.remove((await first(b)).ref, { permanently: false })).toBe(true);
    await expect(b.connector.move((await first(b, 'Trash')).ref, 'RECEIVED')).rejects.toMatchObject({ kind: 'refused' });
  });

  it('can say it was unreachable', async () => {
    const b = await box();
    if (!(b.connector instanceof FakeMailbox)) return;
    b.connector.unreachable = true;
    await expect(b.connector.folders()).rejects.toMatchObject({ kind: 'connect' });
  });
});

describe.runIf(MAIL_URL)('ImapConnector sign-in and certificates', () => {
  it('reports a wrong password as sign_in without leaking the login anywhere', async () => {
    const s = imapSettings();
    const seen: string[] = [];
    const spies = [
      ...(['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
        vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void seen.push(a.map(String).join(' '))),
      ),
      vi.spyOn(process.stdout, 'write').mockImplementation((c: unknown) => (seen.push(String(c)), true)),
      vi.spyOn(process.stderr, 'write').mockImplementation((c: unknown) => (seen.push(String(c)), true)),
    ];
    let error: unknown;
    try {
      await new ImapConnector({ ...s.config, password: 'wrong-password-for-tests' }, { insecureTls: true }).folders();
    } catch (e) {
      error = e;
    } finally {
      spies.forEach((x) => x.mockRestore());
    }
    expect(error).toBeInstanceOf(MailUnavailable);
    expect((error as MailUnavailable).kind).toBe('sign_in');
    const everything = [String((error as Error).stack), (error as Error).message, ...seen].join('\n');
    expect(everything).not.toContain(s.user);
    expect(everything).not.toContain('wrong-password-for-tests');
    expect((error as Error).cause).toBeUndefined();
  });

  it('refuses a server whose certificate is not trusted, whatever NODE_TLS_REJECT_UNAUTHORIZED says', async () => {
    const was = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
    try {
      await expect(new ImapConnector(imapSettings().config).folders()).rejects.toMatchObject({ kind: 'certificate' });
      await expect(
        new ImapConnector(imapSettings().config).send({ to: ME, subject: 's', text: 't', attachments: [], saveToSent: false }),
      ).rejects.toMatchObject({ kind: 'certificate' });
    } finally {
      if (was === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
      else process.env.NODE_TLS_REJECT_UNAUTHORIZED = was;
    }
  });

  it('reports a server that is not there as connect', async () => {
    const s = imapSettings();
    await expect(
      new ImapConnector({ ...s.config, imap: { host: 'localhost', port: 1 } }, { insecureTls: true }).folders(),
    ).rejects.toMatchObject({ kind: 'connect' });
  });
});

describe('FakeMailbox', () => {
  it('saves the Sent copy from its own configured address', async () => {
    const fake = new FakeMailbox({ folders: FOLDERS, address: 'other@example.com' });
    await fake.send({ to: 'someone@example.com', subject: 'Hello', text: 'Hi', attachments: [], saveToSent: true });
    const { messages } = await fake.list('Sent', { offset: 0, limit: 10 });
    expect(messages[0]!.from.address).toBe('other@example.com');
  });
});
