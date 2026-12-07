# Plan 1b owner checklist (version 0.2.0-beta)

Written for the owner. No commands, no code.

## 1. What Plan 1b does now

Everything you asked for after trying Plan 1 is built.

- One **Add document** button for every kind of document: invoice, receipt, credit memo or other document. Other documents ask "What is it?" (W-9, Contract and so on) and are listed by that name.
- Credit memos: typed as 500 or -500, always kept and shown as -$500.00. They wait in Open Bills above their vendor's invoices, are ticked with them, and the receipt amount is checked against the invoices minus the credits.
- Every invoice, credit memo and receipt has a total, and Manila asks if the receipt does not match the bills.
- Manila never makes a vendor or a folder without asking. A misspelt vendor gets "Did you mean ...?", and a missing folder gets "Create the folder", "Use an existing folder" or go back.
- **Edit details** on a bill, a credit memo, a receipt or another document. Changing the vendor or the date can move a filed document to the right folder or year, asking first.
- **Receipts waiting to be attached** at the top of Open Bills.
- The Permanent tag at any time, even in a closed year; taking it off asks twice.
- Folders in natural order ("Vendor 2" before "Vendor 10"). Archiving opens a box titled "Are you sure?" with the buttons **Archive** and **Cancel**.
- Filing away a bill or credit memo that has a dollar amount asks "Are you sure?" and then "Why?".
- Repeated wrong passwords slow sign-in down; an Admin can reset it.

## 2. Walk through it

You cannot try this yourself yet. Manila has to be installed on the office server first (Plan 7). Until then the coordinator can show you these steps on screen, or you can do them on a test computer. Use made-up vendors.

What a computer has already checked, so you know how much weight to put on it:

- Parts A to G below are the seven journeys. They are checked in a real browser against a test copy of Manila every time the work changes.
- The whole set of server checks (more than 550 of them) was also run against a real PostgreSQL 16 database, the kind the office server will use, and with the computer's clock set to the end of 2026 and the start of 2027 in several time zones. See the CHANGELOG.
- Section 3 lists what is checked only by screen tests, which use a stand-in for the server. Look at those yourself with particular care.

### A. A credit memo is used against an invoice (sign in as a Filer)

1. Choose **Open Bills**, then **Add document**. Choose a PDF and **Invoice**. Type a new vendor (for example Aldine Surgical), an invoice number, the date 2026-12-20 and the total 4500.50. Choose **Save**.
2. Manila says it does not know that vendor. Choose **Create new vendor**. The invoice appears in Open Bills.
3. Choose **Add document** again, choose **Credit memo**, the same vendor, a number, a date and the amount **500**. Save. It appears as **-$500.00**, above the invoice.
4. Tick both. Choose **Attach receipt**, pick a receipt file, the payment date 2027-01-12 and the amount 4210.50. Choose **Attach and file**.
5. Manila says the receipt says $4,210.50 but the bills come to $4,000.50 and asks "Attach anyway?". Choose **Go back**, then **Cancel**.
6. The receipt is now listed under **Receipts waiting to be attached**. Choose **Edit details** on it and change the amount to 4000.50. Save.
7. Choose **Attach to bills** on the receipt, tick the credit memo and the invoice and choose **Attach and file**. There should be no amount question this time.
8. Manila says the vendor has no folder in 2027 yet. Choose **Create the folder**.
9. Open the 2027 drawer and the vendor's folder. The Paid bundle says "1 invoice, 1 credit memo". Open it: the receipt is first, then the credit memo, then the invoice. **Download bundle**: the PDF has its pages in the same order.

### B. A typing mistake in a vendor name

1. Choose **Add document**, an invoice, and type the vendor as "Aldine Surgicla" (two letters swapped). Fill in the rest and **Save**.
2. Manila asks "Did you mean Aldine Surgical?". Choose **Use Aldine Surgical**.
3. The invoice is listed under Aldine Surgical. (As an Admin, the Vendor list on the **Audit** screen has no "Aldine Surgicla".)

### C. A correction moves a document into the next year

1. Add an invoice for a new vendor, dated 2026-12-31, total **0.00**. **File directly** is chosen for you. Save, create the vendor, and when asked, **Create the folder**.
2. Open the folder in the 2026 drawer. Choose **Edit details** on the invoice and change the date to 2027-01-02. Save.
3. Manila says the vendor has no folder in 2027 yet. Choose **Create the folder**. You are told it was moved. The invoice is now in the 2027 drawer and the 2026 folder is empty.

### D. The Permanent tag

1. Open a folder and choose **Add document**. Choose **Other document**, and type W-9 for "What is it?". Save.
2. Tick **Permanent**. The Permanent tag shows.
3. Untick it. Manila asks "Remove the Permanent tag?" and then "Are you sure?". Answer yes to both. The tag is gone.

### E. Bringing back an archived folder

1. Move the W-9 to the Trash. Go to the drawer and archive its folder (**Options**, **Archive**, and in the box titled "Are you sure?" ("Archive the folder "X"? It will be hidden from the drawer. You can bring it back from Show archived folders.") choose **Archive**).
2. Open the **Trash** and choose **Restore** on the W-9. Manila says "That folder is archived. Bring it back?". Choose **Bring it back**.
3. The folder and the W-9 are visible again.

### F. Repeated wrong passwords (and the Users screen)

1. On the sign-in page, type a wrong password five times for a Filer. The fifth time Manila says to wait 30 seconds. Even the right password is refused while it waits.
2. Sign in as an Admin and open **Users**. The Filer shows **Sign-in paused**. Choose **Reset sign-in attempts**. You see "Sign-in attempts reset for ...".
3. The Filer can now sign in.

### G. Filing away a dollar amount

1. Choose **Add document**, a credit memo for the first vendor, the amount 75, and **File directly**. Save.
2. Manila asks "Are you sure you want to file away a credit memo with a dollar amount?". Answer yes. Then "Why?": choose **A refund was issued to our credit card**.
3. The vendor's folder shows the credit memo with "No payment: refunded to our credit card".
4. In Open Bills, choose **File directly** on an invoice that has a total. Answer the same two questions, choose **Other** and type a reason. The folder shows "No payment" followed by your reason.

## 3. Checked only by screen tests, not in the real browser

Look at these yourself.

1. The **Reset all sign-in waits** button on the Users screen, and the "Sign-ins from an address are paused" notice.
2. Dragging a file onto a page to start **Add document**.
3. Folders in natural order ("Vendor 2" before "Vendor 10").
4. A Viewer never sees Receipts waiting, and Home's count of receipts waiting.
5. Archiving and restoring a folder in a closed year, and everything else in a closed year being refused.
6. The question when a folder name is the same as an archived folder's.
7. Adding another receipt to a bundle, and replacing a receipt, with the amount question.
8. Edit details on a receipt's date moving its whole bundle into another year.
9. The Trash's 90-day question (as in Plan 1).

## 4. Still open for the owner

1. **The Reset all sign-in waits button.** Plan 1b added a button on the Users screen, **Reset all sign-in waits**, for the day a whole office (or everyone behind one network address) is made to wait. It goes a little beyond what the design says, and you have not yet agreed to it. It works and is audited. Default: **keep it**. Say "remove it" and it goes. The server command that does the same stays either way.
2. **Remembering a corrected vendor spelling.** When you pick "Palmwood" after typing "Palmwodo", Manila does not remember the typo. Not built (the default); say if you want it later.

## 5. Not built yet

- Phone camera scanning and the phone layout (Plan 2)
- Automatic reading of invoices (Plan 3)
- The Inbox tray for the shared mailbox (Plan 4)
- Search across Open Bills, the Cabinet and archives, closing the year, archives and a settings screen (Plan 5)
- The card wallet (Plan 6, the first customer only)
- Installing on the Windows server, backups and remote access (Plan 7)
