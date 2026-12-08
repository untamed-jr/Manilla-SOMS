# Manila: Design Spec

- **Date:** October 6, 2026 (amended October 8, October 12, November 17 and December 7, 2026)
- **Status:** Approved by the owner, with the amendments below
- **First customer:** Example Medical Supplies
- **Target:** Beta testing in December 2026, version 1.0.0 live on January 1, 2027

### Amendments, October 8, 2026

After trying Plan 1 (0.1.0-beta), the owner answered every open question. The sections below were edited in place; this list says what changed and why. The work is built by Plan 1b (`docs/superpowers/plans/2026-10-08-plan-1b-owner-changes.md`).

- **One Add document flow** (5.1): invoices, receipts, credit memos and other documents are added through one dialog where the person chooses the type, with drag and drop. Reason: one way to do it is easier to learn than several buttons.
- **Credit memos** (5.1, 4.1, 5.2, 5.5): a new document type with a negative total. They wait in Open Bills on top of their vendor's invoices, can be bundled with those invoices, or can be filed directly when the vendor refunded the card instead.
- **"What is it?"** (5.1): an other document gets a required short label (W-9, Contract, Statement…) shown in lists instead of the file name. Replaces the optional title that was accepted but not kept.
- **Bundle order and rules** (5.2): receipts, then credit memos, then invoices, on screen and in the combined PDF. A bundle needs at least one invoice and one receipt.
- **Receipt amount check** (5.3): the receipt amount is required, and Manila asks before attaching a receipt whose amount does not match the bills ticked.
- **Manila never creates a vendor or a folder on its own** (4.3, 5.7): it asks first. The year's drawer is still made automatically. Hand-made folders are offered as a choice, never taken over silently.
- **Archived folders, one rule** (4.3, 5.7): anything that would land in an archived folder, or a new folder name that matches one, asks "That folder is archived. Bring it back?". Archiving asks "Are you sure?"; restoring does not.
- **Edit details** (5.6): every bill, waiting receipt and filed document can be corrected from the screen. A correction that changes the vendor or the year moves the document to the right folder; a document in a bundle cannot change vendor.
- **Receipts waiting** (4.1, 4.6, 5.3): receipts that were saved but not attached are listed at the top of Open Bills and counted on the Home screen.
- **Permanent tag** (5.1a, 4.4, 11.4): can be added or removed even in a closed year. Removing it asks twice.
- **Archiving in a closed year** (4.3, 4.4, 11.4): archiving a folder, or restoring it from the archive, is allowed in a closed year, because it changes nothing inside the folder. With the Permanent tag these are the only changes allowed in a closed year.
- **Folder order** (4.2): numbers in folder names sort naturally ("Vendor 2" before "Vendor 10").
- **Sign-in slowdown** (3, 10): repeated wrong passwords make sign-in wait a little longer each time; never a permanent lock-out; the Admin can reset it.
- **Close the year** (4.4): first shows the empty folders it will delete, then copies the rest forward. Built in Plan 5.
- **Totals and numbers required** (5.1, 5.3): every invoice and credit memo has a total (an invoice may be $0.00) and a number. The amount check therefore always has numbers to compare.
- **Filing away a document with a dollar amount asks why** (5.5, 4.1): filing directly (no payment) an invoice or credit memo whose total is not $0.00 asks "Are you sure?" and then "Why?" (a refund to the company credit card, or another reason in words). The reason is kept and shown beside the No payment tag. A one-click **File directly** is added to bills and credit memos already in Open Bills.
- **Confirmed unchanged:** the Trash (except restoring into an archived folder), the combined PDF limits (500 pages; a placeholder page for an oversized photo), Viewer access to Open Bills staying off until the Settings screen, the bundle total being the sum of its receipts, the wording for three or more receipts, renaming a vendor's folder affecting only that folder, and a Permanent document keeping the later folders that show it non-empty.

### Amendments, October 12, 2026

Decided by the owner while Plan 3 (the reader) was written. The sections named were edited in place. The work is built by Plan 3 (`docs/superpowers/plans/2026-10-12-plan-3-the-reader.md`).

- **A PDF that holds more than one document can be split** (5.1, 9, 11.3, 11.4). When Manila reads a PDF holding, for example, a credit memo and an invoice, or two invoices, it offers to make separate documents from the page ranges. The uploaded original is never modified and stays stored exactly as uploaded. Each separate document is a new stored file made by copying whole pages of the original unchanged (nothing is redrawn), and records which original and which pages it came from. The original is kept as long as any document made from it exists, and can be opened from each of them. Reason: vendors send several documents in one PDF, and each must be filed on its own.
- **The total, not the balance due** (7). When an invoice prints both a total and a balance due (for example $0.00 because it was already paid), the reader fills in the invoice total. The Filer can change it.
- **How reading works on screen** (5.1, 5.3, 7). Reading starts as soon as a file is chosen or a phone scan is made, and fills in the details, marked "Read by Manila", for the person to check. Nothing is saved until the person presses **Save**. A detail the person already typed is never replaced, and a type the person chose is never changed. When Manila cannot tell whether a document is an invoice, a credit memo or a receipt (a sales order, a statement), it leaves the choice to the person. Manila fills in only vendors it already knows; a new vendor is still asked about first (5.7).
- **What Manila learns** (7, 11.3). When the person corrects or fills in a detail before the first Save, Manila remembers, for that vendor in that company, the label printed next to it, and the web or email addresses on the document when it could not tell the vendor. An address seen on two vendors' documents is never used. Corrections made later in Edit details do not teach.
- **Receipts** (5.3, 5.4, 7). The invoices a receipt pays are read and shown when it is added, and used for suggestions when it is attached; they are not kept as a separate detail. A suggestion by amount is made only when exactly one choice of bills adds up to the receipt.


### Amendments, November 17, 2026

Decided by the owner. To be built as its own task after Plan 3 (see `docs/HANDOFF.md`). Section 4.1 and section 5.2 gain the rule below once it is built.

- **DO NOT PAY hold on an open bill** (4.1, 5.2). An Admin or Filer can mark any invoice or credit memo in Open Bills **DO NOT PAY**. Manila asks **who asked for it** (a name typed in words, required, for example "Maria in purchasing" or "the vendor") and offers an optional **Notes** box (for example the reason, a credit expected, a refund expected). The bill shows a clear DO NOT PAY tag with who asked, the notes, and who marked it and when. While a bill is on hold it cannot be ticked for a bundle and cannot be attached to a receipt; the server refuses it, not only the screen. A hold is cleared with **Clear hold** (Admin or Filer), which asks how it was settled (required, kept); after that the bill is a normal open bill. Edit details, Move to Trash and File directly still work on a held bill. A hold survives Move to Trash and Restore (a restored bill is still on hold; the hold cannot be set or cleared while the bill is in the Trash). File directly on a held bill also asks how the hold was settled (required, typed, kept like Clear hold), then ends the hold; it keeps its own questions too (decided by the owner, December 8, 2026). Setting and clearing a hold are each recorded in the audit trail. Viewers cannot set or clear a hold.


### Amendments, December 7, 2026

Decided by the owner.

- **Only Admins and Filers can open the original of a split document** (5.1). The original PDF holds every page of the upload, including pages of documents a Viewer may not see (an open bill, a document in the Trash). A Viewer still sees a split document filed in a folder and its line "Made from pages 3 to 4 of <file name>", but not **Open the original**, and the server refuses the request (403).

## 1. Purpose

Manila replaces the print-post-file routine for vendor invoices with a digital filing cabinet that works the way the paper does. The accountant should be able to move to it without relearning his job: bills wait in an Open Bills folder, and paid bills are filed in manila folders by vendor with the receipt on top.

QuickBooks Desktop remains the accounting record. Manila is the filing cabinet, not the ledger.

The design must also suit other small businesses that still file paper invoices, because Manila may later be offered by subscription.

### Success on January 1, 2027

- All 2027 invoices and receipts are filed in Manila and none are printed.
- The accountant uses one finished workflow. He is not asked to learn an interim method.
- Off-site staff can look up a filed invoice without calling the office.
- A lost server can be restored from backup.

## 2. Scope

### In the 1.0.0 release

- Open Bills and the Cabinet, with bundles and the folder rules
- Year drawers and "Close the year"
- Inbox tray for the shared mailbox, with categories, filing, forwarding, moving and deleting
- Forward-to-rehab prompt
- Automatic reading of invoices and receipts, always confirmed by a person
- Manual upload of PDFs and images, and phone camera scanning
- Phone-friendly web app
- Three roles, individual logins, audit trail
- Search across all years
- Nightly backups and secure off-site access

### After 1.0.0

- QuickBooks Desktop link (posting bills without retyping)
- A 3D view of the cabinet, with a Simple / 3D switch per user
- Multi-company accounts, an installer, and subscription billing

### Not planned

- Writing new emails or replies. That stays in the mail provider's portal.
- Approval workflows, payment processing, or anything that changes the books.

## 3. People and permissions

| | Admin | Filer | Viewer |
|---|---|---|---|
| Browse and search the Cabinet, all years | Yes | Yes | Yes |
| See Open Bills | Yes | Yes | Only if the Admin switches it on |
| Inbox tray: file, bundle, forward, move, delete mail | Yes | Yes | No |
| Upload documents | Yes | Yes | No |
| Edit a document's details | Yes | Yes | No |
| Create, rename, archive folders (archive and restore also in a closed year) | Yes | Yes | No |
| Permanently delete empty folders | Yes | No | No |
| Restore from the Trash | Yes | Yes | No |
| Permanently delete from the Trash, or empty it | Yes | No | No |
| Tag or untag a document Permanent (also in a closed year) | Yes | Yes | No |
| Close or reopen a year | Yes | No | No |
| Archive a year, or reopen an archive | Yes | No | No |
| Card wallet: view, reveal, add, edit, remove | Yes | Yes | No |
| Users, settings, audit trail | Yes | No | No |
| Reset someone's sign-in attempts | Yes | No | No |

- Every person has their own login. Passwords are never shared.
- "Viewers can see Open Bills" is one Admin setting, off by default. Until the Settings screen exists (Plan 5) it stays off.
- Sessions sign out automatically after 30 minutes of inactivity (adjustable by the Admin).
- **Sign-in slowdown.** After 5 wrong passwords in a row for one username, Manila makes that username wait 30 seconds before the next try, then twice as long after each further wrong password, up to 15 minutes. The same happens for one network address after 20 wrong tries, whatever usernames were typed. There is never a permanent lock-out. The count starts again after a successful sign-in, after an hour without wrong tries, or when the Admin presses **Reset sign-in attempts** for that person on the Users screen. Whoever runs the server also has a documented command that clears every wait, for an emergency (for example when the only Admin is waiting).

## 4. The two cabinets

### 4.1 Open Bills

One folder holding every invoice that is waiting to be paid, and every credit memo waiting to be used against them.

- Sorted by vendor name A to Z. Within each vendor, the credit memos come first (by date, then number), then the invoices (by invoice date, then invoice number). Numbers sort naturally, so "99" comes before "100".
- Not tied to a year. An invoice unpaid on December 31 simply stays there.
- Each invoice shows vendor, invoice number, invoice date, PO number and total. A credit memo shows the same, marked **Credit memo**, with its amount below zero, for example -$250.00.
- **Every bill and credit memo has File directly** (Admins and Filers): it files it straight into the vendor's folder, marked No payment, with the questions of section 5.5.
- If an invoice number already exists for the same vendor, Manila warns about a possible duplicate and lets the Filer continue or cancel. Credit memo numbers are checked the same way against that vendor's other credit memos.
- There are usually 40 or more open bills, so the folder has its own search box (vendor, invoice number, PO number or amount) and a row of vendor buttons, each showing that vendor's count. A line shows how many are displayed, for example "Showing 7 of 46 open bills." Credit memos are counted with the bills. An amount search finds a credit memo whether or not the minus sign is typed.
- Searching or choosing a vendor button un-ticks any ticked bills that it hides, so what is attached is always what is on screen.
- **Every bill and credit memo has Edit details** (Admins and Filers; section 5.6).

**Receipts waiting to be attached.** A receipt that was saved but not attached to any bills (for example added on its own, or left when an Attach was cancelled) is listed in a section at the top of Open Bills, only when there are some, for Admins and Filers. Each shows vendor, payment date, amount and a link to the file, with **Attach to bills**, **Edit details** and **Move to Trash**. Opening Open Bills while receipts are waiting shows a banner saying how many. There is no reminder after a number of days. The Inbox tray (Plan 4) shows the same section.

### 4.2 The Cabinet

- One drawer per calendar year, chosen with a year selector.
- Inside each drawer, folders are listed A to Z, ignoring capitals, with numbers in natural order ("Vendor 2" before "Vendor 10"). Most are vendor folders; custom (hand-made) folders with any title are allowed.
- A folder holds bundles, directly filed invoices and credit memos, and other documents (statements, W-9s, contracts, anything else).

### 4.3 Folder rules

- **Create:** any title, by hand. Manila never makes a folder on its own while filing: when a vendor has no folder in the year something is filed in, Manila asks first (section 5.7).
- **One vendor, one folder per year.** A vendor's spellings all lead to the same folder.
- **A folder name is never used twice in a year**, not even when the first folder is archived. Making a new folder with the name of an archived folder asks "That folder is archived. Bring it back?" instead; yes restores the archived folder. Renaming a folder to the name of an archived folder is refused with a message saying so; bring the archived folder back, or choose another name.
- **Rename:** allowed. Vendors keep alternate spellings so "Palmwood Inc." and "PALMWOOD" go to one folder. Renaming a vendor's folder makes the new name another spelling of that vendor; it does not rename the vendor's folders in other years.
- **Archive:** always allowed, in a closed year too, after an "Are you sure?". Archived folders are hidden from the main view and can be restored, also in a closed year (**Restore** does not ask). Archiving changes nothing inside the folder. Creating, renaming and deleting folders in a closed year stay refused until the Admin reopens the year.
- **Anything that would land in an archived folder asks first.** Filing into it, restoring a Trash item into it, an edit that moves a document into it, or adding a document to it asks "That folder is archived. Bring it back?". Yes restores the folder (recorded in the audit trail) and continues; no changes nothing.
- **Permanently delete:** offered only when the folder is empty. If anything is in it, including items in the Trash that came from it and Permanent documents shown in it, only Archive is available.

### 4.4 Years

- A year's drawer is created automatically the first time something needs to be filed in it. This matters in January, when 2027 receipts arrive before 2026 has been closed. The drawer is the only thing Manila ever creates on its own.
- **Close the year** (Admin only):
  1. Shows the Admin the list of empty folders in that year, for example "These 5 empty folders will be deleted: …". A folder holding documents, Permanent documents shown in it, or Trash items that came from it is not empty. On confirmation those folders are deleted.
  2. Locks that year as read-only. Everyone can still browse and search it.
  3. Copies every remaining non-archived folder, empty, into the next year, skipping any that already exist there. Archived folders are not copied.
- A closed year can be reopened by the Admin to correct a mistake. Closing, the deleted empty folders, and reopening are recorded in the audit trail.
- The only exceptions to "closed means read-only" are the Permanent tag (section 5.1a) and archiving or restoring a folder (section 4.3). A document in a closed year still cannot be edited or moved to the Trash, and folders cannot be created, renamed or deleted there, until the Admin reopens the year.

### 4.5 Retention and archives

The company keeps the current year plus the seven before it, on its CPA's advice. The period is an Admin setting, 7 years by default.

- A year is never removed automatically.
- When a year is more than seven years old (2027 in January 2035), the Admin sees a notice and can **Archive** it.
- Archiving compresses the whole year, every file plus an index, into one archive file that stays on the server and is included in backups. The year's drawer leaves the cabinet.
- Nothing is destroyed. The Admin can reopen an archived year.
- Archived documents remain findable through the top search, marked "Archived." Opening one takes a few seconds longer.
- Permanent documents stay in the live cabinet and are not archived.
- Records from 2026 and earlier stay on paper and are not entered into Manila.

### 4.6 How the cabinet looks (Simple view)

Version 1.0.0 has one look, the Simple view. A 3D view may follow later.

- **Home screen:** a filing cabinet with one drawer per year, newest on top, and the Open Bills folder beside it showing its count. For Admins and Filers it also shows a line such as "2 receipts waiting" when receipts are waiting to be attached. The Open Bills folder stays in view while scrolling.
- **Drawers build up over time:** one drawer in 2027, two in 2028, and so on. The current year and last year show as full drawers. From the third year on, a small **View older years** button under them reveals the rest.
- **Clicking a drawer** opens it to that year's folders, A to Z, with tabs. Hovering lifts a folder.
- **Finding a folder:** a search box narrows the folders as you type, and an A to Z strip shows only the folders starting with a chosen letter.
- **Clicking a folder** opens it to its documents, newest first. Clicking a bundle shows the receipt on top, then any credit memos, then its invoices. An other document is listed by its "What is it?" label (for example "W-9") rather than its file name.

## 5. Documents and bundles

### 5.1 Documents

- Accepted files: PDF, JPG, PNG and HEIC (phone photos).
- Types: **invoice**, **receipt**, **credit memo**, or **other document**.
- Sources: Inbox tray, manual upload, or phone camera.
- **Originals are never changed.** Each file is stored once, exactly as received, with a digital fingerprint that can prove it has not been altered.

**Add document.** Every manual upload goes through one **Add document** flow, from Open Bills or from inside a folder. The person drops a file on the dialog (or chooses one), then chooses what it is: **Invoice**, **Receipt**, **Credit memo** or **Other document**. The details asked for depend on the choice:

| Type | Details | Where it goes |
|---|---|---|
| Invoice | Vendor, invoice number, invoice date, PO number (optional), total (required; $0.00 allowed) | Open Bills, or File directly (section 5.5). A total of $0.00 pre-selects File directly. |
| Credit memo | Vendor, credit memo number, credit memo date, PO number (optional), amount (required) | Open Bills, or File directly (section 5.5) |
| Receipt | Vendor, payment date, amount (required) | Receipts waiting to be attached (section 4.1) |
| Other document | **What is it?** (required), and which folder | That folder |

- **Credit memo amounts are always below zero.** The person may type 250 or -250; Manila stores it as minus $250.00 and shows it as -$250.00. A credit memo of $0.00 is not allowed. Invoice totals and receipt amounts are never below zero.
- **What is it?** is a short label of up to 80 characters, with suggestions while typing (W-9, Contract, Statement, Misc) and free text allowed. Lists and the audit trail name the document by this label instead of its file name.
- Opened from inside a folder, Add document starts with Other document chosen and that folder filled in. The other types still work the same as anywhere else.
- Drag and drop also works on the folder page itself: dropping a file there opens Add document with it.
- A vendor Manila does not know yet, or a vendor with no folder in the year, is asked about first (section 5.7).
- **Reading.** As soon as a file is chosen or a phone scan is made, Manila reads it (section 7) and fills in the type and the details, each marked "Read by Manila", for the person to check and correct. Nothing is saved until **Save**. A detail the person already typed is never replaced, and a type the person chose is never changed.
- **A PDF that holds more than one document.** When Manila finds more than one document in a PDF (for example a credit memo on pages 1 to 2 and an invoice on pages 3 to 4), it offers **Make 2 separate documents** or **Keep as one document**. Each separate document is checked and saved on its own, with the usual questions. It is a new file made by copying those whole pages of the original unchanged, and shows "Made from pages 3 to 4 of <file name>" with **Open the original** (Admins and Filers only, see the amendment of December 7, 2026). The original is stored exactly as uploaded and kept as long as any document made from it exists.

### 5.1a Permanent documents

For documents that should not roll over by year, such as W-9s and contracts.

- An Admin or Filer can mark a document of the type Other document **Permanent**, or remove the tag. Viewers cannot.
- **The tag can be added or removed at any time, even in a closed year.** (The only other change allowed in a closed year is archiving or restoring a folder.)
- The file is stored once. It appears in that folder in the year it was added and in every later year, without being copied.
- It shows a visible **Permanent** tag everywhere it appears, for all roles including Viewers.
- Close the year carries it forward automatically; the new year's copy of the folder shows it straight away.
- **Removing the tag asks twice.** First: "Remove the Permanent tag? This document will stop appearing in later years." Then a final "Are you sure?". Nothing needs to be typed. The server refuses a removal that does not carry both answers.
- After the tag is removed, the document stays visible in the years up to and including the year the tag was removed, and stops appearing in later years.
- A folder holding a Permanent document, or showing one from an earlier year, counts as not empty, so it cannot be permanently deleted.
- A Permanent document in a closed year still cannot be moved to the Trash until the Admin reopens the year.

### 5.2 Bundles ("paper-clipped, not stapled")

A bundle is a record that lists one or more receipts, the invoices they paid, and any credit memos used against those invoices. The files themselves stay separate and untouched.

- Everything in a bundle belongs to one vendor.
- A bundle needs **at least one invoice and at least one receipt**. Credit memos are optional, any number.
- **Order, everywhere (on screen and in the combined PDF):** receipts first, by date; then all credit memos, by date and number; then the invoices, by invoice date and invoice number.
- Credit memos are ticked in Open Bills together with that vendor's invoices.
- Invoices that credit memos cancel out completely (they come to $0.00 together, so there is no receipt) are not bundled in this version: file each one directly, marked "No payment".
- Opening a bundle shows it as one packet. Download or Print builds a combined PDF on the spot from the originals. A bundle can have at most 500 pages; a picture larger than any phone camera makes gets a page naming the file instead (the original is kept and opens on its own).
- Any single document in a bundle can be opened, downloaded or forwarded on its own.
- A bundle is filed in the vendor's folder for the year of its **earliest receipt date**. A December 2026 invoice paid in January 2027 is filed in 2027.
- A bundle's total is what its receipts add up to.

### 5.3 Receipts

- **A receipt always has its amount.** It is typed when the receipt is added; from Plan 3 the reader fills it in (with the payment date) for the person to confirm, also in the Attach receipt, Add another receipt and Replace receipt windows. The invoices the receipt pays are shown when it is added and used for suggestions (section 5.4).
- **Amount check.** When a receipt is attached, Manila compares what the receipts add up to with the invoices ticked minus the credit memos ticked. If they differ, it asks, for example: "The receipt says $4,210.50, but the bills you ticked come to $4,000.50 (invoices $4,500.50 minus credits $500.00). Attach anyway?" with **Attach anyway** and **Go back**. With several receipts, their amounts are added together. Every invoice, credit memo and receipt has an amount, so the check always has numbers to compare. (A record made before amounts were required, without one, cannot be attached until its amount is added with Edit details.) The check is made when attaching (making a bundle, adding a receipt to one, or replacing one); later corrections do not repeat it (section 5.6).
- A bundle normally has one receipt.
- If a bundle would have more than one, Manila warns and asks for confirmation. This happens in both cases:
  - **While bundling:** "You've selected two receipts for this bundle. Did you mean to include both?" (for three or more: "You've selected N receipts for this bundle. Did you mean to include all of them?")
  - **After bundling:** "This bundle already has a receipt. Did you mean to include two?"
- After a second receipt is confirmed, the invoice selection opens again so more invoices and credit memos can be added, with suggestions based on that receipt.
- A receipt can belong to only one bundle. Attaching it to a second bundle is blocked, with a message naming the bundle that already has it.
- A wrongly attached receipt can be replaced by a Filer. The swap is recorded.
- **Receipts waiting.** A receipt saved without being attached is listed under "Receipts waiting to be attached" (section 4.1). **Attach to bills** on it opens the attach window for that vendor with that receipt already chosen and the vendor's open invoices and credit memos to tick.

### 5.4 Invoice suggestions

When a receipt is being attached, Manila reads the receipt and the body of its email. Open invoices for that vendor that match by invoice number, or whose totals add up to the payment amount (after any credit memos), are marked **Suggested** at the top of the list. A suggestion by amount is made only when exactly one choice of bills adds up to the receipt; if several would, none is suggested by amount.

Suggestions are never ticked automatically. The Filer ticks them, or clicks "Accept suggestions."

### 5.5 File directly

For invoices with nothing to pay, such as $0.00 invoices, and for credit memos that will not be used against an invoice (for example when the vendor refunded the credit card instead).

- Skips Open Bills and needs no receipt.
- Filed in the vendor's folder for the year of the **invoice date** (for a credit memo, its date), marked "No payment."
- Manila pre-selects this route when the total is $0.00. The Filer can override it.
- It can be chosen when the invoice or credit memo is added, or later with the one-click **File directly** on a bill or credit memo waiting in Open Bills (Admins and Filers).
- **Filing away a document with a dollar amount asks why.** For an invoice or credit memo whose total is not $0.00, Manila asks first "Are you sure you want to file away an invoice with a dollar amount?" (for a credit memo: "…a credit memo with a dollar amount?"), and after yes, "Why?" with two choices: **A refund was issued to our credit card**, or **Other**, which opens a box for the reason in words (required, up to 120 characters). The server refuses the filing without both answers. A $0.00 invoice is filed without these questions.
- The reason is kept with the document, shown beside the tag ("No payment: refunded to our credit card" or "No payment: <the reason typed>"), recorded in the audit trail, and can be corrected with Edit details.
- If the vendor has no folder that year, the folder question of section 5.7 follows.

### 5.6 Fixing mistakes

- A bundle can be unfiled. Its invoices and credit memos return to Open Bills and its receipts go to Receipts waiting.
- A document added by mistake goes to Manila's Trash, which works like a recycle bin and is separate from the mailbox's trash.
  - Each item can be **restored** to where it came from (Admin or Filer) or **permanently deleted** on its own (Admin). Restoring into a folder that has since been archived asks "That folder is archived. Bring it back?"; restoring when the folder was deleted goes to the vendor's folder for that year, asking first if there is none (section 5.7).
  - The Admin can also empty the whole Trash.
  - Nothing is cleared automatically. The first time the Trash has anything in it the Admin is asked whether to clear it, then every 90 days while it is not empty.
- **Edit details.** Every bill and credit memo in Open Bills, every receipt waiting, and every filed document in a folder (bundle members included) has **Edit details**, for Admins and Filers, never Viewers, never for a document in the Trash, and never in a closed year.
  - Fields: vendor, invoice or credit memo number, date (invoice date, credit memo date or payment date), PO number, total or amount (required; a credit memo's stays below zero), "What is it?" for an other document, and the No payment reason of a document filed directly with a dollar amount. Changing such a document's total from $0.00 to another amount asks the questions of section 5.5.
  - Every change is recorded in the audit trail with each field's value before and after, in plain English.
  - **Changing the vendor, or changing the date into another year, of a filed document moves it** to that vendor's folder for that year, asking first if the folder does not exist or is archived (section 5.7).
  - **A document inside a bundle cannot change vendor**, because a bundle has one vendor. Manila says to unfile the bundle first.
  - Changing a receipt's payment date so that the bundle's earliest receipt falls in another year moves the whole bundle to that year's folder, asking first if needed.
  - Numbers and amounts of documents in a bundle can be corrected. The receipt amount check (section 5.3) is not repeated, but the screen says the bundle's amounts changed and were not checked again, and the audit trail records it.
  - A corrected vendor name that Manila does not know is asked about first (section 5.7). The possible-duplicate check runs again when the number or the vendor changes.

### 5.7 Manila asks before it creates anything

Manila never creates a vendor or a folder on its own. Only the year's drawer is created automatically.

- **A vendor Manila does not know.** When a typed vendor name is not a known vendor or one of its spellings, Manila asks: "I don't know a vendor called "Palmwodo". Did you mean Palmwood? Or create it as a new vendor?", with a button for each of up to three close matches, **Create new vendor**, and **Go back**. Choosing a match files the document under that vendor; the typed spelling is not remembered. Creating a vendor is recorded in the audit trail.
- **A vendor with no folder in that year.** When filing would need a vendor folder that does not exist yet (filing a bundle, filing directly, restoring from the Trash, or a correction that moves a document), Manila says "Palmwood has no folder in 2027 yet." and offers **Create the folder**, **Use an existing folder** (a list of that year's folders, with hand-made folders whose name matches the vendor first, for example a hand-made "Marlowe"), or **Cancel and go back**. Using a hand-made folder links it to the vendor from then on, recorded in the audit trail. Hand-made folders are never taken over without being chosen.
- **An archived folder.** See section 4.3: "That folder is archived. Bring it back?"
- Close the year (section 4.4) still copies folders into the next year: that is an Admin's explicit action.

**How questions work, on every screen.** The person's answer is sent back to the server, which checks everything again before it acts; a question answered a while ago never skips a check. A screen never answers a question on the person's behalf. If several questions apply, they come one after another in this order: an unknown vendor, a possible duplicate, filing away a dollar amount (and why), more than one receipt, amounts that do not match, then a missing or archived folder.

## 6. Inbox tray

The tray shows the shared mailbox **accounting@example.com**, hosted at the mail provider, including every mail folder (Inbox, RECEIVED and the rest). Changes made in the tray appear in the mail provider's portal and the reverse.

**Manila never files, moves or deletes an email on its own.** It labels and suggests; a person decides.

### 6.1 Categories

| Label | Meaning | Usual action |
|---|---|---|
| Invoice | Looks like a bill | File this |
| Receipt | Looks like a payment confirmation | Attach to bills |
| Other | Statements, questions, general mail | Handle by hand, or file the attachment as an other document |
| Likely junk | Marketing, spam, newsletters | Delete, singly or several at once |
| Ask the Accountant | Manila is not confident | Choose the right label |

- A label is applied only when Manila is confident. Otherwise the email is labelled Ask the Accountant.
- Admins and Filers can change any label with one click.
- Corrections are remembered per sender.

### 6.2 Filing an invoice from the tray

1. Click **File this** on the PDF.
2. Manila shows what it read: whether it is an invoice or a credit memo, vendor, number, date, PO number, total. The Filer confirms or corrects. An unknown vendor or a missing folder is asked about as in section 5.7.
3. Choose **Open Bills** or **File directly**.
4. If the PO looks like a rehab PO, the forward prompt appears pre-ticked (section 6.4).
5. After the invoice is safely saved, the email moves to RECEIVED automatically. This auto-move is an Admin setting, on by default.

### 6.3 Attaching a receipt from the tray

1. Click **Attach to bills** on the receipt email.
2. Manila reads vendor, payment date and amount, and lists that vendor's open invoices and credit memos with any suggestions.
3. The Filer ticks the invoices (and any credit memos) and confirms. The amount check of section 5.3 applies.
4. The bundle is filed and the email moves to RECEIVED.

The tray also shows the Receipts waiting section of section 4.1.

If the receipt is the email itself with no attachment, Manila saves the email as a PDF and uses that.

### 6.4 Forward to rehab

- After an invoice is filed, Manila can ask: **"Forward to rehab@example.com?"**
- The box is pre-ticked when the PO is five digits followed by two letters, with or without a dash (`12345-PM` or `12345PM`). It is only a suggestion; the Filer can tick or untick it.
- Subject line, all capitals: `VENDOR INVOICE # <invoice number>`
  - Example: `PALMWOOD INVOICE # 123456`
  - The PO is never part of the subject line (owner's decision, December 8, 2026; it replaces the earlier `PO # <PO number>` ending). The PO still decides whether the box is pre-ticked.
- The invoice PDF is attached.
- The forwarding address is an Admin setting.
- A forward is shown as sent only after the mail server confirms it. A failed send offers a retry.

### 6.5 Other tray actions

Forward to any address, move to any mail folder, and delete. Replies and new messages are written in the mail provider's portal.

### 6.6 When the mailbox cannot be reached

- The tray shows a clear message with a Retry button. The cabinets, bundles and uploads keep working.
- Filing from the tray has two steps: (A) save the document in Manila, then (B) move the email. Step A always completes first.
- If step B fails, Manila remembers the move and retries until it succeeds. Meanwhile the email is marked "Already filed, waiting to move" and cannot be filed a second time.

## 6a. Card wallet

The company issues a virtual card number for each vendor through its card issuer's portal. Each number works only at that vendor. Today the list is kept in Excel. The Card wallet replaces that spreadsheet.

The wallet is for Example Medical Supplies only. It is built as a separate module, switched on in this company's installation, and is left out of any version of Manila published or sold to other businesses.

### What it holds

For each vendor: the card number, expiry date, 3-digit security code, and an optional note. A vendor can have more than one card, for example when a card is replaced.

### How it is used

- A **Card wallet** button sits on the home screen beside Open Bills. Only the Admin and Filers see it.
- The wallet lists vendors A to Z with each card masked, showing only the last four digits (`•••• •••• •••• 4821`).
- A search box on this page finds a card by **vendor name**. Cards never appear in the top search, in Open Bills, or in folders.
- **Reveal** asks for the user's password again, then shows the number, expiry and code for that one card.
- Each of the three values has its own **Copy** button.
- A revealed card hides itself after 30 seconds, and the wallet locks after 5 minutes without activity.
- Cards close to their expiry date are flagged.
- Admins and Filers can add, edit and remove cards.
- The existing Excel list is imported once at setup.

### How it is protected

- Card details are encrypted separately from everything else, with a key that is not stored in the database. Backups contain only the encrypted form.
- Card details are never included in search, archives, downloads, or the audit trail's contents.
- The audit trail records every wallet opening, reveal, copy, addition, edit and removal, with who and when, but never the card values themselves.
- Viewers have no access and no indication the wallet exists.

## 7. Automatic reading

- Reads vendor, invoice number, invoice date, PO number and total from invoices (and the same from credit memos, telling the two apart), and vendor, payment date, amount and invoice numbers from receipts.
- **The total, not the balance due.** When an invoice prints both a total and a balance due (for example $0.00 because it was already paid), the reader fills in the invoice total. The Filer can change it. A credit memo's amount is filled in below zero, whatever sign it is printed with.
- Runs entirely on the company's server. No document is sent to an outside service.
- Works best on PDFs that contain real text. Scans and photos are read with optical character recognition, which is less accurate; the screen says so.
- Every reading is shown to the Filer for confirmation before anything is filed or forwarded. Reading never saves, files, forwards, ticks a bill or answers a question.
- When the Filer corrects a reading before saving, Manila remembers where that vendor prints each detail and improves for that vendor. What is remembered belongs to that vendor in that company only (section 11.3).
- Manila fills in only a vendor it already knows. A vendor whose name is printed only as a logo is left blank until it has been learned.
- If a field cannot be read, it is left blank for the Filer to type. A blank is better than a wrong guess.
- If Manila is busy or a file cannot be read, the details are left blank and saving works as usual.

## 8. Search

There are three searches, each scoped to where the user is.

| Search | Where | Finds |
|---|---|---|
| Search everything | Top of every screen | Invoice number, PO number or dollar amount, across Open Bills, the Cabinet in every year, and the archives |
| Find a vendor folder | Inside an open drawer | Vendor folders in that year, by name or by letter |
| Find an open bill | Inside Open Bills | Vendor, invoice number, PO number or amount |

- The top search does not match on vendor names. Vendors are found inside a drawer or inside Open Bills.
- Amounts match with or without the dollar sign and commas.
- Results show where each document is (Open Bills, a year, or Archived) and open it in place.
- Viewers get results only from what they may see.
- Emails in the Inbox tray are not included until their document is filed. The tray has its own search.

## 9. Audit trail

Every entry records the date and time, the user's name, the action, the item it was done to, and the before and after values where something changed.

- Covers logins, uploads (receipts waiting, credit memos and documents split from a PDF, with their pages, included), what the reader learned from a correction (named in the upload's entry, never the document's text), filing, bundling, unfiling, edits (each field before and after), new vendors, forwards, mail moves and deletions, folder changes (including folders brought back from the archive or linked to a vendor), the Permanent tag, Trash, year closing, user changes, setting changes, and failed sign-ins.
- Failed sign-ins are recorded by username only, never the password. To keep the trail readable, a run of wrong passwords is recorded once, when it makes the username wait, and a successful sign-in notes how many wrong tries came before it. Tries with a username that does not exist are written only to the server's log, not to the trail.
- Filterable by user, date, vendor and action.
- Visible to the Admin only.
- Entries cannot be edited or deleted by anyone, including the Admin.

## 10. Access and safety

- **In the office:** any computer or phone on the office network opens Manila in a browser.
- **Off-site:** through Tailscale, a private encrypted link installed once on each device. Manila is never exposed to the public internet.
- **Phones:** the same site with a small-screen layout and a home-screen icon. No app store.
- **Backups:** every night, the database and all files are copied to a second drive, and an encrypted copy is sent off-site. A restore is tested before go-live.
- **Mailbox password:** stored encrypted on the server and never displayed.
- **Passwords:** stored as one-way hashes, so nobody can read them.
- **Guessing passwords:** slowed down by the sign-in slowdown of section 3, never a permanent lock-out.

## 11. How it is built

### 11.1 Parts

| Part | Job | Depends on |
|---|---|---|
| Screens | What users see, on computer and phone | Server program |
| Server program | Enforces every rule and permission | Database, file store |
| Mail connector | Lists folders, fetches, moves, deletes and forwards mail | hosted mailbox |
| Reader | Extracts details from PDFs and images | File store |
| Classifier | Labels tray emails | Reader, sender history |
| Database | Records for everything below | none |
| File store | The original files, in a folder on the server | none |
| Backup job | Nightly copies | Database, file store |

Rules live in the server program, not in the screens, so they cannot be bypassed. Each part can be built and tested on its own.

### 11.2 Technology

- **Language:** TypeScript throughout
- **Screens:** React, built as an installable web app (PWA)
- **Server program:** Node.js (current long-term-support release) with Fastify, running as a Windows service
- **Database:** PostgreSQL
- **Mail:** IMAP for reading and organising, SMTP for forwarding, both over encrypted connections
- **Reader:** PDF text extraction, with Tesseract OCR for scans and images
- **Combined PDFs:** generated on request from the originals

### 11.3 Records kept

- **Organization:** the company. Every other record belongs to one, which is what later allows more than one company.
- **Users:** name, login, role, active or not
- **Sign-in attempts:** a count of recent wrong passwords per username and per network address, and how long the next try must wait
- **Vendors:** name and alternate spellings
- **Years:** open or closed
- **Folders:** title, year, vendor (if any), archived or not
- **Documents:** file, fingerprint, type (invoice, receipt, credit memo, other), vendor, number, date, PO, total (below zero for a credit memo), "What is it?" label (other documents), no payment and its reason, source, current location, and for a document split from a PDF, the original's fingerprint and its pages
- **Bundles:** vendor, folder, receipts in order, credit memos in order, invoices in order
- **Mail items:** which email a document came from, its category, and any move still owed
- **Sender hints and vendor reading hints:** what Manila has learned from corrections. A vendor reading hint is, per company, vendor, document type and detail, the label printed next to that detail and whether the value is beside or below it; or a web or email address that identifies a vendor
- **Settings:** forwarding address, auto-move, Viewer access to Open Bills, sign-out time
- **Audit entries**

### 11.4 Rules the server enforces

- A folder with any contents cannot be permanently deleted.
- A closed year cannot be changed until the Admin reopens it. The only exceptions are adding or removing the Permanent tag, and archiving or restoring a folder.
- A year is archived only by the Admin and only after the retention period has passed.
- Everything in a bundle shares one vendor, and a document inside a bundle cannot change vendor.
- A bundle has at least one invoice and at least one receipt.
- A receipt belongs to at most one bundle.
- A second receipt requires explicit confirmation.
- A receipt has an amount, and attaching receipts whose amounts differ from the invoices minus the credit memos requires explicit confirmation.
- Every invoice, credit memo and receipt has a total and every invoice and credit memo a number. A credit memo's total is below zero; invoice totals and receipt amounts are never below zero.
- Filing directly an invoice or credit memo whose total is not $0.00 requires explicit confirmation and a reason.
- An other document has a "What is it?" label.
- A reading only fills in details for a person to confirm; nothing is saved, filed or forwarded because of a reading alone.
- A document split from a PDF is a new file of whole pages copied unchanged from the original. The original is never changed and is kept while any document made from it exists.
- No vendor and no folder is created without explicit confirmation; only the year's drawer is made automatically. A hand-made folder is linked to a vendor only when a person chooses it.
- Nothing is filed, restored or moved into an archived folder, and no new folder takes an archived folder's name, without explicit confirmation to bring that folder back.
- A folder name is used at most once in a year, archived folders included.
- A correction that changes a filed document's vendor or year moves it to the matching vendor folder, with the same confirmations as filing.
- Removing the Permanent tag requires two confirmations.
- Repeated wrong passwords slow down sign-in for that username and that address; never a permanent lock-out.
- An email is moved only after its document is saved.
- An email already filed cannot be filed again.
- Viewers cannot change anything, and cannot see Open Bills unless the setting is on.
- Card details are returned only after the password is re-entered, only to Admins and Filers, and every reveal is logged.

## 12. Versions

Version numbers use the form **x.y.z**:

- **x (major):** large changes, such as a redesigned interface or a major new capability like the QuickBooks link
- **y (minor):** small new features and improvements
- **z (patch):** bug fixes, spelling corrections and error fixes

While Manila is being built and only the owner tests it, each plan is a release numbered **0.y.z** (v0.4.0), shown in the app as "Beta 0.4.0". When building is complete and employees start testing, releases are numbered betas of the launch version (**v1.0-beta.1**, v1.0-beta.2 …, shown as "1.0 Beta 1"), then a release candidate, and the go-live release on January 1, 2027 is **1.0.0** (owner's decision, December 7, 2026; see `VERSIONING.md`).

The version is shown at the bottom of every screen. Every release is listed in a CHANGELOG file in plain English and tagged in GitHub.

## 13. Build order

Each step ends with something that can be clicked and tried.

1. Foundation: logins, roles, audit trail, version display
2. The Cabinet: years, folders, upload, folder rules, Trash
3. Open Bills and bundles: sorting, attach receipt, second-receipt warning, File directly, unfile, combined PDF
4. Phone layout and camera scanning
5. The reader and the confirm screen
6. Inbox tray: folders, categories, File this, Attach to bills with suggestions, auto-move, forward, delete, rehab prompt
7. Search, Close the year, Admin settings
8. Server install: Windows service, backups, Tailscale

### Schedule

| When | What |
|---|---|
| By mid-October | Spec approved, documents written, GitHub repo set up, clickable mockup shown to the accountant |
| Mid-October to mid-November | Steps 1 to 4 |
| Mid-November to early December | Steps 5 to 7 |
| December | Step 8, trial on real 2026 invoices, fixes, training |
| January 1, 2027 | Version 1.0.0 live |

If time runs short, the first thing reduced is automatic reading of scanned or unusual invoices, which would fall back to typing for those documents.

## 14. Testing

- **Automated checks** for every rule in section 11.4 and for sorting, year assignment, the rehab PO pattern and the subject line format. They run on every change.
- **Owner check** of each build step against a short checklist.
- **Mail safety:** development and early testing use a separate test mailbox. The accounting@ mailbox is connected only for the December trial.
- **December trial:** the accountant processes real 2026 invoices in Manila alongside the paper process.
- **Restore test:** one full restore from backup before go-live.
- **Go-live:** test data is cleared, the 2027 drawer is created, and every 2026 invoice still unpaid is entered into Open Bills so that Manila starts with the real open bills.

## 15. Needed from Example Medical Supplies

| When | What |
|---|---|
| Now | Sample invoices and receipts from several vendors, including a rehab invoice and a $0 invoice |
| Early November | Windows Server version and access; a test mailbox at the mail provider |
| December | The accounting@ mailbox login; a backup drive; about an hour a week of the accountant's time |

## 16. Decisions still open

These do not block the build.

1. **Name:** "Manila" is a working name only. Its domains are taken and the name is in use by other software, so a final name is still to be chosen.
2. **Remembering a corrected vendor spelling.** When someone picks "Palmwood" after typing "Palmwodo", Manila does not remember the typo as a spelling of Palmwood. Should it offer to? (Suggested: not now.)
3. **Software licence before any sale.** The iPhone photo reader includes a component under the LGPL-3.0 licence. It is fine for the first customer; check it before Manila is sold to other businesses. Not urgent.
