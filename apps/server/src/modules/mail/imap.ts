import { ImapFlow, type FetchMessageObject, type ImapFlowOptions, type MessageStructureObject } from 'imapflow';
import nodemailer from 'nodemailer';
import { MAX_UPLOAD_BYTES } from '@manila/shared';
import type { MailConfig } from './config.ts';
import {
  MailUnavailable,
  type MailAttachment,
  type MailConnector,
  type MailFolder,
  type MailInlineImage,
  type MailMessage,
  type MailPart,
  type MailRef,
  type MailSummary,
  type MailUnavailableKind,
  type OutgoingMail,
} from './connector.ts';
import { decodeTransfer } from './decode.ts';
import { messageKey } from './message-key.ts';
import { receivedAt } from './received-at.ts';
import { cutText, htmlToPlain, MAX_TEXT_CHARS, PREVIEW_CHARS } from './text.ts';

const CONNECT_MS = 10_000;
const COMMAND_MS = 20_000;
const SPECIAL: Record<string, MailFolder['special']> = {
  '\\Inbox': 'inbox',
  '\\Sent': 'sent',
  '\\Trash': 'trash',
  '\\Junk': 'junk',
  '\\Drafts': 'drafts',
};
// shortcut: finding an email without a Message-ID (an h: key) scans only the newest 500 in the folder; move to a server-side search or a stored hash if a folder can grow past that.
export const KEY_SCAN_LIMIT = 500;

/** Maps any library failure to a fixed MailUnavailable kind. Nothing from the library or the server is copied. */
function kindOf(e: unknown): MailUnavailableKind {
  if (e instanceof MailUnavailable) return e.kind;
  const x = e as { code?: string; authenticationFailed?: boolean; responseStatus?: string };
  const code = String(x?.code ?? '');
  // nodemailer reports a refused certificate as ESOCKET; the text is only read to classify, never copied.
  if (code === 'ESOCKET' && /certificate|self.signed|CERT/i.test(String((e as Error).message))) return 'certificate';
  if (x?.authenticationFailed || code === 'EAUTH') return 'sign_in';
  if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS|HOSTNAME_MISMATCH/i.test(code)) return 'certificate';
  if (/TIMEOUT|ETIMEDOUT/i.test(code)) return 'timeout';
  if (x?.responseStatus === 'NO' || x?.responseStatus === 'BAD' || code === 'EENVELOPE' || code === 'EMESSAGE') return 'refused';
  return 'connect';
}

/** The promise's answer, or MailUnavailable('timeout') after `ms`. */
async function within<T>(ms: number, p: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new MailUnavailable('timeout')), ms);
  });
  try {
    return await Promise.race([p, limit]);
  } finally {
    clearTimeout(timer);
  }
}

async function readAll(stream: AsyncIterable<Buffer>, max: number): Promise<{ bytes: Buffer; cut: boolean }> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    parts.push(chunk);
    size += chunk.length;
    if (size > max) break;
  }
  const all = Buffer.concat(parts);
  return all.length > max ? { bytes: all.subarray(0, max), cut: true } : { bytes: all, cut: false };
}

/** The most encoded bytes a part of `max` decoded bytes can take (base64 is a third bigger, plus a line break every 76 characters). */
function encodedCap(max: number, encoding: string | undefined): number {
  const e = (encoding ?? '').toLowerCase();
  if (e === 'base64') return Math.ceil((max * 4 * 78) / (3 * 76)) + 16;
  if (e === 'quoted-printable') return max * 3 + 16;
  return max;
}

function leaves(node: MessageStructureObject | undefined, out: MessageStructureObject[] = []): MessageStructureObject[] {
  if (!node) return out;
  if (node.childNodes?.length) node.childNodes.forEach((c) => leaves(c, out));
  else out.push(node);
  return out;
}

function filenameOf(n: MessageStructureObject): string | null {
  return n.dispositionParameters?.filename ?? n.parameters?.name ?? null;
}

/**
 * A picture sent inside the email (it has a Content-ID) smaller than this is taken to be part of the email's design (a logo,
 * a signature image) and is not listed as an attachment. A bigger one, such as a phone photo of a receipt that Apple Mail or
 * Gmail sends inline, is listed so it can be filed. Either way `inlineOf` still lets the HTML show it.
 */
export const INLINE_DESIGN_PICTURE_MAX = 50 * 1024;

/** The size of the file in a part: the structure holds the encoded size; base64 is about a third bigger than the file. */
function decodedSize(n: MessageStructureObject): number {
  return n.encoding?.toLowerCase() === 'base64' ? Math.floor(((n.size ?? 0) * 3) / 4) : (n.size ?? 0);
}

const PICTURE_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/heic': 'heic',
};

/** The name shown for a part: its own, else `picture.jpg` (by type) for a picture, else `attachment`. */
function displayName(n: MessageStructureObject): string {
  const ext = PICTURE_EXT[n.type.toLowerCase()];
  return filenameOf(n) ?? (ext ? `picture.${ext}` : 'attachment');
}

export function attachmentsOf(structure: MessageStructureObject | undefined): MailAttachment[] {
  return leaves(structure)
    .filter((n) => {
      if (n.disposition === 'attachment') return true;
      const picture = n.id && n.type.startsWith('image/');
      if (picture) return decodedSize(n) >= INLINE_DESIGN_PICTURE_MAX; // a small one is part of the email's look (inlineOf)
      return !!filenameOf(n);
    })
    .map((n) => ({ part: n.part ?? '1', filename: displayName(n), mime: n.type, size: decodedSize(n) }));
}

/** Pictures the HTML can name as cid:..., found by their Content-ID. */
function inlineOf(structure: MessageStructureObject | undefined): (MailInlineImage & { filename: string })[] {
  return leaves(structure)
    .filter((n) => n.id && n.type.startsWith('image/'))
    .map((n) => ({
      cid: n.id!.replace(/^<|>$/g, ''),
      part: n.part ?? '1',
      mime: n.type,
      filename: displayName(n),
      size: decodedSize(n),
    }));
}

/** The first HTML leaf that is not an attachment. */
function htmlPart(structure: MessageStructureObject | undefined): string | null {
  const n = leaves(structure).find((x) => x.type === 'text/html' && x.disposition !== 'attachment' && !filenameOf(x));
  return n ? (n.part ?? '1') : null;
}

/** The first plain-text leaf, else the first HTML leaf, that is not an attachment. */
function bodyPart(structure: MessageStructureObject | undefined): { part: string; html: boolean } | null {
  const body = leaves(structure).filter((n) => n.disposition !== 'attachment' && !filenameOf(n));
  const plain = body.find((n) => n.type === 'text/plain');
  const html = body.find((n) => n.type === 'text/html');
  const pick = plain ?? html;
  return pick ? { part: pick.part ?? '1', html: !plain } : null;
}

export class ImapConnector implements MailConnector {
  private client: ImapFlow | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  /** `testOnly.insecureTls` exists only for the throwaway test mail server; no setting can turn it on. */
  constructor(
    private readonly config: MailConfig,
    private readonly testOnly?: { insecureTls: true },
    private readonly deps: { makeClient: (o: ImapFlowOptions) => ImapFlow } = { makeClient: (o) => new ImapFlow(o) },
  ) {}

  private get rejectUnauthorized(): boolean {
    return !this.testOnly?.insecureTls; // explicit, so NODE_TLS_REJECT_UNAUTHORIZED=0 changes nothing
  }

  /** One command at a time, each with a time limit; any failure drops the connection and the next call opens a fresh one. */
  private run<T>(job: (c: ImapFlow) => Promise<T>): Promise<T> {
    const next = this.queue.then(async () => {
      try {
        const c = await within(CONNECT_MS, this.connect()); // signing in has its own limit; a half-open client is dropped below
        return await within(COMMAND_MS, job(c));
      } catch (e) {
        this.drop();
        throw new MailUnavailable(kindOf(e));
      }
    });
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async connect(): Promise<ImapFlow> {
    if (this.client?.usable) return this.client;
    this.drop();
    const c = this.deps.makeClient({
      host: this.config.imap.host,
      port: this.config.imap.port,
      secure: true,
      auth: { user: this.config.user, pass: this.config.password },
      tls: { rejectUnauthorized: this.rejectUnauthorized },
      logger: false,
      connectionTimeout: CONNECT_MS,
      greetingTimeout: CONNECT_MS,
    });
    c.on('error', () => {
      if (this.client === c) this.drop(); // a late error from an older connection must not close the current one
    });
    this.client = c;
    await c.connect();
    return c;
  }

  private drop(): void {
    const c = this.client;
    this.client = null;
    c?.close();
  }

  async close(): Promise<void> {
    await this.queue;
    const c = this.client;
    this.client = null;
    if (c?.usable) await c.logout().catch(() => c.close());
  }

  /** Opens a folder (read-only unless a change is made), checks the reference is not stale, and runs the job. */
  private async inFolder<T>(
    folder: string,
    o: { write: boolean; uidValidity?: string; missing: T },
    job: (c: ImapFlow) => Promise<T>,
  ): Promise<T> {
    return this.run(async (c) => {
      let lock;
      try {
        lock = await c.getMailboxLock(folder, { readOnly: !o.write });
      } catch (e) {
        if ((e as { mailboxMissing?: boolean }).mailboxMissing) return o.missing;
        throw e;
      }
      try {
        if (o.uidValidity !== undefined && String(c.mailbox && c.mailbox.uidValidity) !== o.uidValidity) return o.missing;
        return await job(c);
      } finally {
        lock.release();
      }
    });
  }

  async folders(): Promise<MailFolder[]> {
    return this.run(async (c) => {
      const all = await c.list({ statusQuery: { messages: true, unseen: true } });
      return all
        .filter((f) => ![...f.flags].some((x) => x.toUpperCase() === '\\NOSELECT'))
        .map((f) => ({
          path: f.path,
          name: f.name,
          special: (f.specialUse && SPECIAL[f.specialUse]) || null,
          total: f.status?.messages ?? 0,
          unseen: f.status?.unseen ?? 0,
        }));
    });
  }

  private async specialPath(kind: 'sent' | 'trash'): Promise<string | null> {
    return (await this.folders()).find((f) => f.special === kind)?.path ?? null;
  }

  private summary(folder: string, uidValidity: string, m: FetchMessageObject): MailSummary {
    const env = m.envelope!;
    const from = env.from?.[0];
    const address = (from?.address ?? '').toLowerCase();
    const arrived = receivedAt(env.date, m.internalDate);
    const headers = m.headers?.toString('utf8') ?? '';
    return {
      ref: { folder, uidValidity, uid: m.uid },
      key: messageKey({ messageId: env.messageId ?? null, from: address, date: arrived, subject: env.subject ?? '', size: m.size ?? 0 }),
      from: { name: from?.name || null, address },
      to: (env.to ?? []).map((a) => (a.address ?? '').toLowerCase()).filter(Boolean),
      subject: env.subject ?? '',
      receivedAt: arrived,
      seen: m.flags?.has('\\Seen') ?? false,
      bulk: /^list-unsubscribe:/im.test(headers) || /^precedence:\s*(bulk|list)/im.test(headers),
      preview: '',
      attachments: attachmentsOf(m.bodyStructure),
    };
  }

  /** The text of a body part as the server decodes it (transfer encoding and charset), at most `max` bytes. */
  private async text(
    c: ImapFlow,
    uid: number,
    body: { part: string; html: boolean },
    max: number,
  ): Promise<{ text: string; cut: boolean }> {
    const got = await this.raw(c, uid, body.part, max);
    return { text: body.html ? htmlToPlain(got.text) : got.text, cut: got.cut };
  }

  private async raw(c: ImapFlow, uid: number, part: string, max: number): Promise<{ text: string; cut: boolean }> {
    const d = await c.download(String(uid), part, { uid: true, maxBytes: max });
    if (!d.content) return { text: '', cut: false };
    const { bytes, cut } = await readAll(d.content, max);
    return { text: bytes.toString('utf8'), cut };
  }

  async list(folder: string, o: { offset: number; limit: number; search?: string }) {
    return this.inFolder(folder, { write: false, missing: { total: 0, messages: [] as MailSummary[] } }, async (c) => {
      const term = o.search?.trim();
      const uids = term
        ? [
            ...new Set([
              ...((await c.search({ from: term }, { uid: true })) || []),
              ...((await c.search({ subject: term }, { uid: true })) || []),
            ]),
          ]
        : (await c.search({ all: true }, { uid: true })) || [];
      uids.sort((a, b) => b - a); // newest first = highest uid first
      const page = uids.slice(o.offset, o.offset + o.limit);
      if (!page.length) return { total: uids.length, messages: [] };
      const uidValidity = String(c.mailbox && c.mailbox.uidValidity);
      const fetched: FetchMessageObject[] = [];
      for await (const m of c.fetch(
        page.join(','),
        {
          uid: true,
          envelope: true,
          internalDate: true,
          flags: true,
          size: true,
          bodyStructure: true,
          headers: ['list-unsubscribe', 'precedence'],
        },
        { uid: true },
      )) {
        fetched.push(m);
      }
      const byUid = new Map(fetched.map((m) => [m.uid, m]));
      const messages: MailSummary[] = [];
      for (const uid of page) {
        const m = byUid.get(uid);
        if (!m?.envelope) continue;
        const s = this.summary(folder, uidValidity, m);
        const body = bodyPart(m.bodyStructure);
        // shortcut: one extra read per email on the page (at most 50); fold into the main fetch if the tray feels slow.
        if (body) s.preview = (await this.text(c, uid, body, 16_000)).text.slice(0, PREVIEW_CHARS);
        messages.push(s);
      }
      return { total: uids.length, messages };
    });
  }

  async open(ref: MailRef): Promise<MailMessage | null> {
    return this.inFolder<MailMessage | null>(ref.folder, { write: false, uidValidity: ref.uidValidity, missing: null }, async (c) => {
      const m = await c.fetchOne(
        String(ref.uid),
        {
          uid: true,
          envelope: true,
          internalDate: true,
          flags: true,
          size: true,
          bodyStructure: true,
          headers: ['list-unsubscribe', 'precedence'],
        },
        { uid: true },
      );
      if (!m || !m.envelope) return null;
      const s = this.summary(ref.folder, ref.uidValidity, m);
      const body = bodyPart(m.bodyStructure);
      // An HTML part is read up to 2 MB, because tags make it much longer than its text.
      const got = body ? await this.text(c, ref.uid, body, 2 * 1024 * 1024) : { text: '', cut: false };
      const { text, cut } = cutText(got.text);
      const hp = htmlPart(m.bodyStructure);
      const rawHtml = hp ? await this.raw(c, ref.uid, hp, 2 * 1024 * 1024) : null;
      const inline = inlineOf(m.bodyStructure).map(({ cid, part, mime, size }) => ({ cid, part, mime, size }));
      return {
        ...s,
        preview: text.slice(0, PREVIEW_CHARS),
        text,
        textCut: cut || got.cut || !!rawHtml?.cut,
        html: rawHtml?.text ?? null,
        inline,
      };
    });
  }

  async attachment(ref: MailRef, part: string): Promise<MailPart | 'too_large' | null> {
    return (await this.attachments(ref, [part], MAX_UPLOAD_BYTES)).get(part) ?? null;
  }

  async attachments(ref: MailRef, parts: string[], maxBytes: number): Promise<Map<string, MailPart | 'too_large'>> {
    return this.inFolder<Map<string, MailPart | 'too_large'>>(
      ref.folder,
      { write: false, uidValidity: ref.uidValidity, missing: new Map() },
      async (c) => {
        const out = new Map<string, MailPart | 'too_large'>();
        const m = await c.fetchOne(String(ref.uid), { uid: true, bodyStructure: true }, { uid: true });
        if (!m) return out;
        const known = [...attachmentsOf(m.bodyStructure), ...inlineOf(m.bodyStructure)];
        const wanted: { part: string; filename: string; mime: string; encoding: string | undefined; cap: number }[] = [];
        for (const part of new Set(parts)) {
          const found = known.find((a) => a.part === part);
          if (!found) continue;
          if (found.size > maxBytes) {
            out.set(part, 'too_large'); // decided from the structure: nothing is downloaded
            continue;
          }
          const encoding = leaves(m.bodyStructure).find((n) => (n.part ?? '1') === part)?.encoding;
          wanted.push({ part, filename: found.filename, mime: found.mime, encoding, cap: encodedCap(maxBytes, encoding) });
        }
        if (!wanted.length) return out;
        // The parts are read as sent (not decoded by the library, which can be told the wrong encoding) and decoded here.
        const got = await c.fetchOne(
          String(ref.uid),
          { uid: true, bodyParts: wanted.map((w) => ({ key: w.part, start: 0, maxLength: w.cap + 1 })) },
          { uid: true },
        );
        for (const w of wanted) {
          const rawBytes = got && got.bodyParts?.get(w.part);
          if (!rawBytes) continue;
          if (rawBytes.length > w.cap) {
            out.set(w.part, 'too_large');
            continue;
          }
          const bytes = decodeTransfer(rawBytes, w.encoding);
          out.set(w.part, bytes.length > maxBytes ? 'too_large' : { filename: w.filename, mime: w.mime, bytes });
        }
        return out;
      },
    );
  }

  async find(folder: string, key: string): Promise<MailRef | null> {
    return this.inFolder<MailRef | null>(folder, { write: false, missing: null }, async (c) => {
      const uidValidity = String(c.mailbox && c.mailbox.uidValidity);
      const wanted = key.startsWith('h:') ? null : key;
      let uids = wanted
        ? (await c.search({ header: { 'message-id': wanted } }, { uid: true })) || []
        : (await c.search({ all: true }, { uid: true })) || [];
      uids = uids.sort((a, b) => b - a).slice(0, KEY_SCAN_LIMIT);
      if (!uids.length) return null;
      for await (const m of c.fetch(uids.join(','), { uid: true, envelope: true, internalDate: true, size: true }, { uid: true })) {
        if (m.envelope && this.summary(folder, uidValidity, m).key === key) return { folder, uidValidity, uid: m.uid };
      }
      return null;
    });
  }

  /** True when the named email is in the opened folder. */
  private async present(c: ImapFlow, uid: number): Promise<boolean> {
    return !!(await c.fetchOne(String(uid), { uid: true }, { uid: true }));
  }

  async markSeen(ref: MailRef): Promise<boolean> {
    return this.inFolder(ref.folder, { write: true, uidValidity: ref.uidValidity, missing: false }, async (c) => {
      if (!(await this.present(c, ref.uid))) return false;
      await c.messageFlagsAdd(String(ref.uid), ['\\Seen'], { uid: true });
      return true;
    });
  }

  async move(ref: MailRef, toFolder: string): Promise<boolean> {
    return this.inFolder(ref.folder, { write: true, uidValidity: ref.uidValidity, missing: false }, async (c) => {
      if (!(await this.present(c, ref.uid))) return false;
      if (!(await c.messageMove(String(ref.uid), toFolder, { uid: true }))) throw new MailUnavailable('refused');
      return true;
    });
  }

  async remove(ref: MailRef, o: { permanently: boolean }): Promise<boolean> {
    const trash = o.permanently ? null : await this.specialPath('trash');
    return this.inFolder(ref.folder, { write: true, uidValidity: ref.uidValidity, missing: false }, async (c) => {
      if (!(await this.present(c, ref.uid))) return false;
      if (trash) {
        if (!(await c.messageMove(String(ref.uid), trash, { uid: true }))) throw new MailUnavailable('refused');
      } else {
        await c.messageDelete(String(ref.uid), { uid: true });
      }
      return true;
    });
  }

  async send(mail: OutgoingMail): Promise<void> {
    const message = {
      from: this.config.address,
      to: mail.to,
      subject: mail.subject,
      text: mail.text,
      attachments: mail.attachments.map((a) => ({ filename: a.filename, contentType: a.mime, content: a.bytes })),
    };
    const raw = (await nodemailer.createTransport({ streamTransport: true, buffer: true, logger: false }).sendMail(message))
      .message as Buffer;
    const port = this.config.smtp.port;
    const transport = nodemailer.createTransport({
      host: this.config.smtp.host,
      port,
      secure: port !== 587, // 465: encrypted from the start; 587: STARTTLS, required below
      requireTLS: true,
      auth: { user: this.config.user, pass: this.config.password },
      tls: { rejectUnauthorized: this.rejectUnauthorized },
      logger: false,
      connectionTimeout: CONNECT_MS,
      greetingTimeout: CONNECT_MS,
      socketTimeout: COMMAND_MS,
    });
    try {
      await transport.sendMail({ raw, envelope: { from: this.config.address, to: [mail.to] } });
    } catch (e) {
      throw new MailUnavailable(kindOf(e));
    } finally {
      transport.close();
    }
    if (!mail.saveToSent) return;
    // The mail is already sent. A failed copy to Sent must not look like a failed send (that invites a second forward).
    try {
      const sent = await this.specialPath('sent');
      if (sent) await this.run((c) => c.append(sent, raw, ['\\Seen']));
    } catch {
      /* the copy in Sent is a convenience */
    }
  }
}
