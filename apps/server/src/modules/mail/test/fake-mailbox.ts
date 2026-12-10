import { MAX_UPLOAD_BYTES } from '@manila/shared';
import {
  MailUnavailable,
  type MailConnector,
  type MailFolder,
  type MailMessage,
  type MailPart,
  type MailRef,
  type MailSummary,
  type OutgoingMail,
} from '../connector.ts';
import { INLINE_DESIGN_PICTURE_MAX, KEY_SCAN_LIMIT } from '../imap.ts';
import { messageKey } from '../message-key.ts';
import { receivedAt } from '../received-at.ts';
import { cutText, htmlToPlain, PREVIEW_CHARS } from '../text.ts';

/** An email to put in a test mailbox (invented content only). */
export type SeedEmail = {
  from: string;
  fromName?: string;
  to?: string;
  subject: string;
  text?: string;
  html?: string;
  date?: string;
  messageId?: string;
  /** An email with no Message-ID header at all (the connector then gives it an h: key). */
  noMessageId?: boolean;
  bulk?: boolean;
  seen?: boolean;
  attachments?: { filename: string; mime: string; bytes: Buffer }[];
  /** Pictures inside the email, named in its HTML as `cid:<cid>`. */
  inlineImages?: { cid: string; mime: string; bytes: Buffer }[];
};

type Stored = SeedEmail & { uid: number; key: string };
type FolderState = { path: string; special: MailFolder['special']; uidValidity: string; next: number; emails: Stored[] };

/** The mailbox in memory, for server tests and the test-only server. Behaves like ImapConnector (see contract.test.ts). */
export class FakeMailbox implements MailConnector {
  unreachable = false;
  failNextMove = false;
  failNextSend = false;
  sent: OutgoingMail[] = [];
  /** Every folder `find` was asked to search, in order (the owed-move retrier may search only two). */
  findLog: string[] = [];
  /** As ImapConnector: an email with no Message-ID (an h: key) is looked for only among this many newest emails of the folder. */
  keyScanLimit = KEY_SCAN_LIMIT;
  private folderState = new Map<string, FolderState>();
  private readonly address: string;

  constructor(o: {
    address?: string;
    folders: { path: string; special?: MailFolder['special'] }[];
    emails?: { folder: string; email: SeedEmail }[];
  }) {
    this.address = o.address ?? 'accounting@example.com';
    o.folders.forEach((f, i) =>
      this.folderState.set(f.path, { path: f.path, special: f.special ?? null, uidValidity: String(1000 + i), next: 1, emails: [] }),
    );
    o.emails?.forEach((e) => this.addEmail(e.folder, e.email));
  }

  addEmail(folder: string, email: SeedEmail): MailRef {
    const f = this.folder(folder);
    const size = (email.text ?? email.html ?? '').length + (email.attachments ?? []).reduce((n, a) => n + a.bytes.length, 0);
    const date = receivedAt(email.date, undefined); // the same date for the key and for receivedAt, as ImapConnector does
    const stored: Stored = {
      ...email,
      date,
      uid: f.next++,
      key: messageKey({
        messageId: email.noMessageId ? null : (email.messageId ?? null),
        from: email.from.toLowerCase(),
        date,
        subject: email.subject,
        size,
      }),
    };
    f.emails.push(stored);
    return { folder, uidValidity: f.uidValidity, uid: stored.uid };
  }

  /** Makes every reference to this folder's emails stale. */
  changeUidValidity(folder: string, value: string): void {
    this.folder(folder).uidValidity = value;
  }

  private folder(path: string): FolderState {
    const f = this.folderState.get(path);
    if (!f) throw new Error(`The test mailbox has no folder ${path}`);
    return f;
  }

  private up(): void {
    if (this.unreachable) throw new MailUnavailable('connect');
  }

  private locate(ref: MailRef): { f: FolderState; e: Stored } | null {
    const f = this.folderState.get(ref.folder);
    const e = f && f.uidValidity === ref.uidValidity ? f.emails.find((x) => x.uid === ref.uid) : undefined;
    return f && e ? { f, e } : null;
  }

  private plain(e: Stored): string {
    return e.text ?? (e.html ? htmlToPlain(e.html) : '');
  }

  private summary(f: FolderState, e: Stored): MailSummary {
    return {
      ref: { folder: f.path, uidValidity: f.uidValidity, uid: e.uid },
      key: e.key,
      from: { name: e.fromName ?? null, address: e.from.toLowerCase() },
      to: e.to ? [e.to.toLowerCase()] : [],
      subject: e.subject,
      receivedAt: receivedAt(e.date, undefined),
      seen: e.seen ?? false,
      bulk: e.bulk ?? false,
      preview: this.plain(e).slice(0, PREVIEW_CHARS),
      attachments: [
        ...(e.attachments ?? []).map((a, i) => ({ part: String(i + 2), filename: a.filename, mime: a.mime, size: a.bytes.length })),
        // A picture sent inside the email is listed only when it is big enough not to be part of the design (see INLINE_DESIGN_PICTURE_MAX).
        ...(e.inlineImages ?? [])
          .map((i, n) => ({
            part: String((e.attachments ?? []).length + 2 + n),
            filename: `${i.cid}.png`,
            mime: i.mime,
            size: i.bytes.length,
          }))
          .filter((i) => i.size >= INLINE_DESIGN_PICTURE_MAX),
      ],
    };
  }

  async folders(): Promise<MailFolder[]> {
    this.up();
    return [...this.folderState.values()].map((f) => ({
      path: f.path,
      name: f.path.split('/').pop()!,
      special: f.special,
      total: f.emails.length,
      unseen: f.emails.filter((e) => !e.seen).length,
    }));
  }

  async list(folder: string, o: { offset: number; limit: number; search?: string }) {
    this.up();
    const f = this.folderState.get(folder);
    if (!f) return { total: 0, messages: [] };
    const term = o.search?.trim().toLowerCase();
    const all = f.emails
      .filter((e) => !term || e.from.toLowerCase().includes(term) || e.subject.toLowerCase().includes(term))
      .sort((a, b) => b.uid - a.uid);
    return { total: all.length, messages: all.slice(o.offset, o.offset + o.limit).map((e) => this.summary(f, e)) };
  }

  async open(ref: MailRef): Promise<MailMessage | null> {
    this.up();
    const hit = this.locate(ref);
    if (!hit) return null;
    const { text, cut } = cutText(this.plain(hit.e));
    const first = (hit.e.attachments ?? []).length + 2;
    const inline = (hit.e.inlineImages ?? []).map((i, n) => ({ cid: i.cid, part: String(first + n), mime: i.mime, size: i.bytes.length }));
    return { ...this.summary(hit.f, hit.e), text, textCut: cut, html: hit.e.html ?? null, inline };
  }

  async attachment(ref: MailRef, part: string) {
    this.up();
    const hit = this.locate(ref);
    const a = [...(hit?.e.attachments ?? []), ...(hit?.e.inlineImages ?? []).map((i) => ({ ...i, filename: i.cid }))][Number(part) - 2];
    if (!a) return null;
    return a.bytes.length > MAX_UPLOAD_BYTES ? ('too_large' as const) : { filename: a.filename, mime: a.mime, bytes: Buffer.from(a.bytes) };
  }

  async attachments(ref: MailRef, parts: string[], maxBytes: number): Promise<Map<string, MailPart | 'too_large'>> {
    this.up();
    const out = new Map<string, MailPart | 'too_large'>();
    const hit = this.locate(ref);
    const all = [...(hit?.e.attachments ?? []), ...(hit?.e.inlineImages ?? []).map((i) => ({ ...i, filename: i.cid }))];
    for (const part of new Set(parts)) {
      const a = all[Number(part) - 2];
      if (a)
        out.set(
          part,
          a.bytes.length > Math.min(maxBytes, MAX_UPLOAD_BYTES)
            ? 'too_large'
            : { filename: a.filename, mime: a.mime, bytes: Buffer.from(a.bytes) },
        );
    }
    return out;
  }

  async find(folder: string, key: string): Promise<MailRef | null> {
    this.up();
    this.findLog.push(folder);
    const f = this.folderState.get(folder);
    // As ImapConnector: the newest match wins, and an h: key is looked for only among the newest emails.
    const newestFirst = [...(f?.emails ?? [])].sort((a, b) => b.uid - a.uid);
    const e = (key.startsWith('h:') ? newestFirst.slice(0, this.keyScanLimit) : newestFirst).find((x) => x.key === key);
    return f && e ? { folder, uidValidity: f.uidValidity, uid: e.uid } : null;
  }

  async markSeen(ref: MailRef): Promise<boolean> {
    this.up();
    const hit = this.locate(ref);
    if (hit) hit.e.seen = true;
    return !!hit;
  }

  async move(ref: MailRef, toFolder: string): Promise<boolean> {
    this.up();
    if (this.failNextMove) {
      this.failNextMove = false;
      throw new MailUnavailable('refused');
    }
    return this.moveTo(ref, toFolder);
  }

  private moveTo(ref: MailRef, toFolder: string): boolean {
    const hit = this.locate(ref);
    if (!hit) return false;
    const to = this.folderState.get(toFolder);
    if (!to) throw new MailUnavailable('refused');
    hit.f.emails = hit.f.emails.filter((x) => x !== hit.e);
    to.emails.push({ ...hit.e, uid: to.next++ });
    return true;
  }

  async remove(ref: MailRef, o: { permanently: boolean }): Promise<boolean> {
    this.up();
    const trash = [...this.folderState.values()].find((f) => f.special === 'trash');
    return o.permanently || !trash ? this.removeFor(ref) : this.moveTo(ref, trash.path);
  }

  private removeFor(ref: MailRef): boolean {
    const hit = this.locate(ref);
    if (hit) hit.f.emails = hit.f.emails.filter((x) => x !== hit.e);
    return !!hit;
  }

  async send(mail: OutgoingMail): Promise<void> {
    this.up();
    if (this.failNextSend) {
      this.failNextSend = false;
      throw new MailUnavailable('refused');
    }
    this.sent.push(mail);
    const sentFolder = [...this.folderState.values()].find((f) => f.special === 'sent');
    if (mail.saveToSent && sentFolder) {
      this.addEmail(sentFolder.path, {
        from: this.address,
        to: mail.to,
        subject: mail.subject,
        text: mail.text,
        date: new Date().toISOString(),
        seen: true,
        attachments: mail.attachments,
      });
    }
  }

  async close(): Promise<void> {}
}
