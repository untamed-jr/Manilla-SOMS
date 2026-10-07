import { and, eq, gte, isNotNull, lt, or, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { documents, folders } from '../../db/schema.ts';

/** A folder's year, title and vendor: plain values, or the columns of an aliased folders table. */
export type CarriedTarget = {
  year: number | AnyPgColumn;
  title: string | AnyPgColumn;
  vendorId: string | null | AnyPgColumn;
};

/**
 * The one rule for "this document is shown in that folder without being filed in it" (spec 5.1a). It is used to list
 * a folder's items and to count them (folder stats and the can-it-be-deleted check), so the three cannot drift apart.
 *
 * It is true for a document in the Cabinet that is Permanent, or was untagged in this year or later, and sits in a
 * folder (the `folders` table, which the query must join on documents.folder_id) of an EARLIER year with the same
 * vendor or the same title (ignoring case) as the target folder.
 */
export function carriedInto(orgId: string, target: CarriedTarget): SQL {
  const sameVendor = target.vendorId === null ? sql`false` : sql`${folders.vendorId} = ${target.vendorId}`;
  return and(
    eq(documents.organizationId, orgId),
    eq(folders.organizationId, orgId),
    eq(documents.location, 'folder'),
    sql`${folders.year} < ${target.year}`,
    or(sameVendor, sql`lower(${folders.title}) = lower(${target.title})`),
    or(
      eq(documents.permanent, true),
      and(isNotNull(documents.permanentUntilYear), sql`${documents.permanentUntilYear} >= ${target.year}`),
    ),
  )!;
}
