import { and, desc, eq, sql } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client.ts';
import { auditEntries, users, vendors } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';

export type AuditEntry = typeof auditEntries.$inferSelect;

// Audit entries are never updated or deleted, so nothing sensitive may go in at all.
// Exact keys only (case-insensitive): a loose pattern would silently drop harmless keys such as "cardinality".
const SENSITIVE_KEYS = new Set(
  [
    'password',
    'passwd',
    'passwordHash',
    'password_hash',
    'newPassword',
    'currentPassword',
    'token',
    'tokenHash',
    'token_hash',
    'secret',
    'apiKey',
    'api_key',
    'privateKey',
    'private_key',
    'cardNumber',
    'card_number',
    'cvv',
    'cvc',
    'securityCode',
    'security_code',
    'expiry',
    'expiryDate',
    'expiry_date',
  ].map((k) => k.toLowerCase()),
);

function isPlainObject(v: object): boolean {
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

// `ancestors` holds the objects on the current path, so only a true cycle becomes '[circular]'.
function scrub(value: unknown, ancestors = new WeakSet<object>()): unknown {
  if (value instanceof Date) return value.toISOString();
  if (value === null || typeof value !== 'object') return value;
  const isArray = Array.isArray(value);
  if (!isArray && !isPlainObject(value)) return value; // Map, Buffer, class instances: left as they are
  if (ancestors.has(value)) return '[circular]';
  ancestors.add(value);
  try {
    if (isArray) return value.map((v) => scrub(v, ancestors));
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([key]) => !SENSITIVE_KEYS.has(key.toLowerCase()))
        .map(([key, v]) => [key, scrub(v, ancestors)]),
    );
  } finally {
    ancestors.delete(value);
  }
}

/** Call inside the same transaction as the change it describes. */
export async function recordAudit(
  tx: Tx,
  ctx: Ctx,
  e: {
    action: string;
    entityType: string;
    entityId: string;
    summary: string;
    before?: unknown;
    after?: unknown;
    /** The vendor this change is about, if any; lets the trail be filtered by vendor. */
    vendorId?: string | null;
  },
): Promise<void> {
  await tx.insert(auditEntries).values({
    organizationId: ctx.orgId,
    userId: ctx.user.id,
    userName: ctx.user.name,
    action: e.action,
    entityType: e.entityType,
    entityId: e.entityId,
    summary: e.summary,
    before: e.before === undefined ? null : scrub(e.before),
    after: e.after === undefined ? null : scrub(e.after),
    vendorId: e.vendorId ?? null,
  });
}

/** The name shown for changes made by the server's own commands, which have no signed-in person. */
export const SERVER_COMMAND = 'Server command';
/** The name shown for a sign-in wait starting: no person did it, and the person waiting must not look like the actor. */
export const SIGN_IN_ACTOR = 'Sign-in slowdown';

/** For changes with no signed-in person (the emergency command, a sign-in wait): no user id, and a fixed name ("Server command" unless told otherwise). Call inside the same transaction as the change. */
export async function recordSystemAudit(
  tx: Tx,
  orgId: string,
  e: { action: string; entityType: string; entityId: string; summary: string; before?: unknown; after?: unknown },
  actorName: string = SERVER_COMMAND,
): Promise<void> {
  await tx.insert(auditEntries).values({
    organizationId: orgId,
    userId: null,
    userName: actorName,
    action: e.action,
    entityType: e.entityType,
    entityId: e.entityId,
    summary: e.summary,
    before: e.before === undefined ? null : scrub(e.before),
    after: e.after === undefined ? null : scrub(e.after),
    vendorId: null,
  });
}

export type AuditRow = AuditEntry & { vendorName: string | null };

/**
 * Admin only, newest first. `from` and `to` are YYYY-MM-DD days, both included, read in the database's
 * timezone. They go straight into the query, so routes must validate them as YYYY-MM-DD with Zod first.
 */
export async function listAudit(
  db: Db,
  ctx: Ctx,
  filter: { userId?: string; action?: string; vendorId?: string; from?: string; to?: string; limit?: number },
): Promise<AuditRow[]> {
  requireAdmin(ctx);
  const conditions = [eq(auditEntries.organizationId, ctx.orgId)];
  if (filter.userId) conditions.push(eq(auditEntries.userId, filter.userId));
  if (filter.action) conditions.push(eq(auditEntries.action, filter.action));
  if (filter.vendorId) conditions.push(eq(auditEntries.vendorId, filter.vendorId));
  if (filter.from) conditions.push(sql`${auditEntries.at} >= ${filter.from}::date`);
  if (filter.to) conditions.push(sql`${auditEntries.at} < ${filter.to}::date + 1`);
  const rows = await db
    .select({ entry: auditEntries, vendorName: vendors.name })
    .from(auditEntries)
    .leftJoin(vendors, and(eq(vendors.id, auditEntries.vendorId), eq(vendors.organizationId, ctx.orgId)))
    .where(and(...conditions))
    .orderBy(desc(auditEntries.at), desc(auditEntries.createdAt))
    .limit(filter.limit ?? 200);
  return rows.map((r) => ({ ...r.entry, vendorName: r.vendorName }));
}

/** What the audit page offers in its drop-downs: this organization's people and vendors (A to Z), and the actions recorded so far. */
export async function listAuditFilters(
  db: Db,
  ctx: Ctx,
): Promise<{ users: { id: string; name: string }[]; vendors: { id: string; name: string }[]; actions: string[] }> {
  requireAdmin(ctx);
  const [people, vendorRows, actionRows] = await Promise.all([
    db
      .select({ id: users.id, name: users.displayName })
      .from(users)
      .where(eq(users.organizationId, ctx.orgId))
      .orderBy(sql`lower(${users.displayName})`),
    db
      .select({ id: vendors.id, name: vendors.name })
      .from(vendors)
      .where(eq(vendors.organizationId, ctx.orgId))
      .orderBy(sql`lower(${vendors.name})`),
    db
      .selectDistinct({ action: auditEntries.action })
      .from(auditEntries)
      .where(eq(auditEntries.organizationId, ctx.orgId))
      .orderBy(auditEntries.action),
  ]);
  return { users: people, vendors: vendorRows, actions: actionRows.map((r) => r.action) };
}

function requireAdmin(ctx: Ctx): void {
  if (ctx.user.role !== 'admin') throw new AppError('FORBIDDEN', 'Only an admin can see the audit trail.');
}
