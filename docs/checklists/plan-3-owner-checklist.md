# Plan 3 owner checklist (version v0.4.0)

Written for the owner. No code. Part A needs only the demo link. Part B needs your own computer and some real invoices. Part C waits for the real server (Plan 7).

## 1. What Plan 3 does now

- When you choose a file in **Add document** (or finish a phone scan), Manila reads it on its own server and fills in what it can: what it is (invoice, credit memo or receipt), the vendor, the number, the date, the PO and the total. For a receipt: the payment date, the amount, and the invoices it pays.
- Each box Manila filled shows a small **Read by Manila** tag until you change that box. A detail Manila is not sure of is left blank.
- **Nothing is saved until you press Save.** You can type while it reads. A box you typed is never changed, and Save works even if the reading is not finished.
- A phone scan or photo is read too, a little less accurately; Manila says so.
- It fills in the invoice **total**, not the balance due.
- When you correct a detail, Manila remembers where **that vendor** prints it and uses it on that vendor's next document.
- In **Attach to bills** and **Add another receipt**, the open invoices a receipt probably pays are marked **Suggested**, with an **Accept suggestions** button. Nothing is ticked for you.
- A PDF that holds more than one document (for example a credit memo and an invoice) is offered as **Make 2 separate documents** or **Keep as one document**. Each part is saved on its own and shows "Made from pages 3 to 4 of …". The uploaded original is kept exactly as it came. Only Admins and Filers see **Open the original**.
- Nothing is sent outside Manila's server to read a document.

## 2. Part A: on the demo, any time

The coordinator sends you the demo link (invented data only; nothing is saved). Sign in as **filer**.

1. Choose **Open Bills**, then **Add document**, then **Use a sample page (demo)** or choose the sample PDF. Manila says "Reading the document…", then "Manila filled in what it could read. Check each detail before you save." The boxes are filled and each shows **Read by Manila**.
2. Change the PO number. Its **Read by Manila** tag goes away. Press **Save**. The bill appears in Open Bills.
3. Choose **Add document** again and type something into a box **before** the reading finishes. After it finishes, check that your typing is still there.
4. Choose the sample PDF that holds two documents. Manila says "This PDF seems to hold 2 documents: …" with **Make 2 separate documents** and **Keep as one document**. Choose **Make 2 separate documents**: the window says "Document 1 of 2", filled from its own pages. Save it, then do the same for "Document 2 of 2". Try closing the window after document 1: Manila says what was not saved.
5. In **Receipts waiting**, choose **Attach to bills** on a receipt. Bills it probably pays are listed first with **Suggested**. Nothing is ticked. Choose **Accept suggestions**: only those are ticked.

## 3. Part B: how well does Manila read your real invoices? (your computer, or ask the coordinator)

Real invoices never go into the project. The check prints only counts: how many were right, blank and wrong for each detail, and which document number (in the list, not its name) missed something. It never shows a file name, a word or an amount.

Two ways to do it. **Doing it on your own computer (below) keeps your real invoices on your computer.** The other way is to **upload a folder to the coordinator's session**: that sends your real documents to the AI service that powers the coordinator, which is a different thing from Manila itself (Manila never sends anything out). If you choose it, the coordinator keeps the files outside the project, builds the answer key, runs the check, deletes the files and tells you the counts. Include some scans, receipts of different kinds (card, bank, emailed), some statements and a few PDFs that hold two documents.

On your own computer instead (the project must already be set up, see the README):

1. Make a folder, for example `C:\manila-samples`, and put **copies** of 20 or more real invoices, credit memos and receipts in it. Never put them inside the `manilla` project folder.
2. Open a terminal in the project folder (in File Explorer, open the `manilla` folder, click the address bar, type `cmd`, press Enter).
3. Type `pnpm read-check "C:\manila-samples" --org "Your Company Name"` and press Enter (use your own company name, so Manila never takes it for a vendor). After a minute or two it prints counts: how many documents were read, how many from pictures, how many splits were offered, and how long a file took. It does not say whether the details were right.
4. For right, blank and wrong counts it needs an answers file: a plain text file with a line for each document saying what it really is (type, vendor, number, date, PO, total). The README, "Checking how well Manila reads", gives the exact layout. Ask the coordinator to help you make one, or to make it from a folder you upload. Then add it to the command: `pnpm read-check "C:\manila-samples" --answers "C:\manila-answers.tsv" --org "Your Company Name" --learn`. The `--learn` part then also shows how much better Manila reads after you correct one document per vendor.
5. Send the coordinator only the counts it prints. They contain no file names, words or amounts.
6. When you are done, delete the folder with the copies if you no longer need it.

What we are aiming for (on 56 real documents): the type right at least 52, the vendor 46, the number 47, the date 50, the PO 44 and the total 50, with almost nothing wrong; all documents holding two documents offered a split.

## 4. Part C: on the real Manila, once it is installed on the office server (Plan 7)

1. Add five real invoices, one credit memo, one receipt and one phone scan. For each, note which details Manila filled, which were wrong, and roughly how long the reading took.
2. Correct one vendor's PO number. Add another invoice from the same vendor: the PO should now be filled in.
3. Split a real vendor PDF that holds two documents. Open the original from one of the parts (as an Admin or Filer). Check a Viewer sees the part and "Made from …" but no **Open the original** link.
4. Attach a waiting receipt and check the suggestions make sense.

What only tests check (nothing for you to do): hostile or damaged files cannot freeze the server, the reader makes no network calls, and one organization's learned details never reach another.

## 5. Questions for you

- Manila remembers a document it has just read for 30 minutes, so a second person saving the same file in that time learns from the first person's reading. It is remembered per company, not per person. Fine as it is?
- A label such as "Acct 12-345-678" can still be learned, because only runs of four digits are refused. Want it stricter?
- The coordinator wrote a few sentences itself ("Saved as 2 separate documents.", and the refusals for splitting a scan or an unreadable PDF). Check the wording feels right.
- For a bill split from a PDF, the "Made from …" line shows on Open Bills rows, Receipts waiting rows and in Edit details. Is that enough?
