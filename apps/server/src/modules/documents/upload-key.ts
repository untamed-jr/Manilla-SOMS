import { and, eq, sql } from 'drizzle-orm';
import { UPLOAD_KEY_REUSED_MESSAGE, type DocumentDto, type SplitPages } from '@manila/shared';
import type { Tx } from '../../db/client.ts';
import { documents } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';
import { loadDto } from './service.ts';

/**
 * Makes two requests with the same upload key take turns, held until the transaction ends, so the second one sees the
 * first one's document. It is the first lock an upload takes (before the content lock; see the plan's lock order).
 */
export async function lockUploadKey(tx: Tx, ctx: Ctx, key: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`upload-key:${ctx.orgId}:${key}`}, 0))`);
}

/** This organization's document saved with this upload key, wherever it now is (Trash included), or undefined. */
export async function findUpload(tx: Tx, ctx: Ctx, key: string): Promise<typeof documents.$inferSelect | undefined> {
  const [row] = await tx
    .select()
    .from(documents)
    .where(and(eq(documents.organizationId, ctx.orgId), eq(documents.uploadKey, key)))
    .limit(1);
  return row;
}

/**
 * For a request carrying an upload key: takes the key's lock, then looks for the document already saved with it. A
 * repeat by the same person with the same file gets that document back, and nothing is saved or recorded. The key
 * sent with a different file, or by another person, is refused. Undefined means the key is free: save as usual.
 * `sha256` is the uploaded file's fingerprint; for a part split from it (`split`), the repeat must name the same original
 * and the same pages, and a whole file never matches a part or the other way round.
 */
export async function earlierUpload(
  tx: Tx,
  ctx: Ctx,
  key: string,
  sha256: string,
  split: SplitPages | null = null,
): Promise<DocumentDto | undefined> {
  await lockUploadKey(tx, ctx, key);
  const found = await findUpload(tx, ctx, key);
  if (!found) return undefined;
  const same = split
    ? found.splitFromSha256 === sha256 && found.splitFirstPage === split.first && found.splitLastPage === split.last
    : found.splitFromSha256 === null && found.sha256 === sha256;
  if (found.createdBy !== ctx.user.id || !same) throw new AppError('VALIDATION', UPLOAD_KEY_REUSED_MESSAGE);
  return loadDto(tx, ctx, found.id);
}
