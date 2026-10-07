# Product Requirements

Derived from the spec (`docs/superpowers/specs/2026-10-06-manila-design.md`). If this disagrees with the spec, the spec wins.

## Purpose

Replace the print, post and file routine for vendor invoices with a digital filing cabinet that works the way the paper does. Bills wait in Open Bills; paid bills are filed in manila folders by vendor with the receipt on top. QuickBooks Desktop stays the accounting record. Manila is the filing cabinet, not the ledger. It should also suit other small businesses that file paper invoices.

## Users and roles

| Role | Who | Can do |
|---|---|---|
| Admin | Owner | Everything: users, settings, audit trail, close and archive years, permanently delete from Trash and empty folders |
| Filer | Accountant and staff who file | Upload, file, bundle, manage mail in the tray, create, rename and archive folders, restore from Trash, tag Permanent, use the card wallet |
| Viewer | Off-site staff | Browse and search the Cabinet; see Open Bills only if the Admin allows it |

Every person has their own login. The full permission table is spec section 3.

## Requirements

### Open Bills and the Cabinet
- One Open Bills folder holds every unpaid invoice, sorted by vendor, invoice date, invoice number, with its own search, vendor buttons with counts, and a "Showing N of M" line.
- One drawer per calendar year; folders A to Z; vendor folders and custom folders; bundles, directly filed invoices and misc documents inside.
- Folder rules: create, rename, archive always allowed; permanent delete only when empty (Trash and Permanent documents count).
- A duplicate invoice number for the same vendor warns and lets the Filer continue or cancel.

### Documents
- Accept PDF, JPG, PNG and HEIC from the Inbox tray, upload, or phone camera. Originals are never changed and carry a fingerprint.
- Types: invoice, receipt, misc. Permanent tag on misc documents carries them into every later year.
- Corrections to vendor, number, dates, PO and total are allowed any time in an open year.

### Bundles
- A bundle lists receipts and the invoices they paid; files stay separate. One vendor per bundle; receipts first, then invoices.
- Filed in the year of the earliest receipt date.
- More than one receipt needs confirmation, both while bundling and afterwards. A receipt belongs to one bundle only. A wrong receipt can be replaced; the swap is recorded.
- Invoices with nothing to pay are filed directly, by invoice year, marked "No payment."
- Combined PDF built on the spot for Download or Print.
- A bundle can be unfiled; a mistaken document goes to the Trash, which is restorable and never clears itself (an Admin prompt every 90 days).

### Years and retention
- A year's drawer is created when first needed. Close the year (Admin) locks it and copies non-archived folders, empty, into the next year; closing and reopening are audited.
- Seven years kept by default (Admin setting). Older years are archived by the Admin into one compressed file with an index, never shredded, and stay findable in search.

### Inbox tray
- Shows the shared accounting mailbox with all its folders; changes match the Rackspace portal.
- Labels: Invoice, Receipt, Other, Likely junk, Ask the Accountant. Corrections are remembered per sender.
- File this, Attach to bills (with suggestions), forward to rehab, forward anywhere, move, delete. Manila never files, moves or deletes mail by itself.
- The email moves to RECEIVED only after its document is saved, and an owed move is retried.

### Automatic reading
- Reads invoice and receipt details on the company's server, always confirmed by a person, improving per vendor from corrections. Nothing is sent outside.

### Search
- Top search: invoice number, PO number or amount, across everything including archives. Drawer search finds vendor folders; Open Bills search finds bills. Viewers see only what they may.

### Card wallet (Sherman Oaks only)
- Replaces the Excel list of vendor virtual cards. Masked by default, reveal needs the password again, hides itself after 30 seconds, locks after 5 idle minutes. Separate encryption; never in search, downloads or audit contents. Left out of any published build.

### Access, audit and safety
- Office network, plus off-site through Tailscale only. Phone-friendly site, home-screen icon, no app store.
- Audit trail of every change, visible to the Admin, never editable.
- Sign-out after 30 idle minutes (adjustable). Nightly backups with an off-site copy and a tested restore.

## Success criteria for January 1, 2027

- All 2027 invoices and receipts are filed in Manila and none are printed.
- The accountant uses one finished workflow, with no interim method to learn.
- Off-site staff can look up a filed invoice without calling the office.
- A lost server can be restored from backup.
- Every item in the 1.0.0 scope is live, except the QuickBooks link.

## Out of scope

- After 1.0.0: QuickBooks Desktop link, 3D view, multi-company accounts, installer, subscription billing.
- Never planned: writing new emails or replies (stays in the Rackspace portal), approval workflows, payment processing, anything that changes the books.
- Records from 2026 and earlier stay on paper; only 2026 invoices still unpaid at go-live are entered into Open Bills.
