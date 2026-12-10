# Architecture

How Manila is put together and where code belongs. Behaviour is defined by the spec (`docs/superpowers/specs/2026-10-06-manila-design.md`, section 11); this document only says where things live.

## Parts

| Part | Job | Lives in | Built in |
|---|---|---|---|
| Screens | What users see, on computer and phone | `apps/web` | Plans 1, 2 |
| Server program | Enforces every rule and permission | `apps/server` | Plan 1 on |
| Database | Records for everything | PostgreSQL, tables in `apps/server/src/db/schema.ts` | Plan 1 on |
| File store | Original files, written once, on the server's disk | `apps/server/src/modules/files/` | Plan 1 |
| Reader | Extracts details from PDFs and images | `apps/server/src/modules/reader/` | Plan 3 |
| Mail connector | Lists folders, fetches, moves, deletes, forwards mail | `apps/server/src/modules/mail/` | Plan 4 |
| Classifier | Labels tray emails | `apps/server/src/modules/classifier/` | Plan 4 |
| Search | Top search across Open Bills, the Cabinet and archives | `apps/server/src/modules/search/` | Plan 5 |
| Years and archives | Close the year, archive and reopen | `apps/server/src/modules/years/` | Plan 5 |
| Card wallet | Encrypted virtual card list (first customer only) | `apps/server/src/modules/wallet/` | Plan 6 |
| Backup job | Nightly copies, off-site copy | `ops/` | Plan 7 |

Rules live in the server program, never in the screens. Each part can be built and tested on its own.

## Monorepo layout

```
package.json, pnpm-workspace.yaml   root scripts and the version
packages/shared/src/                code both sides use: roles, errors, schemas, sort, normalize, money, messages
apps/server/src/
  app.ts                            buildApp({ db, dataDir })
  main.ts                           starts the server
  db/                               schema, client, migrations
  lib/                              AppError, request context, log settings, same-origin guard
  modules/<name>/                   service.ts, routes.ts, tests beside them
  cli/                              create-admin, reset-sign-in and other one-off commands
  test/                             createTestApp helper, fixtures
apps/web/src/                       api.ts, auth.tsx, pages/, components/
apps/web/src/demo/                  clickable demo with invented data (Plan 1b, Task 13); a separate build, never served by the server
e2e/                                Playwright tests and a test-only server (e2e/server.ts, never shipped)
docs/                               PRD, TRD, flows, design, schema, checklists, spec, plans
ops/                                backup scripts and install files (Plan 7)
```

Plan 1's File Structure lists every file in the first sixteen tasks; Plan 1b's lists the files it adds.

## How a request flows

1. A screen calls the server through the typed client in `apps/web/src/api.ts`.
2. The route in `modules/<name>/routes.ts` checks the session cookie, checks the role, and validates the body with a Zod schema from `packages/shared`.
3. The route calls a plain function in `service.ts` as `(db, ctx, input)`. `ctx` carries the organization and the signed-in user.
4. The service does all the work inside one database transaction: it checks the rules, changes records, and writes the audit entry with `recordAudit`. Either everything happens or nothing does.
5. A failed rule throws `AppError` with a code from `packages/shared/src/errors.ts`. The route turns it into the matching HTTP status and a body of `{ error: { code, message, details } }`.
6. The screen shows the server's message in plain English. When the refusal is a question (an unknown vendor, a missing or archived folder, amounts that differ, a duplicate, a second receipt), `useConfirmFlow` in `apps/web/src/components/ConfirmFlow.tsx` asks it and repeats the same request with the answer's flag; the server checks everything again.

Files are validated and saved with `putFile` first, so a bad file is refused early. Inside the transaction, `storeOriginal` then locks that content and saves it again, so a concurrent permanent delete from the Trash can never remove a file a new row depends on. Anything that stores a file and then adds a row must use `storeOriginal`. An upload from the screens carries an `uploadKey`; a repeat with a key that already has a document saves nothing and returns that document (Plan 2), so a retry on a poor connection never files twice. A phone scan is one PDF made on the phone (the page found, straightened and trimmed there, colours unchanged) and stored as received; a scan of more than 50 pages is sent as Part 1 and Part 2, each its own document. Combined PDFs are built on request from the originals and never stored.

## Dependencies between modules

- `files`, `audit` and `db` depend on nothing else. `audit` also serves the admin-only trail (`GET /api/audit`, `GET /api/audit/filters`); each entry may name the vendor it is about.
- `folders` (vendors, years, folders) uses `audit`. It owns `resolveVendor` and `resolveVendorFolder`, the only code that may create a vendor or a vendor folder, and only when the request carries the matching confirmation.
- `documents` uses `files`, `folders`, `audit`.
- `open-bills` (including Receipts waiting) and `bundles` use `documents`, `folders`, `audit`.
- `trash` uses `documents`, `folders`, `files`, `audit`.
- `reader` uses `files` (the guard) and reads vendors and its own hints; it changes nothing except hints, which `documents` writes inside the save transaction. `bundles` uses `reader` for suggestions.
- `inbox` (Plan 4) uses `mail`, `classifier`, `settings`, `files` (the sniffing and the PDF guard), `documents` (`createDocument`, `save-upload.ts`), `reader` (`readDocument`) and `audit`. `bundles` is given the mail connector by `buildApp` so suggestions can add an email's words. It reads the mailbox only through the `MailConnector` interface. Email HTML is cleaned by `inbox/html.ts` (sanitize-html, an allow-list) before any screen sees it.
- Later plans reuse these functions rather than copying them. For example the Inbox tray calls `createDocument`.

## Where each later plan's code goes

| Plan | New code |
|---|---|
| 1b. Owner changes | Inside the existing modules: `documents/edit.ts`, `documents/permanent.ts`, `folders/vendor-folder.ts`, `folders/similar.ts`, `open-bills/waiting.ts`, `auth/throttle.ts`, `cli/reset-sign-in.ts`; screens `AddDocumentDialog`, `EditDetailsDialog`, `ConfirmFlow`, `ReceiptsWaiting`. Amount parsing and formatting live in `packages/shared/src/amounts.ts`. `apps/web/src/demo/` is the clickable demo (single-file build `pnpm --filter @manila/web build:demo` into `apps/web/dist-demo`, using the web fakes in `src/test/fakeApi.ts`; never served or released) |
| 2. Phone layout, iPhone app, built-in scanner | `apps/web`: phone styles, `components/ScanPages.tsx`, `ScanPageCheck.tsx`, `ScanPageList.tsx` and `sendScanParts.ts` (the Scan pages step of Add document, loaded only when it opens), `scan/` (Manila's own scanner in plain TypeScript: `findPage.ts`, `edges.ts`, `outline.ts` find the page (`image.ts` makes the small grey copy; `sides.ts`, `judge.ts` and `divider.ts` check an outline; `testImages.ts` and `testCorpus.ts` are test-only), `warp.ts` straightens and trims it without changing colours, `prepare.ts` and `scanner.ts` run it in the browser; plus upright photos, page sizes, scan parts and the one-PDF scan made with pdf-lib, all loaded only when scanning), `uploadKey.ts`, `touch.ts`, `standalone.ts` (the full-screen iPhone app: Back, same-window file links), `public/manifest.webmanifest` and `public/icons/` (no service worker). Server: `documents/scan.ts` (checks a scan: PDF, 1 to 50 pages) and `documents/upload-key.ts` (a repeated upload returns the document already saved); limits and `partLabel` shared in `packages/shared/src/limits.ts` and `scan-parts.ts`. Browser journeys: `e2e/phone-layout.spec.ts` (every screen at 390 and 320 pixels), `e2e/phone-scan.spec.ts` (scanning, parts, retries, Home Screen files), `e2e/scan-orientation.spec.ts`; photo fixtures in `e2e/fixtures/` |
| 3. Reader | `modules/reader/`: `text.worker.ts` (PDF.js text with positions) and `ocr.worker.ts` (Tesseract as WebAssembly on page pictures), both run through the PDF guard with their own `readerSlots`; `layout.ts`, `parse.ts`, `labels.ts`, `fields.ts`, `vendor.ts`, `split.ts` (finding the details, plain functions); `hints.ts` (vendor reading hints), `cache.ts` (recent readings, memory only), `service.ts` (`readDocument`), `routes.ts` (`POST /api/reader/read`); `cli/read-check.ts` (accuracy counts). Split documents: `documents/split.ts` and `files/pdf-split.worker.ts`. Invoice suggestions: `bundles/suggestions.ts`. Screens: `apps/web/src/reading.ts`, `components/ReadBanner.tsx` |
| 4. Inbox tray | `modules/mail/`: `connector.ts` (the one `MailConnector` interface and `MailUnavailable`), `imap.ts` (`ImapConnector`: IMAP to read and organise, SMTP to forward), `config.ts` (`MANILA_MAIL_*` settings), `decode.ts`, `text.ts`, `message-key.ts`, `received-at.ts`, `email-pdf.ts` (a text-only email saved as a PDF), and `test/fake-mailbox.ts` (the in-memory test mailbox, used by server tests and `e2e/server.ts` only). `modules/classifier/`: `rules.ts` (plain rules, pure) and `hints.ts` (corrections per sender). `modules/inbox/`: `service.ts` and `routes.ts` (the tray), `labels.ts`, `html.ts` (cleans an email's own HTML), `file.ts` (File this and Attach to bills, through `documents/save-upload.ts`), `mail-items.ts` (the lock and the filed records), `actions.ts` (move, delete, forward, forward to rehab), `mover.ts` (the owed-move retrier), `done.ts` ("Done with this email"), `receipt-text.ts`; `cli/mail-check.ts`. Shared: `packages/shared/src/inbox.ts`, `mail-labels.ts`, `rehab.ts`. Screens: `apps/web/src/pages/Inbox.tsx`, `components/inbox/`, `inbox.ts`, and the stand-in tray in `test/inbox.ts` (also the demo's, with `demo/sample-data.ts`). Browser journeys: `e2e/inbox.spec.ts` (computer) and the Inbox part of `e2e/phone-layout.spec.ts` (390 and 320 pixels); `e2e/server.ts` gives them a test mailbox with invented emails and test-only switches |
| 5. Search, years, settings | `modules/search/`, `modules/years/` (close, archive, reopen), `modules/settings/`, search and Admin pages in `apps/web` |
| 6. Card wallet | `modules/wallet/` and `apps/web/src/wallet/`, loaded only when the wallet is switched on; excluded from published builds |
| 7. Server install | `ops/`: Windows service, backup job, Tailscale and install guides |

## Boundaries that must hold

- Only the server touches the database, the file store and the mailbox.
- Nothing is sent to an outside service: no invoice, receipt, card detail or AI call leaves the server.
- The card wallet imports nothing from other modules except `audit`, `auth` and the database, and nothing imports the wallet, so it can be removed from a build.
- Every table except `organizations` has `organization_id`, and every query filters by it. Deliberate exception: the mail connector is per installation (one shared mailbox, one organization), passed to `buildApp({ mail })`; every row the tray writes still carries the organization's id. Multi-company later moves the connector per organization.
- A PDF someone uploaded is opened only inside a guarded worker thread (`modules/files/pdf-guard.ts`: a time limit, a limit on the worker's own memory, at most two at once), never on the server's main thread, so a hostile file cannot freeze the server. Scans, combined bundle PDFs, splits and the reader (Plan 3) all go through it; reader workers block every network call before loading anything. The worker files (`*.worker.ts`, `files/pdf-tree.ts`, `bundles/pdf-layout.ts`) import only pdf-lib, Node built-ins and each other (reader workers also pdfjs-dist, tesseract.js-core, sharp and heic-convert), use no TypeScript-only syntax, and need Node.js 22.18 or later. A worker that cannot start is logged and answered as a server error.
