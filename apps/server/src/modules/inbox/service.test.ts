import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { EMAIL_MOVED_MESSAGE, MAILBOX_INCOMPLETE_MESSAGE, MAILBOX_NOT_SET_UP_MESSAGE, MAILBOX_UNAVAILABLE_MESSAGE } from '@manila/shared';
import { documents, mailFilings, mailItems, organizations, senderHints, users, vendors } from '../../db/schema.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';
import { FakeMailbox, type SeedEmail } from '../mail/test/fake-mailbox.ts';
import { MailUnavailable } from '../mail/connector.ts';
import type { Ctx } from '../../lib/context.ts';
import { openEmail, viaMailbox } from './service.ts';
import type { MailSetup } from './routes.ts';

const SLOW = 30_000;
type T = Awaited<ReturnType<typeof createTestApp>>;
let t: T;
let fake: FakeMailbox;

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
const HTML_ONLY: SeedEmail = {
  from: 'billing@cedar-ridge.example',
  subject: 'Statement',
  html: '<p>Hello <b>there</b></p><script>alert(1)</script><img src="https://cdn.example.com/a.png"><img src="cid:logo">',
  inlineImages: [{ cid: 'logo', mime: 'image/png', bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]) }],
};

async function start(setup?: MailSetup | 'fake') {
  fake = new FakeMailbox({
    folders: [{ path: 'INBOX', special: 'inbox' }, { path: 'RECEIVED' }, { path: 'Trash', special: 'trash' }],
  });
  t = await createTestApp({ mail: setup === 'fake' ? { connector: fake, address: 'accounting@example.com' } : setup });
}

afterEach(async () => {
  await t.close();
});

const q = (o: Record<string, string | number>) => '?' + new URLSearchParams(Object.entries(o).map(([k, v]) => [k, String(v)])).toString();
const refQuery = (r: { folder: string; uidValidity: string; uid: number }) => q(r);

describe('who may use the tray', () => {
  beforeEach(() => start('fake'), SLOW);

  it('a Viewer gets 403 on every route', async () => {
    const ref = fake.addEmail('INBOX', { from: 'a@x.example', subject: 's', text: 't' });
    const viewer = await t.as('viewer');
    for (const url of [
      '/api/inbox/status',
      '/api/inbox/folders',
      `/api/inbox/emails${q({ folder: 'INBOX' })}`,
      `/api/inbox/email${refQuery(ref)}`,
      `/api/inbox/attachment${refQuery(ref)}&part=2`,
    ]) {
      const res = await viewer.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBe(403);
    }
  });

  it('an Admin and a Filer may', async () => {
    for (const role of ['admin', 'filer'] as const) {
      const u = await t.as(role);
      expect((await u.inject({ method: 'GET', url: '/api/inbox/status' })).statusCode).toBe(200);
    }
  });

  it('nobody signed in gets 401', async () => {
    expect((await t.app.inject({ method: 'GET', url: '/api/inbox/folders' })).statusCode).toBe(401);
  });
});

describe('status and a mailbox that is missing or down', () => {
  it(
    'says the mailbox is not set up when there is no connector, and every other route says so too',
    async () => {
      await start(undefined);
      const f = await t.as('filer');
      const status = await f.inject({ method: 'GET', url: '/api/inbox/status' });
      expect(status.json()).toEqual({
        state: 'not_set_up',
        address: null,
        message: MAILBOX_NOT_SET_UP_MESSAGE,
        rehabAddress: null,
        filedFolder: 'RECEIVED',
      });
      const res = await f.inject({ method: 'GET', url: '/api/inbox/folders' });
      expect(res.statusCode).toBe(503);
      expect(res.json().error).toMatchObject({ code: 'MAILBOX_UNAVAILABLE', message: MAILBOX_NOT_SET_UP_MESSAGE });
    },
    SLOW,
  );

  it(
    'says the settings are incomplete when they are',
    async () => {
      await start({ connector: null, incomplete: true });
      const f = await t.as('filer');
      expect((await f.inject({ method: 'GET', url: '/api/inbox/status' })).json().message).toBe(MAILBOX_INCOMPLETE_MESSAGE);
    },
    SLOW,
  );

  it(
    'is ok with the address for an Admin, and unreachable when the mailbox does not answer',
    async () => {
      await start('fake');
      const a = await t.as('admin');
      expect((await a.inject({ method: 'GET', url: '/api/inbox/status' })).json()).toEqual({
        state: 'ok',
        address: 'accounting@example.com',
        message: null,
        rehabAddress: null,
        filedFolder: 'RECEIVED',
      });
      fake.unreachable = true;
      expect((await a.inject({ method: 'GET', url: '/api/inbox/status' })).json()).toEqual({
        state: 'unreachable',
        address: 'accounting@example.com',
        message: MAILBOX_UNAVAILABLE_MESSAGE,
        rehabAddress: null,
        filedFolder: 'RECEIVED',
      });
    },
    SLOW,
  );

  it(
    'never tells a Filer the mailbox address (address is null), whatever state the mailbox is in, and a Viewer gets 403',
    async () => {
      await start('fake');
      const f = await t.as('filer');
      expect((await f.inject({ method: 'GET', url: '/api/inbox/status' })).json()).toEqual({
        state: 'ok',
        address: null,
        message: null,
        rehabAddress: null,
        filedFolder: 'RECEIVED',
      });
      fake.unreachable = true;
      expect((await f.inject({ method: 'GET', url: '/api/inbox/status' })).json()).toMatchObject({ state: 'unreachable', address: null });
      expect(JSON.stringify((await f.inject({ method: 'GET', url: '/api/inbox/status' })).json())).not.toContain('accounting@example.com');
      expect((await (await t.as('viewer')).inject({ method: 'GET', url: '/api/inbox/status' })).statusCode).toBe(403);
    },
    SLOW,
  );

  it(
    'tells an Admin and a Filer the rehab address and the filed folder the Admin set, and a Viewer nothing',
    async () => {
      await start('fake');
      const a = await t.as('admin');
      for (const [key, value] of [
        ['rehab_forward_address', 'rehab@example.com'],
        ['mail_filed_folder', 'Filed 2026'],
      ]) {
        expect((await a.inject({ method: 'PUT', url: `/api/settings/${key}`, payload: { value } })).statusCode).toBe(200);
      }
      for (const role of ['admin', 'filer'] as const) {
        const u = await t.as(role);
        expect((await u.inject({ method: 'GET', url: '/api/inbox/status' })).json()).toMatchObject({
          rehabAddress: 'rehab@example.com',
          filedFolder: 'Filed 2026',
        });
      }
      expect((await (await t.as('viewer')).inject({ method: 'GET', url: '/api/inbox/status' })).statusCode).toBe(403);
    },
    SLOW,
  );

  it(
    'every other route answers 503 MAILBOX_UNAVAILABLE with Retry-After when the mailbox is down',
    async () => {
      await start('fake');
      const ref = fake.addEmail('INBOX', { from: 'a@x.example', subject: 's', text: 't' });
      fake.unreachable = true;
      const f = await t.as('filer');
      for (const url of [
        '/api/inbox/folders',
        `/api/inbox/emails${q({ folder: 'INBOX' })}`,
        `/api/inbox/email${refQuery(ref)}`,
        `/api/inbox/attachment${refQuery(ref)}&part=2`,
      ]) {
        const res = await f.inject({ method: 'GET', url });
        expect(res.statusCode, url).toBe(503);
        expect(res.json().error).toMatchObject({ code: 'MAILBOX_UNAVAILABLE', message: MAILBOX_UNAVAILABLE_MESSAGE });
        expect(res.headers['retry-after']).toBe('30');
      }
    },
    SLOW,
  );

  it('gives up on a mailbox that never answers, and turns any mailbox failure into the one message', async () => {
    await expect(viaMailbox(() => new Promise(() => {}), 30)).rejects.toMatchObject({ code: 'MAILBOX_UNAVAILABLE' });
    await expect(
      viaMailbox(async () => {
        throw new MailUnavailable('sign_in');
      }),
    ).rejects.toMatchObject({ code: 'MAILBOX_UNAVAILABLE', message: MAILBOX_UNAVAILABLE_MESSAGE });
    await expect(
      viaMailbox(async () => {
        throw new Error('a real bug');
      }),
    ).rejects.toThrow('a real bug');
  });
});

describe('folders and emails', () => {
  beforeEach(() => start('fake'), SLOW);

  it('lists the mailbox folders', async () => {
    fake.addEmail('INBOX', { from: 'a@x.example', subject: 's', text: 't' });
    const f = await t.as('filer');
    const res = await f.inject({ method: 'GET', url: '/api/inbox/folders' });
    expect(res.statusCode).toBe(200);
    expect(res.json().folders).toEqual([
      { path: 'INBOX', name: 'INBOX', special: 'inbox', total: 1, unseen: 1 },
      { path: 'RECEIVED', name: 'RECEIVED', special: null, total: 0, unseen: 0 },
      { path: 'Trash', name: 'Trash', special: 'trash', total: 0, unseen: 0 },
    ]);
  });

  it('pages newest first, 50 to a page, and says the total', async () => {
    for (let i = 1; i <= 55; i++) fake.addEmail('INBOX', { from: 'a@x.example', subject: `Email ${i}`, text: 't' });
    const f = await t.as('filer');
    const one = (await f.inject({ method: 'GET', url: `/api/inbox/emails${q({ folder: 'INBOX' })}` })).json();
    expect(one).toMatchObject({ total: 55, page: 1, pageSize: 50 });
    expect(one.emails).toHaveLength(50);
    expect(one.emails[0].subject).toBe('Email 55');
    const two = (await f.inject({ method: 'GET', url: `/api/inbox/emails${q({ folder: 'INBOX', page: 2 })}` })).json();
    expect(two.emails.map((e: { subject: string }) => e.subject)).toEqual(['Email 5', 'Email 4', 'Email 3', 'Email 2', 'Email 1']);
  });

  it('search narrows the page by sender or subject, and a search over 100 characters is refused', async () => {
    fake.addEmail('INBOX', { from: 'billing@cedar-ridge.example', subject: 'Invoice 2044', text: 't' });
    fake.addEmail('INBOX', { from: 'news@harbor.example', subject: 'Newsletter', text: 't' });
    const f = await t.as('filer');
    const by = async (search: string) =>
      (await f.inject({ method: 'GET', url: `/api/inbox/emails${q({ folder: 'INBOX', search })}` }))
        .json()
        .emails.map((e: { subject: string }) => e.subject);
    expect(await by('cedar')).toEqual(['Invoice 2044']);
    expect(await by('newsletter')).toEqual(['Newsletter']);
    expect((await f.inject({ method: 'GET', url: `/api/inbox/emails${q({ folder: 'INBOX', search: 'x'.repeat(101) })}` })).statusCode).toBe(
      400,
    );
  });

  it('shows the label as Ask the Accountant until a person changes it, and never sends the recipient list', async () => {
    fake.addEmail('INBOX', { from: 'a@x.example', to: 'accounting@example.com', subject: 's', text: 't' });
    const f = await t.as('filer');
    const [e] = (await f.inject({ method: 'GET', url: `/api/inbox/emails${q({ folder: 'INBOX' })}` })).json().emails;
    expect(e).toMatchObject({ label: 'ask', labelBy: 'manila', state: 'new', filedParts: [] });
    expect(e).not.toHaveProperty('to');
    await t.db.insert(mailItems).values({
      organizationId: TEST_ORG_ID,
      messageKey: e.key,
      sender: 'a@x.example',
      folder: 'INBOX',
      uidValidity: e.ref.uidValidity,
      uid: e.ref.uid,
      label: 'invoice',
    });
    const [again] = (await f.inject({ method: 'GET', url: `/api/inbox/emails${q({ folder: 'INBOX' })}` })).json().emails;
    expect(again).toMatchObject({ label: 'invoice', labelBy: 'person' });
  });

  it('reading changes nothing in the mailbox, the read marker included', async () => {
    const ref = fake.addEmail('INBOX', {
      from: 'a@x.example',
      subject: 's',
      text: 't',
      attachments: [{ filename: 'a.pdf', mime: 'application/pdf', bytes: PDF }],
    });
    const f = await t.as('filer');
    await f.inject({ method: 'GET', url: `/api/inbox/emails${q({ folder: 'INBOX' })}` });
    await f.inject({ method: 'GET', url: `/api/inbox/email${refQuery(ref)}` });
    await f.inject({ method: 'GET', url: `/api/inbox/attachment${refQuery(ref)}&part=2` });
    expect((await fake.open(ref))!.seen).toBe(false);
    expect((await fake.folders()).find((x) => x.path === 'INBOX')!.total).toBe(1);
  });
});

describe('state of an email, and other organizations', () => {
  beforeEach(() => start('fake'), SLOW);

  async function fileRows(
    orgId: string,
    key: string,
    o: { location: 'open_bills' | 'trash'; moveWhen?: 'now' | 'attached'; part?: string; split?: [number, number]; of?: number },
  ) {
    const [user] = await t.db
      .insert(users)
      .values({
        organizationId: orgId,
        username: `u${Math.random().toString(36).slice(2)}`,
        displayName: 'U',
        passwordHash: 'x',
        role: 'filer',
      })
      .returning();
    const [v] = await t.db
      .insert(vendors)
      .values({ organizationId: orgId, name: 'V' + Math.random(), nameKey: 'v' + Math.random() })
      .returning();
    const [d] = await t.db
      .insert(documents)
      .values({
        organizationId: orgId,
        sha256: 'c'.repeat(64),
        mime: 'application/pdf',
        sizeBytes: 5,
        originalName: 'a.pdf',
        type: 'invoice',
        vendorId: v!.id,
        invoiceNumber: '1',
        invoiceNumberKey: '1',
        docDate: '2027-01-01',
        totalCents: 100,
        source: 'email',
        location: o.location,
        createdBy: user!.id,
      })
      .returning();
    const [item] = await t.db
      .insert(mailItems)
      .values({
        organizationId: orgId,
        messageKey: key,
        sender: 'a@x.example',
        folder: 'INBOX',
        uidValidity: '1000',
        uid: 1,
        ...(o.moveWhen ? { moveTo: 'RECEIVED', moveWhen: o.moveWhen, moveBy: user!.id, moveByName: 'U' } : {}),
      })
      .returning();
    await t.db.insert(mailFilings).values({
      organizationId: orgId,
      mailItemId: item!.id,
      part: o.part ?? '2',
      splitFirst: o.split?.[0],
      splitLast: o.split?.[1],
      splitOf: o.split ? (o.of ?? o.split[1]) : undefined,
      documentId: d!.id,
      createdBy: user!.id,
    });
  }

  const list = async () => {
    const f = await t.as('filer');
    return (await f.inject({ method: 'GET', url: `/api/inbox/emails${q({ folder: 'INBOX' })}` })).json().emails[0];
  };

  it("shows filed, waiting to move, and receipt waiting from this organization's rows", async () => {
    const ref = fake.addEmail('INBOX', { from: 'a@x.example', subject: 's', text: 't' });
    const key = (await fake.open(ref))!.key;
    await fileRows(TEST_ORG_ID, key, { location: 'open_bills', part: '2', split: [1, 2] });
    expect(await list()).toMatchObject({
      state: 'filed',
      filedParts: [{ part: '2', split: { first: 1, last: 2 } }],
      filedAttachments: ['2'],
    });
    await t.db
      .update(mailItems)
      .set({ moveTo: 'RECEIVED', moveWhen: 'now', moveBy: (await t.db.select().from(users).limit(1))[0]!.id, moveByName: 'U' })
      .where(eq(mailItems.messageKey, key));
    expect(await list()).toMatchObject({ state: 'waiting_to_move' });
    await t.db.update(mailItems).set({ moveWhen: 'attached' }).where(eq(mailItems.messageKey, key));
    expect(await list()).toMatchObject({ state: 'receipt_waiting' });
  });

  it('counts an attachment as filed only when every page of it is filed', async () => {
    const ref = fake.addEmail('INBOX', { from: 'a@x.example', subject: 's', text: 't' });
    await fileRows(TEST_ORG_ID, (await fake.open(ref))!.key, { location: 'open_bills', part: '2', split: [1, 1], of: 2 });
    expect(await list()).toMatchObject({ state: 'filed', filedParts: [{ part: '2', split: { first: 1, last: 1 } }], filedAttachments: [] });
  });

  it("a document in Manila's Trash no longer counts as filed", async () => {
    const ref = fake.addEmail('INBOX', { from: 'a@x.example', subject: 's', text: 't' });
    await fileRows(TEST_ORG_ID, (await fake.open(ref))!.key, { location: 'trash' });
    expect(await list()).toMatchObject({ state: 'new', filedParts: [] });
  });

  it('an email filed in another organization shows as new here, with its label unchanged', async () => {
    const ref = fake.addEmail('INBOX', { from: 'a@x.example', subject: 's', text: 't' });
    const key = (await fake.open(ref))!.key;
    const [orgB] = await t.db.insert(organizations).values({ name: 'Other Clinic' }).returning();
    await fileRows(orgB!.id, key, { location: 'open_bills', moveWhen: 'now' });
    await t.db
      .update(mailItems)
      .set({ label: 'junk' })
      .where(and(eq(mailItems.organizationId, orgB!.id), eq(mailItems.messageKey, key)));
    expect(await list()).toMatchObject({ state: 'new', label: 'ask', labelBy: 'manila', filedParts: [] });
  });

  it('the database refuses a half-set owed move, a bad label, a repeated email key and a repeated sender hint', async () => {
    const base = { organizationId: TEST_ORG_ID, sender: 's@x.example', folder: 'INBOX', uidValidity: '1', uid: 1 };
    await expect(t.db.insert(mailItems).values({ ...base, messageKey: 'k1', moveTo: 'RECEIVED' })).rejects.toThrow();
    await expect(t.db.insert(mailItems).values({ ...base, messageKey: 'k2', label: 'nonsense' as never })).rejects.toThrow();
    await expect(t.db.insert(mailItems).values({ ...base, messageKey: '' })).rejects.toThrow();
    await t.db.insert(mailItems).values({ ...base, messageKey: 'k3' });
    await expect(t.db.insert(mailItems).values({ ...base, messageKey: 'k3' })).rejects.toThrow();
    const hint = {
      organizationId: TEST_ORG_ID,
      sender: 's@x.example',
      manilaLabel: 'ask' as const,
      personLabel: 'invoice' as const,
      updatedBy: (await t.as('filer')).ctx.user.id,
    };
    await t.db.insert(senderHints).values(hint);
    await expect(t.db.insert(senderHints).values({ ...hint, personLabel: 'receipt' })).rejects.toThrow();
    await expect(t.db.insert(senderHints).values({ ...hint, manilaLabel: 'receipt', personLabel: 'nonsense' as never })).rejects.toThrow();
    // the same key in another organization is fine
    const [orgB] = await t.db.insert(organizations).values({ name: 'Other Clinic' }).returning();
    await t.db.insert(mailItems).values({ ...base, organizationId: orgB!.id, messageKey: 'k3' });
  });
});

describe('opening an email', () => {
  beforeEach(() => start('fake'), SLOW);

  const open = async (ref: { folder: string; uidValidity: string; uid: number }, extra = '') => {
    const f = await t.as('filer');
    return f.inject({ method: 'GET', url: `/api/inbox/email${refQuery(ref)}${extra}` });
  };

  it('sends the text, and no html, for a plain-text-only email', async () => {
    const ref = fake.addEmail('INBOX', { from: 'a@x.example', subject: 's', text: 'Please find the invoice.' });
    const res = await open(ref);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ text: 'Please find the invoice.', textCut: false, html: null, state: 'new' });
  });

  it('cleans an HTML email: formatting kept, code gone, pictures from the internet left out, attached pictures shown', async () => {
    const ref = fake.addEmail('INBOX', HTML_ONLY);
    const body = (await open(ref)).json();
    expect(body.text).toContain('Hello there');
    expect(body.html.sandbox).not.toMatch(/allow-scripts|allow-same-origin/);
    expect(body.html.srcdoc).toContain('<b>there</b>');
    expect(body.html.srcdoc).not.toMatch(/script|alert|cdn\.example\.com/);
    expect(body.html.srcdoc).toContain('data:image/png;base64,');
    expect(body.html).toMatchObject({ remotePictures: 1 });
    expect(body.html).not.toHaveProperty('picturesShown');
    expect(body.html.csp).not.toMatch(/img-src[^;]*https?:/);
  });

  it('keeps pictures from the internet out even when a request asks for them (the owner removed Show pictures)', async () => {
    const ref = fake.addEmail('INBOX', HTML_ONLY);
    const html = (await open(ref, '&showPictures=1')).json().html;
    expect(html.srcdoc).not.toContain('cdn.example.com');
    expect(html).toMatchObject({ remotePictures: 1 });
    expect(html.csp).not.toMatch(/img-src[^;]*https?:/);
  });

  it('does not use an attached picture that is not a real picture', async () => {
    const ref = fake.addEmail('INBOX', {
      ...HTML_ONLY,
      inlineImages: [{ cid: 'logo', mime: 'image/png', bytes: Buffer.from('<svg onload="alert(1)"></svg>') }],
    });
    const html = (await open(ref)).json().html;
    expect(html.srcdoc).not.toMatch(/svg|alert|data:image/);
  });

  describe('the pictures inside the email', () => {
    const PNG = (n: number) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(n, 7)]);
    const ctx: Ctx = { orgId: TEST_ORG_ID, user: { id: 'u', name: 'U', role: 'filer' } };
    const setup = () => ({ connector: fake, address: 'accounting@example.com' });
    const withPictures = (bytes: Buffer[]): SeedEmail => ({
      from: 'a@x.example',
      subject: 'Pictures',
      html: bytes.map((_, i) => `<img src="cid:p${i}">`).join(''),
      inlineImages: bytes.map((b, i) => ({ cid: `p${i}`, mime: 'image/png', bytes: b })),
    });

    it('reads them all in one mailbox call, never one call per picture', async () => {
      const ref = fake.addEmail('INBOX', withPictures([PNG(10), PNG(11), PNG(12)]));
      const one = vi.spyOn(fake, 'attachment');
      const many = vi.spyOn(fake, 'attachments');
      const res = await openEmail(t.db, ctx, setup(), ref);
      expect(res.html!.srcdoc.match(/data:image\/png;base64,/g)).toHaveLength(3);
      expect(one).not.toHaveBeenCalled();
      expect(many).toHaveBeenCalledTimes(1);
    });

    it('never downloads a picture over 2 MB (the size comes from the structure), and asks for no more than 2 MB', async () => {
      const ref = fake.addEmail('INBOX', withPictures([PNG(10), PNG(2 * 1024 * 1024 + 1)]));
      const many = vi.spyOn(fake, 'attachments');
      const res = await openEmail(t.db, ctx, setup(), ref);
      expect(res.html!.srcdoc.match(/data:image\/png;base64,/g)).toHaveLength(1);
      const [, parts, maxBytes] = many.mock.calls[0]!;
      expect(parts).toHaveLength(1);
      expect(maxBytes).toBeLessThanOrEqual(2 * 1024 * 1024);
    });

    it('asks for no pictures when the email names none', async () => {
      const ref = fake.addEmail('INBOX', { ...withPictures([PNG(10)]), html: '<p>no pictures here</p>' });
      const many = vi.spyOn(fake, 'attachments');
      await openEmail(t.db, ctx, setup(), ref);
      expect(many).not.toHaveBeenCalled();
    });

    it('answers the one mailbox message when the pictures never arrive, within one limit for the whole request', async () => {
      const ref = fake.addEmail('INBOX', withPictures([PNG(10)]));
      vi.spyOn(fake, 'attachments').mockImplementation(() => new Promise(() => {}));
      const started = Date.now();
      await expect(openEmail(t.db, ctx, setup(), ref, 300)).rejects.toMatchObject({ code: 'MAILBOX_UNAVAILABLE' });
      expect(Date.now() - started).toBeLessThan(1500);
    });

    it('counts the time of opening the email against the same limit as the pictures', async () => {
      const ref = fake.addEmail('INBOX', withPictures([PNG(10)]));
      const realOpen = fake.open.bind(fake);
      vi.spyOn(fake, 'open').mockImplementation(async (r) => {
        await new Promise((ok) => setTimeout(ok, 1000));
        return realOpen(r);
      });
      vi.spyOn(fake, 'attachments').mockImplementation(() => new Promise(() => {}));
      const started = Date.now();
      await expect(openEmail(t.db, ctx, setup(), ref, 1300)).rejects.toMatchObject({ code: 'MAILBOX_UNAVAILABLE' });
      // About 1300 ms (1000 opening + the 300 left), never 1000 + 1300; the wide margin absorbs a busy CI machine.
      expect(Date.now() - started).toBeLessThan(1900);
    });

    it('answers the one mailbox message when the mailbox is unreachable', async () => {
      const ref = fake.addEmail('INBOX', withPictures([PNG(10)]));
      fake.unreachable = true;
      await expect(openEmail(t.db, ctx, setup(), ref)).rejects.toMatchObject({ code: 'MAILBOX_UNAVAILABLE' });
    });
  });

  it('a stale reference answers 404 with the moved message', async () => {
    const ref = fake.addEmail('INBOX', { from: 'a@x.example', subject: 's', text: 't' });
    fake.changeUidValidity('INBOX', '9999');
    const res = await open(ref);
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toMatchObject({ code: 'NOT_FOUND', message: EMAIL_MOVED_MESSAGE });
    expect((await open({ ...ref, uidValidity: '9999', uid: 77 })).statusCode).toBe(404);
  });

  it('refuses a bad reference with 400', async () => {
    const f = await t.as('filer');
    expect((await f.inject({ method: 'GET', url: '/api/inbox/email?folder=INBOX&uidValidity=1&uid=abc' })).statusCode).toBe(400);
  });

  it('cuts a very long text', async () => {
    const ref = fake.addEmail('INBOX', { from: 'a@x.example', subject: 's', text: 'x'.repeat(300 * 1024) });
    const body = (await open(ref)).json();
    expect(body.text).toHaveLength(256 * 1024);
    expect(body.textCut).toBe(true);
  });
});

describe('attachments are untrusted', () => {
  beforeEach(() => start('fake'), SLOW);

  const get = async (att: { filename: string; mime: string; bytes: Buffer }) => {
    const ref = fake.addEmail('INBOX', { from: 'a@x.example', subject: 's', text: 't', attachments: [att] });
    const f = await t.as('filer');
    return f.inject({ method: 'GET', url: `/api/inbox/attachment${refQuery(ref)}&part=2` });
  };

  it('serves a real PDF inline as application/pdf', async () => {
    const res = await get({ filename: 'inv 1.pdf', mime: 'application/pdf', bytes: PDF });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toMatch(/^inline;/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.rawPayload.equals(PDF)).toBe(true);
  });

  it('serves a .pdf that is really HTML as a download of unknown type, never inline', async () => {
    const res = await get({ filename: 'inv.pdf', mime: 'application/pdf', bytes: Buffer.from('<html><script>alert(1)</script></html>') });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/octet-stream');
    expect(res.headers['content-disposition']).toMatch(/^attachment;/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
  });

  it('never serves an SVG or HTML file inline, whatever its name or declared type', async () => {
    for (const att of [
      { filename: 'x.svg', mime: 'image/svg+xml', bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>') },
      { filename: 'x.png', mime: 'image/png', bytes: Buffer.from('<html></html>') },
      { filename: 'x.html', mime: 'text/html', bytes: Buffer.from('<h1>x</h1>') },
    ]) {
      const res = await get(att);
      expect(res.headers['content-type']).toBe('application/octet-stream');
      expect(res.headers['content-disposition']).toMatch(/^attachment;/);
    }
  });

  it('serves a real PNG inline with its own type', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const res = await get({ filename: 'scan.png', mime: 'image/png', bytes: png });
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['content-disposition']).toMatch(/^inline;/);
  });

  it('cuts a very long name by whole characters, so an emoji at the cut cannot break the header', async () => {
    const res = await get({ filename: `${'a'.repeat(199)}\u{1F600}.pdf`, mime: 'application/pdf', bytes: PDF });
    expect(res.statusCode).toBe(200);
    expect(String(res.headers['content-disposition'])).toMatch(/^inline;/);
    expect(String(res.headers['content-disposition'])).toContain('%F0%9F%98%80'); // the emoji is whole, not cut in half
  });

  it('keeps the file name safe in the header', async () => {
    const res = await get({ filename: 'a"\r\nSet-Cookie: x=1.pdf', mime: 'application/pdf', bytes: PDF });
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(String(res.headers['content-disposition'])).not.toMatch(/[\r\n]/);
  });

  it('refuses one that is too large, answers 404 for a part that is not there', async () => {
    const f = await t.as('filer');
    const ref = fake.addEmail('INBOX', {
      from: 'a@x.example',
      subject: 's',
      text: 't',
      attachments: [{ filename: 'big.pdf', mime: 'application/pdf', bytes: Buffer.alloc(50 * 1024 * 1024 + 1, 1) }],
    });
    const big = await f.inject({ method: 'GET', url: `/api/inbox/attachment${refQuery(ref)}&part=2` });
    expect(big.statusCode).toBe(413);
    expect(big.json().error.code).toBe('FILE_TOO_LARGE');
    const none = await f.inject({ method: 'GET', url: `/api/inbox/attachment${refQuery(ref)}&part=9` });
    expect(none.statusCode).toBe(404);
    expect(none.json().error.message).toBe(EMAIL_MOVED_MESSAGE);
  });
});
