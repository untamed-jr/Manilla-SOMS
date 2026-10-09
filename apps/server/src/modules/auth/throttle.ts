import { and, eq, gt, inArray, lt, or, sql } from 'drizzle-orm';
import type { Db } from '../../db/client.ts';
import { signInThrottles } from '../../db/schema.ts';
import { AppError } from '../../lib/errors.ts';

/** Wrong passwords in a row that start a wait, for one username and for one network address. */
export const USERNAME_LIMIT = 5;
export const ADDRESS_LIMIT = 20;
/** The first wait. Each further wrong password after a wait doubles it, up to the longest wait. */
export const FIRST_WAIT_SECONDS = 30;
export const LONGEST_WAIT_SECONDS = 15 * 60;
/** Wrong passwords are forgotten after this long without a new one. */
export const FORGET_AFTER_MS = 60 * 60_000;

type Kind = 'username' | 'address';
export type Counter = { failures: number; blockedUntil: Date | null };

const LIMITS: Record<Kind, number> = { username: USERNAME_LIMIT, address: ADDRESS_LIMIT };
const t = signInThrottles;

/** "30 seconds" under a minute; whole minutes (rounded up) from 60 seconds. */
export function waitWords(seconds: number): string {
  if (seconds < 60) return seconds === 1 ? '1 second' : `${seconds} seconds`;
  const minutes = Math.ceil(seconds / 60);
  return minutes === 1 ? '1 minute' : `${minutes} minutes`;
}

export function tooManyAttempts(seconds: number): AppError {
  return new AppError('TOO_MANY_ATTEMPTS', `Too many wrong passwords. Please wait ${waitWords(seconds)} and try again.`, {
    retryAfterSeconds: seconds,
  });
}

/** The typed username the way sign-in matches it. Counters use this as their key, so spelling variants share one count. */
export function usernameKey(typed: string): string {
  return typed.trim().toLowerCase();
}

/** Seconds left on the longest wait that applies, rounded up, or 0 when neither is waiting. */
export function secondsLeft(counters: Pick<Counter, 'blockedUntil'>[], now: Date): number {
  const ends = counters.flatMap((c) => (c.blockedUntil ? [c.blockedUntil.getTime()] : []));
  const left = Math.max(0, ...ends) - now.getTime();
  return left > 0 ? Math.ceil(left / 1000) : 0;
}

/** Refuses with TOO_MANY_ATTEMPTS while the typed username or the address is waiting. Called before the password is checked. */
export async function assertNotWaiting(db: Db, orgId: string, username: string, address: string, now: Date): Promise<void> {
  const rows = await db
    .select({ blockedUntil: t.blockedUntil })
    .from(t)
    .where(
      and(
        eq(t.organizationId, orgId),
        or(and(eq(t.kind, 'username'), eq(t.key, username)), and(eq(t.kind, 'address'), eq(t.key, address))),
      ),
    );
  const seconds = secondsLeft(rows, now);
  if (seconds > 0) throw tooManyAttempts(seconds);
}

/**
 * Counts one wrong password with a single atomic upsert (so two at once count as two). A count whose last wrong
 * password is over an hour old starts again at 1. The wait is set in the same statement.
 */
async function recordOne(db: Db, orgId: string, kind: Kind, key: string, now: Date): Promise<Counter> {
  const limit = sql.raw(String(LIMITS[kind]));
  const stamp = sql`${now.toISOString()}::timestamptz`;
  const next = sql`(case when ${t.lastFailedAt} < ${stamp} - make_interval(secs => ${sql.raw(String(FORGET_AFTER_MS / 1000))}) then 1 else ${t.failures} + 1 end)`;
  const wait = sql`least(${sql.raw(String(LONGEST_WAIT_SECONDS))}, ${sql.raw(String(FIRST_WAIT_SECONDS))} * power(2, least(${next} - ${limit}, 20)))`;
  const [row] = await db
    .insert(t)
    .values({ organizationId: orgId, kind, key, failures: 1, lastFailedAt: now })
    .onConflictDoUpdate({
      target: [t.organizationId, t.kind, t.key],
      set: {
        failures: next,
        lastFailedAt: now,
        blockedUntil: sql`(case when ${next} >= ${limit} then ${stamp} + make_interval(secs => ${wait}) else null end)`,
      },
    })
    .returning({ failures: t.failures, blockedUntil: t.blockedUntil });
  return row!;
}

/** Counts a wrong password against the username and the address. Always the username first, so two requests cannot deadlock. */
export async function recordWrongPassword(
  db: Db,
  orgId: string,
  username: string,
  address: string,
  now: Date,
): Promise<{ username: Counter; address: Counter }> {
  const user = await recordOne(db, orgId, 'username', username, now);
  const addr = await recordOne(db, orgId, 'address', address, now);
  return { username: user, address: addr };
}

/**
 * Rows nobody has touched for an hour are forgotten anyway; this keeps typed garbage from piling up. It runs on its own,
 * after the counting has committed, and skips any row another request holds, so it can never wait on or deadlock with one.
 * Best effort: a failure here is not worth refusing a sign-in for.
 */
export async function forgetStale(db: Db, orgId: string, now: Date): Promise<void> {
  try {
    const stale = db
      .select({ id: t.id })
      .from(t)
      .where(and(eq(t.organizationId, orgId), lt(t.lastFailedAt, new Date(now.getTime() - FORGET_AFTER_MS))))
      .for('update', { skipLocked: true });
    await db.delete(t).where(and(eq(t.organizationId, orgId), inArray(t.id, stale)));
  } catch {
    // The rows are still ignored when read (they count from 1 again), so nothing depends on this.
  }
}

/**
 * Runs `work` as the only sign-in try for this network address and this username at that moment, so the wait check,
 * the password check and the counting are one step. Without it, a burst of tries sent together would all pass the wait
 * check before the first wrong password was counted, and every one of them would get its password checked.
 *
 * This is a lock inside one server process. Manila runs as one process (Plan 7 must not start a second one against the
 * same database without replacing this with a database lock). Always address first, then username, so tries cannot
 * wait on each other in a circle. Other addresses and usernames are not held up.
 */
export async function withSignInLock<T>(address: string, username: string, work: () => Promise<T>): Promise<T> {
  const releaseAddress = await acquire(`address:${address}`);
  try {
    const releaseUsername = await acquire(`username:${username}`);
    try {
      return await work();
    } finally {
      releaseUsername();
    }
  } finally {
    releaseAddress();
  }
}

const tails = new Map<string, Promise<void>>();
async function acquire(key: string): Promise<() => void> {
  const previous = tails.get(key) ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((resolve) => (release = resolve));
  const tail = previous.then(() => mine);
  tails.set(key, tail);
  await previous;
  return () => {
    release();
    if (tails.get(key) === tail) tails.delete(key);
  };
}

/** Whether any network address of this organization is waiting right now. */
export async function anyAddressWaiting(db: Db, orgId: string, now: Date): Promise<boolean> {
  const rows = await db
    .select({ blockedUntil: t.blockedUntil })
    .from(t)
    .where(and(eq(t.organizationId, orgId), eq(t.kind, 'address'), gt(t.blockedUntil, now)))
    .limit(1);
  return rows.length > 0;
}

/**
 * A successful sign-in forgets that username's count (not the address's, so signing in cannot wipe an address count).
 * Returns how many wrong passwords had been counted in the last hour.
 */
export async function clearUsername(db: Db, orgId: string, username: string, now: Date): Promise<number> {
  const [row] = await db
    .delete(t)
    .where(and(eq(t.organizationId, orgId), eq(t.kind, 'username'), eq(t.key, username)))
    .returning({ failures: t.failures, lastFailedAt: t.lastFailedAt });
  return row && row.lastFailedAt.getTime() >= now.getTime() - FORGET_AFTER_MS ? row.failures : 0;
}

/** Admin reset or emergency command for one username: its count and wait. Returns how many rows went. */
export async function resetUsername(db: Db, orgId: string, username: string): Promise<number> {
  const gone = await db
    .delete(t)
    .where(and(eq(t.organizationId, orgId), eq(t.kind, 'username'), eq(t.key, username)))
    .returning({ id: t.id });
  return gone.length;
}

/** Emergency command: every username and address of the organization. */
export async function resetEverything(db: Db, orgId: string): Promise<number> {
  const gone = await db.delete(t).where(eq(t.organizationId, orgId)).returning({ id: t.id });
  return gone.length;
}

/** Usernames of this organization that are waiting right now, with when the wait ends. */
export async function waitingUsernames(db: Db, orgId: string, usernames: string[], now: Date): Promise<Map<string, Date>> {
  if (usernames.length === 0) return new Map();
  const rows = await db
    .select({ key: t.key, blockedUntil: t.blockedUntil })
    .from(t)
    .where(and(eq(t.organizationId, orgId), eq(t.kind, 'username'), inArray(t.key, usernames)));
  return new Map(rows.flatMap((r) => (r.blockedUntil && r.blockedUntil.getTime() > now.getTime() ? [[r.key, r.blockedUntil] as const] : [])));
}
