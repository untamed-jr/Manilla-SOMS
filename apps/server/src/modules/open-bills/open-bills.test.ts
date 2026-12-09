import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { auditEntries, documents, organizations, settings, vendors } from '../../db/schema.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';
import { normalizeInvoiceNumber, normalizeVendorName } from '@manila/shared';

type T = Awaited<ReturnType<typeof createTestApp>>;
type Who = Awaited<ReturnType<T['as']>>;
let t: T;
let admin: Who;
let filer: Who;
let viewer: Who;

beforeEach(async () => {
  vendorIds.clear();
  t = await createTestApp();
  admin = await t.as('admin');
  filer = await t.as('filer');
  viewer = await t.as('viewer');
});
afterEach(async () => {
  await t.close();
});

const vendorIds = new Map<string, string>();
async function vendor(name: string, orgId = TEST_ORG_ID): Promise<string> {
  const k = `${orgId}:${name}`;
  if (!vendorIds.has(k)) {
    const [v] = await t.db
      .insert(vendors)
      .values({ organizationId: orgId, name, nameKey: normalizeVendorName(name) })
      .returning();
    vendorIds.set(k, v!.id);
  }
  return vendorIds.get(k)!;
}

let n = 0;
async function bill(
  vendorName: string,
  invoiceNumber: string,
  o: {
    date?: string;
    po?: string | null;
    cents?: number | null;
    location?: 'open_bills' | 'unattached' | 'bundle' | 'folder' | 'trash';
    type?: 'invoice' | 'receipt' | 'credit_memo';
    orgId?: string;
  } = {},
) {
  const orgId = o.orgId ?? TEST_ORG_ID;
  const [d] = await t.db
    .insert(documents)
    .values({
      organizationId: orgId,
      sha256: `${'0'.repeat(63)}${(n++ % 10).toString()}`,
      mime: 'application/pdf',
      sizeBytes: 10,
      originalName: 'bill.pdf',
      type: o.type ?? 'invoice',
      vendorId: await vendor(vendorName, orgId),
      invoiceNumber,
      invoiceNumberKey: normalizeInvoiceNumber(invoiceNumber),
      docDate: o.date ?? '2027-01-05',
      poNumber: o.po ?? null,
      totalCents: o.cents ?? null,
      source: 'upload',
      location: o.location ?? 'open_bills',
      createdBy: admin.ctx.user.id,
    })
    .returning();
  return d!;
}

const list = (who: Pick<Who, 'inject'>, qs = '') => who.inject({ method: 'GET', url: `/api/open-bills${qs}` });
const numbers = (body: any) => body.groups.flatMap((g: any) => g.bills.map((x: any) => x.invoiceNumber));

describe('GET /api/open-bills', () => {
  it('requires sign-in', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/open-bills' });
    expect(res.statusCode).toBe(401);
  });

  it('lists only invoices whose location is open_bills', async () => {
    await bill('Palmwood', 'OPEN-1');
    await bill('Palmwood', 'FILED-1', { location: 'folder' });
    await bill('Palmwood', 'BUNDLED-1', { location: 'bundle' });
    await bill('Palmwood', 'TRASH-1', { location: 'trash' });
    await bill('Palmwood', 'RECEIPT-1', { type: 'receipt', location: 'unattached' });
    const body = (await list(filer)).json();
    expect(numbers(body)).toEqual(['OPEN-1']);
    expect(body).toMatchObject({ total: 1, shown: 1 });
    expect(body.vendors).toEqual([{ vendorId: await vendor('Palmwood'), vendorName: 'Palmwood', count: 1 }]);
  });

  it('groups by vendor A to Z, then date, then natural invoice number', async () => {
    await bill('palmwood', '100', { date: '2027-01-08' });
    await bill('Ironbark', '7', { date: '2027-01-10' });
    await bill('Palmwood Parts', '99', { date: '2027-01-08' });
    await bill('Ironbark', '12', { date: '2027-01-03' });
    await bill('Ironbark', 'INV-100', { date: '2027-02-01' });
    await bill('Ironbark', 'INV-99', { date: '2027-02-01' });
    const body = (await list(admin)).json();
    expect(body.groups.map((g: any) => g.vendorName)).toEqual(['Ironbark', 'palmwood', 'Palmwood Parts']);
    expect(body.groups[0].bills.map((x: any) => x.invoiceNumber)).toEqual(['12', '7', 'INV-99', 'INV-100']);
    expect(body.groups[0].bills[0]).toMatchObject({ vendorName: 'Ironbark', docDate: '2027-01-03', location: 'open_bills' });
    expect(body.vendors.map((v: any) => v.vendorName)).toEqual(['Ironbark', 'palmwood', 'Palmwood Parts']);
    expect(body.vendors[0].count).toBe(4);
  });

  it('returns zero counts and empty arrays when there are no open bills', async () => {
    expect((await list(admin)).json()).toEqual({ total: 0, shown: 0, vendors: [], groups: [] });
  });

  it('filters q across vendor, invoice number, PO number, ignoring case', async () => {
    await bill('Palmwood', 'A-1', { po: 'PO-777' });
    await bill('Ironbark', 'B-2', { po: 'xyz' });
    await bill('Ironbark', 'palm-3');
    const q = async (s: string) => numbers((await list(admin, `?q=${encodeURIComponent(s)}`)).json()).sort();
    expect(await q('PALM')).toEqual(['A-1', 'palm-3']);
    expect(await q('b-2')).toEqual(['B-2']);
    expect(await q('po-77')).toEqual(['A-1']);
    expect(await q('  nothing ')).toEqual([]);
    const body = (await list(admin, '?q=nothing')).json();
    expect(body).toMatchObject({ total: 3, shown: 0, groups: [] });
    expect(body.vendors).toHaveLength(2);
  });

  it('matches amounts however they are typed', async () => {
    await bill('Palmwood', 'A-1', { cents: 421000 });
    await bill('Palmwood', 'A-2', { cents: 42100 });
    await bill('Palmwood', 'A-3', { cents: 421050 });
    await bill('Palmwood', 'A-4', { cents: null });
    const q = async (s: string) => numbers((await list(admin, `?q=${encodeURIComponent(s)}`)).json());
    for (const s of ['4210', '4,210', '4210.00', '4,210.00', '$4,210.00', '$ 4210', '4210.0', '4210.']) {
      expect(await q(s), s).toEqual(['A-1']);
    }
    expect(await q('4,210.5')).toEqual(['A-3']);
    expect(await q('421.00')).toEqual(['A-2']);
    expect(await q('4210.000')).toEqual([]);
  });

  it("lists credit memos on top of their vendor's invoices and counts them", async () => {
    await bill('Palmwood', '7', { date: '2027-01-03', cents: 1000 });
    await bill('Palmwood', 'CM-2', { date: '2027-01-05', cents: -500, type: 'credit_memo' });
    await bill('Ironbark', '1', { date: '2027-01-01', cents: 100 });
    await bill('Palmwood', 'CM-10', { date: '2027-01-02', cents: -700, type: 'credit_memo' });
    await bill('Palmwood', 'CM-GONE', { cents: -700, type: 'credit_memo', location: 'folder' });
    const body = (await list(filer)).json();
    expect(numbers(body)).toEqual(['1', 'CM-10', 'CM-2', '7']);
    expect(body.groups.map((g: any) => g.vendorName)).toEqual(['Ironbark', 'Palmwood']);
    expect(body.groups[1].bills.map((b: any) => b.type)).toEqual(['credit_memo', 'credit_memo', 'invoice']);
    expect(body.groups[1].bills[0]).toMatchObject({ totalCents: -700, label: null, noPaymentReason: null });
    expect(body).toMatchObject({ total: 4, shown: 4 });
    expect(body.vendors).toEqual([
      expect.objectContaining({ vendorName: 'Ironbark', count: 1 }),
      expect.objectContaining({ vendorName: 'Palmwood', count: 3 }),
    ]);
  });

  it('puts a credit memo on top even when it is newer than the invoices', async () => {
    await bill('Palmwood', 'A', { date: '2026-01-01', cents: 1 });
    await bill('Palmwood', 'CM-1', { date: '2027-06-01', cents: -1, type: 'credit_memo' });
    expect(numbers((await list(filer)).json())).toEqual(['CM-1', 'A']);
  });

  it('finds a credit memo by amount with or without the minus sign', async () => {
    await bill('Palmwood', 'CM-1', { cents: -25000, type: 'credit_memo' });
    await bill('Palmwood', 'A-1', { cents: 421000 });
    await bill('Palmwood', 'A-2', { cents: 30000 });
    const q = async (s: string) => numbers((await list(admin, `?q=${encodeURIComponent(s)}`)).json());
    for (const s of ['250', '-250', '250.00', '-250.00', '$250', '-$250.00', '- 250', '-$ 250.0']) {
      expect(await q(s), s).toEqual(['CM-1']);
    }
    expect(await q('-4210')).toEqual(['A-1']);
    expect(await q('2500')).toEqual([]);
    expect(await q('--250')).toEqual([]);
  });

  it('finds a credit memo by its number and PO number', async () => {
    await bill('Palmwood', 'CM-55', { cents: -1, type: 'credit_memo', po: 'PO-9' });
    const q = async (s: string) => numbers((await list(admin, `?q=${s}`)).json());
    expect(await q('cm-55')).toEqual(['CM-55']);
    expect(await q('po-9')).toEqual(['CM-55']);
  });

  it("never lists another organization's credit memos", async () => {
    const [other] = await t.db.insert(organizations).values({ name: 'Other' }).returning();
    await bill('Palmwood', 'CM-THEIRS', { cents: -1, type: 'credit_memo', orgId: other!.id });
    expect(await list(filer).then((r) => r.json())).toMatchObject({ total: 0 });
  });

  it("does not list or count another organization's document even when it points at this organization's vendor", async () => {
    const mine = await bill('Palmwood', 'MINE-1');
    const [other] = await t.db.insert(organizations).values({ name: 'Other' }).returning();
    // The vendor foreign key is a single column, so the database allows this row; the query must still filter by organization.
    const { id: _id, createdAt: _c, ...rest } = mine;
    await t.db.insert(documents).values({ ...rest, organizationId: other!.id, invoiceNumber: 'THEIRS-1', type: 'invoice' });
    await t.db
      .insert(documents)
      .values({ ...rest, organizationId: other!.id, invoiceNumber: 'THEIRS-CM', type: 'credit_memo', totalCents: -5 });
    const body = (await list(admin)).json();
    expect(numbers(body)).toEqual(['MINE-1']);
    expect(body).toMatchObject({ total: 1, shown: 1 });
    expect(body.vendors).toEqual([expect.objectContaining({ count: 1 })]);
  });

  it('keeps exact duplicates in a stable order, by id', async () => {
    for (let i = 0; i < 6; i++) await bill('Palmwood', 'SAME', { date: '2027-01-05', cents: 100 });
    const ids = (await list(filer)).json().groups[0].bills.map((b: any) => b.id);
    expect(ids).toEqual([...ids].sort());
    expect(ids).toHaveLength(6);
  });

  it('treats % and _ in q literally', async () => {
    await bill('Palmwood', '50%-OFF');
    await bill('Palmwood', 'ABC');
    await bill('Palmwood', 'A_C');
    const q = async (s: string) => numbers((await list(admin, `?q=${encodeURIComponent(s)}`)).json());
    expect(await q('%')).toEqual(['50%-OFF']);
    expect(await q('A_C')).toEqual(['A_C']);
    expect(await q('_')).toEqual(['A_C']);
  });

  it('filters by vendorId and still reports every vendor count', async () => {
    await bill('Palmwood', 'P-1');
    await bill('Palmwood', 'P-2');
    await bill('Ironbark', 'I-1');
    const pid = await vendor('Palmwood');
    const body = (await list(admin, `?vendorId=${pid}`)).json();
    expect(numbers(body)).toEqual(['P-1', 'P-2']);
    expect(body).toMatchObject({ total: 3, shown: 2 });
    expect(body.vendors.map((v: any) => [v.vendorName, v.count])).toEqual([
      ['Ironbark', 1],
      ['Palmwood', 2],
    ]);
    const both = (await list(admin, `?vendorId=${pid}&q=P-2`)).json();
    expect(numbers(both)).toEqual(['P-2']);
    expect(both).toMatchObject({ total: 3, shown: 1 });
  });

  it('rejects a bad vendorId or a too-long q with VALIDATION', async () => {
    const a = await list(admin, '?vendorId=not-a-uuid');
    expect(a.statusCode).toBe(400);
    expect(a.json().error.code).toBe('VALIDATION');
    const b = await list(admin, `?q=${'x'.repeat(201)}`);
    expect(b.statusCode).toBe(400);
    expect(b.json().error.code).toBe('VALIDATION');
  });

  it("never shows another organization's bills", async () => {
    const [other] = await t.db.insert(organizations).values({ name: 'Other' }).returning();
    await bill('Palmwood', 'MINE-1');
    await bill('Palmwood', 'THEIRS-1', { orgId: other!.id });
    await bill('Zzz Vendor', 'THEIRS-2', { orgId: other!.id });
    const body = (await list(admin)).json();
    expect(numbers(body)).toEqual(['MINE-1']);
    expect(body.total).toBe(1);
    expect(body.vendors.map((v: any) => v.vendorName)).toEqual(['Palmwood']);
    const theirVendor = await vendor('Zzz Vendor', other!.id);
    expect(numbers((await list(admin, `?vendorId=${theirVendor}`)).json())).toEqual([]);
  });

  it('hides Open Bills from viewers by default', async () => {
    await bill('Palmwood', 'A-1');
    const res = await list(viewer);
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('FORBIDDEN');
    expect((await list(filer)).statusCode).toBe(200);
    expect((await list(admin)).statusCode).toBe(200);
  });

  it('shows Open Bills to viewers once the admin turns the setting on, and hides them again when it is off', async () => {
    await bill('Palmwood', 'A-1');
    const on = await admin.inject({ method: 'PUT', url: '/api/settings/viewers_see_open_bills', payload: { value: true } });
    expect(on.statusCode).toBe(200);
    const res = await list(viewer);
    expect(res.statusCode).toBe(200);
    expect(numbers(res.json())).toEqual(['A-1']);
    await admin.inject({ method: 'PUT', url: '/api/settings/viewers_see_open_bills', payload: { value: false } });
    expect((await list(viewer)).statusCode).toBe(403);
  });

  it("does not let another organization's setting open Open Bills to viewers", async () => {
    const [other] = await t.db.insert(organizations).values({ name: 'Other' }).returning();
    await t.db.insert(settings).values({ organizationId: other!.id, key: 'viewers_see_open_bills', value: true });
    expect((await list(viewer)).statusCode).toBe(403);
  });
});

describe('settings', () => {
  const get = (who: Pick<Who, 'inject'>) => who.inject({ method: 'GET', url: '/api/settings' });
  const put = (who: Pick<Who, 'inject'>, key: string, payload: unknown) =>
    who.inject({ method: 'PUT', url: `/api/settings/${key}`, payload: payload as object });

  it('gives an admin every known setting with defaults applied', async () => {
    const res = await get(admin);
    expect(res.statusCode).toBe(200);
    expect(res.json().settings).toEqual({
      viewers_see_open_bills: false,
      session_idle_minutes: 30,
      trash_prompt_last_answered: null,
      mail_auto_move: true,
      mail_filed_folder: 'RECEIVED',
      rehab_forward_address: null,
    });
  });

  it('keeps settings away from filers and viewers, and from signed-out callers', async () => {
    for (const who of [filer, viewer]) {
      expect((await get(who)).statusCode).toBe(403);
      const res = await put(who, 'viewers_see_open_bills', { value: true });
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('FORBIDDEN');
    }
    expect((await t.app.inject({ method: 'GET', url: '/api/settings' })).statusCode).toBe(401);
    expect(await t.db.select().from(settings)).toEqual([]);
  });

  it('changes a setting, shows it back, and audits before and after in the same step', async () => {
    const res = await put(admin, 'session_idle_minutes', { value: 45 });
    expect(res.statusCode).toBe(200);
    expect(res.json().settings.session_idle_minutes).toBe(45);
    expect((await get(admin)).json().settings.session_idle_minutes).toBe(45);
    await put(admin, 'session_idle_minutes', { value: 60 });
    const rows = await t.db.select().from(settings);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.value).toBe(60);
    const audits = (await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'setting.update'))).sort((a, b) =>
      JSON.stringify(a.after).localeCompare(JSON.stringify(b.after)),
    );
    expect(audits).toHaveLength(2);
    expect(audits.map((a) => [a.before, a.after])).toEqual(
      [
        [30, 45],
        [45, 60],
      ].sort((a, b) => JSON.stringify(a[1]).localeCompare(JSON.stringify(b[1]))),
    );
    expect(audits[0]).toMatchObject({ entityType: 'setting', userId: admin.ctx.user.id });
  });

  it.each([
    ['viewers_see_open_bills', { value: 'yes' }],
    ['viewers_see_open_bills', { value: 1 }],
    ['viewers_see_open_bills', {}],
    ['session_idle_minutes', { value: 0 }],
    ['session_idle_minutes', { value: 1441 }],
    ['session_idle_minutes', { value: 2.5 }],
    ['session_idle_minutes', { value: '30' }],
    ['no_such_setting', { value: true }],
  ])('refuses %s = %j with VALIDATION and changes nothing', async (key, payload) => {
    const res = await put(admin, key, payload);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION');
    expect(await t.db.select().from(settings)).toEqual([]);
    expect(await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'setting.update'))).toEqual([]);
  });

  it("keeps each organization's settings to itself", async () => {
    const [other] = await t.db.insert(organizations).values({ name: 'Other' }).returning();
    await t.db.insert(settings).values({ organizationId: other!.id, key: 'session_idle_minutes', value: 99 });
    expect((await get(admin)).json().settings.session_idle_minutes).toBe(30);
    await put(admin, 'session_idle_minutes', { value: 10 });
    const theirs = await t.db.select().from(settings).where(eq(settings.organizationId, other!.id));
    expect(theirs.map((r) => r.value)).toEqual([99]);
  });

  it('ignores stored values that are not valid for their key', async () => {
    await t.db.insert(settings).values({ organizationId: TEST_ORG_ID, key: 'viewers_see_open_bills', value: 'sure' });
    expect((await get(admin)).json().settings.viewers_see_open_bills).toBe(false);
    expect((await list(viewer)).statusCode).toBe(403);
  });
});
