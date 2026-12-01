# Plan 1 owner checklist

Written for the owner. No commands, no code.

## 1. What Plan 1 does now

Manila now works as a filing cabinet. People sign in with their own login. Invoices and receipts can be uploaded and wait in Open Bills. When a receipt arrives, you tick the bills it paid and Manila files them together as a Paid bundle in the right year's drawer, in the vendor's folder. The bundle can be downloaded or printed as one PDF, and the original files are never changed. Mistakes go to the Trash and can be restored. An Admin can manage users and read the audit trail, a record of everything that was done and by whom.

## 2. Walk through it

You cannot try this yourself yet. Manila has to be installed on the office server first (Plan 7), so there is nothing for you to open today. Until then the coordinator can show you these steps on screen. When it is installed on a test computer, do these once.

What has already been checked by a computer, so you know how much weight to put on it:

- Parts A, B, C and D (the four journeys) are checked in a real browser against a test copy of Manila, every time the work changes. The one exception is step 6 of part D, the 90-day question.
- Part E (Users) and step 6 of part D (the 90-day Trash question) are checked only by the screen tests, which use a stand-in for the server, not by the real-browser run. Look at these yourself with particular care.

### A. A bill goes from upload to a filed bundle (sign in as a Filer)

1. Sign in with a Filer login.
2. Choose **Open Bills**, then **Add invoice**.
3. Choose a PDF, type the vendor (for example Palmwood), an invoice number, and the date 2026-12-18. Choose **Save invoice**. You should see it in the list.
4. Do the same for a second Palmwood invoice dated 2026-12-29.
5. Tick both bills, then choose **Attach receipt**.
6. Choose a receipt file and type the payment date 2027-01-14. Choose **Attach and file**.
7. You should see "Filed in the Palmwood folder for 2027." and Open Bills should say there are no open bills.
8. Go back to the home page. The Open Bills folder should say "0 open".
9. Open the **2027** drawer, then the **Palmwood** folder. You should see one **Paid** bundle with 2 invoices.
10. Choose **Download bundle**. You should get one PDF with the receipt first and then the two invoices.

### B. A viewer can look but not change (sign in as a Viewer)

1. Sign in with a Viewer login.
2. You should see the cabinet and be able to open the 2027 drawer and the Palmwood folder, and download the bundle.
3. You should see no Open Bills link, no Trash link, and no buttons to upload, unfile or move to the Trash.
4. If you type the Open Bills address by hand, you should be told you do not have permission.

### C. The audit trail (sign in as an Admin)

1. Sign in with an Admin login and choose **Audit**.
2. You should see the documents being added and the bundle being made.
3. Under **Vendor** choose **Palmwood**. You should see only entries about Palmwood.
4. Choose **Details** on the bundle entry. You should see what it looked like before and after.
5. There should be no way to edit or delete an entry.

### D. The Trash round trip

1. As a Filer, add an invoice for a vendor, then choose **Move to Trash** on it and confirm.
2. Choose **Trash**. You should see it, with who moved it and when. You should see **Restore** but no **Delete permanently** and no **Empty Trash**.
3. Choose **Restore**. It should go back to Open Bills.
4. Move it to the Trash again, then sign out and sign in as an Admin.
5. Choose **Trash**, then **Delete permanently**. You should be warned "This cannot be undone." Confirm. The Trash should now be empty.
6. (Checked by screen tests only.) When the Trash has items and 90 days have passed (or it has never been asked), an Admin sees "The Trash has N items. Clear it now?" with **Clear it now** and **Not now**.

### E. Users (as an Admin) - checked by screen tests only, not in the real browser

1. Choose **Users** and **Add user**. Each kind of person is described in one line.
2. Try a password shorter than 12 characters. Manila should refuse and say why.
3. Try to switch off or demote the only Admin. Manila should refuse.

## 3. Decided (October 8, 2026)

You answered every question. Your answers are now in the design and are built by Plan 1b (version 0.2.0-beta).

1. **Archiving in a closed year.** Allowed, because it changes nothing inside the folder; restoring from the archive in a closed year is allowed too. Creating, renaming and deleting folders in a closed year stay refused. With the Permanent tag, these are the only changes allowed in a closed year.
2. **Reusing a folder name.** Kept: a name is never used twice in a year. Making a new folder with an archived folder's name asks "That folder is archived. Bring it back?" instead.
3. **Folder order.** Natural order: "Vendor 2" before "Vendor 10".
4. **Fixing a filed document.** Edit details is built now. Changing the vendor, or the date into another year, moves the document to the right folder, asking first if that folder does not exist or is archived. A document in a bundle cannot change vendor: unfile the bundle first.
5. **Titles on other documents.** Choosing "Other document" asks "What is it?" (W-9, Contract, Statement, Misc, or your own words). Lists show that label instead of the file name.
6. **Other documents in archived folders.** Asks "That folder is archived. Bring it back?" first.
7. **The Permanent tag in a closed year.** Allowed at any time, even in a closed year. Removing it asks twice.
8. **How long a removed Permanent tag shows.** Confirmed: up to and including the year the tag was removed.
9. **Bundle total.** Kept: the sum of the receipts.
10. **The question for three or more receipts.** Wording kept. Manila asks whenever a bundle would have more than one receipt.
11. **Receipts that were uploaded but not attached.** Listed now, at the top of Open Bills ("Receipts waiting to be attached"), with a count on the Home screen. No reminder after a number of days.
12. **Ticked bills and searching.** Kept: hidden ticks are dropped.
13. **Archive and Restore on a folder.** Archive asks "Are you sure?"; Restore does not.
14. **Adding an invoice.** Replaced by one Add document flow for every type, with drag and drop.
15. **Other documents** are called "Other document" and listed by their label.
16. **The Trash.** Unchanged, except that restoring into an archived folder asks to bring it back.
17. **Combined PDF limits.** Kept.
18. **Viewers and Open Bills.** Stays off until the Settings screen (Plan 5).
19. **Software licence.** A later note, before any sale. Not urgent.
20. **Credit memos.** A new type with a negative total (type 250 or -250; shown as -$250.00; $0.00 not allowed). They wait in Open Bills on top of their vendor's invoices and are ticked with them, or are filed directly when the vendor refunded the card. In a bundle: receipts, then credit memos, then invoices. Manila checks the receipt amount against the invoices minus the credits and asks if they differ.
21. **Renaming a vendor's folder.** Kept to the folder you renamed.
22. **Correcting a document's details.** Built in Plan 1b (see 4).
23. **Permanent documents and deleting folders.** Kept: a folder showing a Permanent document is not empty.
24. **A folder you made with a vendor's name.** No longer taken over silently. When a vendor has no folder in a year, Manila asks: create the folder, use an existing one (your "Marlowe" folder is offered first), or go back.
25. **Filing into an archived folder.** Asks "That folder is archived. Bring it back?".

Also decided: Manila never creates a vendor on its own (a misspelt vendor gets "Did you mean …?"); repeated wrong passwords slow sign-in down, and the Admin can reset it; Close the year (Plan 5) first shows the empty folders it will delete.

## Still open

1. **Remembering a corrected vendor spelling.** When you pick "Palmwood" after typing "Palmwodo", Manila does not remember the typo. Not built; say if you want it later.

Also decided on October 8, 2026, after the first answers:

- **Totals are required** on every invoice and credit memo ($0.00 is fine for an invoice), as the receipt amount already is. So Manila can always check a receipt against the bills.
- **Credit memo numbers are required**, like invoice numbers.
- **Filing away a document with a dollar amount asks why.** Choosing File directly for an invoice or credit memo that is not $0.00 asks "Are you sure you want to file away an invoice with a dollar amount?", then "Why?": "A refund was issued to our credit card", or "Other" with a short reason. The reason shows beside the No payment tag and in the audit trail, and can be corrected with Edit details. Bills and credit memos waiting in Open Bills get a one-click **File directly**. A $0.00 invoice is filed without these questions.

## 4. Not built yet

- Phone camera scanning and the phone layout work (Plan 2)
- Automatic reading of invoices (Plan 3)
- The Inbox tray for the shared mailbox (Plan 4)
- Search across Open Bills, the Cabinet and archives (Plan 5)
- Closing the year, archives and reopening (Plan 5)
- The card wallet (Plan 6, the first customer only)
- Installing on the Windows server, backups and remote access (Plan 7)
- A settings screen (Plan 5)
- Everything in section 3 above (Plan 1b, next)
