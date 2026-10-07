import { and, desc, eq, sql } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client.ts';
import { auditEntries } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';

export type AuditEntry = typeof auditEntries.$inferSelect;

// Audit entries are never updated or deleted, so nothing sensitive may go in at all.
// Exact keys only (case-insensitive): a loose pattern would silently drop harmless keys such as "cardinality".
const SENSITIVE_KEYS = new Set(
  [
    'password', 'passwd', 'passwordHash', 'password_hash', 'newPassword', 'currentPassword',
    'token', 'tokenHash', 'token_hash', 'secret', 'apiKey', 'api_key', 'privateKey', 'private_key',
    'cardNumber', 'card_number', 'cvv', 'cvc', 'securityCode', 'security_code',
    'expiry', 'expiryDate', 'expiry_date',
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
  e: { action: string; entityType: string; entityId: string; summary: string; before?: unknown; after?: unknown },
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
  });
}

/**
 * Admin only, newest first. `from` and `to` are YYYY-MM-DD days, both included, read in the database's
 * timezone. They go straight into the query, so routes must validate them as YYYY-MM-DD with Zod first.
 */
export async function listAudit(
  db: Db,
  ctx: Ctx,
  filter: { userId?: string; action?: string; from?: string; to?: string; limit?: number },
): Promise<AuditEntry[]> {
  if (ctx.user.role !== 'admin') throw new AppError('FORBIDDEN', 'Only an admin can see the audit trail.');
  const conditions = [eq(auditEntries.organizationId, ctx.orgId)];
  if (filter.userId) conditions.push(eq(auditEntries.userId, filter.userId));
  if (filter.action) conditions.push(eq(auditEntries.action, filter.action));
  if (filter.from) conditions.push(sql`${auditEntries.at} >= ${filter.from}::date`);
  if (filter.to) conditions.push(sql`${auditEntries.at} < ${filter.to}::date + 1`);
  return db
    .select()
    .from(auditEntries)
    .where(and(...conditions))
    .orderBy(desc(auditEntries.at), desc(auditEntries.createdAt))
    .limit(filter.limit ?? 200);
}
