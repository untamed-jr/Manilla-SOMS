import { createHash, randomBytes } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { and, asc, eq } from 'drizzle-orm';
import type { Role } from '@manila/shared';
import type { Db } from '../../db/client.ts';
import { organizations, sessions, settings, users } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';
import { recordAudit } from '../audit/service.ts';

export const SESSION_IDLE_KEY = 'session_idle_minutes';
const DEFAULT_IDLE_MINUTES = 30;

export type SessionUser = { id: string; displayName: string; role: Role };
export type Auth = { ctx: Ctx; sessionId: string };

export function hashPassword(password: string): Promise<string> {
  return hash(password);
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

// Verified against when the username is unknown, so a wrong username costs about the same time as a wrong password.
// Built when the module loads; a failed attempt is dropped so it is retried rather than cached.
let dummyHash: Promise<string> | undefined = startDummyHash();
function startDummyHash(): Promise<string> {
  const p = hashPassword(randomBytes(16).toString('hex'));
  p.catch(() => {
    if (dummyHash === p) dummyHash = undefined;
  });
  return p;
}
function getDummyHash(): Promise<string> {
  dummyHash ??= startDummyHash();
  return dummyHash;
}

async function passwordMatches(storedHash: string, password: string): Promise<boolean> {
  try {
    return await verify(storedHash, password);
  } catch {
    return false;
  }
}

function badLogin(): AppError {
  return new AppError('UNAUTHENTICATED', 'The username or password is not right.');
}

async function idleMinutes(db: Db, orgId: string): Promise<number> {
  const [row] = await db
    .select({ value: settings.value })
    .from(settings)
    .where(and(eq(settings.organizationId, orgId), eq(settings.key, SESSION_IDLE_KEY)));
  const v = row?.value;
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : DEFAULT_IDLE_MINUTES;
}

/** Manila serves one organization per installation, so sign-in uses the first one. */
export async function loginOrgId(db: Db): Promise<string | null> {
  const [org] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .orderBy(asc(organizations.createdAt), asc(organizations.id))
    .limit(1);
  return org?.id ?? null;
}

/**
 * Returns the new session token (for the cookie) and the signed-in user. Failures are all the same 401.
 * `replaceSession` is the session the request already had, if any; it is deleted in the same transaction.
 */
export async function login(
  db: Db,
  input: { username: string; password: string },
  replaceSession?: Auth,
): Promise<{ token: string; user: SessionUser }> {
  const orgId = await loginOrgId(db);
  const [user] = orgId
    ? await db
        .select()
        .from(users)
        .where(and(eq(users.organizationId, orgId), eq(users.username, input.username.toLowerCase())))
    : [];
  const passwordOk = await passwordMatches(user ? user.passwordHash : await getDummyHash(), input.password);
  if (!user || !passwordOk || !user.active) throw badLogin();

  const token = randomBytes(32).toString('base64url');
  const ctx: Ctx = { orgId: user.organizationId, user: { id: user.id, name: user.displayName, role: user.role } };
  await db.transaction(async (tx) => {
    if (replaceSession) {
      await tx
        .delete(sessions)
        .where(and(eq(sessions.id, replaceSession.sessionId), eq(sessions.organizationId, replaceSession.ctx.orgId)));
    }
    const [session] = await tx
      .insert(sessions)
      .values({
        organizationId: user.organizationId,
        userId: user.id,
        tokenHash: hashToken(token),
        lastSeenAt: new Date(),
      })
      .returning({ id: sessions.id });
    await recordAudit(tx, ctx, {
      action: 'auth.login',
      entityType: 'session',
      entityId: session!.id,
      summary: `${user.displayName} signed in`,
    });
  });
  return { token, user: { id: user.id, displayName: user.displayName, role: user.role } };
}

/**
 * Finds the signed-in person for a session token and counts the request as activity.
 * An expired session, or one whose user is gone or inactive, is deleted and gives null.
 */
export async function authenticate(db: Db, token: string): Promise<Auth | null> {
  const tokenHash = hashToken(token);
  // The token is a 256-bit secret, so the organization is not known until the row is found; everything after is scoped.
  const [row] = await db
    .select({ session: sessions, user: users })
    .from(sessions)
    .innerJoin(users, and(eq(users.id, sessions.userId), eq(users.organizationId, sessions.organizationId)))
    .where(eq(sessions.tokenHash, tokenHash));
  if (!row) return null;

  const orgId = row.session.organizationId;
  const now = Date.now();
  const limitMs = (await idleMinutes(db, orgId)) * 60_000;
  const expired = now - row.session.lastSeenAt.getTime() > limitMs;
  if (expired || !row.user.active) {
    await db.delete(sessions).where(and(eq(sessions.id, row.session.id), eq(sessions.organizationId, orgId)));
    return null;
  }
  await db
    .update(sessions)
    .set({ lastSeenAt: new Date(now) })
    .where(and(eq(sessions.id, row.session.id), eq(sessions.organizationId, orgId)));
  return {
    sessionId: row.session.id,
    ctx: {
      orgId,
      user: { id: row.user.id, name: row.user.displayName, role: row.user.role },
    },
  };
}

export async function logout(db: Db, ctx: Ctx, sessionId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.delete(sessions).where(and(eq(sessions.id, sessionId), eq(sessions.organizationId, ctx.orgId)));
    await recordAudit(tx, ctx, {
      action: 'auth.logout',
      entityType: 'session',
      entityId: sessionId,
      summary: `${ctx.user.name} signed out`,
    });
  });
}
