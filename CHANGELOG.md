# Changelog

What changed in each version, in plain English. Versions follow the owner's rules in `VERSIONING.md`: while Manila is being built and only the owner tests it, each plan is a 0.x version (v0.4.0, v0.5.0 …). When building is complete and employees start testing, releases become numbered betas of v1.0 (v1.0-beta.1, v1.0-beta.2 and so on), then v1.0-rc.1, and go-live is v1.0.

## Unreleased

Nothing yet.

## v0.5.0 (December 10, 2026): Plan 4, the Inbox tray

The shared mailbox now lives inside Manila. Not yet installed on the office server, and not yet tried on a real mailbox: the owner checklist says how.

- **The Inbox tray.** Admins and Filers see the shared mailbox and all of its mail folders. Manila reads it live from the mail provider, so a change made on the provider's website shows within a minute (the Inbox refreshes itself), and a change made in Manila shows on the provider's website at once. You can search a folder by sender or subject.
- **Every email has a label** (Invoice, Receipt, Other, Likely junk, Ask the Accountant). One click changes it, and Manila remembers your correction for that sender.
- **File this** saves an invoice or credit memo from an email: the same window as Add document, with what Manila read already filled in and the usual questions (a new vendor, a new folder). The document goes to Open Bills or is filed directly, and the email moves to RECEIVED. An email cannot be filed twice. An email with several attachments stays until each one is dealt with, and **Done with this email** covers the rest.
- **Attach to bills** saves a receipt from an email, even one that is only the email's own words (Manila saves it as a PDF), and opens the window that suggests which bills it paid. Until the receipt is attached, the email shows "Receipt saved, waiting to be attached" and stays where it is.
- **Forward to rehab.** After an invoice is filed from the Inbox, Manila offers to forward it to the rehab address an Admin set in **Inbox settings**. The box is ticked for a rehab PO (five numbers and two letters), you press **Done** to send, and "Sent." shows only when the mail server accepts it. The subject is the vendor and the invoice number, with no PO.
- **Forward, move and delete emails.** Delete sends an email to the mailbox's deleted items, where the mail provider's website can bring it back; deleting from there asks "Delete forever?".
- **Emails keep their own look.** An email shows with its layout and colours in a locked frame that cannot run anything or send anything. Pictures that sit on the internet are not loaded. Opening an email does not change it in the mailbox; Manila marks it as read only when it is filed.
- **When the mailbox cannot be reached,** the Inbox says so with **Retry** and the rest of Manila keeps working. A move that failed is tried again until it works.
- **Manila never files, moves or deletes an email by itself.** A person always starts it. Nothing is sent outside the server except a forward that you send.
- **The demo shows the Inbox,** with invented emails. Add `?mailbox=down` to the end of the demo's address (and reload the page) to see the message for an unreachable mailbox.
- A test in the screens that failed now and then on a busy machine is steadier.
- This release shows as **Beta 0.5.0**.

Known limits: pictures that sit on the internet are never loaded (there is no **Show pictures** button; the owner decided this on December 10, 2026), and only an Admin sees the mailbox's own address; the open email shows no **To** line; if you move or delete a filed email yourself and the mailbox does not answer, Manila does not move it afterwards on its own.

## v0.4.1 (December 8, 2026): the DO NOT PAY hold

An addition to Plan 3. Not yet installed on the office server.

- **Mark an open bill DO NOT PAY.** An Admin or Filer presses **DO NOT PAY** on a bill in Open Bills. Manila asks **who asked for it** (typed in words, required) and offers an optional **Notes** box (the reason, a credit or refund expected). The bill then shows a clear **DO NOT PAY** tag with who asked, the notes, and who marked it and when.
- **A held bill cannot be paid with a receipt by mistake.** It cannot be ticked for a bundle or attached to a receipt, it is never suggested, and the server refuses it even if the screen is bypassed.
- **Clear hold** asks **how it was settled** (required) and keeps the answer; the bill is then a normal open bill again. Setting and clearing a hold are both in the audit trail.
- **A hold stays through the Trash.** If a held bill is moved to the Trash and restored, it comes back still marked DO NOT PAY.
- **File directly** on a held bill also asks how the hold was settled, then ends the hold.
- Edit details still works on a held bill. Viewers see the tag and the details but cannot set or clear a hold.
- This release shows as **Beta 0.4.1**.

## v0.4.0 (December 7, 2026): Plan 3, the reader and the confirm screen

Manila now reads your documents for you. Not yet installed on the office server.

- **Manila reads invoices, credit memos and receipts and fills in the details for you to check.** Choose a file (or finish a phone scan) in **Add document** and Manila reads it on the server: what it is, the vendor, the number, the date, the PO and the total (for a receipt: the payment date, the amount and the invoices it pays). Each box it filled shows a small **Read by Manila** tag until you change it. A detail it is not sure of is left blank, never guessed.
- **Nothing is saved until you press Save.** You can type while Manila is reading, a box you typed is never changed, and **Save** works even if the reading has not finished.
- **Scans and photos are read too**, a little less accurately, and Manila says so.
- **The total, not the balance due.** When an invoice prints both, Manila fills in the invoice total. A $0.00 invoice still suggests **File directly**.
- **Manila learns where each vendor prints its details.** When you correct a detail, Manila remembers where that vendor prints it, for that vendor only, and uses it on that vendor's next document.
- **Suggested invoices.** In **Attach to bills** and **Add another receipt**, the open invoices a receipt probably pays are marked **Suggested** and listed first, with an **Accept suggestions** button. Nothing is ticked for you.
- **A PDF that holds more than one document can be split.** Manila offers **Make 2 separate documents** or **Keep as one document**. Each part is saved on its own with the usual questions, and shows "Made from pages 3 to 4 of …". The original is kept exactly as uploaded. Only Admins and Filers can **Open the original**, because it may hold pages of documents a Viewer cannot see.
- **A way to measure how well Manila reads**: `pnpm read-check` prints only counts, never a name, a word or an amount.
- **Nothing leaves the server.** Reading runs entirely on Manila's own server; no invoice or receipt is sent to an outside service.
- The version label also reads the numbered betas used from the first employee test (for example **1.0 Beta 1**). This release shows as **Beta 0.4.0**.

Not measured yet: how accurately Manila reads your real documents. The accuracy check needs the sample files again; see the owner checklist.

## v0.3.0 (beta)

Manila now works on a phone and can scan paper with the phone's camera. Not yet installed on the office server.

- **Every screen fits a phone.** The links at the top are under a **Menu** button, windows fill the phone screen with their buttons at the bottom, lists fit without sideways scrolling, and in Open Bills a bar at the bottom says how many bills are ticked and has **Attach receipt**. Each box asks the phone for the right keyboard.
- **The iPhone app.** On an iPhone, Manila can be added to the Home Screen. It then opens full screen with a **Back** button at the top, and documents open in the same window. The app keeps its own sign-in: sign in once inside it (and again after 30 minutes without use, as in Safari).
- **Scan with camera**, inside Add document. Take a photo of each page, or add photos already taken. Manila's own scanner finds the page, straightens it and trims the background, keeping the paper's colours. When it cannot find the page, it says so and you can **Use the whole photo** or retake it. Pages can be turned, retaken, moved up or removed.
- **One PDF per scan**, one page per photo, filed exactly like a file you chose (an invoice, receipt, credit memo or other document). The audit trail says "(scanned, 2 pages)".
- **Up to 50 pages per document.** A longer scan is saved in one Save as Part 1 and Part 2, as an Other document (for example "Statement, part 1 of 2").
- **Safe retries.** If the phone loses its connection while saving, pressing **Save** again never files a second copy; Manila says "This was already saved before the connection dropped. Nothing was added twice."
- **Protection for the server:** a PDF is now opened only in a guarded background worker with time and memory limits, so a damaged or hostile file cannot freeze Manila.
- A private demo page now includes sample pages so the scan screens can be tried without a camera.
- **Home screen:** the Open Bills folder now sits on the left of the filing cabinet. On a phone it sits above the drawers.
- **Dollar boxes tidy themselves when you leave them**, never while you type: 11 becomes 11.00, 11.1 becomes 11.10, .5 becomes 0.50, 1,234.5 becomes 1,234.50. A credit memo amount typed as 250 becomes -250.00. Anything that is not an amount is left as typed so the usual message appears. This applies to every amount box (Add document, Edit details, and the receipt windows).
- **Demo only:** editing a filed receipt's date now behaves like the real thing: a date in a closed year is refused with the plain message, and a date in an open year moves the whole bundle to that year (asking about the folder first when the vendor has none). The demo also asks about duplicate invoice numbers when you edit.
- Checked in a real browser at phone sizes (390 and 320 pixels wide, touch) as well as computer size, against a test copy of Manila. Things only a real iPhone can show are in the owner checklist (`docs/checklists`).

Coming later: the live camera scanner (a camera view that outlines the page and takes the photo by itself) and installing Manila as an app on a computer or an Android phone need the secure address that comes with Plan 7, so they come after it.

Still open for the owner: after Part 1 of a two-part scan has saved, changing the label or the pages before pressing Save again is not guarded (Part 2 would get a different label, or Part 1 would be saved twice). It is rare and does not block anything.

## v0.2.0 (beta)

Everything you asked for after trying the first version is built. Not yet installed on the office server.

- One **Add document** button for invoices, receipts, credit memos and other documents. Other documents ask "What is it?" and are listed by that name.
- Credit memos: type 500 or -500, and Manila keeps and shows -$500.00. They wait in Open Bills above their vendor's invoices, are ticked with them, and are filed in the bundle after the receipt and before the invoices (the combined PDF has its pages in that order).
- Every invoice, credit memo and receipt now has a total. When the receipt does not equal the invoices minus the credits, Manila asks before attaching.
- Manila never makes a vendor or a folder by itself. A misspelt vendor gets "Did you mean ...?". A missing folder gets "Create the folder", "Use an existing folder" or go back, and your hand-made folder with the vendor's name is offered first.
- **Edit details** for every kind of document. Changing the vendor or the date can move a filed document to the right folder or year, asking first. A document in a bundle keeps its vendor until the bundle is unfiled.
- **Receipts waiting to be attached** are listed at the top of Open Bills and counted on the Home screen.
- A folder name is used once a year. An archived folder is brought back (after asking) when something is filed into it, restored from the Trash into it, or a new folder is given its name. Archiving a folder opens a box titled "Are you sure?" saying 'Archive the folder "X"? It will be hidden from the drawer. You can bring it back from Show archived folders.' with the buttons Archive and Cancel, and works in a closed year.
- The Permanent tag can be changed at any time, even in a closed year. Taking it off asks twice.
- Folders are listed in natural order ("Vendor 2" before "Vendor 10").
- Filing away an invoice or credit memo that has a dollar amount asks "Are you sure?" and "Why?". The reason shows beside the No payment tag and in the audit trail.
- Repeated wrong passwords make sign-in wait (30 seconds after 5 for one username or 20 from one network address, doubling up to 15 minutes, never permanent). An Admin can reset one person, or everyone, from the Users screen, and the server has an emergency command.
- Found and fixed while testing: a receipt saved but not attached now shows under Receipts waiting as soon as the window is closed; a folder made by hand with a vendor's spelling can no longer slip in beside the vendor's own folder made at the same moment; resetting every sign-in wait can no longer clash with someone typing a wrong password, and a stuck sign-in attempt can no longer block an address forever.
- Checked by more than 1,000 automated tests and twelve end-to-end journeys in a real browser. The server checks were also run against PostgreSQL 16, the database the office server will use, including simultaneous requests, and with the clock set to the end of 2026 and the start of 2027 in several time zones.

Still open for the owner: whether to keep the **Reset all sign-in waits** button, and whether Manila should remember a corrected vendor spelling.

## v0.1.0 (beta)

The core cabinet works from end to end. Not yet installed on the office server.

- Everyone signs in with their own login. There are three kinds of people: Admin, Filer and Viewer. Sessions end after 30 minutes without use.
- The filing cabinet has a drawer for each year and a manila folder for each vendor. Folders can be added, renamed, archived and, by an Admin, deleted when empty.
- Invoices and receipts can be uploaded (PDF, JPG, PNG or iPhone photos). Manila warns about a possible duplicate invoice number.
- Open Bills lists every unpaid invoice by vendor, with search and vendor buttons.
- Tick the bills a receipt paid and attach the receipt: Manila files them together as a Paid bundle in the right year. A bundle can be added to, have a receipt replaced, or be unfiled.
- Other documents (such as a W-9 or a contract) can be filed straight into a folder and marked Permanent. A Permanent document shows in that folder every later year, and a folder that shows one cannot be deleted.
- Renaming a vendor's folder also teaches Manila the new name as another spelling of that vendor. A folder you made yourself with a vendor's name is used for that vendor's invoices rather than getting a second folder.
- A bundle downloads or prints as one combined PDF; the original files are never changed.
- The Trash holds documents removed by mistake. Admins and Filers can restore them; only an Admin can delete for good or empty the Trash, and is asked every 90 days whether to clear it.
- Admins can add users, change roles, switch people off and set new passwords.
- The audit trail records every change, and an Admin can filter it by person, action, vendor and dates. Entries can never be edited or deleted.
- Checked by more than 550 automated tests and four end-to-end journeys in a real browser.

Not built yet: a screen to correct a document's vendor, invoice number, dates, PO or total (until then a typo means moving the document to the Trash and uploading it again), phone camera, automatic reading, the Inbox tray, search across the cabinet, closing the year, the card wallet, the server install and a settings screen.
