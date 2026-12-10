import { and, eq, ne } from 'drizzle-orm';
import type { Db } from '../../db/client.ts';
import { documents, mailFilings, mailItems } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import type { MailConnector, MailMessage } from '../mail/connector.ts';
import { getSetting } from '../settings/service.ts';
import { viaMailbox } from './service.ts';

/** Suggestions wait this long for the mailbox, no longer (plan D12). */
export const RECEIPT_EMAIL_LIMIT_MS = 5000;

/**
 * The plain text of the email a receipt was filed from, for suggestions (spec 5.4, plan D12). Reads only: the email is found
 * where Manila last saw it, else by its key in the folder it was filed in and the filed-emails folder, nowhere else. Any
 * failure, a mailbox that is not set up or does not answer in time, gives nothing: the receipt alone is then enough.
 */
export async function receiptEmailText(db: Db, ctx: Ctx, mail: MailConnector | null, receiptId: string): Promise<string | undefined> {
  if (!mail) return undefined;
  const [row] = await db
    .select({ key: mailItems.messageKey, folder: mailItems.folder, uidValidity: mailItems.uidValidity, uid: mailItems.uid })
    .from(mailFilings)
    .innerJoin(mailItems, and(eq(mailItems.id, mailFilings.mailItemId), eq(mailItems.organizationId, ctx.orgId)))
    .innerJoin(
      documents,
      and(
        eq(documents.id, mailFilings.documentId),
        eq(documents.organizationId, ctx.orgId),
        eq(documents.type, 'receipt'),
        ne(documents.location, 'trash'),
      ),
    )
    .where(and(eq(mailFilings.organizationId, ctx.orgId), eq(mailFilings.documentId, receiptId)));
  if (!row) return undefined;
  const filedFolder = await getSetting<string>(db, ctx, 'mail_filed_folder', 'RECEIVED');
  try {
    return await viaMailbox(async () => {
      let m: MailMessage | null = await mail.open({ folder: row.folder, uidValidity: row.uidValidity, uid: row.uid });
      if (m && m.key !== row.key) m = null;
      for (const folder of new Set([row.folder, filedFolder])) {
        if (m) break;
        const ref = await mail.find(folder, row.key);
        m = ref ? await mail.open(ref) : null;
      }
      return m?.text;
    }, RECEIPT_EMAIL_LIMIT_MS);
  } catch {
    return undefined;
  }
}
