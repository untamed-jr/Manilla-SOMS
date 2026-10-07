# App Flow

Every screen and the paths between them. Behaviour is defined by the spec; screens marked with a plan number are built in that plan. Plan 1 builds the screens marked 1.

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
| Phone camera scan | in Upload | 2 | yes | yes | no |
| Confirm what Manila read | dialog | 3 | yes | yes | no |
| Inbox tray | `/inbox` | 4 | yes | yes | no |
| Search results | top bar | 5 | yes | yes | yes, limited |
| Settings, Close the year, Archives | `/settings` | 5 | yes | no | no |
| Card wallet | `/wallet` | 6 | yes | yes | no, and no hint it exists |
| About (version) | `/about` | not yet assigned (spec section 12 asks for it; Plan 1 shows the version in the footer only) | yes | yes | yes |

Every page has the top bar (with the search box from Plan 5, the user's name and Sign out) and the version in the footer, for example "Beta 0.1.0". Roles are enforced by the server; a screen only hides what the server would refuse.

## Paths for every role

- **Sign in** leads to Home. A wrong password shows the server's message. After 30 idle minutes the next action returns to Sign in.
- **Home** shows drawers newest first (two full drawers, then a "View older years (N)" button) and the Open Bills folder beside them with its count, always in view while scrolling.
  - Click a drawer, then the Drawer.
  - Click Open Bills, then Open Bills.
- **Drawer** shows that year's folders A to Z with tabs.
  - "Find a vendor folder" and the A to Z strip narrow the list; "Showing N of M folders."
  - Click a folder, then the Folder.
- **Folder** shows documents and bundles newest first with tags (Paid, No payment, Permanent).
  - Click a bundle to see the receipt on top and its invoices below.
  - Click a document to open the original in a new tab.
  - "Download bundle" gives the combined PDF.
- **Back** returns folder to drawer to Home.

## Admin and Filer paths

- **Add an invoice:** Open Bills, "Add invoice", choose the file, check or type vendor, invoice number, date, PO, total, choose Open Bills or File directly (a $0.00 total pre-selects File directly). A duplicate number asks "This vendor already has invoice # N. File it anyway?"
- **Attach a receipt:** tick one vendor's bills, "Attach receipt", add the file and payment date, confirm. Two receipts ask for confirmation, before or after bundling. Adding a second receipt later reopens the invoice choice. A receipt already on another bundle is refused with that bundle named.
- **Upload to a folder:** Folder, "Upload document" or drag and drop.
- **Fix a mistake:** edit details on the document; "Unfile" on a bundle returns invoices to Open Bills and the receipt to unattached; "Move to Trash" on a document.
- **Folders:** Drawer, "+ New folder"; Rename and Archive from the folder menu.
- **Trash:** list, Restore returns an item to where it came from.
- **Permanent tag:** on a misc document in a folder.
- **From Plan 4, Inbox tray:** open the tray, pick a mail folder, read the label; "File this" (confirm reading, Open Bills or File directly, optional rehab forward, email moves to RECEIVED); "Attach to bills" (confirm, tick suggested invoices, email moves to RECEIVED); forward, move, delete, change label. If the mailbox is unreachable, a message with Retry shows and the rest of Manila keeps working. A filed email still waiting to move shows "Already filed, waiting to move."
- **From Plan 6, Card wallet:** list masked cards, find by vendor, Reveal (password again), Copy each value, add, edit, remove.

## Admin-only paths

- **Users:** list, create, change name, role or active, set password.
- **Audit trail:** filter by user, action, vendor and date.
- **Permanently delete:** an empty folder (Drawer menu); one Trash item or the whole Trash; the Trash asks "The Trash has N items. Clear it now?" every 90 days.
- **From Plan 5:** Close the year, reopen a year, Archive a year older than the retention period, reopen an archive, change settings (forwarding address, auto-move, Viewer access to Open Bills, sign-out time).

## Viewer paths

Sign in, Home, Drawer, Folder, open and download documents, search (Plan 5). No Open Bills unless the Admin allows it, no upload, no Trash, no Inbox, no wallet, no settings.
