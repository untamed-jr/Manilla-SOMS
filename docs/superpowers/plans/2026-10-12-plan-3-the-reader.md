# Manila Plan 3: The Reader and the Confirm Screen Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Follow the loop in `AGENTS.md`, the "Usage budget rules" and the "Lighter review process" in `docs/IMPLEMENTATION_PLAN.md`; pass each subagent the model named in its task.

**Goal:** When a file is added or a phone scan is made, Manila reads it on the server and fills in the details for the person to check: whether it is an invoice, a credit memo or a receipt, the vendor, the number, the date, the PO and the total (for a receipt: the payment date, the amount and the invoices it pays). A detail that cannot be read is left blank. Nothing is saved until the person presses **Save**. When the person corrects a reading, Manila remembers where that vendor prints that detail. When a waiting receipt is attached, the vendor's open invoices that match it are marked **Suggested**. A PDF that holds more than one document can be split into separate documents, without touching the original.

**Architecture:** Unchanged. The server reads and decides; the screens show what it says. Four additions:

- **A read request that saves nothing.** `POST /api/reader/read` takes the file the person chose (or the scan PDF) and answers with what was read. It stores no file, writes no row and no audit entry. The ordinary `POST /api/documents` request then saves the document exactly as before, with every question of Plan 1b.
- **Reading runs only in guarded worker threads.** Text is taken from a PDF with PDF.js; pictures (scans, photos, picture-only PDFs) are read with Tesseract (compiled to WebAssembly, run locally). Both run inside workers started through `files/pdf-guard.ts`, with time and memory limits, one reading at a time, so a hostile file cannot freeze the server. Finding the details in the words is plain, bounded TypeScript.
- **Vendor reading hints.** A small table, per organization and vendor, remembers the label next to each detail the person corrected, and web addresses that identify a vendor whose name is printed only as a logo. Written in the same transaction as the document, and named in its audit entry.
- **Split documents (Task 8, can be left out).** A part is a new stored PDF made by copying whole pages of the uploaded original unchanged. The original is stored as uploaded and kept as long as any part uses it.

**Tech Stack:** As Plan 2. New server dependencies, pinned to exact versions because they read untrusted files and their output sets the accuracy numbers: **pdfjs-dist** (Mozilla PDF.js, Apache-2.0; text with positions, no drawing), **tesseract.js-core** (Tesseract 5 compiled to WebAssembly, Apache-2.0), **@tesseract.js-data/eng** (the English language data, `4.0.0_best_int`; the data is Apache-2.0 from Google's tessdata, the package MIT). No new web dependency. No outside service, no download at run time.

**Spec:** `docs/superpowers/specs/2026-10-06-manila-design.md`: section 7 (Automatic reading), 5.1 (Add document), 5.3 (receipt amount "from Plan 3"), 5.4 (Invoice suggestions), 6.2 step 2 (the confirm wording), 11.2 (Reader: PDF text extraction, Tesseract OCR), 11.3 (vendor reading hints), and the **Amendments of October 12, 2026** (split documents; total rather than balance due; how reading and learning work).

**Ends at:** `v0.4.0`.

**Coordinator:** Sonnet, medium effort, in a fresh session. Each task names the implementer and reviewer models; pass them when spawning subagents ("This switches automatically. You don't need to do anything.").

## Where this plan sits

| Plan | Covers (spec sections) | Status |
|---|---|---|
| 1, 1b, 2 | Core cabinet, owner changes, phone and scanner | Built, `0.3.0-beta` |
| **3. Reader (this plan)** | 7, 5.4 suggestions, amendments of October 12 | Written, 9 tasks |
| 4. Inbox tray | 6 (reuses `readDocument`) | To write |
| 5 to 7 | Search and years; card wallet; server install | To write |

## Models and effort

Usage budget rules apply: the cheapest model that can do the job, one reviewer per task, Opus only where it earns it.

| Task | Implementer | Reviewer | Why |
|---|---|---|---|
| 1. Text with positions, in a guarded worker | Sonnet, medium | One Opus, medium | Changes the PDF guard that protects the server from hostile files |
| 2. Reading pictures (OCR) | Sonnet, medium | One Opus, medium | Hostile pictures, memory and time limits |
| 3. Finding the details | Opus, high | One Sonnet, medium | Hard algorithm; tests and mutation testing are the main guard |
| 4. The read request and vendor reading hints | Sonnet, medium | One Opus, medium | Documents module, audit in the same transaction, a migration |
| 5. The confirm screen | Sonnet, medium | One Sonnet, medium | Screens |
| 6. Invoice suggestions | Sonnet, medium | One Sonnet, medium | Read-only; nothing is ever ticked for the person |
| 7. The accuracy check, and tuning | Sonnet, medium (tuning rounds: Sonnet, medium) | One Sonnet, medium | Measurement runs: Haiku (run and report counts) |
| 8. Split a PDF that holds more than one document | Opus, high | Two Opus, high | Originals, the file store and the Trash (full process) |
| 9. Journeys, owner checklist, release `v0.4.0` | Sonnet, medium | One Sonnet, medium | Tests and release work |
| Coordinating (the main session) | Sonnet, medium | | The plan carries the decisions |
| Final whole-branch review (after Task 9) | Opus, high | | |

If a Sonnet implementer fails the same task twice, retry once on Opus, then stop and tell the owner (`AGENTS.md`).

**If time runs short** (spec 13): Task 8 (split) is left out first, then Task 2 (pictures). Without Task 2, scans and photos are not read and the person types the details, as today; everything else works.

## Decisions made by the owner (October 12, 2026)

1. **A PDF holding more than one document is offered a split.** Vendors send a credit memo and an invoice, or two invoices, in one PDF. Manila notices and offers to make separate documents from the page ranges. The uploaded original is never modified and stays stored exactly as uploaded. Each separate document is a new stored file made by copying whole pages unchanged (nothing is redrawn), and it records which original and which pages it came from, with an audit entry in the same transaction. Built in its own late task (Task 8) so the reader can ship without it.
2. **The total, not the balance due.** When an invoice prints both a total and a balance due (for example $0.00 because it was already paid, or an autopay invoice whose "due" line is $0.00), the reader fills in the invoice **total**. The Filer can change it.

Both are written into the spec as dated amendments (October 12, 2026), with the spec's own rules this plan carries: reading runs entirely on the server and nothing is sent to an outside service; every reading is confirmed by a person before anything is filed or forwarded; a detail that cannot be read is left blank; corrections teach Manila per vendor; receipts give vendor, payment date, amount and the invoices they pay; credit memos are told apart from invoices; vendors and folders are never created without asking.

## Questions for the owner

None block the build. Each has a default the plan follows.

1. **Can the Filer change the page ranges of a split?** Default: no. Manila offers its ranges (**Make 2 separate documents**) or **Keep as one document**. If its ranges are wrong, keep it as one and tell the coordinator; changing ranges by hand can follow.
2. **Should a later correction in Edit details also teach Manila?** Default: no. Only corrections made on the confirm screen, before the first Save, teach. By the time of Edit details the reading is gone, and an edit is often about something else (a typo, a move).
3. **If a split is stopped after the first document, what happens to the remaining pages?** Default: nothing is saved for them. They stay in the original, which is kept with the first document and can be opened from it. Add the file again to file the rest.

## Decisions made in this plan, and why

**D1. Read before saving, in its own request.** Reading happens as soon as a file is chosen or a scan is made, while the person looks at the dialog; saving happens later, on **Save**. So the read request carries the file once and the save request carries it again (on the office network this costs nothing; a phone scan of a few pages is a few MB). Rejected: storing the file at reading time and saving by fingerprint later (a new way to store originals, new retry rules, and files kept for documents never saved). The read request stores nothing, writes nothing, and is not audited because it changes nothing.

**D2. OCR engine: Tesseract 5 as WebAssembly (`tesseract.js-core`), run inside Manila's own guarded worker.**

| | tesseract.js-core (chosen) | Native Tesseract program | Others (PaddleOCR, EasyOCR, cloud) |
|---|---|---|---|
| Install on Windows Server (Plan 7) | nothing extra: comes with `pnpm install`, language file included | a separate Windows installer, PATH, version drift between machines | Python stacks and large models; cloud is forbidden |
| Same on CI, the owner's PC and the server | yes | only if installed the same everywhere | no |
| Licence | Apache-2.0 (engine and data) | Apache-2.0 | various |
| Guarded by Manila's time and memory limits | yes, it runs in our worker thread and its memory is the worker's | a separate process, guarded separately | no |
| Speed | about 2 to 6 s per page | about twice as fast | n/a |

It is the engine the spec names (11.2), compiled to WebAssembly. The higher-level `tesseract.js` wrapper is not used: it starts its own extra thread (outside our memory guard) and fetches language data from the internet by default. The worker loads the engine and `eng.traineddata` from the installed packages by file path only. If the speed proves too slow on the office server, Plan 7 can switch to the native program behind the same `ocr.worker.ts` boundary.

**D3. What is read, and how long it may take** (`reader/limits.ts`):
- Text PDFs: at most the first 30 pages (`READ_TEXT_PAGES`); each page has 3 s (the guard's step time). A longer PDF is read on its first 3 and last 3 pages and gets no split offer.
- Pictures: a scan or picture-only PDF has its first 2 and last 2 pages read with OCR (`OCR_PAGES = 4`), 20 s per page (`OCR_PAGE_MS`). A photo (JPEG, PNG, HEIC) is one page. A PDF with real text is never OCRed, even if a page is only a picture (a delivery slip at the back).
- One reading at a time (`readerSlots = new Slots(1, 30_000, …)`), separate from `pdfSlots`, so reading never delays scans, uploads or combined PDFs. A reading that waits more than 30 s answers `busy`, and the screen says so; nothing fails.
- The worker's own memory is capped (`READER_WORKER_MEMORY_MB = 768`, heap 256 MB; the OCR engine's WebAssembly memory counts as the worker's own). A stopped worker means "not read", never an error to the person.
- Words handed back to the main thread are capped (`READ_MAX_WORDS = 20_000`, each at most 200 characters), so finding the details on the main thread is bounded (under 100 ms for the largest case; a test checks it).

**D4. One shape for text and pictures.** Both workers return pages of positioned words: `{ page, x, y, w, h, text }` in points from the top-left, with the page's `/Rotate` applied. `layout.ts` groups words into lines (by height) and cells (split at wide gaps). Everything after that works the same for text and OCR, so every rule is tested once.

**D5. How each detail is found** (`fields.ts`, pure functions; Task 3 lists every pattern with a test):
- **Label and value.** A detail is the value in the cell to the right of its label on the same line, or the cell below it in the same column (header rows over value rows, which reads out of order as plain text). Labels are lists per field in `labels.ts`, matched after normalising (lower case, spaces, dots and colons ignored, so "Customer P .O." matches "customer po").
- **Number:** "Invoice Number", "Invoice No", "Invoice #", "INVOICE NO.", "Document Number", "Reference No.", "Credit Memo No", "Credit Note number", "Receipt No" on a bill that is not a receipt; a number printed under or after the title word ("INVOICE", "# 1234"). Never "Customer No", "Account", "Order No", "Customer ID", "Original Invoice No", "Tracking", a receipt's own "Receipt number", or a page number.
- **Date:** "Invoice Date", "Inv. Date", "Document Date", "Date of issue", "Credit Date", "Date"; for a receipt "Payment Date", "Date paid", "Deposit Date", "Date/Time". Never "Due", "Order", "Ship", "Print" or a run-date stamp. Formats: `3/9/2027`, `3/9/27`, `2027-03-09`, `09-MAR-27`, `09-Mar-2027`, `Mar 9, 2027`, `March 9, 2027`, `2027-02-14#12:00:00`. Month first (US vendors). Two-digit years are 20YY. A date more than a year after today is ignored. Parsed with string arithmetic into `YYYY-MM-DD`; a `Date` is never built (the existing `isCalendarDate` checks the day).
- **PO:** "PO", "P.O.", "PO #", "PO Number", "Customer PO", "Cust. PO", "Customer P.O.", "Purchase Order No.", "Provider PO #", "Your Order", "Customer Ref. Number". The value is taken as printed (a name, initials or a code), at most 40 characters, with a leading "PO#" or "PO" removed. An empty cell, a cell that is another label, or a cell like "INV:… PO:" gives blank. When no labelled PO is found, a value in the rehab pattern of spec 6.4 (five digits, an optional dash, two letters) printed alone is used.
- **Total (owner decision 2):** strongest label wins: "Invoice Total", "Total Invoice", "Total Charges This Invoice", "Total Amount", "Total USD", "USD Total", "Total Net", "Total"; only if none, "Amount Due", "Balance Due", "Please pay this amount". Never "Subtotal", "Sub Total", "Total MSRP", "Total Discount", "Total due less …", "Total Shipping", a "Total" inside a Charges block, "Payment Made", or a "due" line of $0.00 when a total is printed. When two candidates have the same label strength, the one on the later page wins. With no total label at all: if one amount on the document equals the sum of the others, that one; if the document has exactly one amount, that one; otherwise blank.
- **Amounts:** `$1,234.56`, `1234.56`, `USD 12840.55`, `$-615.00`, `-$615.00`, `(61.20)`, `61.20-`, `$640` (no cents) become integer cents with string arithmetic; anything over `MAX_CENTS` is ignored.
- **Type:** credit memo when the title says "Credit Memo", "Credit Memos" or "Credit Note" (even when the labels still say "Invoice Number" and "Invoice Total"), or when the total is printed below zero; receipt when the title says "Receipt", "Payment Receipt", "Transaction Receipt" or "Cash Receipts", or it has "Amount Paid", "Amount Received" or "Date paid", **unless** it shows a balance due above zero (a "Service Receipt" that is really a bill is an invoice); invoice when it says "Invoice" or "Cash Sale"; otherwise unsure (`null`; a sales order or statement), and the screen leaves the type to the person.
- **Credit memo amounts:** stored below zero whatever sign is printed.
- **Receipt:** payment date, amount ("Amount Paid", "Amount Received", "Payment Amount", "Deposit Amt", "Total", or "Subtotal" when nothing else), and the invoice numbers it pays: values under or beside "Invoice", "Invoice Number" or "Payment for" in the receipt's table, not the receipt's own number or reference.
- **Vendor:** only a vendor Manila already knows. Its name or any of its spellings appearing as whole words (normalised as vendor names are) in the text, preferring page 1, top half; or a web or email address learned for it (D6). Two vendors equally likely: blank. The organization's own name is never taken (it is in every Bill To). A vendor whose name is printed only in a logo stays blank until it is learned. The reader never invents a vendor name; an unknown vendor is typed by the person and asked about as in spec 5.7.
- **Card details** never leave the reader: no field holds a run of more than 4 digits from a masked card line ("XXXX", "****", "ending in"), and such lines are ignored entirely.
- **Hostile text:** every pattern is linear (no nested repeats); a test feeds 200-character cells of repeated symbols and checks the time.

**D6. Learning from corrections, simply** (`hints.ts`, spec 7 "Manila remembers where that vendor prints each detail"):
- When a document is saved, the server looks up the reading it gave for that file (in memory, D7). For each of number, date, PO and total that the person changed or filled in after a blank, if the saved value appears in the read words, Manila records the label next to it: the cell to its left on the same line, or the cell above it, normalised, 1 to 40 characters, never containing a run of 4 or more digits (so no account or card number becomes a label), and whether the value was to the **right** or **below**.
- One hint per organization, vendor, document type and detail; a newer correction replaces the older one. On the next reading of that vendor's document, the hint's label is tried first; if it finds nothing, the general rules apply.
- When the vendor was not read and the person typed one, the web and email addresses (domains only, such as `cedar-ridge.example`) printed in the document are remembered as **markers** for that vendor, at most 3 per document. A domain that is ever remembered for two different vendors (the company's own address on every Bill To, a shared billing service) becomes unusable for both, so it can never fill a wrong vendor.
- Only the confirm moment teaches (question 2). Nothing is learned from a document added without a reading (the reading was busy, or gone after a restart).
- Every query filters by `organization_id`; one organization's corrections never affect another's readings.

**D7. Recent readings are kept in memory only** (`cache.ts`): the words and the fields read, for at most 100 readings or 30 minutes, keyed by organization, file fingerprint and page range. It lets the save request learn (D6) and lets suggestions (Task 6) reuse a receipt's reading without reading it again. It is never written to disk, never logged, and lost on restart (then nothing is learned and a receipt is simply read again). Plan 7 runs one server process, so one memory is enough.

**D8. Invoice suggestions** (spec 5.4, `bundles/suggestions.ts`). For a saved receipt, `GET /api/receipts/:id/suggestions` reads the receipt (or reuses the reading) and looks at that vendor's open invoices and credit memos:
1. **By number:** an open invoice or credit memo whose normalised number appears among the receipt's read invoice numbers, or as a whole word anywhere in the receipt's text.
2. **By amount:** otherwise, a single open invoice whose total equals the receipt amount; otherwise a combination of up to 4 open invoices, together with the vendor's open credit memos or with none of them, that comes to the receipt amount. If more than one combination fits, none is suggested by amount (a guess would mislead).
Suggestions are never ticked. The attach window lists them first with a **Suggested** tag and an **Accept suggestions** button that ticks them (spec 5.4). The Inbox tray's use of the email body is Plan 4.

**D9. Split documents** (owner decision 1, Task 8; spec 5.1 amendment).
- **Finding parts (Task 3, `split.ts`):** each page read gets the document number and title found on it. A new part starts at a page whose number differs from the current part's number **and** whose top half has a title word (invoice, credit memo, credit note, receipt). Pages with no number (legal fine print, delivery slips, payment stubs) stay with the part before them. A header repeated on every page with the same number is one document. More than one part: the reading carries `parts`, each with its own pages and its own fields read from only those pages. Only text PDFs of at most 30 pages, and scans of at most 4 pages, get an offer.
- **Saving a part:** the save request is the ordinary `POST /api/documents` with `meta.split = { first, last }` and the whole uploaded file. In one transaction the server stores the original exactly as uploaded and a new PDF made from pages `first` to `last`, copied whole with pdf-lib's `copyPages` inside a guarded worker (`files/pdf-split.worker.ts`): content streams, fonts and pictures are copied byte for byte, nothing is redrawn, no metadata date is written, saved without object streams, so the same original and pages always give the same bytes. The new document row points at the part's file and records `split_from_sha256`, `split_first_page`, `split_last_page`. Each part goes through every question of Plan 1b on its own, with its own upload key.
- **Originals stay:** the original's file is used by its parts; a permanent delete from the Trash removes it only when no document uses it as its file or as its split source. Bundles list the part documents; the combined PDF uses each part's own file, as for any document.
- **Opening the original:** a split document shows "Made from pages 3 to 4 of <file name>" and **Open the original**, for Admins and Filers only (owner decision, December 7, 2026: a Viewer is refused, 403) (`GET /api/documents/:id/original`, the same permissions as the document's own file).

**D10. Where the reader plugs in** (the screens hold no rules; they show what the server read):
- **Add document** (spec 5.1), from Open Bills or a folder, with a chosen file or a dropped one: reading starts when the file is chosen.
- **Phone scan** (Plan 2): reading starts when **Use these pages** makes the scan PDF; the request says `source: 'scan'`, so the reader goes straight to OCR. A scan saved in two parts is an Other document and is not read.
- **Receipt windows** (Attach receipt, Add another receipt, Replace receipt; `ReceiptFiles`): each receipt file chosen is read and its payment date and amount are filled when still blank.
- **Receipts waiting**, **Attach to bills**: suggestions (D8). The invoice step of **Add another receipt** shows them too, once the receipt is saved.
- **Inbox tray (Plan 4):** calls `readDocument` and the suggestions function directly; nothing here needs changing then.

## Global Constraints

Everything in the Global Constraints of Plans 1, 1b and 2 still holds. In particular:

- **Originals are never modified.** The read request stores nothing. A split stores the original exactly as uploaded and makes each part as a new file of whole pages copied unchanged; nothing is merged, redrawn or rewritten. Bundles stay lists of documents.
- **Nothing leaves the server.** No file, word, picture or reading goes to an outside service. PDF.js and Tesseract load their data (`cMap` files, standard fonts, `eng.traineddata`) from installed packages by file path. Each reader worker replaces `fetch`, `http.request`, `https.request` and `net.connect` with functions that throw, before loading anything; a test proves a reading completes with them thrown.
- **Every PDF or picture someone sent is opened only in a guarded worker** (`files/pdf-guard.ts`): time per step, the worker's own memory, at most one reading at a time. Pictures are decoded with sharp's `limitInputPixels` set to `MAX_PHOTO_PIXELS`. Reading never runs on the main thread and never blocks the event loop.
- **Every reading is confirmed by a person.** The reader fills boxes; it never saves, files, forwards, ticks a bill or answers a question. A box the person typed in is never overwritten by a reading that arrives later. The reader never changes a type the person chose.
- **A detail that cannot be read is left blank**, never guessed. Blank is better than wrong; the accuracy bar counts wrong answers separately.
- **Vendors and folders are never created without asking.** The reader fills only names of vendors Manila knows; the existing questions of spec 5.7 do the rest.
- **The server enforces every rule.** Reading changes no rule: amounts, numbers, duplicates, years and folders are checked on Save as today.
- **Money is integer cents, dates are `YYYY-MM-DD` strings**, parsed by string arithmetic; never a `Date` from a calendar date.
- **Every table except `organizations` has `organization_id`, and every query filters by it**: hints, markers, the reading cache key and suggestions. The one existing exception stays: `removeUnusedFiles` asks whether any organization still uses a file, because the file store is shared by fingerprint.
- **Every change writes an audit entry in the same transaction.** Learned hints are named in the document's own `document.create` entry (`after.reading`). A split part's entry names its pages and the original's fingerprint. Audit entries never hold passwords, card details, or the words read from a document.
- **No secrets, no real documents in the repository.** Tests make their own invented lookalike files (pdf-lib, and one invented OCR picture drawn by a script). No real invoice number, name, address, phone number, amount or answer key is ever copied into code, tests, fixtures, the plan, commit messages or reports. Invented names use plain letters only.
- **Errors** are `AppError` codes from `packages/shared/src/errors.ts`. No new codes: a reading that fails is answered `{ status: 'nothing' }` or `{ status: 'busy' }`, never an error; split refusals are `VALIDATION`.
- **Worker files** (`*.worker.ts`) import only pdf-lib, pdfjs-dist, tesseract.js-core, sharp, heic-convert, Node built-ins and each other; no TypeScript-only syntax; no `@manila/shared` imports (Plan 2 carry-over).
- **Lock order** (Plan 2, extended): upload-key lock → content locks (for a split, the original's and the part's, in ascending fingerprint order) → vendor-key lock → bundle row → document rows in id order → invoice-key lock → vendor-folder lock → folder-name lock → folder rows → vendor reading hint rows (last).
- **Test first; one task per commit** with the session's attribution lines; plain-English wording as given in each task.

## Review Focus

1. **Hostile files cannot freeze the server.** A compressed bomb, a page tree loop, a huge picture (100 million pixels or more, refused before decoding), a JPEG that claims to be 60000 by 60000, a PDF of 10,000 empty pages, a HEIC that never decodes: each is stopped by time or memory, answered `nothing`, and the next reading and a scan check both work straight after. Reading never uses `pdfSlots`. Tests in Tasks 1 and 2.
2. **Nothing leaves the server.** With network functions replaced by throwers inside the worker, text and OCR readings complete; no code path uses a URL outside the installed packages. Tests in Tasks 1 and 2.
3. **The total, not the balance due** (owner decision 2), and the other total traps of D5: a paid invoice with "Balance Due $0.00", an autopay invoice whose headline due is $0.00, a "Total 2.00" inside a Charges block on page 1 with the real total on page 2, several totals on one invoice. Tests in Task 3.
4. **Blank, not wrong.** Every pattern test also checks that a document without a detail (no PO, no total label) gives blank rather than a neighbouring value; the accuracy bar's "wrong" limits hold (Task 7).
5. **Credit memos.** Told apart from invoices by title even when the labels say "Invoice"; always below zero; the "Original Invoice No" is never taken as its number. Task 3.
6. **Dates and money by string arithmetic.** Every format in D5, two-digit years, impossible days (`2/30/2027`) refused, due and print dates ignored, amounts with trailing minus, brackets and no cents. Mutation testing covers `parse.ts` and `fields.ts` (added to `apps/server/stryker.config.json`). Task 3.
7. **The person decides.** The read request saves nothing (no file on disk, no row, no audit entry). The screen never saves, never answers a question, never overwrites a typed box, never changes a chosen type, and Save works while reading is still running. Tests in Tasks 4 and 5.
8. **Learning is per vendor and per organization.** A correction teaches only that vendor in that organization; a second organization's reading of an identical file is unaffected; a domain seen for two vendors is never used; no hint label holds 4 digits in a row; the hint write and the audit entry are in the document's transaction (a refused save leaves no hint). Tests in Task 4 (real PostgreSQL run for the transaction).
9. **Suggestions are never ticked** and come only from that vendor's open invoices and credit memos in this organization; an ambiguous amount suggests nothing by amount. Task 6.
10. **Split keeps the original** (Task 8, full process): the original's fingerprint after a split equals the uploaded bytes; each part's pages have the same content streams and picture streams, byte for byte, as the original's pages; splitting twice gives identical bytes; the original survives a permanent delete of one part and goes only with the last; bundles and downloads use the part's file; each part has its own audit entry, questions and upload key; a repeated part request returns the part already saved. Deliberate breaks: remove the split-source check in `removeUnusedFiles`, swap the content-lock order, accept `last` beyond the page count: a test must fail each time.
11. **No real data in the repository.** The reviewer of every task checks the diff for anything that looks copied from a real document; fixtures use invented names and numbers. Task 9's final review repeats it for the whole branch.

## Migrations and data

| Migration | What it does |
|---|---|
| `0009_vendor_reading_hints.sql` (Task 4) | New table `vendor_reading_hints`: `id uuid`, `organization_id`, `vendor_id` (nullable only for an unusable marker), `doc_type` (`invoice`, `credit_memo`, `receipt`, or null for a marker), `field` (`vendor`, `number`, `date`, `po`, `total`), `anchor text` (1 to 40 characters), `relation` (`right`, `below`, `domain`), `updated_by`, `updated_at`. Unique on (`organization_id`, `vendor_id`, `doc_type`, `field`) for details, and on (`organization_id`, `anchor`) for markers. Checks on the allowed values. |
| `0010_split_documents.sql` (Task 8) | `documents` gains `split_from_sha256 text`, `split_first_page int`, `split_last_page int`, all null or all set with `1 <= first <= last`, and an index on `split_from_sha256`. |

Write `schema.ts` first, run `drizzle-kit generate`, check the SQL, run it again to confirm no changes. Additive only. `docs/BACKEND_SCHEMA.md` gains both (Tasks 4 and 8).

## File Structure

New and changed files only.

```
packages/shared/src/
  reading.ts                     Reading, ReadFields, ReadPart, ReadType; readRequest (Zod)      (Task 4)
  messages.ts                    reading, suggestion and split sentences                          (Tasks 4, 6, 8)
  schemas.ts                     uploadMeta: split { first, last }                                (Task 8)
apps/server/src/
  modules/files/pdf-guard.ts     runPdfWorker: a per-step time, and a worker limit per caller     (Task 1)
  modules/files/pdf-split.worker.ts   copies whole pages into a new PDF                           (Task 8)
  modules/reader/limits.ts       D3 numbers, readerSlots                                          (Task 1)
  modules/reader/no-network.ts   replaces network functions in a worker (plain JS-compatible TS)  (Task 1)
  modules/reader/text.worker.ts  PDF.js words with positions; says which pages are pictures       (Task 1)
  modules/reader/ocr.worker.ts   page pictures (pdf-lib, sharp, heic-convert) and Tesseract words (Task 2)
  modules/reader/extract.ts      runs the workers through the guard; Page[] of positioned words   (Tasks 1, 2)
  modules/reader/layout.ts       lines and cells from positioned words                            (Task 1)
  modules/reader/parse.ts        amounts to cents, dates to YYYY-MM-DD, number tokens             (Task 3)
  modules/reader/labels.ts       label lists per field and type words                             (Task 3)
  modules/reader/fields.ts       findFields(pages, vendors, hints) -> type and fields             (Task 3)
  modules/reader/vendor.ts       vendor from known names, spellings and markers                   (Task 3)
  modules/reader/split.ts        findParts(pages) -> page ranges                                  (Task 3)
  modules/reader/hints.ts        learnHints (pure), loadHints, saveHints                          (Task 4)
  modules/reader/cache.ts        recent readings in memory                                         (Task 4)
  modules/reader/service.ts      readDocument(db, ctx, file, opts) -> Reading                     (Task 4)
  modules/reader/routes.ts       POST /api/reader/read                                            (Task 4)
  modules/reader/test/fixtures.ts invented lookalike PDFs, one per layout pattern (pdf-lib)        (Tasks 1, 3)
  modules/reader/test/ocr-page.png, ocr-page.json   one invented page picture and its true words (Task 2)
  modules/documents/service.ts   learn from the reading on create; split origin                    (Tasks 4, 8)
  modules/documents/split.ts     checkSplit, makePart, storeSplit                                 (Task 8)
  modules/documents/routes.ts    meta.split; GET /api/documents/:id/original                      (Task 8)
  modules/trash/service.ts       a split source counts as used                                    (Task 8)
  modules/bundles/suggestions.ts suggestFor(db, ctx, receiptId)                                   (Task 6)
  modules/bundles/routes.ts      GET /api/receipts/:id/suggestions                                (Task 6)
  cli/read-check.ts              the accuracy check (counts only)                                 (Task 7)
  db/migrations/0009_vendor_reading_hints.sql, 0010_split_documents.sql (and snapshots)            (Tasks 4, 8)
apps/server/scripts/make-ocr-fixture.mjs   draws the invented OCR page (run by hand)              (Task 2)
apps/web/src/
  reading.ts                     useReading(file, source): starts, cancels, fills only blank boxes (Task 5)
  components/AddDocumentDialog.tsx, DocumentFields.tsx, ReceiptFiles.tsx                          (Task 5)
  components/ReadBanner.tsx      "Reading the document…", what was read, the split offer          (Tasks 5, 8)
  components/AttachWaitingReceiptDialog.tsx, AddReceiptDialog.tsx   Suggested, Accept suggestions (Task 6)
  components/DocumentRow.tsx, EditDetailsDialog.tsx   "Made from pages … of …", Open the original  (Task 8)
  test/fakeApi.ts, demo/          a stand-in reader for tests and the demo                         (Tasks 5, 9)
e2e/reader.spec.ts               the reading journeys                                             (Task 9)
docs/checklists/plan-3-owner-checklist.md                                                          (Task 9)
```

---

### Task 1: Text with positions, in a guarded worker

**Models:** implementer Sonnet, medium; one reviewer Opus, medium (the guard).

**Files:** create `reader/limits.ts`, `no-network.ts`, `text.worker.ts`, `extract.ts`, `layout.ts`, `test/fixtures.ts` (first fixtures), `extract.test.ts`, `layout.test.ts`; modify `files/pdf-guard.ts`, `pdf-guard.test.ts`, `apps/server/package.json` (exact `pdfjs-dist`), `ARCHITECTURE.md` (worker import list).

**Interfaces:**
- `runPdfWorker` gains `limits.stepMs?: number` (default `PDF_CHECK_TIMEOUT_MS`); existing callers unchanged.
- `type Word = { page: number; x: number; y: number; w: number; h: number; text: string }` (points, top-left origin, page rotation applied). `type PageWords = { page: number; words: Word[]; picture: boolean }` (`picture`: fewer than 20 characters of text and at least one picture).
- `extractText(input: Uint8Array, opts: { pages: number[] | 'first30' }): Promise<{ pageCount: number; pages: PageWords[] } | { refused: 'unreadable' | 'locked' | 'timeout' | 'memory' }>` runs `text.worker.ts` through `readerSlots` (D3).
- The worker loads `pdfjs-dist/legacy/build/pdf.mjs` with `isEvalSupported: false`, `disableFontFace: true`, `useSystemFonts: false`, `enableXfa: false`, local `cMapUrl` and `standardFontDataUrl` paths, and no PDF.js worker of its own. It calls `blockNetwork()` from `no-network.ts` first. A locked PDF is refused, never read. It posts a step per page.
- `layout.ts`: `linesOf(words): Line[]` where `Line = { page, y, cells: Cell[] }`, `Cell = { x, w, text }`; words on one line when their middles are within half a word height; a new cell at a gap wider than 1.5 average character widths.

**Tests (write first):** a three-page invented invoice (`fixtures.ts`, pdf-lib standard fonts) gives the right words in reading order with positions; a rotated page gives upright positions; a picture-only page is marked `picture`; a locked PDF is refused; the Plan 2 hostile PDFs (bomb, page-tree loop, many objects) are stopped and the next reading works; a reading never takes a `pdfSlots` slot (a scan check runs while a reading is stuck); a 31-page PDF is read on pages 1 to 30 only; with network functions throwing, reading completes; `linesOf` builds header-over-value tables and split cells correctly.

- [x] **Step 1:** Write the failing tests. **Step 2:** Run `pnpm --filter @manila/server test`: FAIL.
- [x] **Step 3:** Implement. **Step 4:** Run the server tests and `pnpm typecheck`: PASS.
- [x] **Step 5:** Commit `feat: read the text of a PDF with positions, in a guarded worker`.

### Task 2: Reading pictures (OCR)

**Models:** implementer Sonnet, medium; one reviewer Opus, medium.

**Files:** create `reader/ocr.worker.ts`, `ocr.test.ts`, `test/ocr-page.png`, `test/ocr-page.json`, `apps/server/scripts/make-ocr-fixture.mjs`; modify `extract.ts`, `apps/server/package.json` (exact `tesseract.js-core`, `@tesseract.js-data/eng`).

**Interfaces:**
- `extractPictures(input, kind: 'pdf' | 'jpeg' | 'png' | 'heic', pages: number[]): Promise<{ pages: PageWords[] } | { refused: … }>` through `readerSlots`, `stepMs: OCR_PAGE_MS`, memory `READER_WORKER_MEMORY_MB`.
- Page pictures: from a PDF page, the largest picture on it: JPEG (`DCTDecode`) bytes as they are; `FlateDecode` grey or RGB at 8 bits rebuilt with sharp; any other kind (fax, JBIG2, JPEG 2000, indexed) is skipped ("not read"). The page's `/Rotate` (how Plan 2's **Turn** is stored) and a photo's EXIF orientation are applied. HEIC goes through heic-convert. Every picture: sharp with `limitInputPixels: MAX_PHOTO_PIXELS`, grey, long side at most 4000 pixels, PNG for Tesseract.
- Tesseract: `tesseract.js-core` loaded in this worker (no extra thread), `eng.traineddata` read from `@tesseract.js-data/eng/4.0.0_best_int` by file path and unzipped with `zlib`, page segmentation "automatic", words with boxes from the TSV output, words under confidence 40 dropped. `blockNetwork()` first.
- `make-ocr-fixture.mjs` draws an invented invoice page (invented vendor "Cedar Ridge Supply", number, date, PO, total) with sharp from SVG text, slightly turned, and writes its true words to `ocr-page.json`. Run by hand; the PNG (under 300 KB) is committed.

**Tests (write first):** the fixture page reads at least 90 per cent of its words and every one of its number, date and total exactly; the same page inside a scan PDF (one JPEG per page, made with pdf-lib as Plan 2's scan) and with `/Rotate 90` reads the same; a PNG and a HEIC of it read the same; a 30000 by 30000 picture is refused before decoding; a picture kind that cannot be read is skipped; a job over its time is stopped and the next job works; with network functions throwing, OCR completes. Keep OCR tests to a handful (each takes seconds).

- [x] **Steps 1 to 5** as Task 1. Commit `feat: read scans and photos with Tesseract on the server`.

### Task 3: Finding the details

**Models:** implementer Opus, high; one reviewer Sonnet, medium. Add `src/modules/reader/parse.ts` and `fields.ts` to `apps/server/stryker.config.json`.

**Files:** create `reader/parse.ts`, `labels.ts`, `fields.ts`, `vendor.ts`, `split.ts` and their tests; extend `test/fixtures.ts`.

**Interfaces:**
- `parseAmount(s): number | null` (cents), `parseDate(s, today: string): string | null` (`YYYY-MM-DD`), `normalizeLabel(s)`.
- `findFields(pages: PageWords[], ctx: { vendors: { id; name; spellings: string[] }[]; markers: Map<string, string>; hints: Hint[]; orgName: string; today: string }): { type: ReadType | null; vendorId: string | null; fields: ReadFields }`; hints are applied only once the vendor is known.
- `findParts(pages): { first: number; last: number }[]` (one entry means one document).

**Tests (write first).** Each pattern is an invented lookalike made by `fixtures.ts` with pdf-lib (vendors "Cedar Ridge Supply", "Harbor Mobility", "Northwind Medical", "Bluebird Hosting", "Alder Pest Control", "Juniper Health"; invented numbers), run through `extractText` then `findFields`, plus fast unit tests on `Line[]` built by hand:
1. Label then value on one line ("Invoice Number: CR-2044"); label above value in a header row (several labels in one row, values in the next, text out of order).
2. Number under the title ("INVOICE" then "# HM-0315"), with no label; "Document Number"; "Reference No." on an invoice.
3. Online billing layout: "Invoice number", "Date of issue", "Date due", "Amount due", a headline "$275.00 USD due"; its receipt: "Receipt number", "Date paid", "Amount paid", "Invoice number" (the invoice it pays).
4. Paid invoice: "Total $412.00" and "Balance Due $0.00" gives 41200; autopay invoice with "Total Due This Invoice $0.00" and "Total Charges This Invoice $318.40" gives 31840.
5. Several totals: "Subtotal", "Freight", "Total Invoice"; a "Total 2.00" inside a Charges block on page 1 and "Total USD 948.15" on page 2; "Total due less … if paid by …".
6. Credit memo titled "CREDIT MEMO" whose labels say "INVOICE NUMBER" and "INVOICE TOTAL", amounts negative; a "Credit Note" with "USD TOTAL: $-615.00" and "Original Invoice No:"; a credit memo with the amount printed positive. All give `credit_memo` and below zero.
7. Receipts: "PAYMENT RECEIPT" with "Amount Received" and a "Payment for" table; a browser-printed "Transaction receipt" (a header line "about:blank" and a date and time); a cash receipts journal paying two invoices and a credit memo with "61.20-"; a masked card line "XXXX-XXXX-XXXX-1234" never appears in any field.
8. A "Service Receipt" with "Balance Due $96.40" is an invoice; a "Cash Sale" is an invoice; a "Retail Sales Order" is unsure.
9. PO: none printed (blank); "PO# 4417-3" (gives "4417-3"); a name in the PO cell; "Your Order" as the PO label with "Our Order" beside it (not taken); an empty PO cell followed by another label (blank); a cell "INV:12345678 PO:" (blank); "Customer P .O." with a broken space; a rehab-pattern value with no label.
10. Dates: every format in D5; due, order, ship and print dates on the same page ignored; `2/30/2027` refused; a two-digit year.
11. No total label: one amount alone ("Comments $180.00") gives 18000; amounts "250", "390" and "640" with no labels gives 64000; two unrelated amounts give blank.
12. Vendor: name in the text matched by a spelling; name only as a picture gives blank; a learned marker domain fills it; the organization's own name is never taken; two vendors equally likely give blank.
13. Hints: a hint "reference no / right" finds the number on a layout the general rules miss.
14. Split: two invoices on pages 1 and 2; a credit memo on pages 1 to 2 (page 2 fine print) then an invoice on 3 to 4; an 8-page invoice with its header and number on every page plus a fine-print page (one part); a 5-page service bill whose later pages are reports with no number (one part).
15. Hostile text: 20,000 words of repeated symbols are handled in under 100 ms.

- [x] **Steps 1 to 5** as Task 1. Commit `feat: find the type, vendor, number, date, PO and total in what was read`.

### Task 4: The read request and vendor reading hints

**Models:** implementer Sonnet, medium; one reviewer Opus, medium. Run the documents and reader tests once on a real PostgreSQL 16 (`MANILA_TEST_PG_URL`).

**Files:** create `packages/shared/src/reading.ts`; `reader/hints.ts`, `cache.ts`, `service.ts`, `routes.ts` and tests; `db/migrations/0009_vendor_reading_hints.sql`; modify `shared/messages.ts`, `index.ts`, `db/schema.ts`, `documents/service.ts`, `documents/upload.test.ts`, `app.ts`, `docs/BACKEND_SCHEMA.md`.

**Interfaces:**
- `reading.ts`: `type ReadType = 'invoice' | 'credit_memo' | 'receipt'`; `type ReadFields = { vendorName: string | null; number: string | null; date: string | null; poNumber: string | null; totalCents: number | null; paidInvoiceNumbers: string[] }`; `type ReadPart = { first: number; last: number; type: ReadType | null; fields: ReadFields }`; `type Reading = { status: 'read'; type: ReadType | null; fields: ReadFields; fromPicture: boolean; parts: ReadPart[] | null } | { status: 'nothing' } | { status: 'busy' }`; `readRequest = z.strictObject({ source: uploadSource.optional() })`.
- `readDocument(db, ctx, buf: Buffer, opts: { source?: 'upload' | 'scan' | 'email' }): Promise<Reading>`: sniff the type (`UNSUPPORTED_FILE` as for uploads), extract (text, then pictures when the PDF has no text or the source is a scan), load this organization's vendors, spellings, markers and hints, `findFields`, `findParts`, keep the result in the cache. Plan 4 calls it with `source: 'email'`.
- `POST /api/reader/read` (Admin, Filer): multipart with the file and `meta` (`readRequest`), the same 50 MB limit; answers `Reading`. Stores nothing, writes nothing.
- `createDocument` (and only it): after the row and before its audit entry, `learnFromReading(tx, ctx, sha256, pages, savedDto)` looks up the cached reading for this organization, file and page range; if there is one, writes hints (D6) and returns `{ filled: string[]; corrected: string[]; learned: string[] }` (names of details only), which goes into the audit entry's `after.reading`. No reading: nothing is learned and `after.reading` is absent.
- Messages: `READING_MESSAGE = 'Reading the document…'`, `READ_FILLED_MESSAGE = 'Manila filled in what it could read. Check each detail before you save.'`, `READ_FROM_PICTURE_MESSAGE = 'This was read from a picture, which is less accurate.'`, `READ_NOTHING_MESSAGE = 'Manila could not read the details of this document. Type them in.'`, `READ_BUSY_MESSAGE = 'Manila is busy reading other documents. Type the details in.'`, `READ_TAG = 'Read by Manila'`.

**Tests (write first):** the read request answers the fields of an invented invoice, stores no file (the data folder is unchanged), adds no row and no audit entry; a Viewer gets 403; a hostile PDF answers `nothing`; a stuck reading makes the next request answer `busy` after the wait; saving after a corrected PO writes one hint and `after.reading.learned` contains `po`; the next reading of that vendor's lookalike uses it; a save refused by a question writes no hint; a second organization reading the same file is not affected by the first one's hints and markers; a domain saved for two vendors fills neither; no hint anchor has 4 digits in a row; with the cache emptied (restart), saving learns nothing and still saves.

- [x] **Steps 1 to 5** as Task 1, plus the PostgreSQL run. Commit `feat: the read request, and Manila learns where each vendor prints its details`.

### Task 5: The confirm screen

**Models:** implementer Sonnet, medium; one reviewer Sonnet, medium.

**Files:** create `apps/web/src/reading.ts`, `components/ReadBanner.tsx` and tests; modify `AddDocumentDialog.tsx`, `DocumentFields.tsx`, `ReceiptFiles.tsx`, their tests, `test/fakeApi.ts`.

**Interfaces:**
- `useReading(upload: { file: File; source: 'upload' | 'scan' } | null)`: sends `POST /api/reader/read` once per chosen file or scan, cancels when the file changes or the dialog closes, and returns `{ state: 'reading' | 'done' | 'off'; reading }`. Not used when the scan is in two parts or the dialog opened with Other document from a folder.
- **Filling:** when the reading arrives, each box the person has not touched gets the value read; a touched box is never changed. If the person has not chosen a type, the type read is chosen (none when unsure). The amount goes through `withAmount`, so a read $0.00 invoice pre-selects File directly as typing it would; the person can still change it. Each filled box shows the small tag **Read by Manila** until the person edits it.
- **Banner** (`ReadBanner`, a `role="status"` line above the boxes): `READING_MESSAGE` while reading (every box stays usable and **Save** works); then `READ_FILLED_MESSAGE` (plus `READ_FROM_PICTURE_MESSAGE` when read from a picture), or `READ_NOTHING_MESSAGE`, or `READ_BUSY_MESSAGE`.
- **Receipt:** when invoice numbers were read, a line under the amount: "Invoices it pays (read by Manila): HM-0315, HM-0322". Shown only; not sent.
- **Receipt windows** (`ReceiptFiles`): each receipt file chosen is read; its payment date and amount are filled when still blank, with the same tag.
- Nothing about saving changes: the same request, questions and upload keys as Plan 2.

**Tests (write first):** choosing a file fills the boxes and the type and shows the banner; a box typed before the reading arrives keeps the typed value; a chosen type is not changed; **Save** during reading sends what is on screen and the reading result is then ignored; a read total of 0.00 on an invoice pre-selects File directly and the person can switch back; nothing read leaves every box blank with the message; a scan sends `source: 'scan'`; a scan in two parts and an Other document from a folder send no read request; the first save request carries no confirm flag (as before); a receipt file in Attach receipt gets its date and amount; the receipt's invoice numbers are shown and not sent.

- [x] **Steps 1 to 5** with `pnpm --filter @manila/web test`. Commit `feat: Add document shows what Manila read for the person to check`.

### Task 6: Invoice suggestions

**Models:** implementer Sonnet, medium; one reviewer Sonnet, medium.

**Files:** create `bundles/suggestions.ts`, `suggestions.test.ts`; modify `bundles/routes.ts`, `shared/messages.ts`, `AttachWaitingReceiptDialog.tsx`, `AddReceiptDialog.tsx` (invoice step), their tests.

**Interfaces:**
- `suggestFor(db, ctx, receiptId): Promise<{ invoiceIds: string[]; creditMemoIds: string[] }>` (D8): the receipt must be this organization's, a receipt, not in the Trash; it uses the cached reading or reads the stored file through `readDocument`; candidates are only that vendor's open invoices and credit memos in this organization. `GET /api/receipts/:id/suggestions` (Admin, Filer).
- Screen: while suggestions load the list shows as today; then suggested bills move to the top with the tag **Suggested** (`SUGGESTED_TAG`) and a button **Accept suggestions** ticks them. Nothing is ticked otherwise. The amount check of spec 5.3 is unchanged.

**Tests (write first):** a receipt naming two open invoices suggests both; an invoice number appearing only in the receipt text is suggested; one invoice equal to the amount is suggested; invoices minus a credit memo that add up are suggested together; two combinations that fit suggest nothing by amount; a bill of another vendor or another organization is never suggested; a filed bill is not suggested; the screen ticks nothing until **Accept suggestions**; a Viewer gets 403.

- [x] **Steps 1 to 5.** Commit `feat: suggest the open invoices a receipt pays`.

### Task 7: The accuracy check, and tuning

**Models:** implementer Sonnet, medium; one reviewer Sonnet, medium. Measurement runs by the coordinator, or a Haiku helper that runs the command and reports the counts.

**Files:** create `apps/server/src/cli/read-check.ts`, `read-check.test.ts`; modify `apps/server/package.json` (script `read-check`), root `package.json` (`"read-check": "pnpm --filter @manila/server read-check"`), `CLAUDE.md` ("Commands"), `README.md` (how the owner runs it).

**Interfaces:**
- `pnpm read-check <folder> [--answers <file.tsv>] [--learn]` reads every PDF, JPG, PNG and HEIC in the folder (not subfolders) with the same reader code, without a database (vendors taken from the answers file; no answers file: vendor is not measured). It prints **only counts**: documents read, how many read from pictures, split offers, time (median and slowest), and per detail how many were right, blank and wrong. Each document is named only by its position in the sorted file list ("document 12"), with the detail types it missed ("number, total"). It never prints a file name, a word read, a value or an amount.
- The answers file is tab-separated with the header `file pages document_type vendor invoice_or_memo_number date po_number total_dollars` (extra columns ignored). A file holding two documents has a row per document with its pages (`1-2`, `3-4`). For a receipt the number column lists the invoices it pays, separated by commas. A vendor written as `Name (Other name)` counts both as spellings. Right means: type equal (`other: …` is right when the reader is unsure); vendor one of the spellings; number equal after `normalizeInvoiceNumber` (receipts: every listed invoice read, nothing extra); date equal; PO equal ignoring case and spaces, or both blank; total equal in cents.
- `--learn` reads everything once, records for each wrong or blank detail the correction a person would make (as `learnHints` would), then reads again and prints the second counts too.

**The acceptance bar** (owner's 56 real sample documents, measured by the coordinator against the answer key the owner provided; reported to the owner as counts only):

| Detail | First reading: right at least | Wrong at most | After one correction per vendor (`--learn`): right at least |
|---|---|---|---|
| Type | 52 of 56 | 4 | 53 |
| Vendor (names known) | 46 of 56 | 3 | 54 |
| Number (receipts: invoices paid) | 47 of 56 | 3 | 52 |
| Date | 50 of 56 | 3 | 53 |
| PO (blank when none) | 44 of 56 | 6 | 48 |
| Total or amount | 50 of 56 | 2 | 53 |

Also: all 3 files holding two documents get the right split offer and no other file gets one; the scanned invoice never gets a wrong number or total (blank is allowed); text PDFs take under 2 s each (median) and under 10 s at most on the coordinator's machine; an OCR page under 20 s.

**Tuning rules:** if the bar is not met, at most two tuning rounds. In each, the implementer gets the counts and the positions of the misses, may open those sample files in the session where the owner provided them, and for each pattern found **first writes an invented lookalike test** in `fixtures.ts` (invented vendor, invented values, the same layout idea), watches it fail, then fixes the rules. Nothing from a sample is copied anywhere. After two rounds, stop and report the counts to the owner; typing still works for whatever is missed.

**Tests (write first):** on a folder of invented fixtures with an invented answers file: the counts are right; the output contains no file name, value or word from the documents (checked against every fixture value); `--learn` improves a layout the rules miss.

- [ ] **Steps 1 to 4 (tool built and tested; the measurement on the owner's samples is still to do).** Then the coordinator runs `pnpm read-check "<samples folder>" --answers "<answer key>" --learn` against the owner's samples outside the repository, records only the counts under "Carry-overs" below, and tunes as above.
- [ ] **Step 5:** Commit `feat: an accuracy check for the reader that prints only counts` (each tuning round is its own `fix:` commit).

### Task 8: Split a PDF that holds more than one document

**Models:** implementer Opus, high; two reviewers Opus, high (plan and spec; bugs and risk). Full process: the deliberate breaks of Review Focus 10, and a real PostgreSQL run racing a part's save against a permanent delete of a sibling part.

**Needs from the spec:** the amendment of October 12 (5.1 "A PDF that holds more than one document", 9, 11.3, 11.4). Already written.

**Files:** create `files/pdf-split.worker.ts`, `documents/split.ts`, `split.test.ts`, `db/migrations/0010_split_documents.sql`; modify `shared/schemas.ts` (`split` on the invoice, credit memo, receipt and Other document kinds), `messages.ts`, `files/pdf-guard.ts` (`makePdfPart`), `files/store-original.ts` (`storeOriginals`: several files, content locks in ascending fingerprint order), `documents/routes.ts`, `service.ts` (`DocumentOrigin` gains `splitFrom`), `upload-key.ts` (a repeat of a part compares the original's fingerprint and the pages), `trash/service.ts` (`removeUnusedFiles` and the delete functions count `split_from_sha256` as a use), `bundles/pdf.test.ts`, `db/schema.ts`, the web `ReadBanner.tsx`, `AddDocumentDialog.tsx`, `DocumentRow.tsx`, `EditDetailsDialog.tsx`, `docs/BACKEND_SCHEMA.md`.

**Interfaces:**
- `meta.split = { first: int ≥ 1, last: int ≥ first }`, not with `scanPart`. The route: the file must be a PDF (`VALIDATION`, `SPLIT_NOT_PDF_MESSAGE = 'Only a PDF can be split.'`); count its pages in the guard; `last` at most the page count (`SPLIT_PAGES_MESSAGE = 'Those pages are not in this file.'`); `makePdfPart(buf, first, last)` in the guard (an original that is locked, cannot be opened or is stopped: `VALIDATION`, `SPLIT_UNREADABLE_MESSAGE = 'This PDF could not be split. Add it as one document.'`); then the transaction: upload-key check, `storeOriginals([original, part])`, `createDocument(…, { …origin, splitFrom: { sha256, first, last } })`.
- Stored part: `originalName` `"<name without .pdf>, pages 3 to 4.pdf"` (`, page 2.pdf` for one page). Audit summary ends with ` (pages 3 to 4 of the uploaded file)`; `after.splitFrom = { sha256, first, last, originalName }`.
- `DocumentDto` gains `splitFrom: { first: number; last: number; originalName: string } | null`. `GET /api/documents/:id/original` streams the original (404 when not split), with the same role and location rules as `/file`.
- **Screen:** when the reading has `parts`, `ReadBanner` shows "This PDF seems to hold 2 documents: pages 1 to 2 (credit memo CM-7) and pages 3 to 4 (invoice 100)." with **Make 2 separate documents** and **Keep as one document**. After **Make …** the dialog heading says "Document 1 of 2: pages 1 to 2", filled from that part's reading; **Save** saves it through the usual questions, then the dialog moves to "Document 2 of 2: pages 3 to 4". Closing after document 1: "Document 1 of 2 was saved. Pages 3 to 4 were not saved as a document; they stay in the original, which you can open from document 1." A split document's row and Edit details show "Made from pages 3 to 4 of <file name>" and **Open the original**.

**Tests (write first):** Review Focus 10, plus: a 1-page part; refusing `last` past the end, `split` on a JPEG, `split` with `scanPart`; each part asks its own questions (vendor, duplicate, folder) and keeps its own upload key; a repeated part request returns the saved part; only an Admin or a Filer can open the original (a Viewer gets 403, owner decision of December 7, 2026); the screen flow through two parts, and closing after the first.

- [x] **Steps 1 to 5**, plus the PostgreSQL run. Commit `feat: split a PDF that holds more than one document, keeping the original`.

### Task 9: Journeys, owner checklist, release `v0.4.0`

**Models:** implementer Sonnet, medium; one reviewer Sonnet, medium. The final whole-branch review after this task is Opus, high.

**Files:** create `e2e/reader.spec.ts`, `docs/checklists/plan-3-owner-checklist.md`; modify `apps/web/src/demo/*` (the demo's stand-in reader: an invented reading for the sample page and for a sample PDF), `CHANGELOG.md`, `package.json` (`v0.4.0`), the tests that expect "Beta 0.3.0", `README.md` (Status, `read-check`), `docs/IMPLEMENTATION_PLAN.md` (status), `docs/APP_FLOW.md` and `docs/DESIGN_BRIEF.md` (the confirm screen, Suggested, the split offer).

**Journeys** (`reader.spec.ts`; invented fixtures written by the test with pdf-lib): (1) computer: drop an invented invoice PDF on Add document; the boxes fill with **Read by Manila**; correct the PO; Save; the bill is in Open Bills; as Admin the audit trail shows the entry. (2) the same vendor's next invoice fills the PO from the hint. (3) phone project: a scanned page (the OCR fixture inside a scan PDF) fills the number and total and shows the picture note. (4) Receipts waiting: Attach to bills shows **Suggested**; **Accept suggestions** ticks; attach. (5) Split: a two-invoice PDF, **Make 2 separate documents**, save both, open the original from one. (6) A busy or failed reading leaves blank boxes and Save still works.

**Owner checklist** (`plan-3-owner-checklist.md`), in plain words: (A) on the demo: what the confirm screen looks like, the tags, a changed detail, the split offer; (B) on your own computer, step by step: put a copy of a folder of real invoices somewhere, run the accuracy check (exact keystrokes, as for `pnpm phone`), and send the coordinator only the counts it prints; (C) after Plan 7, on the real server: add five real invoices, one credit memo, one receipt and one phone scan, and note for each which details were filled, which were wrong, and how long reading took; correct one vendor's PO and add another of that vendor's invoices; split a vendor PDF that holds two documents; attach a waiting receipt with suggestions. What is checked only by tests: hostile files, the network block, the other organization.

**CHANGELOG `v0.4.0`:** Manila reads invoices, credit memos and receipts on the server and fills in the details for you to check; nothing is saved until you press Save; scans and photos are read too, less accurately; it fills in the total, not the balance due; it learns where each vendor prints its details when you correct it; matching open invoices are suggested when attaching a waiting receipt; a PDF holding two documents can be split, keeping the original; nothing is sent outside the server.

- [x] **Steps 1 to 4** (`pnpm -r test && pnpm typecheck && pnpm e2e`, then CI green on the pushed commit). **Step 5:** Commit `chore: release 0.4.0-beta`, the tag and GitHub Release are made automatically from `VERSIONING.md` when the branch reaches `main`; owner's decision of December 7, 2026: 0.x numbering until building is complete, then numbered betas.

## Plan 1, 1b and 2 carry-overs

**Resolved here:** Plan 1b "Plan 3 (reader): tell invoices from credit memos; fill in totals and the receipt amount for the person to confirm; suggestions by amount use invoices minus credit memos" (Tasks 3, 5, 6). Plan 2 "Plan 3": scans are read with OCR page by page, honouring `/Rotate`, `source: 'scan'` goes straight to pictures, scan parts are not read (Tasks 2, 5); PDFs are read only through the guard, reusing `runPdfWorker` (Task 1).

**Still open, for Plans 4 to 7** (unchanged): see Plan 2's list. Added for Plan 7: install check that `tesseract.js-core` and the language data load on the Windows Server by file path; measure OCR speed there (fall back to the native Tesseract program behind `ocr.worker.ts` if a page takes over 20 s); include the Apache-2.0 notices of PDF.js and Tesseract in any published build.

## Notes for later plans

- **Plan 4 (Inbox tray):** call `readDocument(db, ctx, buf, { source: 'email' })` for "File this" (spec 6.2 step 2) and `suggestFor` for "Attach to bills" (6.3), adding the email body's words to the receipt's words. A receipt that is the email itself is saved as a PDF first (spec 6.3), then read.
- **Plan 5 (search):** the reader's words are not stored, so search stays on the saved details.

## Carry-overs from reviews

(Filled in while building. Task 7's measured counts go here, as counts only.)
