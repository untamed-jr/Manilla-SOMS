import { describe, it, expect } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { createTestDb, TEST_ORG_ID } from '../test/helpers.ts';
import { auditEntries, folders, organizations, vendors } from './schema.ts';

function sampleAudit() {
  return {
    organizationId: TEST_ORG_ID,
    userName: 'Admin User',
    action: 'folder.rename',
    entityType: 'folder',
    entityId: 'f1',
    summary: 'Renamed folder',
  };
}

describe('database schema', () => {
  it('applies migrations and seeds one organization', async () => {
    const db = await createTestDb();
    const rows = await db.select().from(organizations);
    expect(rows.length).toBe(1);
    expect(rows[0]?.id).toBe(TEST_ORG_ID);
  });

  it('refuses to change audit entries', async () => {
    const db = await createTestDb();
    const [row] = await db.insert(auditEntries).values(sampleAudit()).returning();
    await expect(
      db.update(auditEntries).set({ summary: 'x' }).where(eq(auditEntries.id, row!.id)),
    ).rejects.toThrow();
    await expect(db.delete(auditEntries).where(eq(auditEntries.id, row!.id))).rejects.toThrow();
  });

  it('refuses to empty the audit trail with TRUNCATE', async () => {
    const db = await createTestDb();
    await db.insert(auditEntries).values(sampleAudit());
    await expect(db.execute(sql`truncate table audit_entries`)).rejects.toThrow();
    await expect(db.execute(sql`truncate table audit_entries, folders`)).rejects.toThrow();
    expect(await db.select().from(auditEntries)).toHaveLength(1);
  });

  it('allows only one vendor folder per vendor per year', async () => {
    const db = await createTestDb();
    const [vendor] = await db
      .insert(vendors)
      .values({ organizationId: TEST_ORG_ID, name: 'Permobil', nameKey: 'permobil' })
      .returning();
    const folder = { organizationId: TEST_ORG_ID, year: 2026, title: 'Permobil', vendorId: vendor!.id };
    await db.insert(folders).values(folder);
    await expect(db.insert(folders).values(folder)).rejects.toThrow();
    await db.insert(folders).values({ ...folder, year: 2027 });
  });

  it('lets custom folders without a vendor repeat in the same year', async () => {
    const db = await createTestDb();
    const custom = { organizationId: TEST_ORG_ID, year: 2026, title: 'Misc', vendorId: null };
    await db.insert(folders).values(custom);
    await db.insert(folders).values(custom);
    expect((await db.select().from(folders)).length).toBe(2);
  });
});
