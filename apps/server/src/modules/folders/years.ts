import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client.ts';
import { folders, years } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';

export type YearSummary = { year: number; status: 'open' | 'closed'; folderCount: number };

/** Makes the year's drawer if it does not exist yet. Safe under concurrent calls. */
export async function ensureYear(tx: Tx, ctx: Ctx, year: number): Promise<void> {
  await tx.insert(years).values({ organizationId: ctx.orgId, year }).onConflictDoNothing();
}

/** Throws YEAR_CLOSED if the year is closed. Every change to a folder in a year goes through this. */
export async function requireYearOpen(tx: Tx, ctx: Ctx, year: number): Promise<void> {
  const [row] = await tx
    .select({ status: years.status })
    .from(years)
    .where(and(eq(years.organizationId, ctx.orgId), eq(years.year, year)));
  if (row?.status === 'closed') {
    throw new AppError('YEAR_CLOSED', `${year} is closed. An admin has to reopen it before it can be changed.`);
  }
}

export async function listYears(db: Db, ctx: Ctx): Promise<YearSummary[]> {
  const rows = await db.select().from(years).where(eq(years.organizationId, ctx.orgId)).orderBy(desc(years.year));
  const counts = await db
    .select({ year: folders.year, n: sql<number>`count(*)::int` })
    .from(folders)
    .where(and(eq(folders.organizationId, ctx.orgId), isNull(folders.archivedAt)))
    .groupBy(folders.year);
  const byYear = new Map(counts.map((c) => [c.year, c.n]));
  return rows.map((y) => ({ year: y.year, status: y.status, folderCount: byYear.get(y.year) ?? 0 }));
}
