# Product Requirements

Derived from the spec (`docs/superpowers/specs/2026-10-06-manila-design.md`). If this disagrees with the spec, the spec wins.

## Purpose

Replace the print, post and file routine for vendor invoices with a digital filing cabinet that works the way the paper does. Bills wait in Open Bills; paid bills are filed in manila folders by vendor with the receipt on top. QuickBooks Desktop stays the accounting record. Manila is the filing cabinet, not the ledger. It should also suit other small businesses that file paper invoices.

## Users and roles

| Role | Who | Can do |
|---|---|---|
| Admin | Owner | Everything: users (including resetting someone's sign-in attempts), settings, audit trail, close and archive years, permanently delete from Trash and empty folders |
| Filer | Accountant and staff who file | Add documents, edit their details, file, bundle, manage mail in the tray, create, rename and archive folders, restore from Trash, tag Permanent, use the card wallet |
| Viewer | Off-site staff | Browse and search the Cabinet; see Open Bills only if the Admin allows it |

Every person has their own login. The full permission table is spec section 3.

## Requirements

### Open Bills and the Cabinet
- One Open Bills folder holds every unpaid invoice and every credit memo waiting to be used, sorted by vendor; within a vendor, credit memos first, then invoices, each by date and number. It has its own search, vendor buttons with counts, and a "Showing N of M" line.
- Receipts saved but not attached are listed at the top of Open Bills ("Receipts waiting to be attached") and counted on the Home screen.
- One drawer per calendar year; folders A to Z with numbers in natural order; vendor folders and custom folders; bundles, directly filed invoices and credit memos, and other documents inside.
- Folder rules: create and rename allowed in an open year; archive asks "Are you sure?" and restore does not, and both work in a closed year too; a folder name is never reused in a year, archived folders included; permanent delete only when empty (Trash and Permanent documents count).
- Manila never creates a vendor or a folder on its own: it asks first (did you mean another vendor; create the folder or use an existing one). Only the year's drawer is automatic. Anything that would land in an archived folder asks "Bring it back?".
- A duplicate invoice (or credit memo) number for the same vendor warns and lets the Filer continue or cancel.

### Documents
- Accept PDF, JPG, PNG and HEIC from the Inbox tray, upload, or phone camera. Originals are never changed and carry a fingerprint.
- One Add document flow, with drag and drop, where the person chooses the type: invoice, receipt, credit memo or other document.
- Invoices and credit memos always carry a number and a total ($0.00 allowed for invoices); credit memos carry a negative total (typed with or without the minus). Receipts always carry their amount. Other documents carry a required "What is it?" label shown in lists.
- Permanent tag on other documents carries them into every later year. It can be added or removed even in a closed year; removing it asks twice.
- Edit details on every bill, waiting receipt and filed document (open years only). Changing the vendor or the year of a filed document moves it to the right folder; a document in a bundle cannot change vendor.

### Bundles
- A bundle lists receipts, the invoices they paid and any credit memos used; files stay separate. One vendor per bundle; at least one invoice and one receipt; receipts first, then credit memos, then invoices, on screen and in the PDF.
- The receipt amount is checked against the invoices minus the credit memos; a difference asks before attaching.
- Filed in the year of the earliest receipt date.
- More than one receipt needs confirmation, both while bundling and afterwards. A receipt belongs to one bundle only. A wrong receipt can be replaced; the swap is recorded.
- Invoices with nothing to pay, and credit memos refunded to the card, are filed directly, by their date's year, marked "No payment." Filing directly a document with a dollar amount asks "Are you sure?" and "Why?" (refund to the company card, or a reason in words); the reason is kept and shown. Bills waiting in Open Bills have a one-click File directly.
- Combined PDF built on the spot for Download or Print.
- A bundle can be unfiled; a mistaken document goes to the Trash, which is restorable and never clears itself (an Admin prompt every 90 days).

### Years and retention
- A year's drawer is created when first needed. Close the year (Admin) locks it and copies non-archived folders, empty, into the next year; closing and reopening are audited.
- Seven years kept by default (Admin setting). Older years are archived by the Admin into one compressed file with an index, never shredded, and stay findable in search.

### Inbox tray
- Shows the shared accounting mailbox with all its folders; changes match the mail provider's portal.
- Labels: Invoice, Receipt, Other, Likely junk, Ask the Accountant. Corrections are remembered per sender.
- File this, Attach to bills (with suggestions), forward to rehab, forward anywhere, move, delete. Manila never files, moves or deletes mail by itself.
- The email moves to RECEIVED only after its document is saved, and an owed move is retried.

### Automatic reading
- Reads invoice and receipt details on the company's server, always confirmed by a person, improving per vendor from corrections. Nothing is sent outside.

### Search
- Top search: invoice number, PO number or amount, across everything including archives. Drawer search finds vendor folders; Open Bills search finds bills. Viewers see only what they may.

### Card wallet (first customer only)
- Replaces the Excel list of vendor virtual cards. Masked by default, reveal needs the password again, hides itself after 30 seconds, locks after 5 idle minutes. Separate encryption; never in search, downloads or audit contents. Left out of any published build.

### Access, audit and safety
- Office network, plus off-site through Tailscale only. Phone-friendly site, home-screen icon, no app store.
- Audit trail of every change, visible to the Admin, never editable.
- Sign-out after 30 idle minutes (adjustable). Repeated wrong passwords slow sign-in down (never a permanent lock-out); the Admin can reset it. Nightly backups with an off-site copy and a tested restore.

## Success criteria for January 1, 2027

- All 2027 invoices and receipts are filed in Manila and none are printed.
- The accountant uses one finished workflow, with no interim method to learn.
- Off-site staff can look up a filed invoice without calling the office.
- A lost server can be restored from backup.
- Every item in the 1.0.0 scope is live, except the QuickBooks link.

## Out of scope

- After 1.0.0: QuickBooks Desktop link, 3D view, multi-company accounts, installer, subscription billing.
- Never planned: writing new emails or replies (stays in the mail provider's portal), approval workflows, payment processing, anything that changes the books.
- Records from 2026 and earlier stay on paper; only 2026 invoices still unpaid at go-live are entered into Open Bills.
