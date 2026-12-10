import { createHash } from 'node:crypto';

/** D2: the Message-ID lower-cased without <>, or h: plus a hash when there is none (or it is too long). */
export function messageKey(h: { messageId: string | null; from: string; date: string; subject: string; size: number }): string {
  const id = (h.messageId ?? '').trim().replace(/^<|>$/g, '').trim().toLowerCase();
  if (id && id.length <= 250) return id;
  const hash = createHash('sha256')
    .update(JSON.stringify([h.from, h.date, h.subject, h.size]))
    .digest('hex');
  return `h:${hash}`;
}
