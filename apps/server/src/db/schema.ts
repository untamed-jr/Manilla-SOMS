import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

const id = () => uuid('id').primaryKey().defaultRandom();
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const organizationId = () =>
  uuid('organization_id')
    .notNull()
    .references(() => organizations.id);

export const organizations = pgTable('organizations', {
  id: id(),
  createdAt: createdAt(),
  name: text('name').notNull(),
});

export const users = pgTable(
  'users',
  {
    id: id(),
    organizationId: organizationId(),
    createdAt: createdAt(),
    username: text('username').notNull(),
    displayName: text('display_name').notNull(),
    passwordHash: text('password_hash').notNull(),
    role: text('role').$type<'admin' | 'filer' | 'viewer'>().notNull(),
    active: boolean('active').notNull().default(true),
  },
  (t) => [
    uniqueIndex('users_org_username_uq').on(t.organizationId, t.username),
    check('users_username_lower', sql`${t.username} = lower(${t.username})`),
    check('users_role_valid', sql`${t.role} in ('admin', 'filer', 'viewer')`),
  ],
);

export const sessions = pgTable('sessions', {
  id: id(),
  organizationId: organizationId(),
  createdAt: createdAt(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id),
  tokenHash: text('token_hash').notNull().unique(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
});

export const settings = pgTable(
  'settings',
  {
    id: id(),
    organizationId: organizationId(),
    createdAt: createdAt(),
    key: text('key').notNull(),
    value: jsonb('value').notNull(),
  },
  (t) => [uniqueIndex('settings_org_key_uq').on(t.organizationId, t.key)],
);

export const vendors = pgTable(
  'vendors',
  {
    id: id(),
    organizationId: organizationId(),
    createdAt: createdAt(),
    name: text('name').notNull(),
    nameKey: text('name_key').notNull(),
  },
  (t) => [uniqueIndex('vendors_org_name_key_uq').on(t.organizationId, t.nameKey)],
);

export const vendorAliases = pgTable(
  'vendor_aliases',
  {
    id: id(),
    organizationId: organizationId(),
    createdAt: createdAt(),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id),
    aliasKey: text('alias_key').notNull(),
  },
  (t) => [uniqueIndex('vendor_aliases_org_alias_key_uq').on(t.organizationId, t.aliasKey)],
);

export const years = pgTable(
  'years',
  {
    id: id(),
    organizationId: organizationId(),
    createdAt: createdAt(),
    year: integer('year').notNull(),
    status: text('status').$type<'open' | 'closed'>().notNull().default('open'),
  },
  (t) => [
    uniqueIndex('years_org_year_uq').on(t.organizationId, t.year),
    check('years_status_valid', sql`${t.status} in ('open', 'closed')`),
  ],
);

export const folders = pgTable(
  'folders',
  {
    id: id(),
    organizationId: organizationId(),
    createdAt: createdAt(),
    year: integer('year').notNull(),
    title: text('title').notNull(),
    vendorId: uuid('vendor_id').references(() => vendors.id),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('folders_org_year_vendor_uq')
      .on(t.organizationId, t.year, t.vendorId)
      .where(sql`${t.vendorId} is not null`),
  ],
);

export const bundles = pgTable(
  'bundles',
  {
    id: id(),
    organizationId: organizationId(),
    createdAt: createdAt(),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendors.id),
    folderId: uuid('folder_id')
      .notNull()
      .references(() => folders.id),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
  },
  (t) => [index('bundles_org_folder_idx').on(t.organizationId, t.folderId)],
);

export const documents = pgTable(
  'documents',
  {
    id: id(),
    organizationId: organizationId(),
    createdAt: createdAt(),
    sha256: text('sha256').notNull(),
    mime: text('mime').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    originalName: text('original_name').notNull(),
    type: text('type').$type<'invoice' | 'receipt' | 'misc'>().notNull(),
    vendorId: uuid('vendor_id').references(() => vendors.id),
    invoiceNumber: text('invoice_number'),
    invoiceNumberKey: text('invoice_number_key'),
    /** Invoice date for invoices, payment date for receipts. */
    docDate: date('doc_date', { mode: 'string' }),
    poNumber: text('po_number'),
    totalCents: integer('total_cents'),
    source: text('source').$type<'upload' | 'email' | 'scan'>().notNull(),
    location: text('location')
      .$type<'open_bills' | 'unattached' | 'bundle' | 'folder' | 'trash'>()
      .notNull(),
    folderId: uuid('folder_id').references(() => folders.id),
    bundleId: uuid('bundle_id').references(() => bundles.id),
    noPayment: boolean('no_payment').notNull().default(false),
    permanent: boolean('permanent').notNull().default(false),
    /** Set when the Permanent tag is removed: the document keeps showing in later years' folders up to this year. */
    permanentUntilYear: integer('permanent_until_year'),
    trashedFrom: jsonb('trashed_from'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
  },
  (t) => [
    index('documents_org_location_idx').on(t.organizationId, t.location),
    index('documents_org_bundle_idx').on(t.organizationId, t.bundleId),
    index('documents_org_folder_idx').on(t.organizationId, t.folderId),
    index('documents_org_vendor_invoice_key_idx').on(
      t.organizationId,
      t.vendorId,
      t.invoiceNumberKey,
    ),
    check('documents_type_valid', sql`${t.type} in ('invoice', 'receipt', 'misc')`),
    check('documents_source_valid', sql`${t.source} in ('upload', 'email', 'scan')`),
    check(
      'documents_location_valid',
      sql`${t.location} in ('open_bills', 'unattached', 'bundle', 'folder', 'trash')`,
    ),
  ],
);

export const auditEntries = pgTable(
  'audit_entries',
  {
    id: id(),
    organizationId: organizationId(),
    createdAt: createdAt(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    userId: uuid('user_id').references(() => users.id),
    userName: text('user_name').notNull(),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    summary: text('summary').notNull(),
    before: jsonb('before'),
    after: jsonb('after'),
    /** The vendor this entry is about, when there is one, so the trail can be filtered by vendor. */
    vendorId: uuid('vendor_id').references(() => vendors.id),
  },
  (t) => [
    index('audit_entries_org_at_idx').on(t.organizationId, t.at),
    index('audit_entries_org_vendor_idx').on(t.organizationId, t.vendorId),
  ],
);
