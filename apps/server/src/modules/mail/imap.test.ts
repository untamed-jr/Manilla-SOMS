// ImapConnector against stand-in imapflow clients: the cases a real test mail server cannot show (a malformed Date header,
// a sign-in that never answers, a late error from an old connection).
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import type { ImapFlow } from 'imapflow';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MailConfig } from './config.ts';
import { ImapConnector } from './imap.ts';
import { receivedAt } from './received-at.ts';

const config: MailConfig = {
  address: 'accounting@example.com',
  user: 'boxuser',
  password: 'pw-for-tests-only',
  imap: { host: 'mail.example.com', port: 993 },
  smtp: { host: 'mail.example.com', port: 465 },
};

class StandIn extends EventEmitter {
  usable = true;
  close = vi.fn();
  mailbox = { uidValidity: 1n, exists: 1 };
  constructor(
    private readonly connectWith: () => Promise<void> = async () => {},
    private readonly message: Record<string, unknown> = {},
  ) {
    super();
  }
  connect() {
    return this.connectWith();
  }
  async logout() {}
  async list() {
    return [];
  }
  async getMailboxLock() {
    return { release() {} };
  }
  async search() {
    return [1];
  }
  async *fetch() {
    yield {
      uid: 1,
      flags: new Set<string>(),
      size: 5,
      bodyStructure: { type: 'text/plain', part: '1' },
      envelope: { subject: 'Hello', messageId: '<a@x.example>', from: [{ address: 'A@X.example' }], to: [] },
      ...this.message,
    };
  }
  async fetchOne(_uid?: string, query?: { bodyParts?: { key: string }[] }) {
    if (query?.bodyParts) {
      return { uid: 1, bodyParts: new Map(query.bodyParts.map((p) => [p.key, Buffer.from(this.parts[p.key] ?? 'hello')])) };
    }
    return (await this.fetch().next()).value;
  }
  async download(_uid?: string, part?: string) {
    return { content: Readable.from([Buffer.from(this.parts[part ?? ''] ?? 'hello')]) };
  }
  parts: Record<string, string> = {};
}

const as = (c: StandIn) => c as unknown as ImapFlow;
const connectorWith = (...clients: StandIn[]) => new ImapConnector(config, undefined, { makeClient: () => as(clients.shift()!) });

afterEach(() => vi.useRealTimers());

describe('receivedAt', () => {
  it('uses the Date header, else the internal date, else the epoch, and never throws', () => {
    expect(receivedAt('2026-12-01T10:00:00Z', new Date('2026-11-01'))).toBe('2026-12-01T10:00:00.000Z');
    expect(receivedAt('not a date', new Date('2026-11-01T00:00:00Z'))).toBe('2026-11-01T00:00:00.000Z');
    expect(receivedAt('not a date', undefined)).toBe('1970-01-01T00:00:00.000Z');
    expect(receivedAt(undefined, 'also not a date')).toBe('1970-01-01T00:00:00.000Z');
  });
});

describe('ImapConnector with stand-in clients', () => {
  it('lists an email whose Date header is not a date (the internal date, else the epoch, is used)', async () => {
    const bad = connectorWith(
      new StandIn(undefined, {
        envelope: { date: 'not a date', subject: 'Spam', from: [{ address: 'x@x.example' }] },
        internalDate: new Date('2026-11-02T03:04:05Z'),
      }),
    );
    const page = await bad.list('INBOX', { offset: 0, limit: 5 });
    expect(page.messages[0]).toMatchObject({ subject: 'Spam', receivedAt: '2026-11-02T03:04:05.000Z' });
    const none = connectorWith(new StandIn(undefined, { envelope: { date: 'not a date', subject: 'Spam', from: [] } }));
    expect((await none.list('INBOX', { offset: 0, limit: 5 })).messages[0]!.receivedAt).toBe('1970-01-01T00:00:00.000Z');
  });

  it('gives up on a sign-in that never answers after 10 seconds, drops that client, and the next request tries a fresh one', async () => {
    vi.useFakeTimers();
    const stuck = new StandIn(() => new Promise(() => {}));
    const fresh = new StandIn();
    const mail = connectorWith(stuck, fresh);
    const first = mail.folders().then(
      () => 'answered',
      (e) => e,
    );
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await first).toMatchObject({ name: 'MailUnavailable', kind: 'timeout' });
    expect(stuck.close).toHaveBeenCalled();
    expect(await mail.folders()).toEqual([]);
  });

  it('ignores a late error from an old connection and keeps the newer one', async () => {
    const old = new StandIn();
    const newer = new StandIn();
    const mail = connectorWith(old, newer);
    await mail.folders();
    old.usable = false; // it dropped; the next request opens the second client
    await mail.folders();
    old.emit('error', new Error('late'));
    expect(newer.close).not.toHaveBeenCalled();
    newer.emit('error', new Error('now'));
    expect(newer.close).toHaveBeenCalled();
  });

  it('opens an HTML email with its own pictures: the HTML comes back as sent, the pictures are not attachments', async () => {
    const client = new StandIn(undefined, {
      bodyStructure: {
        type: 'multipart/related',
        childNodes: [
          {
            type: 'multipart/alternative',
            childNodes: [
              { type: 'text/plain', part: '1.1' },
              { type: 'text/html', part: '1.2' },
            ],
          },
          {
            type: 'image/png',
            part: '2',
            id: '<logo@x.example>',
            disposition: 'inline',
            dispositionParameters: { filename: 'logo.png' },
            size: 40,
          },
          { type: 'application/pdf', part: '3', disposition: 'attachment', dispositionParameters: { filename: 'inv.pdf' }, size: 100 },
        ],
      },
    });
    client.parts = { '1.1': 'Plain words', '1.2': '<p>Rich <b>words</b></p><img src="cid:logo@x.example">' };
    const m = await connectorWith(client).open({ folder: 'INBOX', uidValidity: '1', uid: 1 });
    expect(m).toMatchObject({
      text: 'Plain words',
      html: '<p>Rich <b>words</b></p><img src="cid:logo@x.example">',
      inline: [{ cid: 'logo@x.example', part: '2', mime: 'image/png' }],
    });
    expect(m!.attachments.map((a) => a.filename)).toEqual(['inv.pdf']);
    // the picture is read like an attachment, by its part
    expect(await connectorWith(client).attachment({ folder: 'INBOX', uidValidity: '1', uid: 1 }, '2')).toMatchObject({
      filename: 'logo.png',
    });
  });

  it('gives no html for a plain-text email', async () => {
    const m = await connectorWith(new StandIn()).open({ folder: 'INBOX', uidValidity: '1', uid: 1 });
    expect(m).toMatchObject({ text: 'hello', html: null, inline: [] });
  });
});
