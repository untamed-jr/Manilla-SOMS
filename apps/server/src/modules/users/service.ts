import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { ROLES, type Role } from '@manila/shared';
import type { Db, Tx } from '../../db/client.ts';
import { sessions, users } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';
import { recordAudit } from '../audit/service.ts';
import { hashPassword } from '../auth/service.ts';
import { anyAddressWaiting, resetEverything, resetUsername, waitingUsernames } from '../auth/throttle.ts';

export const MIN_PASSWORD_LENGTH = 12;

export const usernameSchema = z.string().trim().toLowerCase().min(1).max(100);
export const passwordSchema = z
  .string()
  .min(MIN_PASSWORD_LENGTH, `Passwords need at least ${MIN_PASSWORD_LENGTH} characters.`)
  .max(1000);
const roleSchema = z.enum(ROLES);

export const createUserInput = z.object({
  username: usernameSchema,
  displayName: z.string().trim().min(1).max(200),
  password: passwordSchema,
  role: roleSchema,
});
export type CreateUserInput = z.infer<typeof createUserInput>;

export const updateUserInput = z
  .object({
    displayName: z.string().trim().min(1).max(200).optional(),
    role: roleSchema.optional(),
    active: z.boolean().optional(),
    password: passwordSchema.optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Nothing to change.' });
export type UpdateUserInput = z.infer<typeof updateUserInput>;

/** What leaves the server about a user. Never includes the password hash. */
export type PublicUser = { id: string; username: string; displayName: string; role: Role; active: boolean; createdAt: Date };
/** What the Users screen gets: a person, and until when their sign-in is waiting (null when it is not). */
export type ListedUser = PublicUser & { signInPausedUntil: Date | null };

type UserRow = typeof users.$inferSelect;

function toPublic(u: UserRow): PublicUser {
  return { id: u.id, username: u.username, displayName: u.displayName, role: u.role, active: u.active, createdAt: u.createdAt };
}

/** The fields an audit entry may describe. Passwords and hashes are never included. */
function auditView(u: UserRow) {
  return { username: u.username, displayName: u.displayName, role: u.role, active: u.active };
}

function requireAdmin(ctx: Ctx): void {
  if (ctx.user.role !== 'admin') throw new AppError('FORBIDDEN', 'Only an admin can manage users.');
}

export const DUPLICATE_USERNAME = 'That username is already in use.';

function isUniqueViolation(e: unknown): boolean {
  const err = e as { code?: string; cause?: { code?: string } } | null;
  return err?.code === '23505' || err?.cause?.code === '23505';
}

export async function listUsers(db: Db, ctx: Ctx): Promise<{ users: ListedUser[]; addressesPaused: boolean }> {
  requireAdmin(ctx);
  const rows = await db
    .select()
    .from(users)
    .where(eq(users.organizationId, ctx.orgId))
    .orderBy(asc(users.username));
  const now = new Date();
  const waiting = await waitingUsernames(db, ctx.orgId, rows.map((u) => u.username), now);
  return {
    users: rows.map((u) => ({ ...toPublic(u), signInPausedUntil: waiting.get(u.username) ?? null })),
    addressesPaused: await anyAddressWaiting(db, ctx.orgId, now),
  };
}

/**
 * Clears every sign-in count and wait of the organization, usernames and network addresses (the same as the server's
 * `reset-sign-in --all`). For when a whole office, or everyone behind one proxy address, is waiting.
 */
export async function resetAllSignInWaits(db: Db, ctx: Ctx): Promise<void> {
  requireAdmin(ctx);
  await db.transaction(async (tx) => {
    await resetEverything(tx, ctx.orgId);
    await recordAudit(tx, ctx, {
      action: 'user.reset_sign_in',
      entityType: 'organization',
      entityId: ctx.orgId,
      summary: `${ctx.user.name} reset every sign-in wait`,
    });
  });
}

/** Clears one person's count of wrong passwords and any wait. The server's own reset command does the same for everyone. */
export async function resetSignInAttempts(db: Db, ctx: Ctx, id: string): Promise<void> {
  requireAdmin(ctx);
  await db.transaction(async (tx) => {
    const [person] = await tx
      .select({ id: users.id, username: users.username })
      .from(users)
      .where(and(eq(users.id, id), eq(users.organizationId, ctx.orgId)));
    if (!person) throw new AppError('NOT_FOUND', 'That user does not exist.');
    await resetUsername(tx, ctx.orgId, person.username);
    await recordAudit(tx, ctx, {
      action: 'user.reset_sign_in',
      entityType: 'user',
      entityId: person.id,
      summary: `${ctx.user.name} reset the sign-in attempts for ${person.username}`,
    });
  });
}

/** Inserts a user and its audit entry. Shared with the create-admin command, which has no signed-in admin. */
export async function insertUser(
  tx: Tx,
  orgId: string,
  input: CreateUserInput,
  passwordHash: string,
  auditCtx?: Ctx,
): Promise<UserRow> {
  const [dup] = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.organizationId, orgId), eq(users.username, input.username)));
  if (dup) throw new AppError('VALIDATION', DUPLICATE_USERNAME);
  const [row] = await tx
    .insert(users)
    .values({ organizationId: orgId, username: input.username, displayName: input.displayName, passwordHash, role: input.role })
    .returning();
  const ctx: Ctx = auditCtx ?? { orgId, user: { id: row!.id, name: row!.displayName, role: row!.role } };
  await recordAudit(tx, ctx, {
    action: 'user.create',
    entityType: 'user',
    entityId: row!.id,
    summary: `${ctx.user.name} created the ${row!.role} account ${row!.username}`,
    after: auditView(row!),
  });
  return row!;
}

export async function createUser(db: Db, ctx: Ctx, input: CreateUserInput): Promise<PublicUser> {
  requireAdmin(ctx);
  const passwordHash = await hashPassword(input.password);
  try {
    const row = await db.transaction((tx) => insertUser(tx, ctx.orgId, input, passwordHash, ctx));
    return toPublic(row);
  } catch (e) {
    // Two requests with the same new username at once: the unique index stops the second.
    if (isUniqueViolation(e)) throw new AppError('VALIDATION', DUPLICATE_USERNAME);
    throw e;
  }
}

export async function updateUser(db: Db, ctx: Ctx, id: string, input: UpdateUserInput): Promise<PublicUser> {
  requireAdmin(ctx);
  const passwordHash = input.password === undefined ? undefined : await hashPassword(input.password);
  return db.transaction(async (tx) => {
    // Lock every active admin (in a fixed order) so two requests cannot each remove a different admin
    // and leave none: the second waits here, then sees the first one's result.
    const admins = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.organizationId, ctx.orgId), eq(users.role, 'admin'), eq(users.active, true)))
      .orderBy(asc(users.id))
      .for('update');

    const [before] = await tx
      .select()
      .from(users)
      .where(and(eq(users.id, id), eq(users.organizationId, ctx.orgId)))
      .for('update');
    if (!before) throw new AppError('NOT_FOUND', 'That user does not exist.');

    const removesAdmin =
      before.role === 'admin' && before.active && (input.role === 'filer' || input.role === 'viewer' || input.active === false);
    if (removesAdmin && admins.length <= 1) {
      throw new AppError('VALIDATION', 'There must always be at least one active admin.');
    }

    const changes: Partial<Pick<UserRow, 'displayName' | 'role' | 'active' | 'passwordHash'>> = {};
    if (input.displayName !== undefined) changes.displayName = input.displayName;
    if (input.role !== undefined) changes.role = input.role;
    if (input.active !== undefined) changes.active = input.active;
    if (passwordHash !== undefined) changes.passwordHash = passwordHash;

    const [after] = await tx
      .update(users)
      .set(changes)
      .where(and(eq(users.id, id), eq(users.organizationId, ctx.orgId)))
      .returning();

    if (input.active === false || passwordHash !== undefined) {
      await tx.delete(sessions).where(and(eq(sessions.userId, id), eq(sessions.organizationId, ctx.orgId)));
    }

    await recordAudit(tx, ctx, {
      action: 'user.update',
      entityType: 'user',
      entityId: id,
      summary: `${ctx.user.name} changed the account ${before.username}`,
      before: auditView(before),
      after: { ...auditView(after!), ...(passwordHash !== undefined ? { passwordChanged: true } : {}) },
    });
    return toPublic(after!);
  });
}
