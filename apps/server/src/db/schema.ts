import { sql } from 'drizzle-orm';
import { boolean, check, date, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import type { DocumentType } from '@manila/shared';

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

/** Counters for the sign-in slowdown, like sessions.last_seen_at: they are not audited; the audit entry is written when a wait starts. */
export const signInThrottles = pgTable(
  'sign_in_throttles',
  {
    id: id(),
    organizationId: organizationId(),
    createdAt: createdAt(),
    /** `username` (key is the lower-cased username as typed) or `address` (key is the network address). */
    kind: text('kind').$type<'username' | 'address'>().notNull(),
    key: text('key').notNull(),
    failures: integer('failures').notNull(),
    lastFailedAt: timestamp('last_failed_at', { withTimezone: true }).notNull(),
    blockedUntil: timestamp('blocked_until', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('sign_in_throttles_org_kind_key_uq').on(t.organizationId, t.kind, t.key),
    check('sign_in_throttles_kind_valid', sql`${t.kind} in ('username', 'address')`),
  ],
);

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
    type: text('type').$type<DocumentType>().notNull(),
    vendorId: uuid('vendor_id').references(() => vendors.id),
    invoiceNumber: text('invoice_number'),
    invoiceNumberKey: text('invoice_number_key'),
    /** Invoice date for invoices, payment date for receipts. */
    docDate: date('doc_date', { mode: 'string' }),
    poNumber: text('po_number'),
    totalCents: integer('total_cents'),
    source: text('source').$type<'upload' | 'email' | 'scan'>().notNull(),
    location: text('location').$type<'open_bills' | 'unattached' | 'bundle' | 'folder' | 'trash'>().notNull(),
    folderId: uuid('folder_id').references(() => folders.id),
    bundleId: uuid('bundle_id').references(() => bundles.id),
    noPayment: boolean('no_payment').notNull().default(false),
    /** Why a document with a dollar amount was filed without a payment: a card refund, or another reason in words. */
    noPaymentReasonCode: text('no_payment_reason_code').$type<'card_refund' | 'other'>(),
    noPaymentReason: text('no_payment_reason'),
    /** The "What is it?" name of an other document (type misc). */
    label: text('label'),
    permanent: boolean('permanent').notNull().default(false),
    /** Set when the Permanent tag is removed: the document keeps showing in later years' folders up to this year. */
    permanentUntilYear: integer('permanent_until_year'),
    trashedFrom: jsonb('trashed_from'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    /** The random key a screen sends with an upload, so a repeated request returns this document instead of saving it twice. Never shown. */
    uploadKey: uuid('upload_key'),
    /** For a document split from a PDF (plan 3, Task 8): the stored original's fingerprint and the pages copied from it. */
    splitFromSha256: text('split_from_sha256'),
    splitFirstPage: integer('split_first_page'),
    splitLastPage: integer('split_last_page'),
    /**
     * The DO NOT PAY hold on an open bill (amendment of November 17, 2026): who asked for it, notes, and who marked it
     * and when (their name as it was then). All empty when the bill is not on hold. Only a bill in Open Bills can be put on
     * hold; it keeps the hold through the Trash and Restore. How a hold was settled is kept in the audit trail only.
     */
    holdAskedBy: text('hold_asked_by'),
    holdNotes: text('hold_notes'),
    holdBy: uuid('hold_by').references(() => users.id),
    holdByName: text('hold_by_name'),
    holdAt: timestamp('hold_at', { withTimezone: true }),
  },
  (t) => [
    index('documents_org_location_idx').on(t.organizationId, t.location),
    uniqueIndex('documents_org_upload_key_idx')
      .on(t.organizationId, t.uploadKey)
      .where(sql`${t.uploadKey} is not null`),
    index('documents_org_bundle_idx').on(t.organizationId, t.bundleId),
    index('documents_org_folder_idx').on(t.organizationId, t.folderId),
    index('documents_org_vendor_invoice_key_idx').on(t.organizationId, t.vendorId, t.invoiceNumberKey),
    check('documents_type_valid', sql`${t.type} in ('invoice', 'receipt', 'credit_memo', 'misc')`),
    // A credit memo's total is below zero; everything else is never below zero. "Has a total" is checked by Zod and the
    // service, not here, so rows made before totals were required still load.
    check(
      'documents_total_sign',
      sql`(${t.type} = 'credit_memo' and ${t.totalCents} is not null and ${t.totalCents} < 0) or (${t.type} <> 'credit_memo' and (${t.totalCents} is null or ${t.totalCents} >= 0))`,
    ),
    check('documents_label_misc_only', sql`${t.label} is null or ${t.type} = 'misc'`),
    check('documents_no_payment_reason_code_valid', sql`${t.noPaymentReasonCode} in ('card_refund', 'other')`),
    check(
      'documents_no_payment_reason_shape',
      sql`(${t.noPaymentReasonCode} is null and ${t.noPaymentReason} is null) or (${t.noPaymentReasonCode} = 'card_refund' and ${t.noPaymentReason} is null) or (${t.noPaymentReasonCode} is not null and ${t.noPaymentReasonCode} = 'other' and ${t.noPaymentReason} is not null and char_length(${t.noPaymentReason}) between 1 and 120)`,
    ),
    check('documents_source_valid', sql`${t.source} in ('upload', 'email', 'scan')`),
    check('documents_location_valid', sql`${t.location} in ('open_bills', 'unattached', 'bundle', 'folder', 'trash')`),
    // Not by organization: the Trash asks whether any document anywhere still uses a stored original.
    index('documents_split_from_idx').on(t.splitFromSha256),
    check(
      'documents_split_shape',
      sql`(${t.splitFromSha256} is null and ${t.splitFirstPage} is null and ${t.splitLastPage} is null) or (${t.splitFromSha256} is not null and ${t.splitFirstPage} is not null and ${t.splitLastPage} is not null and ${t.splitFirstPage} >= 1 and ${t.splitLastPage} >= ${t.splitFirstPage})`,
    ),
    // A hold is whole or absent, and only on a bill in Open Bills or the Trash: any other way out of Open Bills must end it.
    check(
      'documents_hold_shape',
      sql`(${t.holdAskedBy} is null and ${t.holdNotes} is null and ${t.holdBy} is null and ${t.holdByName} is null and ${t.holdAt} is null) or (${t.holdAskedBy} is not null and ${t.holdBy} is not null and ${t.holdByName} is not null and ${t.holdAt} is not null and ${t.location} in ('open_bills', 'trash') and ${t.type} in ('invoice', 'credit_memo'))`,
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

/**
 * What Manila learned about where a vendor prints a detail (plan 3, D6), and the web or email addresses it learned for a
 * vendor. A detail hint: for this vendor and type of document, `field` is the value right of or below `anchor` (a label,
 * normalised). A marker (`relation` domain, `field` vendor, no type): `anchor` is a domain printed on that vendor's
 * documents; its vendor is null once it has been learned for two different vendors, which makes it unusable for both.
 */
export const vendorReadingHints = pgTable(
  'vendor_reading_hints',
  {
    id: id(),
    organizationId: organizationId(),
    vendorId: uuid('vendor_id').references(() => vendors.id),
    docType: text('doc_type').$type<'invoice' | 'credit_memo' | 'receipt'>(),
    field: text('field').$type<'vendor' | 'number' | 'date' | 'po' | 'total'>().notNull(),
    anchor: text('anchor').notNull(),
    relation: text('relation').$type<'right' | 'below' | 'domain'>().notNull(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('vendor_reading_hints_detail_uq')
      .on(t.organizationId, t.vendorId, t.docType, t.field)
      .where(sql`${t.relation} <> 'domain'`),
    uniqueIndex('vendor_reading_hints_marker_uq')
      .on(t.organizationId, t.anchor)
      .where(sql`${t.relation} = 'domain'`),
    check('vendor_reading_hints_field_valid', sql`${t.field} in ('vendor', 'number', 'date', 'po', 'total')`),
    check('vendor_reading_hints_relation_valid', sql`${t.relation} in ('right', 'below', 'domain')`),
    check('vendor_reading_hints_doc_type_valid', sql`${t.docType} in ('invoice', 'credit_memo', 'receipt')`),
    check('vendor_reading_hints_anchor_length', sql`char_length(${t.anchor}) between 1 and 40`),
    check(
      'vendor_reading_hints_shape',
      sql`(${t.relation} = 'domain' and ${t.field} = 'vendor' and ${t.docType} is null) or (${t.relation} <> 'domain' and ${t.field} <> 'vendor' and ${t.docType} is not null and ${t.vendorId} is not null)`,
    ),
    check('vendor_reading_hints_no_digit_run', sql`${t.relation} = 'domain' or ${t.anchor} !~ '[0-9]{4}'`),
  ],
);

/** What Manila remembers about an email (spec 11.3). The email itself, its text and attachments stay in the mailbox. */
export const mailItems = pgTable(
  'mail_items',
  {
    id: id(),
    organizationId: organizationId(),
    createdAt: createdAt(),
    messageKey: text('message_key').notNull(),
    /** Sender address, lower case. */
    sender: text('sender').notNull(),
    /** The subject, cut to 80 characters, so an owed move's audit entry can name the email (plan D6). Set when it is filed. */
    subject: text('subject'),
    folder: text('folder').notNull(),
    uidValidity: text('uid_validity').notNull(),
    uid: integer('uid').notNull(),
    /** A person's label; null until someone changes it. */
    label: text('label').$type<'invoice' | 'receipt' | 'other' | 'junk' | 'ask'>(),
    /** A move still owed after a person filed the email. All four of move_* are set together or all null. */
    moveTo: text('move_to'),
    moveWhen: text('move_when').$type<'now' | 'attached'>(),
    moveBy: uuid('move_by').references(() => users.id),
    moveByName: text('move_by_name'),
    moveAttempts: integer('move_attempts').notNull().default(0),
    moveNextTryAt: timestamp('move_next_try_at', { withTimezone: true }),
    /** "Done with this email": a person said the attachments not filed are not needed, so the email may move (owner's answer 3). */
    doneBy: uuid('done_by').references(() => users.id),
    doneAt: timestamp('done_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('mail_items_org_key_uq').on(t.organizationId, t.messageKey),
    check('mail_items_key_length', sql`char_length(${t.messageKey}) between 1 and 300`),
    check('mail_items_label_valid', sql`${t.label} is null or ${t.label} in ('invoice', 'receipt', 'other', 'junk', 'ask')`),
    check('mail_items_move_when_valid', sql`${t.moveWhen} is null or ${t.moveWhen} in ('now', 'attached')`),
    check(
      'mail_items_move_together',
      sql`(${t.moveTo} is null and ${t.moveWhen} is null and ${t.moveBy} is null and ${t.moveByName} is null)
        or (${t.moveTo} is not null and ${t.moveWhen} is not null and ${t.moveBy} is not null and ${t.moveByName} is not null)`,
    ),
    check('mail_items_done_together', sql`(${t.doneBy} is null) = (${t.doneAt} is null)`),
  ],
);

/** One attachment (or the email body) of an email that was filed as a document. Not unique: a trashed document frees the attachment. */
export const mailFilings = pgTable(
  'mail_filings',
  {
    id: id(),
    organizationId: organizationId(),
    createdAt: createdAt(),
    mailItemId: uuid('mail_item_id')
      .notNull()
      .references(() => mailItems.id),
    /** An IMAP part id, or "body" for the email saved as a PDF. */
    part: text('part').notNull(),
    splitFirst: integer('split_first'),
    splitLast: integer('split_last'),
    /** For a part: how many pages the attachment has, so Manila knows when every page of it is filed. */
    splitOf: integer('split_of'),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
  },
  (t) => [
    index('mail_filings_org_item_idx').on(t.organizationId, t.mailItemId),
    check(
      'mail_filings_split_shape',
      sql`(${t.splitFirst} is null and ${t.splitLast} is null and ${t.splitOf} is null)
        or (${t.splitFirst} >= 1 and ${t.splitLast} >= ${t.splitFirst} and ${t.splitOf} >= ${t.splitLast})`,
    ),
  ],
);

/** A person's correction of a label, remembered per sender (spec 6.1). */
export const senderHints = pgTable(
  'sender_hints',
  {
    id: id(),
    organizationId: organizationId(),
    sender: text('sender').notNull(),
    manilaLabel: text('manila_label').$type<'invoice' | 'receipt' | 'other' | 'junk' | 'ask'>().notNull(),
    personLabel: text('person_label').$type<'invoice' | 'receipt' | 'other' | 'junk' | 'ask'>().notNull(),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('sender_hints_org_sender_label_uq').on(t.organizationId, t.sender, t.manilaLabel),
    check('sender_hints_manila_label_valid', sql`${t.manilaLabel} in ('invoice', 'receipt', 'other', 'junk', 'ask')`),
    check('sender_hints_person_label_valid', sql`${t.personLabel} in ('invoice', 'receipt', 'other', 'junk', 'ask')`),
  ],
);
