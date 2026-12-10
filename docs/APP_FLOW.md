# App Flow

Every screen and the paths between them. Behaviour is defined by the spec; screens marked with a plan number are built in that plan. Plan 1 builds the screens marked 1; Plan 1b adds the dialogs marked 1b.

## Screens

| Screen | Route | Plan | Admin | Filer | Viewer |
|---|---|---|---|---|---|
| Sign in | `/login` | 1 | yes | yes | yes |
| Home (cabinet) | `/` | 1 | yes | yes | yes |
| Drawer (one year's folders) | `/years/:year` | 1 | yes | yes | yes |
| Folder (documents and bundles) | `/folders/:id` | 1 | yes | yes | yes |
| Open Bills | `/open-bills` | 1 | yes | yes | only if allowed |
| Trash | `/trash` | 1 | yes | yes | no |
| Users | `/users` | 1 | yes | no | no |
| Audit trail | `/audit` | 1 | yes | no | no |
| Add document (one flow for every type) | dialog | 1b | yes | yes | no |
| Edit details | dialog | 1b | yes | yes | no |
| Questions: which vendor, no folder yet, archived folder, amounts do not match | dialogs | 1b | yes | yes | no |
| Phone camera scan | in Add document | 2 | yes | yes | no |
| Confirm what Manila read | dialog | 3 | yes | yes | no |
| Inbox tray | `/inbox` | 4 | yes | yes | no |
| Search results | top bar | 5 | yes | yes | yes, limited |
| Settings, Close the year, Archives | `/settings` | 5 | yes | no | no |
| Card wallet | `/wallet` | 6 | yes | yes | no, and no hint it exists |

Every page has the top bar (the Manila name and a Home link back to the filing cabinet for every role, then the other links, with the search box from Plan 5, the user's name and Sign out) and the version in the footer, for example "Beta 0.1.0". Roles are enforced by the server; a screen only hides what the server would refuse.

## Paths for every role

- **Sign in** leads to Home. A wrong password shows the server's message. After 5 wrong passwords the screen says how long to wait before trying again. After 30 idle minutes the next action returns to Sign in.
- **Home** shows drawers newest first (two full drawers, then a "View older years (N)" button) and the Open Bills folder on their left (above them on a phone) with its count, always in view while scrolling. For Admins and Filers it adds "N receipts waiting" when there are some.
  - Click a drawer, then the Drawer.
  - Click Open Bills, then Open Bills.
- **Drawer** shows that year's folders A to Z (numbers in natural order) with tabs.
  - "Find a vendor folder" and the A to Z strip narrow the list; "Showing N of M folders."
  - Click a folder, then the Folder.
- **Folder** shows documents and bundles newest first with tags (Paid, No payment, Permanent). Other documents are named by their "What is it?" label.
  - Click a bundle to see the receipt on top, then any credit memos, then its invoices.
  - Click a document to open the original in a new tab.
  - "Download bundle" gives the combined PDF.
- **Back** returns folder to drawer to Home.

## Admin and Filer paths

- **Add a document:** Open Bills (or a folder), "Add document", drop or choose the file, choose Invoice, Receipt, Credit memo or Other document, then fill in what that type needs:
  - Invoice: vendor, invoice number, date, PO, total (required; $0.00 allowed); Open Bills or File directly (a $0.00 total pre-selects File directly).
  - Credit memo: vendor, number, date, PO, amount (250 or -250 both become -$250.00); Open Bills or File directly.
  - Receipt: vendor, payment date, amount; it goes to "Receipts waiting to be attached".
  - Other document: "What is it?" (W-9, Contract, Statement, Misc or free text) and which folder (from a folder page, that folder).
  - A duplicate number asks "This vendor already has invoice # N. File it anyway?"
  - **Reading (Plan 3):** as soon as a file is chosen or a scan is made, Manila reads it on the server. A line above the boxes says "Reading the document…", then "Manila filled in what it could read. Check each detail before you save." (adding "This was read from a picture, which is less accurate." for scans and photos), or "Manila could not read the details of this document. Type them in." or "Manila is busy reading other documents. Type the details in." Boxes the person has not touched are filled and tagged **Read by Manila** until edited; a typed box and a chosen type are never changed; Save works while reading. For a receipt a line shows "Invoices it pays (read by Manila): …" (shown only, not saved). Nothing is read for a scan in two parts or an Other document opened from a folder.
  - **A PDF holding more than one document:** "This PDF seems to hold 2 documents: pages 1 to 2 (credit memo CM-7) and pages 3 to 4 (invoice 100)." with **Make 2 separate documents** and **Keep as one document**. After Make, the window says "Document 1 of 2: pages 1 to 2" (filled from those pages), then "Document 2 of 2: pages 3 to 4". Closing after document 1 says what was left unsaved. A split document shows "Made from pages 3 to 4 of <file name>" and, for Admins and Filers only, **Open the original**. If the server cannot split the file, **Keep as one document** is offered again.
  - On a phone: **Scan with camera** is offered next to **Choose a file**. Scan pages: Take a photo (or Add photos already taken), then **Check page** (Use this page, Retake, Use the whole photo), then the Pages list (Turn, Retake, Move up, Remove) and **Use these pages**. Add document then says "Scan, N pages" and the rest is the same as for a chosen file. Over 50 pages the screen says "This scan will be saved as Part 1 and Part 2"; only an Other document can be saved so, as "Statement, part 1 of 2" and "Statement, part 2 of 2". Pressing Save again after a lost connection never files twice.
  - On a phone the top bar is a **Menu** button (links, name, Sign out); in the iPhone app a **Back** button goes up one step.
- **Questions Manila may ask while filing** (each answer is sent back to the server, which checks again):
  - "I don't know a vendor called "Palmwodo". Did you mean Palmwood? Or create it as a new vendor?": one button per suggestion, Create new vendor, Go back.
  - "Palmwood has no folder in 2027 yet.": Create the folder, Use an existing folder (matching hand-made folders first), Cancel and go back.
  - "That folder is archived. Bring it back?": Bring it back, Go back.
  - "The receipt says $4,210.50, but the bills you ticked come to $4,000.50 (invoices $4,500.50 minus credits $500.00). Attach anyway?": Attach anyway, Go back.
  - Filing directly an invoice or credit memo that is not $0.00: "Are you sure you want to file away an invoice with a dollar amount?" (Yes, file it / Go back), then "Why?": A refund was issued to our credit card, or Other with a reason (File it / Go back).
- **Suggested bills (Plan 3):** in Attach to bills and in the invoice choice of Add another receipt, the open invoices and credit memos the receipt probably pays are listed first with the tag **Suggested** and an **Accept suggestions** button that ticks them; nothing is ever ticked automatically.
- **Attach a receipt:** tick one vendor's bills (at least one invoice; credit memos optional), "Attach receipt", add the file, payment date and amount, confirm. The amount question may follow. Two receipts ask for confirmation, before or after bundling. Adding a second receipt later reopens the invoice choice. A receipt already on another bundle is refused with that bundle named.
- **File directly from Open Bills:** "File directly" on a bill or credit memo files it into the vendor's folder, marked No payment (with the two questions above when it has a dollar amount, and the folder question if needed).
- **Receipts waiting:** at the top of Open Bills when there are some, with a banner. "Attach to bills" opens that vendor's open invoices and credit memos to tick, with the receipt chosen; "Edit details"; "Move to Trash".
- **Fix a mistake:** "Edit details" on a bill, a waiting receipt or a filed document (a change of vendor or year moves it; a bundle member keeps its vendor); "Unfile" on a bundle returns invoices and credit memos to Open Bills and receipts to Receipts waiting; "Move to Trash" on a document.
- **Folders:** Drawer, "+ New folder" (an archived folder's name asks to bring it back); Rename and Archive from the folder menu. Archive opens a box titled "Are you sure?" with the text 'Archive the folder "X"? It will be hidden from the drawer. You can bring it back from Show archived folders.' and the buttons Archive and Cancel; Restore does not. In a closed year only Archive and Restore are offered.
- **Trash:** list, Restore returns an item to where it came from (an archived folder asks to be brought back; a deleted folder asks which folder).
- **Permanent tag:** tick box on an other document in a folder, also in a closed year. Unticking asks twice: "Remove the Permanent tag? This document will stop appearing in later years." then "Are you sure?".
- **From Plan 4, Inbox tray (Admins and Filers):** open the tray, pick a mail folder (a picker on a phone), find an email by sender or subject, read the label and change it with one click (Manila remembers the correction for that sender); open an email (plain text, or its own layout in a locked frame; pictures on the internet are not loaded); "File this" on a PDF or picture attachment (the Add document window with the file named: confirm what Manila read, Open Bills or File directly, the usual vendor and folder questions, then an optional **Forward to rehab** after an invoice, and the email moves to RECEIVED); "Attach to bills" on a receipt email (confirm, tick suggested invoices; a receipt that is only the email's text is saved as a PDF first; the email moves once the receipt is attached, and until then shows "Receipt saved, waiting to be attached"); "Done with this email" for attachments that need no filing; Forward, Move to…, Delete (to the mailbox's deleted items; "Delete forever?" from there), and "Select all Likely junk". If the mailbox is unreachable, a message with Retry shows and the rest of Manila keeps working. A filed email still waiting to move shows "Already filed, waiting to move." Admins also have **Inbox settings**: move filed emails automatically, the folder they move to, and the rehab forwarding address.
- **From Plan 6, Card wallet:** list masked cards, find by vendor, Reveal (password again), Copy each value, add, edit, remove.

## Admin-only paths

- **Users:** list, create, change name, role or active, set password. "Reset sign-in attempts" lets someone who typed too many wrong passwords try again at once.
- **Audit trail:** filter by user, action, vendor and date.
- **Permanently delete:** an empty folder (Drawer menu); one Trash item or the whole Trash; the Trash asks "The Trash has N items. Clear it now?" every 90 days.
- **From Plan 5:** Close the year, reopen a year, Archive a year older than the retention period, reopen an archive, change settings (forwarding address, auto-move, Viewer access to Open Bills, sign-out time).

## Viewer paths

Sign in, Home, Drawer, Folder, open and download documents, search (Plan 5). No Open Bills unless the Admin allows it, no Receipts waiting, no Add document or Edit details, no Trash, no Inbox, no wallet, no settings.
