import { and, eq, inArray } from 'drizzle-orm';
import type { MailLabel } from '@manila/shared';
import type { Db } from '../../db/client.ts';
import { senderHints } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';

/** What people chose before, per sender (lower case address): what Manila said, then what the person chose. This organization only. */
export type SenderHints = Map<string, Map<MailLabel, MailLabel>>;

export async function loadSenderHints(db: Db, ctx: Ctx, senders: string[]): Promise<SenderHints> {
  const wanted = [...new Set(senders.map((s) => s.toLowerCase()))];
  const out: SenderHints = new Map();
  if (!wanted.length) return out;
  const rows = await db
    .select({ sender: senderHints.sender, manila: senderHints.manilaLabel, person: senderHints.personLabel })
    .from(senderHints)
    .where(and(eq(senderHints.organizationId, ctx.orgId), inArray(senderHints.sender, wanted)));
  for (const r of rows) out.set(r.sender, (out.get(r.sender) ?? new Map()).set(r.manila, r.person));
  return out;
}
