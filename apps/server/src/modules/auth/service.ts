import { createHash, randomBytes } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { and, asc, eq } from 'drizzle-orm';
import type { Role, SessionUser } from '@manila/shared';
import type { Db } from '../../db/client.ts';
import { organizations, sessions, users } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';
import { recordAudit, recordSystemAudit, SIGN_IN_ACTOR } from '../audit/service.ts';
import { getSetting } from '../settings/service.ts';
import {
  assertNotWaiting,
  clearUsername,
  forgetStale,
  recordWrongPassword,
  secondsLeft,
  tooManyAttempts,
  usernameKey,
  waitWords,
  withSignInLock,
} from './throttle.ts';

export const SESSION_IDLE_KEY = 'session_idle_minutes';
const DEFAULT_IDLE_MINUTES = 30;

export type { SessionUser };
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
  const v = await getSetting<unknown>(db, { orgId }, SESSION_IDLE_KEY, null);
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

/** Where the server's own log lines go (the route passes the request's logger). */
export type SignInLog = (info: Record<string, unknown>, message: string) => void;

/**
 * Returns the new session token (for the cookie) and the signed-in user. Failures are all the same 401, except that
 * a username or address that is waiting gets the same 429 whether or not the username exists. The wait is checked
 * before the password, so the right password is refused too while a wait is on.
 * `replaceSession` is the session the request already had, if any; it is deleted in the same transaction.
 */
export async function login(
  db: Db,
  input: { username: string; password: string },
  address: string,
  replaceSession?: Auth,
  log?: SignInLog,
): Promise<{ token: string; user: SessionUser }> {
  const typed = usernameKey(input.username);
  // Taken before anything else, so tries are handled in the order they arrive and a burst cannot slip past the wait.
  return withSignInLock(address, typed, () => loginLocked(db, input.password, typed, address, replaceSession, log));
}

async function loginLocked(
  db: Db,
  password: string,
  typed: string,
  address: string,
  replaceSession: Auth | undefined,
  log: SignInLog | undefined,
): Promise<{ token: string; user: SessionUser }> {
  const orgId = await loginOrgId(db);
  if (orgId) await assertNotWaiting(db, orgId, typed, address, new Date());
  const [user] = orgId
    ? await db
        .select()
        .from(users)
        .where(and(eq(users.organizationId, orgId), eq(users.username, typed)))
    : [];
  const passwordOk = await passwordMatches(user ? user.passwordHash : await getDummyHash(), password);
  if (!user || !passwordOk || !user.active) {
    if (orgId) await countWrongPassword(db, orgId, user, typed, address, log);
    throw badLogin();
  }

  const token = randomBytes(32).toString('base64url');
  const ctx: Ctx = { orgId: user.organizationId, user: { id: user.id, name: user.displayName, role: user.role } };
  await db.transaction(async (tx) => {
    const failedTries = await clearUsername(tx, user.organizationId, typed, new Date());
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
      summary:
        failedTries > 0
          ? `${user.displayName} signed in after ${failedTries} wrong ${failedTries === 1 ? 'password' : 'passwords'}`
          : `${user.displayName} signed in`,
      ...(failedTries > 0 ? { after: { failedTries } } : {}),
    });
  });
  return { token, user: { id: user.id, displayName: user.displayName, role: user.role } };
}

/**
 * Counts one wrong password (username and address) and, when it starts a wait, says so: an audit entry for a known
 * username, the server log for an unknown username or an address. Always ends in an error: 429 if a wait started, else the plain 401.
 */
async function countWrongPassword(
  db: Db,
  orgId: string,
  user: typeof users.$inferSelect | undefined,
  typed: string,
  address: string,
  log: SignInLog | undefined,
): Promise<void> {
  const now = new Date();
  const counters = await db.transaction(async (tx) => {
    const c = await recordWrongPassword(tx, orgId, typed, address, now);
    if (user && c.username.blockedUntil) {
      const seconds = secondsLeft([c.username], now);
      await recordSystemAudit(
        tx,
        orgId,
        {
          action: 'auth.sign_in_paused',
          entityType: 'user',
          entityId: user.id,
          summary: `Sign-in for ${user.username} paused for ${waitWords(seconds)} after ${c.username.failures} wrong passwords`,
          after: { username: user.username, failedTries: c.username.failures, waitSeconds: seconds },
        },
        SIGN_IN_ACTOR,
      );
    }
    return c;
  });
  await forgetStale(db, orgId, now);
  if (!user) log?.({ typedUsername: typed, address }, 'Sign-in try with a username that does not exist');
  if (!user && counters.username.blockedUntil) {
    log?.(
      { typedUsername: typed, address, waitSeconds: secondsLeft([counters.username], now) },
      'Sign-in paused for a username that does not exist',
    );
  }
  if (counters.address.blockedUntil) {
    log?.({ address, waitSeconds: secondsLeft([counters.address], now) }, 'Sign-in paused for a network address');
  }
  const seconds = secondsLeft([counters.username, counters.address], now);
  if (seconds > 0) throw tooManyAttempts(seconds);
}

/**
 * Finds the signed-in person for a session token and counts the request as activity.
 * An expired session, or one whose user is gone or inactive, is deleted and gives null.
 */
export async function authenticate(db: Db, token: string): Promise<Auth | null> {
  const tokenHash = hashToken(token);
  // Documented exception to "every query filters by organization_id": the token is a 256-bit secret and finds the
  // organization, so there is none to filter by yet. Everything after this lookup is scoped to it.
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
