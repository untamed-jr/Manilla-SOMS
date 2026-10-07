# Manila: Design Spec

- **Date:** October 6, 2026
- **Status:** Draft for owner review
- **First customer:** Sherman Oaks Medical Supplies
- **Target:** Beta testing in December 2026, version 1.0.0 live on January 1, 2027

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

- Writing new emails or replies. That stays in the Rackspace portal.
- Approval workflows, payment processing, or anything that changes the books.

## 3. People and permissions

| | Admin | Filer | Viewer |
|---|---|---|---|
| Browse and search the Cabinet, all years | Yes | Yes | Yes |
| See Open Bills | Yes | Yes | Only if the Admin switches it on |
| Inbox tray: file, bundle, forward, move, delete mail | Yes | Yes | No |
| Upload documents | Yes | Yes | No |
| Create, rename, archive folders | Yes | Yes | No |
| Permanently delete empty folders | Yes | No | No |
| Restore from the Trash | Yes | Yes | No |
| Permanently delete from the Trash, or empty it | Yes | No | No |
| Tag or untag a document Permanent | Yes | Yes | No |
| Close or reopen a year | Yes | No | No |
| Archive a year, or reopen an archive | Yes | No | No |
| Card wallet: view, reveal, add, edit, remove | Yes | Yes | No |
| Users, settings, audit trail | Yes | No | No |

- Every person has their own login. Passwords are never shared.
- "Viewers can see Open Bills" is one Admin setting, off by default.
- Sessions sign out automatically after 30 minutes of inactivity (adjustable by the Admin).

## 4. The two cabinets

### 4.1 Open Bills

One folder holding every invoice that is waiting to be paid.

- Sorted by vendor name A to Z, then invoice date, then invoice number.
- Not tied to a year. An invoice unpaid on December 31 simply stays there.
- Each invoice shows vendor, invoice number, invoice date, PO number and total.
- If an invoice number already exists for the same vendor, Manila warns about a possible duplicate and lets the Filer continue or cancel.
- There are usually 40 or more open bills, so the folder has its own search box (vendor, invoice number, PO number or amount) and a row of vendor buttons, each showing that vendor's count. A line shows how many are displayed, for example "Showing 7 of 46 open bills."

### 4.2 The Cabinet

- One drawer per calendar year, chosen with a year selector.
- Inside each drawer, folders are listed A to Z. Most are vendor folders; custom folders with any title are allowed.
- A folder holds bundles, directly filed invoices, and misc documents (statements, W-9s, contracts, anything else).

### 4.3 Folder rules

- **Create:** any title. Typing a new vendor name while filing creates that vendor's folder automatically.
- **Rename:** allowed. Vendors keep alternate spellings so "Permobil Inc." and "PERMOBIL" go to one folder.
- **Archive:** always allowed. Archived folders are hidden from the main view and can be restored.
- **Permanently delete:** offered only when the folder is empty. If anything is in it, including items in the Trash that came from it, only Archive is available.

### 4.4 Years

- A year's drawer is created automatically the first time something needs to be filed in it. This matters in January, when 2027 receipts arrive before 2026 has been closed.
- **Close the year** (Admin only):
  1. Locks that year as read-only. Everyone can still browse and search it.
  2. Copies every non-archived folder, empty, into the next year, skipping any that already exist there.
- A closed year can be reopened by the Admin to correct a mistake. Closing and reopening are recorded in the audit trail.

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

- **Home screen:** a filing cabinet with one drawer per year, newest on top, and the Open Bills folder beside it showing its count. The Open Bills folder stays in view while scrolling.
- **Drawers build up over time:** one drawer in 2027, two in 2028, and so on. The current year and last year show as full drawers. From the third year on, a small **View older years** button under them reveals the rest.
- **Clicking a drawer** opens it to that year's folders, A to Z, with tabs. Hovering lifts a folder.
- **Finding a folder:** a search box narrows the folders as you type, and an A to Z strip shows only the folders starting with a chosen letter.
- **Clicking a folder** opens it to its documents, newest first. Clicking a bundle shows the receipt on top and its invoices underneath.

## 5. Documents and bundles

### 5.1 Documents

- Accepted files: PDF, JPG, PNG and HEIC (phone photos).
- Types: invoice, receipt, or misc.
- Sources: Inbox tray, manual upload (drag and drop or an Upload button), or phone camera.
- **Originals are never changed.** Each file is stored once, exactly as received, with a digital fingerprint that can prove it has not been altered.

### 5.1a Permanent documents

For documents that should not roll over by year, such as W-9s and contracts.

- An Admin or Filer can mark any misc document **Permanent**, or remove the tag. Viewers cannot.
- The file is stored once. It appears in that folder in the year it was added and in every later year, without being copied.
- It shows a visible **Permanent** tag everywhere it appears, for all roles including Viewers.
- Close the year carries it forward automatically; the new year's copy of the folder shows it straight away.
- Removing the tag stops it appearing in later years. It stays visible in the years up to that point.
- A folder holding a Permanent document counts as not empty, so it cannot be permanently deleted.

### 5.2 Bundles ("paper-clipped, not stapled")

A bundle is a record that lists one or more receipts and the invoices they paid. The files themselves stay separate and untouched.

- All invoices in a bundle belong to one vendor.
- Display order: receipts first in date order, then invoices by invoice date and invoice number.
- Opening a bundle shows it as one packet. Download or Print builds a combined PDF on the spot from the originals.
- Any single invoice or receipt in a bundle can be opened, downloaded or forwarded on its own.
- A bundle is filed in the vendor's folder for the year of its **earliest receipt date**. A December 2026 invoice paid in January 2027 is filed in 2027.

### 5.3 Receipts

- A bundle normally has one receipt.
- If a bundle would have more than one, Manila warns and asks for confirmation. This happens in both cases:
  - **While bundling:** "You've selected two receipts for this bundle. Did you mean to include both?"
  - **After bundling:** "This bundle already has a receipt. Did you mean to include two?"
- After a second receipt is confirmed, the invoice selection opens again so more invoices can be added, with suggestions based on that receipt.
- A receipt can belong to only one bundle. Attaching it to a second bundle is blocked, with a message naming the bundle that already has it.
- A wrongly attached receipt can be replaced by a Filer. The swap is recorded.

### 5.4 Invoice suggestions

When a receipt is being attached, Manila reads the receipt and the body of its email. Open invoices for that vendor that match by invoice number, or whose totals add up to the payment amount, are marked **Suggested** at the top of the list.

Suggestions are never ticked automatically. The Filer ticks them, or clicks "Accept suggestions."

### 5.5 File directly

For invoices with nothing to pay, such as $0.00 invoices and credit memos kept for reference.

- Skips Open Bills and needs no receipt.
- Filed in the vendor's folder for the year of the **invoice date**, marked "No payment."
- Manila pre-selects this route when it reads a total of $0.00. The Filer can override it.

### 5.6 Fixing mistakes

- A bundle can be unfiled. Its invoices return to Open Bills and its receipt becomes unattached.
- A document added by mistake goes to Manila's Trash, which works like a recycle bin and is separate from the mailbox's trash.
  - Each item can be **restored** to where it came from (Admin or Filer) or **permanently deleted** on its own (Admin).
  - The Admin can also empty the whole Trash.
  - Nothing is cleared automatically. Every 90 days, if the Trash is not empty, the Admin is asked whether to clear it.
- Vendor, invoice number, dates, PO and total can be corrected at any time in an open year.

## 6. Inbox tray

The tray shows the shared mailbox **accounting@shermanoaksmedical.com**, hosted at Rackspace, including every mail folder (Inbox, RECEIVED and the rest). Changes made in the tray appear in the Rackspace portal and the reverse.

**Manila never files, moves or deletes an email on its own.** It labels and suggests; a person decides.

### 6.1 Categories

| Label | Meaning | Usual action |
|---|---|---|
| Invoice | Looks like a bill | File this |
| Receipt | Looks like a payment confirmation | Attach to bills |
| Other | Statements, questions, general mail | Handle by hand, or file the attachment as misc |
| Likely junk | Marketing, spam, newsletters | Delete, singly or several at once |
| Ask the Accountant | Manila is not confident | Choose the right label |

- A label is applied only when Manila is confident. Otherwise the email is labelled Ask the Accountant.
- Admins and Filers can change any label with one click.
- Corrections are remembered per sender.

### 6.2 Filing an invoice from the tray

1. Click **File this** on the PDF.
2. Manila shows what it read: vendor, invoice number, invoice date, PO number, total. The Filer confirms or corrects.
3. Choose **Open Bills** or **File directly**.
4. If the PO looks like a rehab PO, the forward prompt appears pre-ticked (section 6.4).
5. After the invoice is safely saved, the email moves to RECEIVED automatically. This auto-move is an Admin setting, on by default.

### 6.3 Attaching a receipt from the tray

1. Click **Attach to bills** on the receipt email.
2. Manila reads vendor, payment date and amount, and lists that vendor's open invoices with any suggestions.
3. The Filer ticks the invoices and confirms.
4. The bundle is filed and the email moves to RECEIVED.

If the receipt is the email itself with no attachment, Manila saves the email as a PDF and uses that.

### 6.4 Forward to rehab

- After an invoice is filed, Manila can ask: **"Forward to rehab@shermanoaksmedical.com?"**
- The box is pre-ticked when the PO is five digits followed by two letters, with or without a dash (`12345-PM` or `12345PM`). It is only a suggestion; the Filer can tick or untick it.
- Subject line, all capitals: `VENDOR INVOICE # <invoice number> PO # <PO number>`
  - Example: `PERMOBIL INVOICE # 123456 PO # 12345-PM`
  - The PO is always written with the dash, even if the invoice shows none.
- The invoice PDF is attached.
- The forwarding address is an Admin setting.
- A forward is shown as sent only after the mail server confirms it. A failed send offers a retry.

### 6.5 Other tray actions

Forward to any address, move to any mail folder, and delete. Replies and new messages are written in the Rackspace portal.

### 6.6 When the mailbox cannot be reached

- The tray shows a clear message with a Retry button. The cabinets, bundles and uploads keep working.
- Filing from the tray has two steps: (A) save the document in Manila, then (B) move the email. Step A always completes first.
- If step B fails, Manila remembers the move and retries until it succeeds. Meanwhile the email is marked "Already filed, waiting to move" and cannot be filed a second time.

## 6a. Card wallet

The company issues a virtual card number for each vendor through its Capital One portal. Each number works only at that vendor. Today the list is kept in Excel. The Card wallet replaces that spreadsheet.

The wallet is an optional feature, switched off by default and switched on for Sherman Oaks Medical Supplies. It is kept optional because storing card numbers brings card-industry security obligations for anyone who later hosts Manila for other businesses.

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

- Reads vendor, invoice number, invoice date, PO number and total from invoices, and vendor, payment date, amount and invoice numbers from receipts.
- Runs entirely on the company's server. No document is sent to an outside service.
- Works best on PDFs that contain real text. Scans and photos are read with optical character recognition, which is less accurate.
- Every reading is shown to the Filer for confirmation before anything is filed or forwarded.
- When the Filer corrects a reading, Manila remembers where that vendor prints each detail and improves for that vendor.
- If a field cannot be read, it is left blank for the Filer to type.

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

- Covers logins, uploads, filing, bundling, unfiling, edits, forwards, mail moves and deletions, folder changes, Trash, year closing, user changes and setting changes.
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

## 11. How it is built

### 11.1 Parts

| Part | Job | Depends on |
|---|---|---|
| Screens | What users see, on computer and phone | Server program |
| Server program | Enforces every rule and permission | Database, file store |
| Mail connector | Lists folders, fetches, moves, deletes and forwards mail | Rackspace mailbox |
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
- **Vendors:** name and alternate spellings
- **Years:** open or closed
- **Folders:** title, year, vendor (if any), archived or not
- **Documents:** file, fingerprint, type, vendor, invoice number, invoice date, PO, total, source, current location
- **Bundles:** vendor, folder, receipts in order, invoices in order
- **Mail items:** which email a document came from, its category, and any move still owed
- **Sender hints and vendor reading hints:** what Manila has learned from corrections
- **Settings:** forwarding address, auto-move, Viewer access to Open Bills, sign-out time
- **Audit entries**

### 11.4 Rules the server enforces

- A folder with any contents cannot be permanently deleted.
- A closed year cannot be changed until the Admin reopens it.
- A year is archived only by the Admin and only after the retention period has passed.
- All invoices in a bundle share one vendor.
- A receipt belongs to at most one bundle.
- A second receipt requires explicit confirmation.
- An email is moved only after its document is saved.
- An email already filed cannot be filed again.
- Viewers cannot change anything, and cannot see Open Bills unless the setting is on.
- Card details are returned only after the password is re-entered, only to Admins and Filers, and every reveal is logged.

## 12. Versions

Version numbers use the form **x.y.z**:

- **x (major):** large changes, such as a redesigned interface or a major new capability like the QuickBooks link
- **y (minor):** small new features and improvements
- **z (patch):** bug fixes, spelling corrections and error fixes

Until go-live, releases are beta and numbered **0.y.z-beta**, shown in the app as "Beta 0.4.0" for example. The go-live release on January 1, 2027 is **1.0.0**.

The version is shown at the bottom of every screen and on an About page. Every release is listed in a CHANGELOG file in plain English and tagged in GitHub.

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

## 15. Needed from Sherman Oaks Medical Supplies

| When | What |
|---|---|
| Now | Sample invoices and receipts from several vendors, including a rehab invoice and a $0 invoice |
| Early November | Windows Server version and access; a test mailbox at Rackspace |
| December | The accounting@ mailbox login; a backup drive; about an hour a week of the accountant's time |

## 16. Decisions still open

These do not block the build.

1. **Name:** "Manila" is a working name only. Its domains are taken and the name is in use by other software, so a final name is still to be chosen.
