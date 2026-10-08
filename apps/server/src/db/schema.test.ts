import { describe, it, expect } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { createTestDb, TEST_ORG_ID } from '../test/helpers.ts';
import { auditEntries, documents, folders, organizations, users, vendors } from './schema.ts';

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

  describe('document rules the database enforces itself', () => {
    async function base() {
      const db = await createTestDb();
      const [u] = await db
        .insert(users)
        .values({ organizationId: TEST_ORG_ID, username: 'u', displayName: 'U', passwordHash: 'x', role: 'admin' })
        .returning();
      const row = (o: Partial<typeof documents.$inferInsert>): typeof documents.$inferInsert => ({
        organizationId: TEST_ORG_ID,
        sha256: 'a'.repeat(64),
        mime: 'application/pdf',
        sizeBytes: 1,
        originalName: 'a.pdf',
        type: 'invoice',
        source: 'upload',
        location: 'open_bills',
        createdBy: u!.id,
        ...o,
      });
      return { db, row };
    }

    it('accepts a credit memo below zero, and an invoice or receipt at $0.00 or above', async () => {
      const { db, row } = await base();
      await db.insert(documents).values(row({ type: 'credit_memo', totalCents: -1 }));
      await db.insert(documents).values(row({ type: 'invoice', totalCents: 0 }));
      await db.insert(documents).values(row({ type: 'receipt', totalCents: 500 }));
      // Rows from before totals were required still load: no total on a non-credit-memo is allowed.
      await db.insert(documents).values(row({ type: 'invoice', totalCents: null }));
    });

    it('refuses a positive credit memo and a negative invoice in the database itself', async () => {
      const { db, row } = await base();
      await expect(db.insert(documents).values(row({ type: 'credit_memo', totalCents: 100 }))).rejects.toThrow();
      await expect(db.insert(documents).values(row({ type: 'credit_memo', totalCents: 0 }))).rejects.toThrow();
      await expect(db.insert(documents).values(row({ type: 'credit_memo', totalCents: null }))).rejects.toThrow();
      await expect(db.insert(documents).values(row({ type: 'invoice', totalCents: -1 }))).rejects.toThrow();
      await expect(db.insert(documents).values(row({ type: 'receipt', totalCents: -1 }))).rejects.toThrow();
      await expect(db.insert(documents).values(row({ type: 'misc', totalCents: -1 }))).rejects.toThrow();
      expect(await db.select().from(documents)).toHaveLength(0);
    });

    it('knows the credit memo type, and no other new one', async () => {
      const { db, row } = await base();
      await expect(db.insert(documents).values(row({ type: 'memo' as never }))).rejects.toThrow();
    });

    it('refuses a label on anything but an other document', async () => {
      const { db, row } = await base();
      await db.insert(documents).values(row({ type: 'misc', label: 'W-9' }));
      await db.insert(documents).values(row({ type: 'misc', label: null }));
      for (const type of ['invoice', 'receipt'] as const) {
        await expect(db.insert(documents).values(row({ type, label: 'W-9' }))).rejects.toThrow();
      }
      await expect(db.insert(documents).values(row({ type: 'credit_memo', totalCents: -5, label: 'W-9' }))).rejects.toThrow();
    });

    it('keeps the no-payment reason well formed', async () => {
      const { db, row } = await base();
      await db.insert(documents).values(row({ noPayment: true }));
      await db.insert(documents).values(row({ noPayment: true, noPaymentReasonCode: 'card_refund' }));
      await db.insert(documents).values(row({ noPayment: true, noPaymentReasonCode: 'other', noPaymentReason: 'x'.repeat(120) }));
      const bad: Partial<typeof documents.$inferInsert>[] = [
        { noPaymentReasonCode: 'other' },
        { noPaymentReasonCode: 'other', noPaymentReason: '' },
        { noPaymentReasonCode: 'other', noPaymentReason: 'x'.repeat(121) },
        { noPaymentReasonCode: 'card_refund', noPaymentReason: 'text' },
        { noPaymentReason: 'text without a code' },
        { noPaymentReasonCode: 'cash' as never },
      ];
      for (const o of bad) await expect(db.insert(documents).values(row(o))).rejects.toThrow();
      expect(await db.select().from(documents)).toHaveLength(3);
    });
  });
});
