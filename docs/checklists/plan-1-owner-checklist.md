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
3. Choose a PDF, type the vendor (for example Permobil), an invoice number, and the date 2026-12-18. Choose **Save invoice**. You should see it in the list.
4. Do the same for a second Permobil invoice dated 2026-12-29.
5. Tick both bills, then choose **Attach receipt**.
6. Choose a receipt file and type the payment date 2027-01-14. Choose **Attach and file**.
7. You should see "Filed in the Permobil folder for 2027." and Open Bills should say there are no open bills.
8. Go back to the home page. The Open Bills folder should say "0 open".
9. Open the **2027** drawer, then the **Permobil** folder. You should see one **Paid** bundle with 2 invoices.
10. Choose **Download bundle**. You should get one PDF with the receipt first and then the two invoices.

### B. A viewer can look but not change (sign in as a Viewer)

1. Sign in with a Viewer login.
2. You should see the cabinet and be able to open the 2027 drawer and the Permobil folder, and download the bundle.
3. You should see no Open Bills link, no Trash link, and no buttons to upload, unfile or move to the Trash.
4. If you type the Open Bills address by hand, you should be told you do not have permission.

### C. The audit trail (sign in as an Admin)

1. Sign in with an Admin login and choose **Audit**.
2. You should see the documents being added and the bundle being made.
3. Under **Vendor** choose **Permobil**. You should see only entries about Permobil.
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

## 3. Questions for you

Each has a suggested answer. Say "go with your suggestions" if you agree with all of them.

1. **Archiving in a closed year.** Right now a folder in a closed year cannot be archived, although the design says archiving is always allowed. Should archiving be allowed in a closed year? Suggested: yes, since it changes nothing inside the folder.
2. **Reusing a folder name.** A folder name already used in a year (even by an archived folder) cannot be used again that year. Is that right? Suggested: keep it.
3. **Folder order.** Folders sort A to Z, so "Vendor 10" comes before "Vendor 2". Open Bills sorts numbers naturally ("2" before "10"). Should folders do the same? Suggested: yes.
4. **Fixing a filed document.** Today you cannot change the vendor of a filed document, or move its date into another year. Should such a correction instead move the document to the right folder? Suggested: yes.
5. **Titles on other documents.** An optional title typed when uploading a miscellaneous document is accepted but not kept. Should a title be kept? Suggested: yes.
6. **Other documents in archived folders.** Miscellaneous documents can still be filed into an archived folder. Should that be refused? Suggested: yes, refuse.
7. **The Permanent tag in a closed year.** The tag cannot be added or removed once the year is closed. Should the Permanent tag be an exception? Suggested: yes, allow it.
8. **How long a removed Permanent tag shows.** A document whose Permanent tag is removed stays visible in the years up to and including the year the tag was removed. Is that what you meant? Suggested: yes.
9. **Bundle total.** A bundle's total shows the sum of its receipts' totals. Right? Suggested: yes.
10. **The question for three or more receipts.** It reads "You've selected N receipts for this bundle. Did you mean to include all of them?" Is the wording good? Suggested: keep it.
11. **Receipts that were uploaded but not attached.** If someone uploads a receipt and then cancels, it is saved but no screen lists it yet. A list is planned with the Inbox tray (Plan 4). Is that acceptable until then? Suggested: yes.
12. **Ticked bills and searching.** Typing in the search box, or choosing a vendor button, un-ticks any ticked bills it hides. Acceptable? Suggested: yes.
13. **Archive and Restore on a folder** happen at once, with no "Are you sure?". Should they ask first? Suggested: no.
14. **Adding an invoice** has no drag and drop (the folder upload does). Is that fine for now? Suggested: yes.
15. **Other documents** show as "Document" in lists. Is that a good word? Suggested: yes.
16. **The Trash.** (a) Restoring can put an item back inside an archived (hidden) folder. (b) A Permanent document in a closed year cannot be moved to the Trash. (c) Until the 90-day question has been answered once, the Admin is asked as soon as the Trash has an item. Are these all acceptable? Suggested: yes to all three.
17. **Combined PDF limits.** A bundle can have at most 500 pages, and a very large photo (above any phone camera) gets a placeholder page naming the file instead of the picture. The original is always kept and opens on its own. Acceptable? Suggested: yes.
18. **Viewers and Open Bills.** The Admin can switch on whether Viewers see Open Bills, but the screen for that setting comes with Plan 5. Until then it stays off. Acceptable? Suggested: yes.
19. **Software licence.** The iPhone photo reader contains a component under a licence (LGPL-3.0) that matters only if Manila is later sold to other businesses. It is fine for Sherman Oaks. Should this be checked before any sale? Suggested: yes, before it is sold.
20. **Credit memos.** A credit memo (money the vendor owes back) is filed directly, but a total cannot be negative. Should a credit memo carry a negative total? Suggested: yes, allow a negative total on credit memos only.
21. **Renaming a vendor's folder.** Renaming a folder (for example "Invacare" to "Invacare Corporation USA") now also makes the new name count as another spelling of the same vendor, so invoices typed either way go to the same folder. It does not rename the vendor's folders in other years or the vendor in Open Bills. Should it? Suggested: no, keep it to the folder you renamed.
22. **Correcting a document's details.** There is no screen yet to correct a document's vendor, invoice number, dates, PO number or total, although the server can do it. Today a typo means moving the document to the Trash and uploading it again. Which plan should add the screen? Suggested: Plan 2.
23. **Permanent documents and deleting folders.** A Permanent document (such as a W-9) shows in the same vendor's folder every later year, and that folder now counts as not empty, so it cannot be deleted while the document shows. Is that what you want? Suggested: yes.
24. **A folder you made with a vendor's name.** If you make a folder by hand called "Medline" and then a Medline invoice is filed that year, Manila now uses your folder for Medline instead of making a second "Medline" folder. Is that what you want? Suggested: yes.
25. **Filing into an archived folder.** An archived folder is hidden from the drawer. If something is filed into it (for example a folder you made by hand and archived, or an archived vendor folder), the new invoice would seem to vanish. Should filing into an archived folder bring it back automatically? Suggested: yes. (Not built yet.)

## 4. Not built yet

- Phone camera scanning and the phone layout work (Plan 2)
- Automatic reading of invoices (Plan 3)
- The Inbox tray for the shared mailbox (Plan 4)
- Search across Open Bills, the Cabinet and archives (Plan 5)
- Closing the year, archives and reopening (Plan 5)
- The card wallet (Plan 6, Sherman Oaks only)
- Installing on the Windows server, backups and remote access (Plan 7)
- A settings screen (Plan 5)
- A screen to correct a document's vendor, invoice number, dates, PO number or total (see question 22)
