import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { calendarDate } from '@manila/shared';
import type { Db, Tx } from '../../db/client.ts';
import { settings } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';
import { recordAudit } from '../audit/service.ts';

/** Every setting an installation can have: how its value is checked, and what applies until an admin sets it. */
const KNOWN = {
  viewers_see_open_bills: { schema: z.boolean(), fallback: false },
  session_idle_minutes: { schema: z.number().int().min(1).max(1440), fallback: 30 },
  /** The day (YYYY-MM-DD) the admin last answered the "clear the Trash?" question; null until then. */
  trash_prompt_last_answered: {
    schema: calendarDate.nullable(),
    fallback: null,
  },
  /** Move an email to the filed folder after it is filed from the tray (spec 6.2). */
  mail_auto_move: { schema: z.boolean(), fallback: true },
  /** The mailbox folder a filed email moves to. */
  mail_filed_folder: { schema: z.string().min(1).max(200), fallback: 'RECEIVED' },
  /** Where "Forward to rehab" sends an invoice (spec 6.4); null until an admin types it. */
  rehab_forward_address: { schema: z.email().max(254).nullable(), fallback: null },
} as const;

export type SettingKey = keyof typeof KNOWN;
export const SETTING_KEYS = Object.keys(KNOWN) as SettingKey[];

export function isSettingKey(key: string): key is SettingKey {
  return Object.hasOwn(KNOWN, key);
}

/** The stored value for this organization, or `fallback` when none is stored. Reads only; works inside or outside a transaction. */
export async function getSetting<T>(db: Db | Tx, ctx: Pick<Ctx, 'orgId'>, key: string, fallback: T): Promise<T> {
  const [row] = await db
    .select({ value: settings.value })
    .from(settings)
    .where(and(eq(settings.organizationId, ctx.orgId), eq(settings.key, key)));
  return row ? (row.value as T) : fallback;
}

/** Every known setting for this organization. A stored value that is not valid for its key counts as unset. */
export async function getAllSettings(db: Db, ctx: Ctx): Promise<Record<SettingKey, unknown>> {
  if (ctx.user.role !== 'admin') throw new AppError('FORBIDDEN', 'Only an admin can see the settings.');
  const rows = await db.select({ key: settings.key, value: settings.value }).from(settings).where(eq(settings.organizationId, ctx.orgId));
  const stored = new Map(rows.map((r) => [r.key, r.value]));
  return Object.fromEntries(
    SETTING_KEYS.map((k) => {
      const parsed = KNOWN[k].schema.safeParse(stored.get(k));
      return [k, parsed.success ? parsed.data : KNOWN[k].fallback];
    }),
  ) as Record<SettingKey, unknown>;
}

/** Admin only. The value must be valid for its key. `before` in the audit entry is what applied until now (stored or default). */
export async function setSetting(tx: Tx, ctx: Ctx, key: string, value: unknown): Promise<void> {
  if (ctx.user.role !== 'admin') throw new AppError('FORBIDDEN', 'Only an admin can change the settings.');
  if (!isSettingKey(key)) throw new AppError('VALIDATION', 'That setting does not exist.');
  const parsed = KNOWN[key].schema.safeParse(value);
  if (!parsed.success) throw new AppError('VALIDATION', 'That value is not valid for this setting.', parsed.error.issues);

  const [existing] = await tx
    .select({ value: settings.value })
    .from(settings)
    .where(and(eq(settings.organizationId, ctx.orgId), eq(settings.key, key)))
    .for('update');
  const stored = KNOWN[key].schema.safeParse(existing?.value);
  const before = stored.success ? stored.data : KNOWN[key].fallback;

  // A JSON null must be written as JSON, not as a missing value (the column is NOT NULL).
  const jsonValue = parsed.data === null ? sql`'null'::jsonb` : parsed.data;
  const [row] = await tx
    .insert(settings)
    .values({ organizationId: ctx.orgId, key, value: jsonValue })
    .onConflictDoUpdate({ target: [settings.organizationId, settings.key], set: { value: jsonValue } })
    .returning({ id: settings.id });
  await recordAudit(tx, ctx, {
    action: 'setting.update',
    entityType: 'setting',
    entityId: row!.id,
    summary: `${ctx.user.name} changed the setting ${key}`,
    before,
    after: parsed.data,
  });
}
