# Backend Schema

Tables and server-enforced rules. Plan 1, Task 2 defines the first set; later plans add the rest. The spec (sections 11.3 and 11.4) wins if this disagrees.

Every table has `id uuid` primary key and `created_at`. Every table except `organizations` has `organization_id`, and every query filters by it. Money is integer cents; calendar dates are `date` columns exchanged as `YYYY-MM-DD` strings.

## Plan 1 tables

| Table | Columns | Notes |
|---|---|---|
| `organizations` | `name` | The company. |
| `users` | `username`, `display_name`, `password_hash`, `role` (`admin`/`filer`/`viewer`), `active` | Username unique per organization, lower-cased. |
| `sessions` | `user_id`, `token_hash`, `last_seen_at` | Only the SHA-256 of the token is stored. |
| `settings` | `key`, `value` (json) | Unique per organization and key. |
| `vendors` | `name`, `name_key` | `name_key` is the normalized name; unique per organization. |
| `vendor_aliases` | `vendor_id`, `alias_key` | Alternate spellings; unique per organization. |
| `years` | `year`, `status` (`open`/`closed`) | Unique per organization and year. |
| `folders` | `year`, `title`, `vendor_id` (nullable), `archived_at` (nullable) | One folder per vendor per year. |
| `documents` | `sha256`, `mime`, `size_bytes`, `original_name`, `type` (`invoice`/`receipt`/`credit_memo`/`misc`; `misc` is shown as "Other document"), `label`, `no_payment_reason_code`, `no_payment_reason` (Plan 1b), `vendor_id`, `invoice_number`, `invoice_number_key`, `doc_date`, `po_number`, `total_cents`, `source` (`upload`/`email`/`scan`), `location` (`open_bills`/`unattached`/`bundle`/`folder`/`trash`), `folder_id`, `bundle_id`, `no_payment`, `permanent`, `permanent_until_year` (nullable), `trashed_from` (json), `created_by` | `doc_date` is the invoice date for invoices, the credit memo date for credit memos and the payment date for receipts; `invoice_number` holds a credit memo's number. `total_cents` is required and below zero for a credit memo and never below zero otherwise (database CHECK `documents_total_sign`, Plan 1b); new receipts always have it. `label` is the "What is it?" text of an other document, up to 80 characters (CHECK `documents_label_misc_only`). `no_payment_reason_code` (`card_refund` or `other`) and `no_payment_reason` (the words, up to 120 characters, for `other` only) say why a document with a dollar amount was filed directly. `permanent_until_year` is set to the current year when the Permanent tag is removed (the document keeps showing in later years' folders up to that year) and cleared when it is tagged again. |
| `bundles` | `vendor_id`, `folder_id`, `created_by` | A list of documents, never a merged file. |
| `audit_entries` | `at`, `user_id`, `user_name`, `action`, `entity_type`, `entity_id`, `summary`, `before`, `after`, `vendor_id` (nullable) | A database trigger refuses updates and deletes. `vendor_id` names the vendor an entry is about (document, bundle, vendor-folder and Trash entries) so the trail can be filtered by vendor; entries about users, settings or folders without a vendor leave it empty. |

## Plan 1b tables

| Table | Columns | Notes |
|---|---|---|
| `sign_in_throttles` | `kind` (`username`/`address`), `key`, `failures`, `last_failed_at`, `blocked_until` (nullable) | Unique per organization, kind and key. Counters for the sign-in slowdown: 5 wrong passwords per username or 20 per address start a wait of 30 seconds that doubles up to 15 minutes. Forgotten after an hour without wrong passwords, after a successful sign-in, or on an Admin reset. |

Migrations `0006_credit_memos_and_labels` and `0007_sign_in_throttles` are additive.

## Plan 2 columns

| Table | Column | Notes |
|---|---|---|
| `documents` | `upload_key` (uuid, nullable) | A random key the screen sends with an upload, so a repeated request returns the document already saved; unique per organization (index `documents_org_upload_key_idx`, only where it is set); never shown, never in the audit trail. A scan has `source` `scan`; a part of a long scan keeps its part in the label ("Statement, part 1 of 2") and the audit entry, with no column of its own. |

Migration `0008_upload_keys` is additive: existing rows keep `upload_key` null.

## Plan 3 tables

| Table | Columns | Notes |
|---|---|---|
| `vendor_reading_hints` | `id`, `organization_id`, `vendor_id` (null only for an unusable address), `doc_type` (`invoice`, `credit_memo`, `receipt`; null for an address), `field` (`vendor`, `number`, `date`, `po`, `total`), `anchor` (1 to 40 characters), `relation` (`right`, `below`, `domain`), `updated_by`, `updated_at` | Where a vendor prints a detail: the value is `right` of or `below` the label `anchor` (normalised; never a run of 4 digits). One row per organization, vendor, type and detail; a newer correction replaces the older. A `domain` row (`field` vendor, no type) is a web or email address learned for a vendor; learned for a second vendor, its `vendor_id` becomes null and it fills neither. Written in the document's own transaction. Never holds the words read from a document. |

Migration `0009_vendor_reading_hints` is additive.

| Table | Columns added (Task 8) | Notes |
|---|---|---|
| `documents` | `split_from_sha256` (text), `split_first_page` (int), `split_last_page` (int), all nullable | For a document split from a PDF that holds several: the fingerprint of the uploaded original (stored exactly as uploaded) and the pages copied from it. All three null, or all three set with `1 <= first <= last` (check `documents_split_shape`). The row's own `sha256` is the part's file, a new PDF of those whole pages copied unchanged; its `original_name` is "<name>, pages 3 to 4.pdf", from which the original's name is worked back. Index `documents_split_from_idx` (not by organization, like the Trash's file check): a permanent delete removes a stored file only when no document anywhere uses it as its `sha256` or its `split_from_sha256`. |

Migration `0010_split_documents` is additive: existing rows keep the three columns null.

## Plan 4 tables

| Table | Columns | Notes |
|---|---|---|
| `mail_items` | `message_key` (1 to 300 characters), `sender` (lower case), `folder`, `uid_validity`, `uid` (where the email was when last acted on), `label` (a person's label: `invoice`/`receipt`/`other`/`junk`/`ask`, null until changed), `move_to`, `move_when` (`now`/`attached`), `move_by`, `move_by_name`, `move_attempts`, `move_next_try_at`, `subject` (cut to 80 characters, so an owed move's audit entry can name the email), `done_by` and `done_at` ("Done with this email", set together) | Only what Manila must remember about an email; its text and attachments stay in the mailbox. Unique on (`organization_id`, `message_key`). The four `move_*` columns are all set (a move is owed) or all null (database CHECK). |
| `mail_filings` | `mail_item_id`, `part` (an IMAP part id, or `body`), `split_first`, `split_last`, `split_of` (for a part: the attachment's page count, so Manila knows when every page is filed; the three are meant to be set together or all null: the check `mail_filings_split_shape` enforces all three null, or `1 <= split_first <= split_last <= split_of` when all three are set. It does not by itself refuse a range with `split_of` left empty, because an empty value makes that comparison unknown and the database lets it through; the filing code always sets all three, and `partFiled` in `mail-items.ts` treats such a row as covering nothing it can prove), `document_id` (references `documents`, `on delete cascade`), `created_by` | One row per attachment filed as a document. Not unique: a document moved to the Trash frees its attachment to be filed again. |
| `sender_hints` | `sender`, `manila_label`, `person_label`, `updated_by`, `updated_at` | A person's correction of a label, remembered per sender. Unique on (`organization_id`, `sender`, `manila_label`). |

Settings added in code: `mail_auto_move` (true), `mail_filed_folder` (`RECEIVED`), `rehab_forward_address` (null).

Migration `0012_mail` adds the three tables: `mail_items` (unique on `organization_id` and `message_key`; checks that the label and `move_when` hold only their allowed words and that the four `move_*` columns are all set or all null), `mail_filings` (index on `organization_id` and `mail_item_id`; `document_id` is `on delete cascade`, so a document deleted for good takes its filing row with it) and `sender_hints` (unique on `organization_id`, `sender` and `manila_label`; checks on both labels). Migration `0013_done_with_email` is additive: `mail_filings.split_of` (with the check that the three split columns are in order when all set, and all empty together; see the `mail_filings` row for what it does not catch), and `mail_items.subject`, `done_by` and `done_at` (a check that the last two are set together, so "Done with this email" is always recorded with who and when). Nothing in either migration changes an existing row.

## Tables later plans add

| Plan | Table | Holds |
|---|---|---|
| 5 | `archives` | One row per archived year: archive file, index, when archived |
| 6 | `wallet_cards` | Vendor, card number, expiry, security code (encrypted separately with a key outside the database), note, last four digits; vendors may have several cards |

Plan 5 also uses `settings` for forwarding address, auto-move, Viewer access to Open Bills, sign-out time and retention years. Plan 6's table exists only when the wallet is enabled.

## Rules the server enforces

From spec section 11.4, with the Plan 1 error code where one exists:

| Rule | Code |
|---|---|
| A folder with any contents cannot be permanently deleted. This includes Trash items that came from it and Permanent documents. | `FOLDER_NOT_EMPTY` |
| A closed year cannot be changed until the Admin reopens it, except the Permanent tag and archiving or restoring a folder. | `YEAR_CLOSED` |
| A year is archived only by the Admin and only after the retention period. | Plan 5 |
| Everything in a bundle (invoices, credit memos, receipts) shares one vendor. | `MIXED_VENDORS` |
| A bundle has at least one invoice and one receipt; credit memos are optional. | `VALIDATION` |
| A document inside a bundle cannot change vendor. | `VALIDATION` |
| The receipts' amounts must equal the invoices minus the credit memos, or the person confirms (`confirmAmountMismatch`). A document without a total (only possible for rows made before Plan 1b) cannot be bundled until its total is added. | `AMOUNT_MISMATCH`, `VALIDATION` |
| Every new invoice, credit memo and receipt has a total, and every invoice and credit memo a number. | `VALIDATION` |
| Filing directly an invoice or credit memo whose total is not $0.00 needs `confirmFileWithAmount` and a reason (`card_refund`, or `other` with words). | `FILE_WITH_AMOUNT` |
| A typed vendor that is not a known vendor or spelling is created only with `confirmNewVendor`; details carry up to 3 close suggestions. | `VENDOR_NOT_FOUND` |
| A vendor folder that does not exist in the filing year is made only with `confirmCreateFolder`, or an existing hand-made folder is used with `useFolderId` (and then linked to the vendor). Only the year's drawer is created automatically. | `FOLDER_NOT_FOUND` |
| Nothing lands in an archived folder, and no new folder takes an archived folder's name, without `confirmUnarchive` (which brings the folder back). | `FOLDER_ARCHIVED` |
| A folder name is used at most once in a year, archived folders included. | `VALIDATION` |
| A credit memo's total is below zero; invoice totals and receipt amounts are never below zero. | `VALIDATION`, and a database CHECK |
| An other document has a "What is it?" label of 1 to 80 characters. | `VALIDATION` |
| The Permanent tag can be changed in a closed year; removing it needs `confirmRemovePermanent`. | `VALIDATION` |
| Too many wrong passwords make sign-in wait (never a permanent lock-out). | `TOO_MANY_ATTEMPTS` (HTTP 429) |
| A receipt belongs to at most one bundle. | `RECEIPT_IN_USE` |
| A second receipt needs explicit confirmation. | `MULTIPLE_RECEIPTS` |
| Only invoices and credit memos in Open Bills can be bundled; a simultaneous second request fails cleanly. | `INVOICE_NOT_OPEN` |
| A duplicate invoice number for the same vendor needs confirmation (compared after trimming, upper-casing and removing spaces, hyphens and dashes). Credit memo numbers are compared with that vendor's other credit memos. | `DUPLICATE_INVOICE` |
| An email is moved only after its document is saved; an email already filed cannot be filed again. | Plan 4 |
| Viewers cannot change anything and cannot see Open Bills unless the setting is on. | `FORBIDDEN` |
| Card details are returned only after password re-entry, only to Admins and Filers, and every reveal is logged. | Plan 6 |
| Only PDF, JPG, PNG, HEIC from content, at most 50 MB, not empty. | `UNSUPPORTED_FILE`, `FILE_TOO_LARGE` |
| The last active Admin cannot be deactivated or demoted. | `VALIDATION` |

Other server rules: every state change writes an audit entry in the same transaction; audit entries are never updated or deleted and never hold passwords or card details; stored files are never modified; a bundle's year is its earliest receipt's year, a directly filed invoice's or credit memo's year is the year of its date. Every confirmable refusal (`VENDOR_NOT_FOUND`, `DUPLICATE_INVOICE`, `FILE_WITH_AMOUNT`, `MULTIPLE_RECEIPTS`, `AMOUNT_MISMATCH`, `FOLDER_NOT_FOUND`, `FOLDER_ARCHIVED`) is answered by repeating the request with its flag, and the server checks everything again.
