# Manila Plan 1b: Owner Changes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Follow the loop in `AGENTS.md`; pass each subagent the model named in its task.

**Goal:** Build the owner's decisions after trying Plan 1: credit memos, required totals, one Add document flow with "What is it?" labels, the receipt amount check, a reason for filing away a dollar amount, Manila asking before it creates any vendor or folder, one rule for archived folders, Edit details everywhere, Receipts waiting, the Permanent tag rules, natural folder order and the sign-in slowdown.

**Architecture:** Unchanged from Plan 1. The server owns every rule; the screens show its answers. One new idea runs through the plan: a **confirmable refusal**. When the server needs a person's yes (an unknown vendor, a missing or archived folder, amounts that do not add up, filing away a dollar amount), it refuses with a 409 and a code; the screen asks the question and repeats the same request with a confirm flag. A flag is a permission, never a shortcut: the server runs every check again on the repeated request.

**Tech Stack:** As Plan 1 (Node.js 22, pnpm, TypeScript strict, Fastify 5, Drizzle, PostgreSQL 16 / PGlite in tests, Zod, Vitest, React 18, Vite, TanStack Query, pdf-lib, sharp, @node-rs/argon2, Playwright). No new runtime dependency. The demo in Task 13 bundles `msw` (already a dev dependency of the web app) into a separate build only.

**Spec:** `docs/superpowers/specs/2026-10-06-manila-design.md`, as amended on October 8, 2026 (see its "Amendments" list).

**Ends at:** `0.2.0-beta`.

**Coordinator:** Sonnet, medium effort, in a fresh session (see `docs/IMPLEMENTATION_PLAN.md`, "Models and effort"). Each task names the implementer and reviewer models; pass them when spawning subagents ("This switches automatically").

## Where this plan sits

| Plan | Covers (spec sections) | Status |
|---|---|---|
| 1. Core cabinet | 3, 4.1 to 4.4, 4.6, 5 (except 5.4 reading), 9, 12 | Built, `0.1.0-beta` |
| **1b. Owner changes (this plan)** | Amendments of Oct 8: 3 (sign-in slowdown), 4.1, 4.2, 4.3, 4.6, 5.1, 5.1a, 5.2, 5.3, 5.5, 5.6, 5.7, 9, 11.4 | Written, 13 tasks |
| 2. Phone layout and camera scan | 5.1 sources, 10 phones | To write after Plan 1b |
| 3. Reader | 7, 5.4 suggestions by amount and number | To write |
| 4. Inbox tray | 6 | To write |
| 5. Search, Close the year, archives, settings | 4.4 close (now with the empty-folder step), 4.5, 8 | To write |
| 6. Card wallet (first customer only) | 6a | To write |
| 7. Windows Server install, backups, Tailscale | 10 | To write |

## Global Constraints

Everything in Plan 1's Global Constraints still holds. In addition:

- **Document types** are `invoice`, `receipt`, `credit_memo` and `misc`. The stored name `misc` stays (no data rewrite); every screen and message says **Other document**.
- **Totals and signs of money.** Every new invoice, credit memo and receipt has a total, and every invoice and credit memo a number. A credit memo's total is below zero; an invoice total ($0.00 allowed) and a receipt amount are never below zero. Signs are enforced three times: Zod, the service, and a database CHECK. "Required" is enforced by Zod and the service only, not by the database, so rows made before this plan still load; such a row (no total) is refused by the bundle rules with a plain message until its total is added with Edit details (the safest choice: a missing amount is never counted as $0.00). The screen accepts `250` or `-250` for a credit memo and always sends the negative number.
- **Sums of cents** are plain integer additions; credits are compared by their absolute value. Every sum is checked with `Number.isSafeInteger` (500 documents of at most 2^31 cents cannot overflow, but the check documents it).
- **"What is it?" label**: required for new other documents, trimmed, 1 to 80 characters, stored in `documents.label`; only other documents have one.
- **Nothing is created silently.** No request creates a vendor or a folder unless it carries the matching confirm flag. The year's drawer (`ensureYear`) is the only automatic creation. `ensureVendorFolder` is removed (Task 3).
- **Confirmable refusals** (all HTTP 409, body `{ error: { code, message, details } }`):

| Code | When | `details` | Answered by |
|---|---|---|---|
| `VENDOR_NOT_FOUND` | A typed vendor is not a known vendor or spelling | `{ typed, suggestions: [{ id, name }] }` (at most 3) | `confirmNewVendor: true`, or the same request with `vendorName` set to a suggestion's name |
| `DUPLICATE_INVOICE` (Plan 1) | Same number for the same vendor and type | `{ existingId }` | `confirmDuplicate: true` |
| `MULTIPLE_RECEIPTS` (Plan 1) | A bundle would have more than one receipt | none | `confirmMultipleReceipts: true` |
| `FILE_WITH_AMOUNT` | Filing directly (no payment) an invoice or credit memo whose total is not $0.00, without both answers | `{ type, totalCents }` | `confirmFileWithAmount: true` and `noPaymentReason: { code: 'card_refund' } \| { code: 'other', text }` (text 1 to 120 characters), sent together |
| `AMOUNT_MISMATCH` | Receipts do not equal invoices minus credits | `{ receiptCents, invoicesCents, creditsCents }` | `confirmAmountMismatch: true` |
| `FOLDER_NOT_FOUND` | The vendor has no folder in the filing year | `{ vendorId, vendorName, year, handMadeCandidates: [{ id, title, archived }] }` | `confirmCreateFolder: true`, or `useFolderId: <id>` |
| `FOLDER_ARCHIVED` | The target folder is archived, or a new folder's name is an archived folder's | `{ folderId, title, year }` | `confirmUnarchive: true` (with `useFolderId` when the folder was chosen) |

- **Order of questions.** A request that could need several answers checks them in this fixed order, so the screen can collect them one by one: vendor (`VENDOR_NOT_FOUND`), duplicate, filing away a dollar amount (`FILE_WITH_AMOUNT`), multiple receipts, amounts, folder (`FOLDER_NOT_FOUND` or `FOLDER_ARCHIVED`). Flags accumulate: the screen repeats the request with every flag answered so far.
- **Flags never skip a check.** A flag only answers its own question. `INVOICE_NOT_OPEN`, `RECEIPT_IN_USE`, `MIXED_VENDORS`, `YEAR_CLOSED`, `NOT_FOUND`, `VALIDATION` and `FORBIDDEN` are never answered by a flag. `useFolderId` is re-checked every time (same organization, same year, no other vendor's folder); `confirmCreateFolder` uses a folder that appeared meanwhile instead of making a second; `confirmUnarchive` on a folder that is not archived changes nothing.
- **The screen asks before it confirms.** A screen's first request never carries a confirm flag, and it adds one only after the person chose yes. Web tests assert the body of the first request.
- **Lock order** (resolves the Plan 1 carry-over on locking). Within one transaction, always: content lock (uploads) → vendor-key advisory lock → bundle row → document rows in id order → invoice-key advisory lock → vendor-folder advisory lock → folder-name advisory lock (per organization, year and lower-cased title; taken when a folder is made or renamed, so a name is used once a year) → folder rows. An edit of a document that is in a bundle reads the document without a lock to learn its bundle, locks the bundle row, then locks the document and checks it is still in that bundle.
- **Years.** Every change inside a year calls `requireYearOpen` for the year it leaves and the year it enters. The only exceptions are the Permanent tag (`setPermanent`, Task 9) and archiving or restoring a folder (`updateFolder` with only `archived`, Task 10); each says so in a comment and a test. Creating, renaming and deleting folders, and bringing a folder back as part of filing into it, still need an open year.
- **User-facing wording** comes from the spec. Messages that both the server and the web test fakes produce (`amountMismatchMessage`, `multipleReceiptsMessage`, `vendorNotFoundMessage`, `folderNotFoundMessage`, `FOLDER_ARCHIVED_MESSAGE`) live in `packages/shared/src/messages.ts`, so the fakes cannot drift from the server.
- **New audit actions:** `vendor.create`, `bundle.move`, `document.file_directly`, `document.permanent_on`, `document.permanent_off`, `auth.sign_in_paused`, `user.reset_sign_in`. `folder.restore` and `folder.adopt` are now also written when a question is answered. Each gets a plain-English name in `apps/web/src/auditActions.ts` in the task that adds it.
- Commit after every task with a `feat:`, `fix:`, `test:`, `chore:` or `docs:` prefix and the attribution lines from the session.

## Review Focus

1. **No silent creation anywhere.** For every request that can file, restore or move (upload, bundle create, add receipt, replace receipt, restore, edit, new folder), a request without the matching flag inserts no vendor row and no folder row, and leaves no year behind when refused. Table-driven test in Task 3; Task 7 adds the edit cases.
2. **Flags cannot be bypassed or abused.** A request with every flag set still gets `INVOICE_NOT_OPEN`, `MIXED_VENDORS`, `YEAR_CLOSED` and `RECEIPT_IN_USE`; `useFolderId` naming another vendor's folder, another year's folder or another organization's folder is refused. The screens send no flag on the first request. Tests in Tasks 3, 4 and 7.
3. **Credit memo sign handling.** `250`, `-250`, `$250.00` and `-$250.00` typed for a credit memo all store `-25000`; `0` is refused; a positive credit memo and a negative invoice are refused by the API and by the database CHECK; `formatCents(-25000)` is `-$250.00`. Tests in Tasks 1 and 6.
4. **Amount check arithmetic with mixed signs.** Invoices `450050`, credit `-50000`, receipt `421050` gives `AMOUNT_MISMATCH` with `{ receiptCents: 421050, invoicesCents: 450050, creditsCents: 50000 }` and the exact sentence of spec 5.3; receipt `400050` files without a question; two receipts are added before comparing; a member without a total (a row from before this plan) is refused, never counted as $0.00; adding or replacing a receipt compares the whole resulting bundle. Tests in Task 2.
5. **Bundle order everywhere.** Receipts, then credit memos, then invoices: in `BundleDto`, in the folder screen, in the combined PDF's page order. Unfiling sends credit memos back to Open Bills, never to Receipts waiting. Tests in Task 2.
6. **Concurrency of the questions.** Two confirmed folder creations for one vendor and year make one folder; two confirmed new vendors with one spelling make one vendor; a folder made between the question and the answer is reused; a hand-made folder linked to another vendor between the question and the answer is refused; an edit of a receipt date and an "add receipt" on the same bundle cannot deadlock. Logic tested on PGlite in Tasks 3 and 7, locks proven on real PostgreSQL in Task 12.
7. **Permanent removal is enforced by the server, and the closed-year exceptions stay narrow.** Without `confirmRemovePermanent: true` nothing changes. A closed year allows exactly two changes: the Permanent tag (`setPermanent`) and archiving or restoring a folder (`updateFolder` with only `archived`). An edit, a move to the Trash, a restore from the Trash, filing, creating a folder, renaming one (also when sent together with `archived`) and deleting one in a closed year are still `YEAR_CLOSED`. Tests in Tasks 9 and 10.
8. **An audit entry for every new change**, in the same transaction: new vendor, folder brought back, hand-made folder linked by choice, each edited field before and after (with the move, if any), Permanent on and off, a sign-in wait starting, an Admin reset. Never a password. Tests in Tasks 3, 7, 9, 11.
9. **Organization scoping on every new query**: Receipts waiting, counts, vendor suggestions (never another organization's vendor), folder candidates, the vendor list, sign-in counters. Tests in Tasks 3, 5 and 11.
10. **Year boundary in edits.** Changing a directly filed invoice from `2026-12-31` to `2027-01-01` moves it into 2027, and a receipt dated `2027-01-01` moving to `2026-12-31` moves its bundle into 2026, under `TZ=Pacific/Honolulu` and `TZ=Asia/Tokyo`. Test in Task 7.
11. **Vendor name variants still need no question** (Plan 1 Review Focus 5): `Palmwood`, `PALMWOOD `, `palmwood` and `Palmwood, Inc.` find the existing vendor without `VENDOR_NOT_FOUND`. Test in Task 3.
12. **Sign-in slowdown gives nothing away.** An unknown username and a known one get the same status, message and wait; counters go up atomically; a wait is never permanent. Tests in Task 11.
13. **Filing away a dollar amount needs both answers.** On the upload route, the one-click File directly route and an edit that gives a directly filed $0.00 document a total, a request without `confirmFileWithAmount: true` and a valid `noPaymentReason` changes nothing and gets `FILE_WITH_AMOUNT`; a $0.00 invoice files without it; the reason is stored, shown beside the tag and in the audit entry. Tests in Tasks 3, 4, 6 and 7.

## Migrations and data

| Migration | What it does |
|---|---|
| `0006_credit_memos_and_labels.sql` (Task 1) | Replaces `documents_type_valid` with `type in ('invoice', 'receipt', 'credit_memo', 'misc')`; adds `label text`; adds `documents_total_sign` CHECK: `(type = 'credit_memo' and total_cents is not null and total_cents < 0) or (type <> 'credit_memo' and (total_cents is null or total_cents >= 0))`; adds `documents_label_misc_only` CHECK: `label is null or type = 'misc'`; adds `no_payment_reason_code text` (CHECK `in ('card_refund', 'other')`) and `no_payment_reason text`, with CHECK `documents_no_payment_reason_shape`: no code and no text, or `card_refund` and no text, or `other` with a text of 1 to 120 characters. |
| `0007_sign_in_throttles.sql` (Task 11) | New table `sign_in_throttles` (below). |

- Write `schema.ts` first, run `drizzle-kit generate`, then hand-edit the SQL where drizzle does not produce the CHECK replacement (drop and add the constraint). Run `drizzle-kit generate` again and confirm it reports no changes, so the snapshot matches.
- Nothing is in production. Every existing row already satisfies the new CHECKs (Zod never allowed a negative total). Both migrations are additive: no column is dropped or renamed. The PGlite test snapshot applies them on every run; Task 12 applies them to a real PostgreSQL 16 database that already holds Plan 1 data.
- Rows made before this plan: an other document with no label shows its file name; an invoice or receipt with no total is refused by the bundle rules ("Invoice 123 from Palmwood has no total. Add it with Edit details, then try again.") rather than counted as $0.00; a directly filed document with a total and no reason simply shows "No payment".
- `sign_in_throttles`: `id`, `organization_id`, `created_at`, `kind` (`username` or `address`, CHECK), `key` (lower-cased username, or the address), `failures int`, `last_failed_at timestamptz`, `blocked_until timestamptz` nullable; unique (`organization_id`, `kind`, `key`). These are counters, like `sessions.last_seen_at`; the audit entries are written when a wait starts (Task 11).

## File Structure

New and changed files only. Plan 1's File Structure still describes the rest.

```
packages/shared/src/
  money.ts                        formatCents (signed), sumCents, creditMemoCents      (Task 1)
  messages.ts                     wording shared by the server and the web fakes        (Tasks 2, 3)
  schemas.ts                      new shapes, flags, DocumentDto.label, BundleDto.creditMemos
  sort.ts                         compareOpenBillRows (credit memos first within a vendor)
  errors.ts                       VENDOR_NOT_FOUND, FOLDER_NOT_FOUND, FOLDER_ARCHIVED, AMOUNT_MISMATCH, TOO_MANY_ATTEMPTS
apps/server/src/
  db/migrations/0006_*, 0007_*
  modules/folders/similar.ts      suggestVendors (pure)                                 (Task 3)
  modules/folders/vendor-folder.ts resolveVendorFolder, FolderChoice                     (Task 3)
  modules/bundles/amounts.ts      bundleAmounts (pure)                                  (Task 2)
  modules/documents/edit.ts       updateDocument (moved here and rewritten)             (Task 7)
  modules/documents/changes.ts    field-by-field differences and their plain-English summary (Task 7)
  modules/documents/permanent.ts  setPermanent                                          (Task 9)
  modules/open-bills/waiting.ts   listReceiptsWaiting, countOpenBills                   (Task 5)
  modules/auth/throttle.ts        sign-in slowdown                                      (Task 11)
  cli/reset-sign-in.ts            emergency command                                     (Task 11)
apps/web/src/
  components/ConfirmFlow.tsx      useConfirmFlow and the question dialogs               (Task 4)
  components/FolderPicker.tsx     "Use an existing folder"                              (Task 4)
  components/ReceiptsWaiting.tsx, AttachWaitingReceiptDialog.tsx                         (Task 5)
  components/AddDocumentDialog.tsx, DocumentFields.tsx, FileDrop.tsx                     (Task 6; replace AddInvoiceDialog, InvoiceForm, UploadDialog)
  components/EditDetailsDialog.tsx                                                       (Task 8)
  demo/                           the clickable demo (Task 13; never served by the real server)
e2e/owner-changes.spec.ts                                                                (Task 12)
docs/checklists/plan-1b-owner-checklist.md                                               (Task 12)
```

---

### Task 1: Credit memos, "What is it?" labels and the new document shapes

**Models:** implementer Sonnet, medium. Reviewers Opus, high: it changes the documents module and adds a migration.

**Files:**
- Create: `packages/shared/src/money.ts`, `packages/shared/src/money.test.ts`, `apps/server/src/db/migrations/0006_credit_memos_and_labels.sql` (and its snapshot)
- Modify: `packages/shared/src/schemas.ts`, `schemas.test.ts`, `sort.ts`, `sort.test.ts`, `index.ts`; `apps/server/src/db/schema.ts`, `schema.test.ts`; `apps/server/src/modules/documents/service.ts`, `documents.test.ts`; `apps/server/src/modules/open-bills/service.ts`, `open-bills.test.ts`; `apps/web/src/format.ts`, `format.test.ts`, `components/DocumentRow.tsx`, `components/BillRow.tsx`, `components/UploadDialog.tsx`, `components/InvoiceForm.tsx`, `components/AddInvoiceDialog.tsx`, `pages/Trash.tsx`, `pages/OpenBills.test.tsx`, `pages/Folder.test.tsx`, `pages/Trash.test.tsx`, `test/bills.ts`, `test/cabinet.ts`, `test/admin.ts`

**Interfaces:**
- Produces:
  - `type DocumentType = 'invoice' | 'receipt' | 'credit_memo' | 'misc'`; `DocumentDto` gains `label: string | null`, `noPaymentReason: { code: 'card_refund' } | { code: 'other'; text: string } | null` and the wider `type`.
  - `uploadMeta` invoice: `totalCents` becomes required (`cents`, $0.00 allowed), message "Enter the invoice total."
  - `noPaymentReason` Zod schema (`card_refund`, or `other` with text trimmed 1 to 120 characters, message "Say why it is filed without a payment.") is defined here and used from Task 3.
  - `uploadMeta` gains `{ kind: 'credit_memo', vendorName, creditMemoNumber (required, like an invoice number), creditMemoDate, poNumber?, totalCents: negativeCents (required), destination: 'open_bills' | 'direct', confirmDuplicate? }`, stored with `invoice_number = creditMemoNumber`, `doc_date = creditMemoDate`. `negativeCents = z.number().int().min(-2_147_483_648).max(-1)`.
  - `uploadMeta` misc becomes `{ kind: 'misc', folderId, label }` with `label` trimmed, 1 to 80 characters, message "Say what the document is, for example W-9." The old `title` is removed (strict object: sending it is a 400).
  - `OTHER_DOCUMENT_SUGGESTIONS = ['W-9', 'Contract', 'Statement', 'Misc'] as const`.
  - `formatCents(cents: number): string` in `money.ts`: `-25000` gives `-$250.00`, `0` gives `$0.00`; refuses a non-integer. `apps/web/src/format.ts` re-exports it (its own copy is removed). `creditMemoCents(typed: number): number` returns `-Math.abs(typed)`.
  - `compareOpenBillRows(a, b)` over `{ vendorName, type, docDate, invoiceNumber }`: vendor (as `compareVendorNames`), then credit memos before invoices, then date, then number (natural). `compareOpenBills` stays for invoices only.
  - `createDocument` handles `credit_memo` exactly like `invoice` (Open Bills, or direct into the folder of its date's year with `noPayment`), and `misc` stores `label`.
  - `checkDuplicate(tx, ctx, vendorId, type, key, exceptId?)`: the duplicate check compares within the same type, so invoice `100` and credit memo `100` are not duplicates. The message for a credit memo says "credit memo" instead of "invoice".
  - `describe(d)` names a credit memo `credit memo <number> from <vendor>` and an other document by its label: `the document W-9`.
  - `listOpenBills` returns `type in ('invoice', 'credit_memo')` in `open_bills`, ordered by `compareOpenBillRows`. Counts include credit memos. An amount search matches the absolute value and accepts a leading minus (`250` and `-250` both find `-25000`).
- Screens: `DocumentRow`, `BillRow` and the Trash list name types `Invoice`, `Receipt`, `Credit memo`, `Other document`; an other document's link text is its label (file name when there is none); a credit memo shows "Credit memo number", "Credit memo date" and the amount as `-$250.00`; the No payment tag reads "No payment: refunded to our credit card" or "No payment: <reason>" when there is a reason. The Add invoice form's total is no longer marked optional. `BillRow` shows a credit memo without a tick box (Task 2 adds it). `UploadDialog` adds a required **What is it?** box with the suggestions as a datalist.

- [ ] **Step 1: Write the failing tests**

```ts
// money.test.ts
it('formats negative cents with a leading minus', () => {
  expect(formatCents(-25000)).toBe('-$250.00');
  expect(formatCents(123456)).toBe('$1,234.56');
  expect(formatCents(-5)).toBe('-$0.05');
});
// sort.test.ts
it('puts a vendor's credit memos before its invoices, each by date then number', () => {
  const rows = [r('Palmwood', 'invoice', '2027-01-03', '7'), r('Palmwood', 'credit_memo', '2027-01-05', 'CM-2'), r('Ironbark', 'invoice', '2027-01-01', '1'), r('Palmwood', 'credit_memo', '2027-01-02', 'CM-10')];
  expect(rows.sort(compareOpenBillRows).map((x) => x.invoiceNumber)).toEqual(['1', 'CM-10', 'CM-2', '7']);
});
// documents.test.ts
it('stores a credit memo in Open Bills with a negative total', ...);
it('refuses a credit memo of zero or above zero', ...);                     // 400 VALIDATION
it('files a credit memo directly into the folder of its date's year, marked no payment', ...);
it('does not treat invoice 100 and credit memo 100 as duplicates', ...);
it('warns on a duplicate credit memo number for the same vendor', ...);    // DUPLICATE_INVOICE
it('requires and keeps the "What is it?" label of an other document', ...); // 400 without it; label returned
it('refuses the old title field', ...);                                    // 400
it('refuses an invoice without a total and accepts $0.00', ...);
it('refuses a credit memo without a number', ...);
it('returns the no-payment reason in the document', ...);
// schema.test.ts
it('refuses a positive credit memo and a negative invoice in the database itself', ...);
it('refuses a label on an invoice in the database itself', ...);
it('refuses an "other" reason without text, and text with "card_refund", in the database itself', ...);
// open-bills.test.ts
it('lists credit memos on top of their vendor's invoices and counts them', ...);
it('finds a credit memo by amount with or without the minus sign', ...);
```

Web: a credit memo row shows `Credit memo` and `-$250.00` and no tick box; an other document is listed by its label; the folder upload refuses to send without "What is it?" and sends `label`.

- [ ] **Step 2: Run** `pnpm -r test`. Expected: FAIL.
- [ ] **Step 3: Implement.** Migration as in "Migrations and data". Update the web fakes (`test/bills.ts`, `test/cabinet.ts`, `test/admin.ts`) to the new shapes.
- [ ] **Step 4: Run** `pnpm -r test && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: credit memos and "What is it?" labels`.

### Task 2: Bundles with credit memos, the new order, and the receipt amount check

**Models:** implementer Opus, high, and reviewers Opus, high: delicate changes to the bundle rules.

**Files:**
- Create: `apps/server/src/modules/bundles/amounts.ts`, `amounts.test.ts`, `packages/shared/src/messages.ts`, `messages.test.ts`
- Modify: `packages/shared/src/errors.ts`, `schemas.ts`, `index.ts`; `apps/server/src/modules/bundles/service.ts`, `dto.ts`, `pdf.ts`, `bundles.test.ts`, `pdf.test.ts`; `apps/server/src/modules/documents/documents.test.ts`; `apps/web/src/components/AttachReceiptDialog.tsx`, `AddReceiptDialog.tsx`, `ReplaceReceiptDialog.tsx`, `ReceiptFiles.tsx`, `BundleRow.tsx`, `BillRow.tsx`, `pages/OpenBills.tsx`, `pages/OpenBills.test.tsx`, `pages/BundleReceipts.test.tsx`, `pages/Folder.test.tsx`, `test/bills.ts`, `test/cabinet.ts`

**Interfaces:**
- Consumes: `compareOpenBills`, `compareOpenBillRows`, `formatCents`.
- Produces:
  - `createBundleInput = { invoiceIds, creditMemoIds: default [], receiptIds, confirmMultipleReceipts?, confirmAmountMismatch? }`
  - `addReceiptInput = { receiptId, invoiceIds, creditMemoIds: default [], confirmMultipleReceipts?, confirmAmountMismatch? }`
  - `replaceReceiptInput = { newReceiptId, confirmAmountMismatch? }`
  - `uploadMeta` receipt: `totalCents` becomes required (`cents`, not negative). Message "Enter the amount paid."
  - `BundleDto` gains `creditMemos: DocumentDto[]` (by date, then number, natural). `receipts` by date; `invoices` by `compareOpenBills`. `loadBundlePdfSources` returns receipts, then credit memos, then invoices.
  - `bundleAmounts(receipts, invoices, credits): { receiptCents, invoicesCents, creditsCents, matches: boolean }` (pure). `creditsCents` is the sum of absolute values. A member without a total (a row from before this plan) is refused before this runs: `VALIDATION` "Invoice 123 from Palmwood has no total. Add it with Edit details, then try again." (the same for a receipt or credit memo).
  - `amountMismatchMessage(d, where: 'ticked' | 'bundle')` in `messages.ts`, giving exactly:
    - one receipt, with credits: `The receipt says $4,210.50, but the bills you ticked come to $4,000.50 (invoices $4,500.50 minus credits $500.00). Attach anyway?`
    - no credits: `The receipt says $4,210.50, but the bills you ticked come to $4,500.50. Attach anyway?`
    - several receipts: `The receipts add up to $X, but ...`
    - `where: 'bundle'` (add or replace a receipt): `... but the bills in this bundle come to ...`
  - `multipleReceiptsMessage(n, when: 'bundling' | 'adding')` moves the Plan 1 wording into `messages.ts` unchanged.
  - Error code `AMOUNT_MISMATCH` (409).
- Rules, added to Plan 1 Task 10's (same transaction and locks):
  - every `creditMemoIds` entry is a `credit_memo` in `open_bills` (else `INVOICE_NOT_OPEN`, details `invoiceIds`), and every `invoiceIds` entry is an `invoice`
  - a new bundle needs at least one invoice and one receipt (`VALIDATION`: "A bundle needs at least one invoice and one receipt."); credit memos alone never make a bundle
  - credit memos share the bundle's vendor (`MIXED_VENDORS`)
  - check order: members and vendor, `requireYearOpen`, `MULTIPLE_RECEIPTS`, `AMOUNT_MISMATCH`, then the folder
  - the amount check compares the whole bundle as it would be after the change (existing members included) for `createBundle`, `addReceipt` and `replaceReceipt`
  - `unfileBundle` returns invoices and credit memos to `open_bills` and receipts to `unattached`
  - the audit entries list `creditMemoIds` and the three sums

- **Notes from the Task 1 reviews (Task 2):** accessibility: the tick box of a credit memo is labelled "Select credit memo CM-7 from Palmwood"; the hint "Tick at least one invoice. Credit memos are attached together with invoices." is linked to the disabled Attach receipt button with `aria-describedby`; a credit memo's amount has hidden text so "-$125.00" is read as "credit of $125.00". Also add `duplicateMessage(type)` to `messages.ts` (shared with the web fake), and the shared single sources: move `parseAmountCents` to `packages/shared` and use it from the web fake, add a shared `totalSignAllowed(type, cents)`, use `$type<DocumentType>()` on the schema columns, name the 2^31 limits once, and give the invoice-number lock key a namespace prefix.

- [ ] **Step 1: Write the failing tests**

```ts
it('bundles credit memos and lists receipts, then credit memos, then invoices', ...);
it('refuses a bundle with credit memos but no invoice', ...);                // VALIDATION
it('asks when the receipt does not match invoices minus credits, and files on confirm', async () => {
  const res = await post({ invoiceIds: [inv450050], creditMemoIds: [cm50000], receiptIds: [rc421050] });
  expect(res.statusCode).toBe(409);
  expect(res.json().error).toMatchObject({
    code: 'AMOUNT_MISMATCH',
    message: 'The receipt says $4,210.50, but the bills you ticked come to $4,000.50 (invoices $4,500.50 minus credits $500.00). Attach anyway?',
    details: { receiptCents: 421050, invoicesCents: 450050, creditsCents: 50000 },
  });
  expect((await post({ ...body, confirmAmountMismatch: true })).statusCode).toBe(200);
});
it('files without a question when the amounts match to the cent', ...);
it('adds several receipts together before comparing', ...);
it('refuses a member without a total, naming it, and never counts it as $0.00', ...);
it('asks about two receipts before it asks about the amounts', ...);
it('compares the whole bundle when a receipt is added later or replaced', ...);
it('unfiles credit memos back to Open Bills and receipts to waiting', ...);
it('rejects a credit memo from another vendor', ...);                       // MIXED_VENDORS
it('lets only one of two simultaneous requests bundle the same credit memo', ...);
// pdf.test.ts
it('puts the credit memo pages between the receipt and the invoices', ...);
// documents.test.ts
it('refuses a receipt without an amount', ...);                             // 400 VALIDATION
```

Web: a credit memo can be ticked with its vendor's invoices; Attach receipt stays disabled until at least one invoice is ticked (hint "Tick at least one invoice. Credit memos are attached together with invoices."); the request carries `creditMemoIds`; `AMOUNT_MISMATCH` shows the server's sentence with **Attach anyway** and **Go back**, and only **Attach anyway** repeats the request with `confirmAmountMismatch: true`; the receipt "Amount paid" box is required; an opened bundle lists receipts, credit memos, invoices, and its line says "2 invoices, 1 credit memo".

- [ ] **Step 2: Run** `pnpm -r test`. Expected: FAIL.
- [ ] **Step 3: Implement.** The folder for a new or moved bundle still comes from `ensureVendorFolder` in this task; Task 3 replaces it.
- [ ] **Step 4: Run** `pnpm -r test && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: credit memos in bundles and the receipt amount check`.

### Task 3: Ask, never create: vendor, folder and archived-folder questions (server)

**Models:** implementer Opus, high, and reviewers Opus, high: it touches documents, bundles, the Trash and folders, with locking.

**Files:**
- Create: `apps/server/src/modules/folders/similar.ts`, `similar.test.ts`, `vendor-folder.ts`, `vendor-folder.test.ts`
- Create also: `apps/server/src/modules/documents/file-directly.ts`, `file-directly.test.ts`
- Modify: `packages/shared/src/errors.ts`, `schemas.ts`, `messages.ts`; `apps/server/src/modules/folders/vendors.ts`, `service.ts`, `routes.ts`, `folders.test.ts`; `apps/server/src/modules/documents/service.ts`, `routes.ts`, `documents.test.ts`; `apps/server/src/modules/bundles/service.ts`, `routes.ts`, `bundles.test.ts`; `apps/server/src/modules/trash/service.ts`, `routes.ts`, `trash.test.ts`; `apps/web/src/auditActions.ts`

**Interfaces:**
- Produces:
  - `findVendor(tx, ctx, name): Promise<Vendor | undefined>` (by name key or alias, never creates).
  - `resolveVendor(tx, ctx, name, opts: { confirmNewVendor?: boolean }): Promise<Vendor>`. Unknown and no flag: `VENDOR_NOT_FOUND`, message `vendorNotFoundMessage(typed)` = `I don't know a vendor called "Palmwodo".`, details `{ typed, suggestions }`. With the flag: creates it under the existing `lockVendorKey` and unique index, and writes `vendor.create`.
  - `suggestVendors(typedKey, candidates: { id, name, keys: string[] }[], max = 3): { id, name }[]` (pure): Damerau-Levenshtein distance between normalized keys (a vendor's name key and its aliases, best one counts); a candidate qualifies at distance ≤ 2 (≤ 3 when the typed key is longer than 8 characters) or when one key starts with the other and both are at least 3 characters; sorted by distance, then name A to Z; one entry per vendor.
  - `type FolderChoice = { confirmCreateFolder?: boolean; useFolderId?: string; confirmUnarchive?: boolean }` and a Zod fragment `folderChoice` in `schemas.ts`.
  - `resolveVendorFolder(tx, ctx, vendorId, year, choice): Promise<Folder>`, replacing `ensureVendorFolder` (removed):
    1. `ensureYear(year)`, then `requireYearOpen(year)`.
    2. With `useFolderId`: lock that folder; it must be this organization's, in `year`, and have no vendor or this vendor (else `VALIDATION`); if this vendor already has a different folder that year, `VALIDATION` ("Palmwood already has a folder in 2027. Use that folder instead."). Archived and no `confirmUnarchive`: `FOLDER_ARCHIVED`. Then bring it back if needed (`folder.restore`) and link it if it had no vendor (`folder.adopt`).
    3. Otherwise the vendor's own folder that year: archived and no `confirmUnarchive` gives `FOLDER_ARCHIVED`; with it, bring it back (`folder.restore`).
    4. None: no `confirmCreateFolder` gives `FOLDER_NOT_FOUND` (`folderNotFoundMessage` = `Palmwood has no folder in 2027 yet.`) with `handMadeCandidates`: that year's folders without a vendor whose normalized title is the vendor's name key or an alias, archived ones included and marked.
    5. With `confirmCreateFolder`: the vendor-folder advisory lock, look again (use a folder made meanwhile), then insert with the vendor's name and write `folder.create`. If a folder of that title already exists in the year: archived gives `FOLDER_ARCHIVED` for it; otherwise `VALIDATION` ("A folder called "Marlowe" already exists in 2027. Choose Use an existing folder.").
  - **Filing away a dollar amount.** `createDocument` with `destination: 'direct'` and a total that is not 0 needs `confirmFileWithAmount: true` and a valid `noPaymentReason`, else `FILE_WITH_AMOUNT` with message `fileWithAmountMessage(type)` = `Are you sure you want to file away an invoice with a dollar amount?` (`… a credit memo with a dollar amount?`) and details `{ type, totalCents }`; the reason is stored. A $0.00 invoice needs neither.
  - `POST /api/documents/:id/file-directly { confirmFileWithAmount?, noPaymentReason?, ...folderChoice } -> { document }` (admin, filer): `fileDirectly(tx, ctx, id, input)` in `documents/file-directly.ts`. The document must be an invoice or credit memo in `open_bills` (else `INVOICE_NOT_OPEN`); the same amount rule; then `resolveVendorFolder(vendor, year of its date, choice)` (year read from the text), `location: 'folder'`, `noPayment: true`; audit `document.file_directly` ("Ana filed invoice 100 from Palmwood directly, no payment: refunded to our credit card") with before and after including the reason. Lock order: document, then folder.
  - Requests that accept the flags (all optional): upload meta `invoice` and `credit_memo` (`confirmNewVendor` and, with `destination: 'direct'`, `confirmFileWithAmount`, `noPaymentReason` and the `folderChoice`); `receipt` (`confirmNewVendor`); `misc` (`confirmUnarchive`); `createBundleInput`, `addReceiptInput`, `replaceReceiptInput` (`folderChoice`); `POST /api/trash/:id/restore` body `folderChoice` (body optional); `POST /api/folders { year, title, confirmUnarchive? }`.
  - `createDocument` misc: the chosen folder archived and no `confirmUnarchive` gives `FOLDER_ARCHIVED`.
  - `restoreFromTrash`: the original folder still there but archived asks `FOLDER_ARCHIVED`; deleted, it uses `resolveVendorFolder(vendor, year, choice)`.
  - `createFolder`: the title of an archived folder that year gives `FOLDER_ARCHIVED`; with `confirmUnarchive` that folder is brought back and returned instead of a new one. `assertNotAVendorWithFolder` says `FOLDER_ARCHIVED` when the vendor's folder is archived.
  - `updateFolder` rename: onto an archived folder's title, `VALIDATION`: `An archived folder in 2027 is already called "Marlowe". Bring it back from Show archived folders, or choose another name.`; onto a spelling of a vendor that already has a folder that year, the same refusal as `createFolder` (resolves the Plan 1 "rename bypass" carry-over).
  - `GET /api/vendors -> { vendors: [{ id, name }] }` (admin, filer), A to Z, for the vendor box's suggestions.
- After this task the screens show these refusals only as messages until Task 4 adds the questions. No release happens in between.

- [ ] **Step 1: Write the failing tests**

```ts
it('asks before creating a vendor, suggesting close spellings', async () => {
  await addVendor('Palmwood'); await addVendor('Ironbark');
  const res = await upload(inv({ vendorName: 'Palmwodo' }));
  expect(res.statusCode).toBe(409);
  expect(res.json().error).toMatchObject({
    code: 'VENDOR_NOT_FOUND',
    message: 'I don\'t know a vendor called "Palmwodo".',
    details: { typed: 'Palmwodo', suggestions: [{ name: 'Palmwood' }] },
  });
  expect(await countRows(vendors)).toBe(2);
});
it('creates the vendor on confirmNewVendor and records vendor.create', ...);
it('never asks for a known spelling: "PALMWOOD ", "Palmwood, Inc." or an alias', ...);  // Review Focus 11
it('never suggests a vendor of another organization', ...);
it('asks before making a vendor folder, offering matching hand-made folders', async () => {
  /* hand-made "Marlowe" in 2027; file a Marlowe invoice dated 2027-02-01 directly */
  expect(error).toMatchObject({ code: 'FOLDER_NOT_FOUND', message: 'Marlowe has no folder in 2027 yet.',
    details: { year: 2027, vendorName: 'Marlowe', handMadeCandidates: [{ title: 'Marlowe', archived: false }] } });
  /* the hand-made folder is still unlinked, and no folder was added */ });
it('creates the folder on confirmCreateFolder', ...);
it('uses and links a chosen hand-made folder on useFolderId (folder.adopt)', ...);
it('refuses useFolderId for another vendor's folder, another year or another organization', ...);
it('asks before filing away an invoice or credit memo with a dollar amount, and stores the reason', ...); // FILE_WITH_AMOUNT
it('refuses the flag without a reason, and an "other" reason without text', ...);
it('files a $0.00 invoice directly without asking', ...);
it('files a bill from Open Bills directly in one click, asking the same questions, then the folder question', ...);
it('refuses one-click File directly for a receipt or a bundled invoice', ...);
it('asks before filing into an archived vendor folder and brings it back on confirm (folder.restore)', ...);
it('still makes the year's drawer by itself', ...);
it('leaves no year, vendor or folder behind when it asks', ...);
it('makes one folder when two confirmed requests race', ...);
it('uses a folder made between the question and the answer', ...);
it('asks before a new or moved bundle lands in a missing or archived folder', ...);
it('asks before restoring into an archived folder, and into a missing one', ...);
it('asks before adding an other document to an archived folder', ...);
it('offers to bring back an archived folder when a new folder takes its name', ...);
it('refuses to rename a folder onto an archived folder's name, saying so', ...);
it('refuses to rename a hand-made folder to a vendor that already has a folder', ...);
it('no request without its flag inserts a vendor or a folder', async () => {
  for (const attempt of everyFilingRequest) { /* row counts before and after are equal */ } });  // Review Focus 1
it('keeps every other refusal when all flags are set', ...);                                     // Review Focus 2
```

- [ ] **Step 2: Run** `pnpm --filter @manila/server test`. Expected: FAIL.
- [ ] **Step 3: Implement.** Remove `ensureVendorFolder` and its silent adoption; keep the vendor-folder advisory lock and the unique index. Keep the lock order of the Global Constraints. Add `vendor.create` to `auditActions.ts` ("Added a vendor").
- [ ] **Step 4: Run** `pnpm -r test && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: ask before creating a vendor or folder, and before using an archived folder`.

### Task 4: The questions on screen

**Models:** implementer Sonnet, medium; reviewers Sonnet, medium: screen work on top of server rules that are already tested.

**Files:**
- Create: `apps/web/src/components/ConfirmFlow.tsx`, `ConfirmFlow.test.tsx`, `apps/web/src/components/FolderPicker.tsx`
- Modify: `apps/web/src/components/BillRow.tsx` (File directly), `AddInvoiceDialog.tsx`, `AttachReceiptDialog.tsx`, `AddReceiptDialog.tsx`, `ReplaceReceiptDialog.tsx`, `UploadDialog.tsx`, `pages/Trash.tsx`, `pages/Drawer.tsx`, their tests, `test/bills.ts`, `test/cabinet.ts`, `test/admin.ts`

**Interfaces:**
- Consumes: the codes and details of Task 3, `GET /api/years/:year/folders`.
- Produces:
  - `type ConfirmFlags = { confirmNewVendor?: true; vendorName?: string; confirmDuplicate?: true; confirmMultipleReceipts?: true; confirmAmountMismatch?: true; confirmCreateFolder?: true; useFolderId?: string; confirmUnarchive?: true }`
  - `useConfirmFlow<T>(send: (flags: ConfirmFlags) => Promise<T>, onDone: (result: T) => void): { start(): void; busy: boolean; error: Error | null; dialog: ReactNode }`. `start` sends with no flags. On a confirmable refusal it shows that question; a yes adds the flag to the ones already given and sends again; **Go back** or **Cancel** ends the flow and sends nothing more. Any other refusal is shown as the server's message.
  - The questions (titles and buttons are exact):
    - `VENDOR_NOT_FOUND`: title "Which vendor?"; the server's sentence, then "Did you mean Palmwood? Or create it as a new vendor?" (several: "Did you mean Palmwood or Palmwoode?"; none: "Create it as a new vendor?"); one button per suggestion ("Use Palmwood", which repeats the request with `vendorName: 'Palmwood'`), **Create new vendor**, **Go back**.
    - `FOLDER_NOT_FOUND`: title "No folder yet"; the server's sentence; **Create the folder**, **Use an existing folder** (opens `FolderPicker`), **Cancel and go back**.
    - `FolderPicker`: that year's folders without a vendor; the `handMadeCandidates` first under "Matches the vendor's name", then the rest in natural A to Z order; archived ones marked "(archived)". Choosing one sends `useFolderId`.
    - `FOLDER_ARCHIVED`: title "Archived folder"; "<title> (<year>)" then "That folder is archived. Bring it back?"; **Bring it back**, **Go back**.
    - `AMOUNT_MISMATCH`: title "Amounts do not match"; the server's sentence; **Attach anyway**, **Go back**.
    - `FILE_WITH_AMOUNT`, two steps: title "File directly?", the server's sentence, **Yes, file it** / **Go back**; then title "Why?" with the choices **A refund was issued to our credit card** and **Other** (Other opens a required box "Reason", up to 120 characters), **File it** / **Go back**. Only **File it** sends, with `confirmFileWithAmount: true` and `noPaymentReason` together.
  - **File directly** on every bill and credit memo in Open Bills (admins and filers): asks "File invoice 100 from Palmwood directly, with no payment?" (**File directly** / **Cancel**) for a $0.00 invoice, otherwise goes straight to the two `FILE_WITH_AMOUNT` steps; then the folder questions if needed; on success "Filed in the Palmwood folder for 2027, marked No payment."
    - `DUPLICATE_INVOICE` and `MULTIPLE_RECEIPTS`: Plan 1's wording and buttons, now through the same flow.
  - `ConfirmFlags` also carries `confirmFileWithAmount?: true; noPaymentReason?: { code: 'card_refund' } | { code: 'other'; text: string }`.
  - Every request that can file uses the flow: Add invoice, Attach receipt, Add another receipt (its always-asked second-receipt step stays first), Replace receipt, folder Upload, Trash Restore, + New folder in the Drawer.
  - The web fakes answer the new codes with the shared message builders.

- [ ] **Step 1: Write the failing tests**

```tsx
it('sends the first request with no confirm flag', ...);                    // Review Focus 2
it('asks which vendor and uses a suggestion', async () => {
  /* type "Palmwodo", Save; dialog "Which vendor?" shows the sentence; choose "Use Palmwood";
     second request has vendorName "Palmwood" and no confirmNewVendor */ });
it('creates a new vendor only after Create new vendor', ...);
it('asks to create a folder, then files with confirmCreateFolder', ...);
it('lists matching hand-made folders first in Use an existing folder', ...);
it('asks to bring back an archived folder', ...);
it('asks the amount question with the server's sentence and attaches only on Attach anyway', ...);
it('keeps earlier answers: amounts then folder sends both flags', ...);
it('Go back sends nothing more and leaves the dialog as it was', ...);
it('restores from the Trash through the same questions', ...);
it('offers to bring back an archived folder from + New folder', ...);
it('asks "Are you sure" then "Why?" before filing away a dollar amount, and sends both answers together', ...);
it('requires the reason text when Other is chosen', ...);
it('files a bill directly from Open Bills in one click', ...);
it('files a $0.00 bill directly after one plain question', ...);
```

- [ ] **Step 2: Run** `pnpm --filter @manila/web test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm -r test && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: the vendor, folder, amount and no-payment questions on screen`.

### Task 5: Receipts waiting

**Models:** implementer Sonnet, medium; reviewers Sonnet, medium: a read-only list and a dialog that reuses the bundle rules.

**Files:**
- Create: `apps/server/src/modules/open-bills/waiting.ts`, `waiting.test.ts`; `apps/web/src/components/ReceiptsWaiting.tsx`, `AttachWaitingReceiptDialog.tsx`, `apps/web/src/pages/ReceiptsWaiting.test.tsx`
- Modify: `apps/server/src/modules/open-bills/routes.ts`; `apps/web/src/openBills.ts`, `pages/Home.tsx`, `pages/Home.test.tsx`, `pages/OpenBills.tsx`, `components/AttachReceiptDialog.tsx`, `test/bills.ts`, `test/server.ts`

**Interfaces:**
- Produces:
  - `GET /api/receipts-waiting -> { receipts: DocumentDto[] }` (admin, filer; viewer 403): this organization's receipts in `unattached`, by vendor A to Z, then payment date, then when added.
  - `GET /api/open-bills/count -> { openBills: number; receiptsWaiting: number | null }`: the same permission as `/api/open-bills`; `receiptsWaiting` is null for a viewer. Home's `useOpenBillsCount` uses it (resolves the Plan 1 "light count" carry-over).
  - Home: the Open Bills folder adds "1 receipt waiting" or "N receipts waiting" when above 0.
  - Open Bills, for admins and filers, when there are some: a banner `There are 2 receipts waiting to be attached.` (`There is 1 receipt …`) and, above the bills, the section **Receipts waiting to be attached**: per receipt vendor, payment date, amount, **Open original**, **Attach to bills** and **Move to Trash** (Edit details is added in Task 8).
  - `AttachWaitingReceiptDialog`: title "Attach to bills"; "Receipt from Palmwood paid on Jan 14, 2027 for $4,000.50. Tick the bills it paid."; that vendor's open credit memos (on top) and invoices with tick boxes; other receipts waiting for that vendor, unticked; a live line "Ticked: invoices $4,500.50 minus credits $500.00 = $4,000.50." Sends `POST /api/bundles` through `useConfirmFlow`, so the receipts and amount questions apply.
  - `AttachReceiptDialog` adds a note when the vendor has receipts waiting: "Palmwood has 1 receipt waiting. To use it, close this window and choose Attach to bills on it."

- [ ] **Step 1: Write the failing tests**

```ts
it('lists only unattached receipts of this organization, by vendor then date', ...);
it('refuses Receipts waiting to viewers', ...);                             // 403
it('counts open bills and receipts waiting; no receipts count for a viewer', ...);
```
```tsx
it('shows "2 receipts waiting" on the Open Bills folder at Home', ...);
it('shows the banner and the section only when receipts are waiting', ...);
it('attaches a waiting receipt to ticked bills and credit memos', ...);
it('asks the amount question when the ticked bills do not add up', ...);
it('hides the section from a viewer', ...);
```

- [ ] **Step 2: Run** `pnpm -r test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm -r test && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: receipts waiting to be attached`.

### Task 6: One Add document flow

**Models:** implementer Sonnet, medium; reviewers Sonnet, medium: screens only, over the upload route that Tasks 1 to 3 already cover.

**Files:**
- Create: `apps/web/src/components/AddDocumentDialog.tsx`, `DocumentFields.tsx`, `FileDrop.tsx`, `AddDocumentDialog.test.tsx`
- Modify: `apps/web/src/pages/OpenBills.tsx`, `pages/Folder.tsx`, `format.ts`, `format.test.ts`, `pages/OpenBills.test.tsx`, `pages/Folder.test.tsx`, `test/bills.ts`, `test/cabinet.ts`, `e2e/core.spec.ts` (its `addInvoice` helper)
- Delete: `apps/web/src/components/AddInvoiceDialog.tsx`, `InvoiceForm.tsx`, `UploadDialog.tsx`

**Interfaces:**
- Consumes: `POST /api/documents`, `GET /api/vendors`, `GET /api/years`, `GET /api/years/:year/folders`, `useConfirmFlow`.
- Produces:
  - `<AddDocumentDialog initial?: { type?: 'invoice' | 'receipt' | 'credit_memo' | 'misc'; folder?: { id; title; year }; file?: File } onClose />`, title **Add document**.
  - `FileDrop`: the whole dialog accepts a dropped file; "Drop a file here, or choose one. PDF, JPG, PNG and HEIC files can be stored." and **Choose a file**; shows the chosen name.
  - A choice "What are you adding?" with **Invoice**, **Receipt**, **Credit memo**, **Other document**, then `DocumentFields` for that type, exactly as the table in spec 5.1. The vendor box suggests every known vendor (`GET /api/vendors`). The invoice total and the credit memo amount are required; a total of 0.00 still pre-selects File directly for an invoice, until the person chooses. Choosing File directly with any other amount brings the two `FILE_WITH_AMOUNT` questions when the person saves.
  - `parseCreditMemoAmount(text): DollarsResult` in `format.ts`: accepts an optional leading minus (`250`, `-250`, `$250.00`, `-$250.00`), returns negative cents; empty: "Enter the credit memo amount."; zero: "A credit memo needs an amount above $0.00."
  - Receipt: on success "The receipt was saved. It is listed under Receipts waiting to be attached."
  - Other document: **What is it?** (required, the suggestions as a datalist) and **Which folder?**: a year choice (newest open year first) and that year's folders in natural A to Z order; a message when the year has none ("There are no folders in 2027 yet. Make one in the drawer first."). Opened from a folder page, the folder is fixed and shown.
  - Open Bills: **Add document** replaces **Add invoice**. Folder page: **Add document** replaces **Upload document** and opens with Other document and that folder; a file dropped on the page opens it with the file.
  - Save button: "Save". Every send goes through `useConfirmFlow`.

- **Test to add in Task 6:** a web test for a duplicate credit memo number (the fake's per-type duplicate check is not exercised by any screen yet).

- [ ] **Step 1: Write the failing tests**

```tsx
it('adds an invoice to Open Bills', ...);
it('adds a credit memo typed as 250 and sends -25000', ...);
it('refuses a credit memo of 0.00 before sending', ...);
it('adds a receipt and says it is waiting to be attached', ...);
it('requires "What is it?" for an other document and sends the label and folder', ...);
it('opens from a folder with Other document and that folder chosen', ...);
it('takes a dropped file', ...);
it('asks the vendor question for an unknown vendor', ...);
it('pre-selects File directly for a 0.00 invoice', ...);
it('refuses to send an invoice without a total', ...);
it('asks why before filing away a credit memo directly', ...);
```

- [ ] **Step 2: Run** `pnpm --filter @manila/web test`. Expected: FAIL.
- [ ] **Step 3: Implement.** Move the useful parts of `InvoiceForm` and `UploadDialog` into the new components, then delete the old files and their tests' references.
- [ ] **Step 4: Run** `pnpm -r test && pnpm typecheck && pnpm e2e`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: one Add document flow with drag and drop`.

### Task 7: Edit details (server)

**Models:** implementer Opus, high, and reviewers Opus, high: documents and bundles move between folders and years, with locking.

**Files:**
- Create: `apps/server/src/modules/documents/edit.ts`, `edit.test.ts`, `changes.ts`, `changes.test.ts`
- Modify: `packages/shared/src/schemas.ts`; `apps/server/src/modules/documents/service.ts` (the old `updateDocument` and its "filed documents cannot change vendor or year" rule are removed), `routes.ts`, `documents.test.ts` (replace the tests of the old rule); `apps/server/src/modules/bundles/service.ts` (export the refile step)

**Interfaces:**
- Consumes: `resolveVendor`, `resolveVendorFolder`, `checkDuplicate`, `lockInvoiceKey`, `requireYearOpen`, `formatCents`.
- Produces:
  - `PATCH /api/documents/:id` body: `{ vendorName?, invoiceNumber?, docDate?, poNumber?, totalCents?, label?, permanent?, confirmNewVendor?, confirmDuplicate?, confirmCreateFolder?, useFolderId?, confirmUnarchive? }` (`totalCents` signed; `permanent` stays until Task 9). Answer: `{ document: DocumentDto; moved: { folderId: string; title: string; year: number } | null; bundleAmountsChanged: boolean }`.
  - `updateDocument(tx, ctx, id, input)` in `edit.ts`, with these rules:
    - Admins and filers; never a document in the Trash; the year it is in and the year it would move to must be open.
    - Fields by type: invoice and credit memo: vendor, number, date, PO, total; receipt: vendor, payment date, amount; other document: label only. A field that does not fit the type is `VALIDATION`. A credit memo total stays below zero; no total can be cleared. For a document filed directly with a total that is not $0.00, `noPaymentReason` can be changed (never removed). Changing a directly filed $0.00 document's total to another amount needs `confirmFileWithAmount` and a reason (`FILE_WITH_AMOUNT`). The reason is part of the field-by-field changes.
    - Open Bills and Receipts waiting: any field; a new vendor name goes through `resolveVendor` (`VENDOR_NOT_FOUND`).
    - Filed directly (`folder`): a new vendor, or a date in another year, moves it to `resolveVendorFolder(vendor, year of the date, choice)`.
    - In a bundle: a vendor change is `VALIDATION`: "This document is part of a bundle, and a bundle has one vendor. Unfile the bundle first, then change the vendor." A receipt date change that changes the year of the earliest receipt moves the bundle to `resolveVendorFolder(vendor, new year, choice)`. Invoice and credit memo dates do not move a bundle. A changed total sets `bundleAmountsChanged: true`; the amount check is not run.
    - The duplicate check runs again when the number or the vendor changes (`DUPLICATE_INVOICE`, `confirmDuplicate`).
    - Locks in the order of the Global Constraints (bundle before document).
  - `diffDocument(before, after): Array<{ field: string; name: string; before: string | null; after: string | null }>` and `changeSummary(user, doc, diffs, moved)`, for example: `Ana changed invoice 100 from Palmwood: total $400.00 to $450.00; invoice date 2027-01-03 to 2027-01-04. Moved to the Palmwood folder for 2027.`
  - Audit `document.update`: `before` and `after` as today, plus `changes` (the list above), `moved` and `bundleId`; the summary above; in a bundle it adds "(in the Palmwood bundle paid on 2027-01-14; amounts not checked again)" when a total changed. A moved bundle is also recorded (`bundle.move`, with its old and new folder and year).

- **Note (Task 7):** `documents/service.ts` is 374 lines; moving `updateDocument` to `edit.ts` must bring it under 300.

- [ ] **Step 1: Write the failing tests**

```ts
it('moves a directly filed invoice when its date moves into another year', async () => {
  /* filed directly with date 2026-12-31 in Palmwood 2026; PATCH docDate 2027-01-01 with confirmCreateFolder;
     document.folderId is Palmwood 2027; moved.year 2027 */ });
it('asks before moving into a year where the vendor has no folder', ...);   // FOLDER_NOT_FOUND
it('asks before moving into an archived folder', ...);                      // FOLDER_ARCHIVED
it('moves a filed document to the new vendor's folder', ...);
it('refuses a vendor change for a document in a bundle', ...);              // VALIDATION, the exact sentence
it('moves the bundle when a receipt's new date changes its earliest year', ...);
it('lets amounts change inside a bundle and reports it without checking', ...);
it('asks about an unknown vendor in a correction', ...);                    // VENDOR_NOT_FOUND
it('re-checks duplicates when the number or the vendor changes', ...);
it('keeps a credit memo below zero and a receipt amount present', ...);
it('changes the label of an other document', ...);
it('changes the no-payment reason, audited, and asks why when a directly filed $0.00 invoice gets a total', ...);
it('refuses edits in a closed year, into a closed year, in the Trash, and by a viewer', ...);
it('records each changed field before and after in plain English', ...);
it('gives the same moves with TZ=Pacific/Honolulu and TZ=Asia/Tokyo', ...);  // Review Focus 10
it('a receipt date edit and an added receipt on one bundle take turns', ...); // logic here; real PostgreSQL in Task 12
```

- [ ] **Step 2: Run** `pnpm --filter @manila/server test`. Expected: FAIL.
- [ ] **Step 3: Implement.** Never build a `Date` from a calendar date; take years with `Number(s.slice(0, 4))`.
- [ ] **Step 4: Run** `pnpm -r test && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: edit a document's details, moving it when the vendor or year changes`.

### Task 8: Edit details (screens)

**Models:** implementer Sonnet, medium; reviewers Sonnet, medium.

**Files:**
- Create: `apps/web/src/components/EditDetailsDialog.tsx`, `EditDetailsDialog.test.tsx`
- Modify: `apps/web/src/components/BillRow.tsx`, `DocumentRow.tsx`, `BundleRow.tsx`, `ReceiptsWaiting.tsx`, `pages/Folder.tsx`, `test/bills.ts`, `test/cabinet.ts`

**Interfaces:**
- Consumes: `PATCH /api/documents/:id`, `useConfirmFlow`, `parseDollars`, `parseCreditMemoAmount`.
- Produces:
  - **Edit details** on every bill and credit memo in Open Bills, every receipt waiting, and every document in a folder including bundle members; for admins and filers; not shown to viewers, in the Trash, or (on the folder page) when the year is closed. The server refuses all of these anyway.
  - `EditDetailsDialog`: title "Edit details"; the fields for the document's type, filled in; sends only the fields that changed; **Save** and **Cancel**.
  - After saving: "Saved." or, when `moved`, "Saved. Moved to the Palmwood folder for 2027."; when `bundleAmountsChanged`, "Saved. This changes the amounts in its bundle. Manila does not check the receipt amount again."
  - For a bundle member the vendor box is read-only, with "To change the vendor, unfile the bundle first."
  - A document filed directly with a dollar amount shows its No payment reason (the two choices and the box), editable.

- [ ] **Step 1: Write the failing tests**

```tsx
it('edits an open bill and sends only what changed', ...);
it('edits a waiting receipt's amount', ...);
it('tells the person where a moved document went', ...);
it('asks the folder question before moving', ...);
it('shows the bundle notice when an amount in a bundle changed', ...);
it('locks the vendor of a bundle member', ...);
it('edits the no-payment reason', ...);
it('hides Edit details from a viewer and in a closed year', ...);
```

- [ ] **Step 2: Run** `pnpm --filter @manila/web test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm -r test && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: Edit details on bills, waiting receipts and filed documents`.

### Task 9: The Permanent tag: any time, and removal asked twice

**Models:** implementer Sonnet, medium. Reviewers Opus, high: it is the one exception to the closed-year rule.

**Files:**
- Create: `apps/server/src/modules/documents/permanent.ts`, `permanent.test.ts`
- Modify: `packages/shared/src/schemas.ts` (`permanent` leaves `patchDocumentInput`), `apps/server/src/modules/documents/routes.ts`, `edit.ts`, `documents.test.ts`; `apps/web/src/components/DocumentRow.tsx`, `pages/Folder.test.tsx`, `auditActions.ts`, `test/cabinet.ts`

**Interfaces:**
- Produces:
  - `POST /api/documents/:id/permanent { permanent: boolean, confirmRemovePermanent?: boolean } -> { document }` (admin, filer).
  - `setPermanent(tx, ctx, id, input)`: only an other document (`VALIDATION`); not in the Trash; **does not call `requireYearOpen`** (spec 4.4 and 5.1a; a comment says so). Removing without `confirmRemovePermanent: true` is `VALIDATION` "Removing the Permanent tag needs both confirmations." and changes nothing. Removing sets `permanent_until_year` to the current year (Plan 1 rule, unchanged); tagging clears it.
  - Audit `document.permanent_on` and `document.permanent_off` (with `permanentUntilYear`); names "Marked a document Permanent" and "Removed the Permanent tag".
  - `PATCH` with `permanent` is now a 400.
  - Screen: ticking **Permanent** sends at once. Unticking opens "Remove the Permanent tag?" ("This document will stop appearing in later years." **Continue** / **Cancel**), then "Are you sure?" ("Remove the Permanent tag from "W-9"?" **Remove the tag** / **Cancel**); only the second sends, with the flag. The tick box shows in a closed year too.

- [ ] **Step 1: Write the failing tests**

```ts
it('adds and removes the tag in a closed year', ...);
it('still refuses an edit and a move to the Trash in a closed year', ...);  // Review Focus 7
it('refuses removal without confirmRemovePermanent and changes nothing', ...);
it('refuses the tag on an invoice and refuses viewers', ...);
it('keeps showing an untagged document up to the year it was untagged', ...);
it('records document.permanent_on and document.permanent_off', ...);
```
```tsx
it('asks twice before removing the tag and sends only after the second yes', ...);
it('Cancel at either question sends nothing', ...);
```

- [ ] **Step 2: Run** `pnpm -r test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm -r test && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: Permanent tag at any time, removal confirmed twice`.

### Task 10: Folder order, the archive question, and archiving in a closed year

**Models:** implementer Sonnet, medium. Reviewers Opus, high: it adds the second closed-year exception.

**Files:**
- Modify: `apps/server/src/modules/folders/service.ts` (`listFolders` sort; `lockFolder` and `updateFolder` for the closed-year rule), `folders.test.ts`; `apps/web/src/pages/Drawer.tsx`, `pages/Drawer.test.tsx`, `components/FolderPicker.tsx`, `test/cabinet.ts`

**Interfaces:**
- Produces:
  - `listFolders` sorts by `naturalCompare(a.title, b.title)`, then id (spec 4.2). `FolderPicker` and the web fake use the same order.
  - **Archive** in the folder menu asks "Archive the folder "Marlowe"? It will be hidden from the drawer. You can bring it back from Show archived folders." (**Archive** / **Cancel**). **Restore** happens at once.
  - **Archiving and restoring in a closed year** (spec 4.3, 4.4): `updateFolder` skips `requireYearOpen` when the request changes only `archived` (a comment says why); a rename, also one sent together with `archived`, still needs an open year, as do `createFolder` and `deleteFolder`. `lockFolder` takes a flag for this. The audit entries are unchanged (`folder.archive`, `folder.restore`). In a closed year the Drawer's folder menu shows Archive or Restore but not Rename or Delete, and + New folder is hidden.

- [ ] **Step 1: Write the failing tests**

```ts
it('lists folders in natural order, ignoring capitals', () => {
  /* "vendor 10", "Vendor 2", "Apex" -> "Apex", "Vendor 2", "vendor 10" */ });
it('archives and restores a folder in a closed year, audited', ...);
it('still refuses to rename, create or delete a folder in a closed year, and a rename sent with archived', ...); // Review Focus 7
```
```tsx
it('asks before archiving and archives only on yes', ...);
it('restores without asking', ...);
it('offers only Archive or Restore in a closed year', ...);
```

- [ ] **Step 2: Run** `pnpm -r test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm -r test && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: natural folder order, a question before archiving, archiving in a closed year`.

### Task 11: Sign-in slowdown and the Admin reset

**Models:** implementer Sonnet, medium. Reviewers Opus, high: sign-in.

**Files:**
- Create: `apps/server/src/db/migrations/0007_sign_in_throttles.sql` (and snapshot), `apps/server/src/modules/auth/throttle.ts`, `throttle.test.ts`, `apps/server/src/cli/reset-sign-in.ts`, `reset-sign-in.test.ts`
- Modify: `packages/shared/src/errors.ts`; `apps/server/src/db/schema.ts`, `lib/errors.ts`, `modules/audit/service.ts` (a `recordSystemAudit` for the command, user name "Server command", no user id), `modules/auth/service.ts`, `routes.ts`, `auth.test.ts`, `modules/users/service.ts`, `routes.ts`, `users.test.ts`, `cli/create-admin.ts` (the no-keyboard carry-over), `apps/server/package.json` (script `reset-sign-in`); `apps/web/src/pages/Users.tsx`, `Users.test.tsx`, `Login.test.tsx`, `auditActions.ts`, `test/admin.ts`; `README.md` and `CLAUDE.md` (Commands)

**Interfaces:**
- Produces:
  - Constants: 5 wrong passwords per username or 20 per address start a wait of 30 seconds; each further wrong password after a wait doubles it, up to 15 minutes; counts are forgotten after an hour without a wrong password, after a successful sign-in (that username's count), or on reset. Never a permanent lock-out.
  - Error `TOO_MANY_ATTEMPTS`, HTTP 429, message `Too many wrong passwords. Please wait 30 seconds and try again.` (minutes when 60 seconds or more), details `{ retryAfterSeconds }`.
  - `login(db, input, address, replaceSession?)`: checks the waits for the typed username and the address **before** checking the password, and refuses during a wait without checking it (even the right password). An unknown username is counted and answered exactly like a known one. Each wrong password is counted with one atomic `insert ... on conflict do update ... returning`.
  - Audit: when a wait starts for a known username, one `auth.sign_in_paused` entry ("Sign-in for ana paused for 30 seconds after 5 wrong passwords"); tries refused during a wait are not written; the next successful sign-in's `auth.login` entry notes the wrong tries ("Ana signed in after 2 wrong passwords", `after: { failedTries: 2 }`). Unknown usernames and address waits go to the server log only (address and typed username, never the password).
  - `POST /api/users/:id/reset-sign-in` (admin) clears that username's count and wait; audit `user.reset_sign_in`. `GET /api/users` adds `signInPausedUntil: string | null`.
  - Users screen: a tag "Sign-in paused" while a wait is on, and a **Reset sign-in attempts** button per user (answer "Sign-in attempts reset for Ana.").
  - Command: `pnpm --filter @manila/server reset-sign-in <username>` or `--all` (every username and address); prints a plain sentence; exits 1 with a plain message (no stack trace) on a problem. `create-admin` without a keyboard now prints a plain message and exits 1.

- [ ] **Step 1: Write the failing tests**

```ts
it('makes a username wait 30 seconds after 5 wrong passwords, then twice as long', ...); // fake timers
it('refuses during the wait without checking the password, even the right one', ...);
it('answers an unknown username exactly like a known one', ...);            // Review Focus 12
it('slows an address after 20 wrong passwords across usernames', ...);
it('lets the right password in once the wait is over', ...);
it('forgets wrong passwords after an hour and after a successful sign-in', ...);
it('writes one audit entry when a wait starts, none during it, never a password', ...);
it('writes nothing to the audit trail for unknown usernames', ...);
it('notes earlier wrong passwords in the sign-in entry', ...);
it('counts two simultaneous wrong passwords as two', ...);
it('lets an admin reset a user's attempts, audited; refuses a filer', ...);
it('the command resets one username, or everything with --all', ...);
```

- [ ] **Step 2: Run** `pnpm -r test`. Expected: FAIL.
- [ ] **Step 3: Implement.** Read the address from `req.ip` (Plan 7 checks it behind Tailscale Serve). Add the command to `README.md` ("Settings" and "Running it") and to `CLAUDE.md` "Commands".
- [ ] **Step 4: Run** `pnpm -r test && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: slow down repeated wrong passwords, with an admin reset`.

### Task 12: End-to-end journeys, real PostgreSQL pass, owner checklist and release 0.2.0-beta

**Models:** implementer Sonnet, medium; reviewers Sonnet, medium. The final whole-branch review after this task is Opus, high.

**Files:**
- Create: `e2e/owner-changes.spec.ts`, `docs/checklists/plan-1b-owner-checklist.md`
- Modify: `e2e/core.spec.ts`, `CHANGELOG.md`, `package.json` (version `0.2.0-beta`), the tests that expect "Beta 0.1.0", `README.md` (Status), `docs/IMPLEMENTATION_PLAN.md` (status)

**Interfaces:**
- The journeys, against `e2e/server.ts`, serial, each with its own invented vendor:
  1. **Credit memo applied:** Add document: an invoice for $4,500.50 for a new vendor (answer **Create new vendor**), then a credit memo typed as 500 (shown as -$500.00, on top). Tick both, Attach receipt for $4,210.50: the amount question appears; **Go back**. The receipt now waits; **Edit details** sets $4,000.50; **Attach to bills**, tick both: no amount question; "has no folder in 2027 yet": **Create the folder**. The folder shows the bundle as receipt, credit memo, invoice; the downloaded PDF has its pages in that order.
  2. **Vendor typo:** type the vendor with a letter swapped; **Use <vendor>**; the invoice lands under the right vendor and no new vendor appears in the Audit vendor filter.
  3. **Correction moves a document:** a $0.00 invoice dated 2026-12-31 filed directly (create the folder); Edit details to 2027-01-02 (create the folder); it is now in the 2027 drawer.
  4. **Permanent:** Add document from a folder: Other document "W-9"; tick Permanent; untick: both questions; the tag is gone.
  5. **Archived folder:** move a filed document to the Trash, archive its folder (answer "Are you sure?"), then **Restore** the document from the Trash: "That folder is archived. Bring it back?"; **Bring it back**; the folder and the document are visible again.
  6. **Sign-in slowdown:** five wrong passwords for `e2e-filer` show the wait message; the Admin presses **Reset sign-in attempts** on the Users screen; the filer signs in. (Also covers the Users screen in the real browser, a Plan 1 carry-over.)
  7. **Filing away a dollar amount:** Add document: a credit memo typed as 75 for an existing vendor, choose File directly, Save: "Are you sure you want to file away a credit memo with a dollar amount?"; yes; "Why?": **A refund was issued to our credit card**; the folder shows "No payment: refunded to our credit card". Then, in Open Bills, **File directly** on an invoice with a total, choose **Other** and type a reason; the folder shows it.
- **Real PostgreSQL pass** on PostgreSQL 16 (re-run on the Windows server in Plan 7): run the whole server suite once against it, and specifically the Plan 1 concurrency tests plus Review Focus 6, the simultaneous wrong-password count, a burst of 40 simultaneous sign-ins (at most 5 passwords checked per username, 20 per address) and the stale-row cleanup (`forgetStale`) and the Admin **Reset all sign-in waits** (`resetEverything`, which locks usernames before addresses) each running beside wrong-password transactions with no deadlock (40P01). Apply migrations 0006 and 0007 to a database that already holds Plan 1 data.
  - Also race a hand-made folder named with a vendor's spelling (**+ New folder** "Marlowe, Inc.") against **Create the folder** for that vendor ("Marlowe"). The two titles differ, so the folder-name lock does not serialize them, and the "is this a vendor that already has a folder" check in `createFolder` (`vendorFolderFor` in `folders/service.ts`) runs without the vendor-folder lock; both may succeed. If it reproduces, fix it here (for example, `createFolder` takes the vendor-folder lock for the vendor its title spells, before the folder-name lock).
- **Clock pass:** run the whole suite with the clock set into December 2026 and January 2027 under several time zones, as at the end of Plan 1.
- **Owner checklist:** numbered plain-English steps mirroring the seven journeys, which ones only screen tests check, and the questions in "Still open for the owner" below.
- **CHANGELOG** `0.2.0-beta` in plain English.

- [ ] **Step 1: Write the failing tests** (`e2e/owner-changes.spec.ts`, the journeys above).
- [ ] **Step 2: Run** `pnpm e2e`. Expected: FAIL.
- [ ] **Step 3: Implement** the helpers, the checklist, the CHANGELOG entry and the version.
- [ ] **Step 4: Run** `pnpm -r test && pnpm typecheck && pnpm e2e`, the PostgreSQL pass and the clock pass. Expected: PASS.
- [ ] **Step 5: Commit** `chore: release 0.2.0-beta`, then tag `v0.2.0-beta` (local; pushing is the owner's call).

### Task 13: Clickable demo (after the final review)

Start only after the final whole-branch review has passed and the owner has seen its report.

**Models:** implementer Sonnet, medium; reviewers Sonnet, medium.

**Files:**
- Create: `apps/web/src/demo/main.tsx`, `apps/web/src/demo/sample-data.ts`, `apps/web/src/demo/demo.test.ts`, `apps/web/demo.html`
- Modify: `apps/web/vite.config.ts` (a `demo` build), `apps/web/package.json` (script `build:demo`), `apps/web/src/config.ts` (a `fileHref` helper the demo can redirect), `ARCHITECTURE.md` (one line)

**Interfaces:**
- A separate build of the same screens, written to `apps/web/dist-demo`, never served by the real server and never part of a release.
- `demo/main.tsx` uses a hash router and replaces `fetch` for `/api` with the existing fake handlers (`apps/web/src/test/*.ts`) through MSW's `getResponse`, so no service worker is needed. Everything lives in the page's memory; reloading starts over.
- `sample-data.ts`: invented vendors and documents only (no real company, person, invoice or amount); three people to try (Admin, Filer, Viewer) with a password shown on the sign-in page.
- A banner on every page: "Demo with invented data. Nothing is saved, and files cannot be opened."; `fileHref` points to a short page saying so.
- The coordinator publishes `dist-demo` as a **private** artifact and gives the owner the link. Nothing real is included.

- [ ] **Step 1: Write the failing tests** (`demo.test.ts`: the sample data names no vendor from a list of real vendors the company uses; the demo build starts and signs in with the demo Filer).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm --filter @manila/web test && pnpm --filter @manila/web build:demo`. Expected: PASS.
- [ ] **Step 5: Commit** `chore: clickable demo build with invented data`.

## Plan 1 carry-overs

**Resolved by this plan** (each item of Plan 1's "Carry-overs from reviews"):

- Owner questions at the Plan 1 checklist, all answered (spec amendments of October 8): archiving and restoring a folder are allowed in a closed year (Task 10; with the Permanent tag, the only closed-year exceptions); folder names never reused; natural folder order (Task 10); filed documents move on correction (Task 7); "What is it?" labels replace the ignored title (Task 1); other documents into archived folders ask first (Task 3); Permanent tag in closed years (Task 9); "until the year it was removed" confirmed; bundle total = receipts confirmed; three-or-more wording kept; unattached receipts listed (Task 5); tick pruning kept; Archive asks, Restore does not (Task 10); drag and drop in Add document (Task 6); "Other document" wording (Task 1); Trash points answered (Task 3 for archived folders); PDF limits kept; Viewer switch waits for Plan 5; credit memos negative (Tasks 1 and 2); renaming a vendor folder stays local; a correction screen (Tasks 7 and 8); Permanent documents keep later folders non-empty; hand-made folders offered, not adopted (Task 3); filing into archived folders asks (Task 3).
- **Task 10 and later, locking:** a fixed lock order (Global Constraints), tested in Tasks 3 and 7.
- **Later (folders):** rename bypass, archived-folder wording, two hand-made folders for one vendor (Task 3: all candidates are offered).
- **Later (web performance):** the light Open Bills count (Task 5).
- **Plan 7, sign-in attempts:** moved here (Task 11).
- **create-admin CLI (polish):** plain message without a keyboard (Task 11).
- **Later (e2e):** the Users screen in the real browser (Task 12, journey 6).
- **Later (tests and polish), partly:** shared message builders keep the web fakes' new wording equal to the server's (Tasks 2 and 3). Pinning Plan 1's older messages stays open.

**Still open, for Plans 2 to 7** (unchanged, see Plan 1's list): `storeOriginal` for every new path that stores a file (Plans 2 and 4; this plan adds none: Add document uses the existing upload route), the `source` of scans and email, `requireYearOpen` taking `FOR SHARE` and the year-row lock with Close the year (Plan 5, and it must leave `setPermanent` and archive/restore alone), the Settings screen (Plan 5), the Windows, HTTPS, firewall, database-role, proxy-origin, time-zone, leftover-file and NTFS items (Plan 7), logging redaction, the HEIC licence check before any sale, dependency upgrades, test speed, the `documents(sha256)` and audit indexes, and the Audit page polish.

## Still open for the owner

Two questions are left, and the plan builds the default for each.

1. **The Admin button Reset all sign-in waits.** It goes a little beyond spec section 3 and the owner has not yet agreed to it. Default: keep it. (The server command `reset-sign-in --all` stays either way.)
2. **Remembering a corrected vendor spelling.** When someone picks "Palmwood" after typing "Palmwodo", the typo is not remembered as a spelling of Palmwood. Not built (the default); the owner can ask for it later.

Decided on October 8, 2026 (built by this plan): invoice and credit memo totals are required ($0.00 allowed for invoices); credit memo numbers are required; filing directly a document with a dollar amount asks "Are you sure?" and "Why?", at Add document and with a one-click File directly in Open Bills.

## Notes for later plans

- **Plan 3 (reader):** tell invoices from credit memos; fill in the totals and the receipt amount (all required now) for the person to confirm; suggestions by amount use invoices minus credit memos.
- **Plan 4 (Inbox tray):** reuse `createDocument`, `useConfirmFlow` and the Receipts waiting section; filing from the tray asks the same vendor and folder questions; `createDocument` must record `source: 'email'`.
- **Plan 5 (Close the year):** first list the empty folders ("These 5 empty folders will be deleted: …"), delete them on confirmation (each `folder.delete` audited), then lock and copy the remaining non-archived folders; archived folders are not copied; "empty" is `isFolderEmpty` (documents, Permanent documents shown, Trash items). The top search must find credit memos by number and by amount with or without the minus sign.
- **Plan 5 (closed years):** closing must still let the Permanent tag change and folders be archived or restored in the closed year.
- **Plan 7:** check that `req.ip` is the device's address behind Tailscale Serve (set Fastify `trustProxy` to match the proxy; see README), or the sign-in slowdown would count every device as one address and 20 wrong passwords from anyone would pause sign-in for everyone. Also: the sign-in lock (`withSignInLock`) lives inside one server process, so Manila must run as one process, or the lock must become a database lock first.

## Carry-overs from reviews

Notes picked up while building this plan. Each belongs to the task named.

- Later: split `documents.test.ts`, `OpenBills.test.tsx` and `test/bills.ts` by describe block.
- The shared package relies on `"sideEffects": false` so the web bundle leaves out Zod: no top-level side effects are allowed in `packages/shared/src` (also worth one line in `ARCHITECTURE.md`).
- The Trash page labels a credit memo's date "Date"; use "Credit memo date".
- The disabled Upload button in the folder dialog needs a hint explaining why (no file or no "What is it?" yet).
- Task 4 (or Task 6 at the latest): `e2e/server.ts` starts with the vendors Palmwood and Trash Test Co and Palmwood's 2027 folder, added in Task 3 only because the screens could not yet answer the vendor and folder questions. Remove that seed data once the screens ask them, so the journeys go through the questions.
