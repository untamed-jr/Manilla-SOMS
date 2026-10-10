# Manila Plan 2: Phone Layout and Camera Scan Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Follow the loop in `AGENTS.md`; pass each subagent the model named in its task.

**Goal:** Every screen is comfortable on a phone (top bar, dialogs, Open Bills with tick boxes, folder pages, on-screen keyboards, safe areas, no sideways scrolling), Manila can be put on a phone's home screen, and a paper invoice, receipt or other document of one or more pages can be photographed with the phone and filed through the same **Add document** flow.

**Architecture:** Unchanged. The server owns every rule; the screens show its answers. Two additions run through the plan:

- **A scan is one PDF made on the phone.** The phone turns the photos into one PDF (one page per photo) and sends it through the ordinary `POST /api/documents` request, marked `source: 'scan'`. The server checks it and stores it exactly as received, written once, like any other original.
- **An upload key makes a retry safe.** Every upload from the screens carries a random key made when the file (or scan) was chosen. If the reply is lost and the person presses Save again, the server recognises the key and answers with the document it already saved instead of filing a second copy.

**Tech Stack:** As Plan 1b (Node.js 22, pnpm, TypeScript strict, Fastify 5, Drizzle, PostgreSQL 16 / PGlite in tests, Zod, Vitest, React 18, Vite, TanStack Query, pdf-lib, sharp, Playwright). New in the web app: **pdf-lib** as a runtime dependency (already used by the server and the e2e tests), bundled into the web build and loaded only when a scan is made; **sharp** as a web *dev* dependency, used once by two small scripts that draw the home-screen icons and the e2e photo fixtures. No service worker, no outside service, no CDN.

**Spec:** `docs/superpowers/specs/2026-10-06-manila-design.md` (amended October 8, 2026): section 5.1 (sources: "phone camera"; originals never changed), section 10 ("Phones: the same site with a small-screen layout and a home-screen icon. No app store."), section 11.2 (installable web app), section 13 build step 4.

**Ends at:** `0.3.0-beta`.

**Coordinator:** Sonnet, medium effort, in a fresh session (see `docs/IMPLEMENTATION_PLAN.md`, "Models and effort"). Each task names the implementer and reviewer models; pass them when spawning subagents ("This switches automatically. You don't need to do anything.").

## Where this plan sits

| Plan | Covers (spec sections) | Status |
|---|---|---|
| 1. Core cabinet | 3, 4.1 to 4.4, 4.6, 5 (except 5.4 reading), 9, 12 | Built, `0.1.0-beta` |
| 1b. Owner changes | Amendments of October 8 | Built, `0.2.0-beta` |
| **2. Phone layout and camera scan (this plan)** | 5.1 sources, 10 phones, 11.2 installable web app | Written, 9 tasks |
| 3. Reader | 7, 5.4 suggestions by amount and number | To write |
| 4. Inbox tray | 6 | To write |
| 5. Search, Close the year, archives, settings | 4.4 close, 4.5, 8 | To write |
| 6. Card wallet (Sherman Oaks only) | 6a | To write |
| 7. Windows Server install, backups, Tailscale | 10 | To write |

## Models and effort

| Task | Implementer | Reviewers | Why |
|---|---|---|---|
| 1. Scans and safe retries on the server | Opus, high | Opus, high | The documents upload route, originals, a migration |
| 2. The phone frame: top bar, safe areas, sizes | Sonnet, medium | Sonnet, medium | Screens |
| 3. Dialogs and on-screen keyboards | Sonnet, medium | Sonnet, medium | Screens |
| 4. Lists on a phone: Open Bills ticks, vendor and letter strips | Sonnet, medium | Sonnet, medium | Screens |
| 5. Home-screen icon | Sonnet, medium | Sonnet, medium | Static files and one server test |
| 6. Scan building blocks: upright photos, page sizes, the scan PDF | Opus, high | Opus, high | It makes the file that becomes the original |
| 7. Scan pages inside Add document | Sonnet, medium | Opus, high | What is sent as the original, and retries that must never file twice |
| 8. A scan demo without a camera | Sonnet, medium | Sonnet, medium | Demo build only |
| 9. Phone journeys, owner checklist, release `0.3.0-beta` | Sonnet, medium | Sonnet, medium | Tests and release work |
| Coordinating the plan (the main session) | Sonnet, medium | | The plan carries the decisions |
| Final whole-branch review (after Task 9) | Opus, high | | |

If a Sonnet implementer fails the same task twice, retry it once on Opus, then stop and tell the owner (`AGENTS.md`).

## Decisions made in this plan, and why

These are technical choices inside the plan. Choices that change what the product does for people are in **Questions for the owner** below; the tasks are built on the recommended answers.

**D1. The phone's own camera, through the file box (not a camera view inside Manila).** The scan screen uses `<input type="file" accept="image/*" capture="environment">`, which opens the phone's camera app and hands back the photo. The alternative, `navigator.mediaDevices.getUserMedia` (a live camera view inside the page), only works in a *secure context*: a page served over HTTPS, or from the same machine (`localhost`). In the office Manila is opened over plain HTTP on the local network (spec 10), so a camera view inside the page would not work there at all; it would work only through Tailscale once Plan 7 serves Manila over HTTPS with a Tailscale certificate. The file box works over plain HTTP and HTTPS alike, gives full-resolution photos with the phone's own focus, flash and "Retake / Use Photo" step, and leaves the camera permission to the phone. It needs much less code and has fewer iPhone quirks. Its cost: no live frame guide, and each page is one trip to the camera. Because Manila never calls `getUserMedia`, the end-to-end tests drive the camera box with Playwright's `setInputFiles` and real photo files; Chromium's fake camera switches (`--use-fake-device-for-media-stream`, `--use-file-for-fake-video-capture`) are not needed. If an in-Manila viewfinder is ever wanted, it becomes possible after Plan 7's HTTPS, and those switches are how it would be tested.

**D2. One scan is one document, stored as one PDF made on the phone.** When the person chooses **Use these pages**, the phone builds one PDF with one page per photo and that PDF becomes the file of the Add document request, marked `source: 'scan'`. The server checks it and stores it with `storeOriginal`, exactly as received and written once, like every other original (spec 5.1). The camera photos themselves are not kept anywhere. Why on the phone:
- What is stored is exactly what the server received, so "stored once, exactly as received" stays literally true.
- The upload request keeps its shape (one file plus `meta`), so a scan passes through the same route, the same questions and the same retry protection as any other file.
- A retry resends the same bytes.

Rejected alternatives: storing each page as its own original under one document (a new table, and changes to download, the Trash, permanent delete, bundles and Permanent documents), and the server merging the photos into a PDF it makes itself (the stored file would be something the server produced rather than what it received, and the photos would have to be kept as well to stay honest). A one-page scan is also a PDF, so there is one rule. A photo chosen with **Choose a file** is still stored as the photo itself, unchanged.
- **Download:** `GET /api/documents/:id/file` returns the scan PDF, named for example `Scan 2027-01-14 10.32.pdf`.
- **Bundles:** the combined PDF already copies a PDF's pages in order (`bundles/pdf.ts`), so a scanned receipt contributes all its pages, in order, in the receipt's place. Each page counts toward the 500-page bundle limit.

**D3. Preparing each photo on the phone.** Each photo is decoded, turned upright (D5), scaled down so its longer side is at most **3000 pixels** (never scaled up), and saved as a JPEG at quality **0.85**, one photo at a time so phone memory stays low. A Letter page that fills the frame comes out at about 230 to 270 dots per inch, which is legible and good for Plan 3's reading. That is about 0.4 to 1.5 MB per page, so 50 pages fit inside the 50 MB upload limit. The PDF embeds each JPEG byte for byte (pdf-lib `embedJpg` does not re-encode), so every page is compressed only once. **Turn** sets the PDF page's rotation instead of redrawing the picture. Re-encoding drops the photo's hidden details, including the phone's location (GPS), so no location is stored. Thumbnails are small `data:` images (about 240 pixels), which the existing Content-Security-Policy (`img-src 'self' data:`) already allows; no `blob:` addresses are used. pdf-lib is bundled into the web build and loaded only when a scan is made, as a separate file served by Manila's own server. Nothing is sent to any other service, and there is no OCR here (reading is Plan 3).

**D4. HEIC.** Photos taken through the camera box come back as JPEG on iPhones (Safari converts them) and on Android. A HEIC photo added from the phone's photo library is used when the browser can open it (recent iPhone Safari can). When it cannot (Chrome on Android, for example), the screen says so in plain words and suggests **Choose a file**, which stores the HEIC exactly as it is. The server already handles HEIC in bundles.

**D5. Orientation.** Phone photos usually carry an orientation tag instead of upright pixels. `scan/orientation.ts` reads that tag from the JPEG header. A one-time check with a tiny built-in test picture tells whether this browser already turns pictures upright when it decodes them (current Chrome and Safari do). The tag is applied only when the browser did not apply it, so a picture is never turned twice. Paper photographed sideways is put right with **Turn**.

**D6. What the server checks** (the screens hold no rules of their own):
- the role (Admin or Filer)
- the `meta` with Zod: `source` is `upload` or `scan` only (`email` is never accepted from a screen); `uploadKey` is a UUID
- the content sniff, the 50 MB limit and an empty file, all as today
- for a scan: it must be a PDF; it must open; it must not be locked with a password; it must have 1 to 50 pages
- every question of Plan 1b, in the same order
- the audit entry in the same transaction, which names the scan and its page count
- `organization_id` on everything, upload keys included

**D7. A retry never files twice.** Mobile connections drop. The screen makes a random `uploadKey` when a file is chosen or a scan is used, and sends it with every attempt for that file, including the repeats after questions. The server stores it on the new document (unique per organization). When a request arrives with a key that already has a document, the server saves nothing and changes nothing. It answers `{ document, alreadySaved: true }` with the earlier document, and the screen says "This was already saved before the connection dropped. Nothing was added twice." A key sent with a different file, or by a different person, is refused. A request that ended in a question saved nothing, so its key is still free. The key is made with `crypto.getRandomValues`, because `crypto.randomUUID` exists only on HTTPS pages.

**D8. Questions and dollar boxes are unchanged.** A scan goes through the same `AddDocumentDialog`, `DocumentFields`, `MoneyInput` and `useConfirmFlow` as any other file:
- The flow's snapshot holds the scan PDF, `source` and `uploadKey`, so every answer resends the same bytes and the same key.
- **Go back** at a question leaves the dialog and the scanned pages as they were.
- The first request never carries a confirm flag.
- `MoneyInput` keeps tidying on leaving the box ("11" becomes "11.00"). On a phone that happens when the person taps another box or **Save**.

**D9. The home-screen icon.** A web app manifest (`manifest.webmanifest`), icons and the Apple touch icon are added. There is **no service worker**, so nothing is stored on the phone for offline use: no lists, no documents, no invoice images. Current Chrome no longer requires a service worker to install a web app, but on Android it does require HTTPS. Until Plan 7 serves Manila over HTTPS, Android's **Add to Home screen** makes a shortcut that opens in Chrome; afterwards it installs as an app. On iPhone, **Add to Home Screen** works over plain HTTP. How the icon opens Manila (a browser page, or a full-screen app look) is owner question 1; the default is a browser page: `"display": "minimal-ui"`. iPhones are expected to treat that as a bookmark that opens in Safari, and Android opens it in its own window with a small back and reload bar (the owner checklist confirms both on real phones).

**D10. Phone layout.** The screens are already mostly narrow-first (44 px targets, a 16 px gutter, 18 px body text). This plan adds:
- a **Menu** button in the top bar below 720 px
- dialogs as full-height sheets below 600 px, with their buttons kept above the on-screen keyboard
- room for the safe areas (`viewport-fit=cover` and `env(safe-area-inset-*)`)
- at least 16 px text in every box, so iPhones do not zoom in on a box being typed in
- the right on-screen keyboard for each box
- one sideways-scrolling row for vendor buttons and for the A to Z strip
- a bar at the bottom of Open Bills with **Attach receipt** while bills are ticked
- no sideways page scrolling down to 320 px wide

Pinch zoom is never switched off. **Scan with camera** is offered where touch is the main way of pointing (phones and tablets: `(pointer: coarse)`); computers keep **Choose a file** and drag and drop.

## Global Constraints

Everything in Plan 1's and Plan 1b's Global Constraints still holds. In particular, and in addition:

- **Originals are never modified.** Stored files are written once and only read after that. A scan is stored as the one PDF the phone sent, through `storeOriginal`, never rewritten, never merged with anything; Turn is a page setting inside that PDF, set before it is sent. Bundles stay lists of documents; the combined PDF is built on request and never stored.
- **The server enforces every rule and permission.** The screens hold none. The page limit (50) and the size limit (50 MB) live in `packages/shared/src/limits.ts` so the screen can stop early with the same numbers, but the server refuses anything over them whatever the screen did.
- **Every change writes an audit entry in the same database transaction.** A replayed upload (D7) changes nothing and writes nothing. Audit entries never contain passwords or card details.
- **Money is integer cents. Calendar dates are `YYYY-MM-DD` strings.** Never build a `Date` from a calendar date. (The scan's file name uses the phone's clock for "when it was taken"; that is a moment, not a calendar date.)
- **Every table except `organizations` has `organization_id`, and every query filters by it**, the upload-key lookup included.
- **Manila never files, moves or deletes an email on its own.** (Nothing in this plan touches mail.)
- **Nothing leaves the server.** No photo, invoice, receipt or card detail is sent to an outside service, including AI services. pdf-lib and every other library are bundled and served by Manila's server; the built-app test refuses any outside address. No service worker; nothing is kept on the phone after the dialog closes.
- **The card wallet** is untouched; nothing here imports it or adds to it.
- **No secrets in the repository.**
- **Zod validates every request.** New fields: `source` and `uploadKey` on every `uploadMeta` kind.
- **Confirm flags answer only their own question.** An upload key is not a confirm flag: a new key runs every check; a known key only reports what was already saved.
- **Lock order** (Plan 1b, extended): upload-key advisory lock → content lock → vendor-key advisory lock → bundle row → document rows in id order → invoice-key advisory lock → vendor-folder advisory lock → folder-name advisory lock → folder rows.
- **The screen asks before it confirms.** First requests carry no confirm flag; web tests assert the body of the first request, scans included.
- **Test first.** Write the failing test, watch it fail, write the code, watch it pass. Layout work is tested in the browser (Playwright, Chromium with phone emulation) because jsdom has no layout.
- **One task per commit**, with a `feat:`, `fix:`, `test:`, `chore:` or `docs:` prefix and the attribution lines from the session.
- **Plain-English wording**, matching the spec where the spec has words; new sentences are given exactly in each task.
- **Invented sample names use plain letters only**, no accents (e2e vendors, demo data, fixtures).
- **The demo build (`apps/web/src/demo`) keeps working** as one self-contained file, and gets a scan demo that needs no camera (Task 8).
- **Existing end-to-end journeys** (`e2e/core.spec.ts`, `e2e/owner-changes.spec.ts`) keep running at computer size, unchanged.

## Review Focus

1. **The stored scan is the file the phone sent, unchanged.** Its fingerprint equals the fingerprint of the bytes sent; building a bundle PDF leaves it byte-identical; Turn does not re-encode a page (the JPEG bytes appear unchanged inside the PDF). Tests in Tasks 1 and 6.
2. **A retry never files twice.** A reply lost after the server saved (the browser sees a network failure), a Save pressed again after going offline and back, a double tap, two identical requests arriving together: one document, one audit entry, and the screen says it was already saved. A key from another organization is never found. A key reused with another file, or by another person, is refused. A request that ended in a question leaves the key free. Tests in Tasks 1, 7 and 9 (PostgreSQL pass).
3. **Huge photos.** A 48-megapixel photo becomes a page whose longer side is 3000 pixels. A photo over 100 megapixels is refused on the phone with a plain message, without being decoded. Pages are prepared one at a time. Tests in Tasks 6, 7 and 9.
4. **Wrong orientation.** Photos tagged 3, 6 and 8 come out upright exactly once, whether or not the browser applies the tag itself. A turned page stays turned in the stored PDF and in the bundle's combined PDF. Tests in Tasks 6 and 9 (and Task 1 for the bundle).
5. **HEIC.** A HEIC photo the browser cannot open gives "This photo could not be opened here. Take it again with the camera, or add it with Choose a file instead." and the other pages are kept. **Choose a file** still stores a HEIC as it is. Tests in Tasks 7 and 9.
6. **Many pages.** 50 pages are accepted and 51 are refused by the server; the screen stops offering more at 50. Pages adding up to more than 50 MB are stopped on the phone before sending. A bundle counts every scan page toward 500. Tests in Tasks 1, 7.
7. **Upload interrupted.** A request cut off part way stores no document and no audit entry. The screen keeps every page and every typed detail, and Save sends the same file and key again. Tests in Tasks 1, 7, 9.
8. **Same photo twice.** The same picture taken twice in one scan simply gives two pages; both are visible and one can be removed. The same paper scanned again as a new document is a new file: an invoice or credit memo still gets the possible-duplicate question by its number. Owner question 6 covers anything more. Tests in Tasks 7 and 9.
9. **The camera does not open or is refused.** With the file box, the phone handles the camera permission, and Manila cannot tell whether the camera was refused. The hint and **Add photos already taken** are therefore always shown, and the owner checklist has the person deny the camera once on each phone. Tests in Tasks 7 and 9.
10. **iPhone Safari quirks:**
    - every camera photo is named `image.jpg`
    - the camera box must be emptied after each photo, or choosing the same photo again does nothing
    - `crypto.randomUUID` is missing on HTTP
    - drawing surfaces are limited to about 16.7 million pixels, and memory is tight
    - `createImageBitmap` lacks the resize options
    - the on-screen keyboard covers fixed bars, and `100vh` is taller than the screen
    - boxes with text under 16 px zoom the page
    - the background can scroll behind a dialog
    - `type="date"` boxes collapse when empty
    - a home-screen app in full-screen mode keeps its own sign-in, separate from Safari (avoided by the default of owner question 1)

    Tests where a browser can show them (Tasks 3, 6, 7, 9); the rest are owner checklist steps.
11. **Android Chrome quirks:**
    - the phone may close Chrome's tab while the camera app is open, losing pages not yet used
    - some phones ignore `capture` and show a chooser
    - Chrome itself needs the phone's camera permission
    - installing needs HTTPS (Plan 7)
    - HEIC photos cannot be opened in Chrome
    - very large sensor photos
    - `interactive-widget=resizes-content` is honoured

    Owner checklist steps, plus the e2e phone project.
12. **The server's checks for scans.** `source: 'email'` from a screen is a 400. A "scan" that is not a PDF, cannot be opened or is locked is refused with nothing stored and no row. The content sniff still decides the stored type. The audit entry is in the same transaction and names the page count. Tests in Task 1.
13. **The questions with a scan.** The first request has no flag. Each answer resends the same bytes and the same key. **Go back** keeps the pages. A scanned invoice can be filed directly with the "Are you sure?" and "Why?" questions. Tests in Task 7.
14. **Phone layout.** At 320 and 390 pixels wide on every screen:
    - no sideways page scrolling
    - every button, link in a menu or action row, box and tick box is at least 44 by 44 pixels
    - every box shows text of at least 16 px
    - the Menu works by touch and by keyboard
    - a dialog's buttons stay reachable with the keyboard open
    - a Viewer sees no Add document and no scan

    Tests in Tasks 2, 3, 4, 9.
15. **Nothing leaves the server; nothing is kept on the phone.** The built app refers to no outside address. There is no service worker and no `navigator.serviceWorker` call. Scanned pages live only in the open dialog's memory. Tests in Tasks 5, 6, 8.
16. **The demo is still one self-contained file** and its scan demo works without a camera. Test in Task 8.

## Migrations and data

| Migration | What it does |
|---|---|
| `0008_upload_keys.sql` (Task 1) | Adds `upload_key uuid` (nullable) to `documents`, and a unique index `documents_org_upload_key_idx` on (`organization_id`, `upload_key`) where `upload_key is not null`. |

- Write `schema.ts` first, run `drizzle-kit generate`, check the SQL, and run it again to confirm it reports no changes.
- Additive only: existing rows keep `upload_key` null and nothing is rewritten. Nothing is in production. Task 9 applies it to a real PostgreSQL 16 database that already holds Plan 1b data.
- `upload_key` is never shown to anyone and never put in `DocumentDto` or the audit trail. A permanently deleted document takes its key with it.
- `docs/BACKEND_SCHEMA.md` gains the column (Task 1).

## File Structure

New and changed files only. Plans 1 and 1b describe the rest.

```
packages/shared/src/
  limits.ts                        MAX_UPLOAD_BYTES, MAX_SCAN_PAGES, MAX_PHOTO_PIXELS            (Task 1)
  schemas.ts                       uploadSource, uploadKey on every uploadMeta kind             (Task 1)
  api-types.ts                     UploadResult                                                 (Task 1)
  messages.ts                      scan and upload-key sentences                                (Task 1)
apps/server/src/
  db/migrations/0008_upload_keys.sql (and snapshot)                                              (Task 1)
  modules/documents/scan.ts        checkScan: PDF, opens, not locked, 1 to 50 pages             (Task 1)
  modules/documents/upload-key.ts  lockUploadKey, findUpload                                    (Task 1)
  modules/documents/upload.test.ts the upload route: scans and retries                         (Task 1)
  modules/documents/routes.ts, service.ts, files/store.ts, files/store-original.ts, bundles/pdf.ts (Task 1)
  lib/web.test.ts                  the manifest and icons are served                            (Task 5)
apps/web/
  index.html                       viewport, manifest and icon links                            (Tasks 2, 5)
  public/manifest.webmanifest, public/icons/*                                                    (Task 5)
  icons/icon.svg                   the drawing the icons are made from                          (Task 5)
  scripts/render-icons.mjs         draws the PNG icons from icon.svg (run by hand)              (Task 5)
  scripts/make-scan-fixtures.mjs   makes the e2e photos (run by hand)                           (Task 7)
  src/touch.ts                     isTouchFirst                                                 (Task 3)
  src/uploadKey.ts                 newUploadKey                                                 (Task 6)
  src/scan/orientation.ts          readJpegInfo, browserTurnsPhotos                             (Task 6)
  src/scan/geometry.ts             scaledSize, uprightSize, pageBox                             (Task 6)
  src/scan/prepare.ts              preparePhoto (browser drawing; tested in e2e)                (Task 6)
  src/scan/makePdf.ts              makeScanPdf, scanFileName (pdf-lib, loaded on demand)        (Task 6)
  src/components/ScanPages.tsx     the Scan pages step                                          (Task 7)
  src/components/AppBar.tsx        Menu on a phone                                              (Task 2)
  src/components/Dialog.tsx        sheet on a phone, keyboard-aware                            (Task 3)
  src/components/FileDrop.tsx, AddDocumentDialog.tsx, ReceiptFiles.tsx                          (Task 7)
  src/demo/samplePage.ts           an invented page drawn in the browser                        (Task 8)
e2e/
  phone.ts                         phone layout checks                                          (Task 2)
  phone-layout.spec.ts             every screen at 390 and 320 wide                             (Tasks 2 to 4)
  phone-scan.spec.ts               the scan journeys                                            (Tasks 7, 9)
  fixtures/                        page-1.jpg, page-2.jpg, page-exif6.jpg, page-huge.jpg, photo.heic (Task 7)
playwright.config.ts               computer, phone and small-phone projects                     (Task 2)
docs/checklists/plan-2-owner-checklist.md                                                         (Task 9)
```

---

### Task 1: Scans and safe retries on the server

**Models:** implementer Opus, high; reviewers Opus, high: the documents upload route, originals and a migration.

**Files:**
- Create: `packages/shared/src/limits.ts`; `apps/server/src/db/migrations/0008_upload_keys.sql` (and its snapshot); `apps/server/src/modules/documents/scan.ts`, `upload-key.ts`, `upload.test.ts`
- Modify: `packages/shared/src/schemas.ts`, `schemas.test.ts`, `api-types.ts`, `messages.ts`, `messages.test.ts`, `index.ts`; `apps/server/src/db/schema.ts`; `apps/server/src/modules/files/store.ts` (takes `MAX_UPLOAD_BYTES` from shared and still exports it), `files/store-original.ts`; `apps/server/src/modules/documents/routes.ts`, `service.ts`; `apps/server/src/modules/bundles/pdf.ts` (`MAX_IMAGE_PIXELS` keeps its name and takes its value from the shared `MAX_PHOTO_PIXELS`, so the phone and the combined PDF use one number), `pdf.test.ts`; `docs/BACKEND_SCHEMA.md`

**Interfaces:**
- Produces:
  - `limits.ts`: `MAX_UPLOAD_BYTES = 50 * 1024 * 1024`, `MAX_SCAN_PAGES = 50`, `MAX_PHOTO_PIXELS = 100_000_000` (no side effects; plain constants).
  - `schemas.ts`: `uploadSource = z.enum(['upload', 'scan'])`; every `uploadMeta` kind gains `source: uploadSource.optional()` (missing means `upload`) and `uploadKey: z.uuid().optional()`. `email` is not in the enum: only the server (Plan 4) ever records it.
  - `api-types.ts`: `type UploadResult = { document: DocumentDto; alreadySaved?: true }`.
  - `messages.ts`:
    - `SCAN_TOO_MANY_PAGES_MESSAGE = 'A scan can have at most 50 pages.'`
    - `SCAN_UNREADABLE_MESSAGE = 'This scan could not be read. Please scan the pages again.'`
    - `SCAN_NOT_PDF_MESSAGE = 'A scan must be sent as a PDF.'`
    - `UPLOAD_KEY_REUSED_MESSAGE = 'This upload was already used for a different file. Close the window and add the document again.'`
  - `checkScan(buf: Buffer): Promise<{ pages: number }>` in `documents/scan.ts`. It refuses with `VALIDATION`:
    - a file the sniff does not call `application/pdf`: `SCAN_NOT_PDF_MESSAGE`
    - a file pdf-lib cannot load, or one whose trailer names an `/Encrypt` dictionary (`PDFDocument.load(buf)` without `ignoreEncryption`): `SCAN_UNREADABLE_MESSAGE`
    - 0 pages: `SCAN_UNREADABLE_MESSAGE`
    - more than `MAX_SCAN_PAGES` pages: `SCAN_TOO_MANY_PAGES_MESSAGE`

    It only reads the bytes.
  - `lockUploadKey(tx, ctx, key)`: advisory lock on `upload-key:<orgId>:<key>`, held to the end of the transaction. `findUpload(tx, ctx, key): Promise<DocRow | undefined>`: this organization's document with that key, whatever its location.
  - `storeOriginal` returns a branded `StoredOriginal` (the type `putFile` returns plus a brand), and `createDocument` accepts only that. A caller can no longer pass a file saved without the content lock. This resolves the Plan 1 carry-over "consider making `createDocument` accept only a locked stored file".
  - `createDocument(tx, ctx, file: StoredOriginal, originalName, meta, origin?: DocumentOrigin)`, where `type DocumentOrigin = { source: 'upload'; uploadKey?: string } | { source: 'scan'; pages: number; uploadKey?: string } | { source: 'email' }` (the last is for Plan 4; nothing uses it yet). The default is `{ source: 'upload' }`. It records `source` and `upload_key`. `meta.source` and `meta.uploadKey` are read by the route, never by `createDocument`.
  - The audit summary for a scan ends with ` (scanned, 3 pages)` (` (scanned, 1 page)` for one page). Example: `Ana added invoice 100 from Permobil (scanned, 3 pages)`, or `Ana filed credit memo CM-7 from Permobil directly, no payment: refunded to our credit card (scanned, 1 page)`. Its `after` gains `pages: 3`. `auditView` already carries `source`.
  - `POST /api/documents` answers `UploadResult`. In order:
    1. role
    2. read the parts as today
    3. `uploadMeta.parse`
    4. when `source` is `scan`, `checkScan(file)`
    5. the early `putFile` refusal, as today
    6. one transaction: if `uploadKey`, `lockUploadKey`, then `findUpload`. If found, and its `created_by` is this user and its `sha256` equals the new file's fingerprint, answer `{ document: <that document>, alreadySaved: true }` with no audit entry and no question. If it does not match, refuse `VALIDATION` with `UPLOAD_KEY_REUSED_MESSAGE`. If nothing is found, `storeOriginal`, then `createDocument(…, origin)`.
  - A request that ends in a question (409) stores no row, so the same key works for the answer.

- [ ] **Step 1: Write the failing tests**

```ts
// upload.test.ts
it('stores a scan exactly as sent, marked scan, and names its pages in the audit trail', async () => {
  const bytes = await scanPdf(3);                           // pdf-lib, three pages
  const res = await upload(inv({ vendorName: 'Permobil', source: 'scan', uploadKey: KEY_A }), bytes, 'Scan 2027-01-14 10.32.pdf');
  expect(res.statusCode).toBe(200);
  expect(res.json().document).toMatchObject({ source: 'scan', mime: 'application/pdf', originalName: 'Scan 2027-01-14 10.32.pdf' });
  expect(sha256(await readStored(res.json().document.id))).toBe(sha256(bytes));
  expect(await lastAudit()).toMatchObject({ summary: expect.stringMatching(/\(scanned, 3 pages\)$/), after: expect.objectContaining({ pages: 3, source: 'scan' }) });
});
it('refuses a scan that is not a PDF, storing nothing and adding no row', ...);          // VALIDATION, SCAN_NOT_PDF_MESSAGE
it('refuses a scan it cannot open, and a locked PDF', ...);                              // SCAN_UNREADABLE_MESSAGE
it('accepts a scan of 50 pages and refuses 51', ...);                                    // SCAN_TOO_MANY_PAGES_MESSAGE
it('refuses source "email" from a screen', ...);                                         // 400 VALIDATION
it('treats a request without source as an ordinary upload', ...);                        // source 'upload'
it('answers a repeat with the same upload key with the document it already saved', async () => {
  const first = await upload(rcpt({ uploadKey: KEY_B }), bytes);
  const again = await upload(rcpt({ uploadKey: KEY_B }), bytes);
  expect(again.json()).toEqual({ document: first.json().document, alreadySaved: true });
  expect(await countRows(documents)).toBe(1);
  expect(await countAudit('document.create')).toBe(1);
});
it('answers a repeat that arrives while the first is still saving with the same document', ...); // logic on PGlite; locks on PostgreSQL in Task 9
it('refuses an upload key used again with a different file, or by another person', ...);  // UPLOAD_KEY_REUSED_MESSAGE
it('never finds an upload key of another organization', ...);
it('keeps the key free when the first try ended in a question', ...);                    // 409 VENDOR_NOT_FOUND, then same key + confirmNewVendor: saved once
it('still asks every question for a scan, in the usual order', ...);                     // vendor, duplicate, file with amount, folder
it('stores nothing and adds no row when the upload is cut off part way', ...);           // truncated multipart body
it('refuses a scan from a viewer before reading it', ...);                               // 403
// pdf.test.ts
it('puts a scan's pages into the combined PDF in order, keeping a turned page turned', ...); // receipt scan of 3 pages (page 2 rotated 90) + invoice: 4 pages, rotation 90 on page 2
it('counts every scan page toward the 500-page limit', ...);                             // ten 50-page scans fit; one more page is refused
// schemas.test.ts
it('accepts source and uploadKey on every kind and refuses source "email"', ...);
```

- [ ] **Step 2: Run** `pnpm --filter @manila/server test` and `pnpm --filter @manila/shared test`. Expected: FAIL.
- [ ] **Step 3: Implement.** Migration as in "Migrations and data". Keep `documents/service.ts` under 300 lines (put the route's upload steps in `upload-key.ts` and `scan.ts`, not in `service.ts`). Lock order as in the Global Constraints. Add `upload_key` to `docs/BACKEND_SCHEMA.md` ("a random key the screen sends with an upload, so a repeated request returns the document already saved; unique per organization; never shown").
- [ ] **Step 4: Run** `pnpm -r test && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: scans and safe retries on the upload route`.

### Task 2: The phone frame: top bar, safe areas, sizes

**Models:** implementer Sonnet, medium; reviewers Sonnet, medium.

**Files:**
- Create: `apps/web/src/components/AppBar.test.tsx`, `e2e/phone.ts`, `e2e/phone-layout.spec.ts`
- Modify: `apps/web/index.html`, `apps/web/src/theme.css`, `apps/web/src/components/AppBar.tsx`, `playwright.config.ts`, `CLAUDE.md` ("Commands": the e2e line says it runs the computer and phone journeys)

**Interfaces:**
- `index.html` viewport: `width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content`. Never `maximum-scale` or `user-scalable=no`.
- **Top bar below 720 px:** the product name (a link to Home) and a **Menu** button (`aria-expanded`, `aria-controls`) in one row. The button opens a panel with the same links, then the person's name and **Sign out**. The panel closes when a link is chosen, on Escape (focus back on **Menu**), and on a tap outside it. Opening it moves focus to its first link. At 720 px and wider the bar looks as it does today and the Menu button is not shown. There is one set of links in the page; CSS decides how it is shown, so tests and screen readers find each link once.
- **Safe areas:** the top bar, the main area, the footer, dialogs (Task 3) and fixed bars (Task 4) pad with `max(var(--gutter), env(safe-area-inset-left))` and so on. The footer and fixed bars add `env(safe-area-inset-bottom)`.
- **Sizes:** every `input`, `select` and `textarea` shows text of at least 16 px (`font-size: max(1rem, 16px)` where a box does not already inherit 18 px). `--target` stays 44 px. Long names wrap (`overflow-wrap: anywhere`) instead of widening the page. Never hide sideways overflow on `html` or `body`; fix its cause.
- **Playwright projects** in `playwright.config.ts`, all on the existing Chromium (`browserName: 'chromium'`, the same `executablePath`):
  - `computer`: the existing specs, as today (`testIgnore: /phone-.*\.spec\.ts/`)
  - `phone`: `devices['Pixel 7']`, matching `phone-*.spec.ts`
  - `small-phone`: 320 by 568, `isMobile: true`, `hasTouch: true`, `deviceScaleFactor: 2`, matching `phone-layout.spec.ts` only

  Do not spread an iPhone device descriptor, which would switch the project to WebKit (not installed). Same single server, one worker.
- `e2e/phone.ts`: `expectPhoneFriendly(page)`. It checks:
  - `document.documentElement.scrollWidth <= innerWidth`
  - every visible `button`, `input`, `select`, `summary`, `[role=button]`, and every link inside `nav`, a menu, an action row or the crumb, is at least 44 by 44 pixels (text links inside a sentence are exempt)
  - every visible `input`, `select` and `textarea` has a computed font size of at least 16 px

  It names each element that fails.
- `phone-layout.spec.ts`: signs in, adds a few documents through the screens with long invented names, then calls `expectPhoneFriendly` on Sign in, Home, a Drawer, a Folder, Open Bills, Trash (Filer), and Users and Audit (Admin). It also opens and uses the Menu. Use names that cannot clash between the two phone projects: add the project name to each vendor, for example "Westbrook Orthotic and Mobility Equipment Distributors phone".

- [ ] **Step 1: Write the failing tests**

```tsx
// AppBar.test.tsx
it('opens and closes the Menu, which says whether it is open', ...);       // aria-expanded false → true → false
it('closes the Menu when a link is chosen, and on Escape with focus back on Menu', ...);
it('shows each link once', ...);                                            // getAllByRole('link', { name: 'Open Bills' }).length === 1
```
```ts
// phone-layout.spec.ts (projects phone and small-phone)
test('every screen fits a phone', ...);                 // expectPhoneFriendly on each screen listed above
test('the Menu reaches every screen and closes after a choice', ...);
```

- [ ] **Step 2: Run** `pnpm --filter @manila/web test` and `pnpm e2e`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm -r test && pnpm typecheck && pnpm e2e`. Expected: PASS (the computer journeys unchanged).
- [ ] **Step 5: Commit** `feat: a phone-sized top bar with a Menu, safe areas and readable boxes`.

### Task 3: Dialogs and on-screen keyboards

**Models:** implementer Sonnet, medium; reviewers Sonnet, medium.

**Files:**
- Create: `apps/web/src/touch.ts`, `apps/web/src/touch.test.ts`, `apps/web/src/mobileKeyboards.test.tsx`
- Modify: `apps/web/src/components/Dialog.tsx`, `Dialog.test.tsx`, `theme.css`, `DocumentFields.tsx`, `EditDetailsDialog.tsx`, `FlowQuestions.tsx`, `NewFolderDialog.tsx`, `FolderNameDialog.tsx`, `ReceiptFiles.tsx`, `AddDocumentDialog.tsx`, `apps/web/src/pages/OpenBills.tsx`, `Drawer.tsx`, `Login.tsx`, `Users.tsx`, `e2e/phone-layout.spec.ts`

**Interfaces:**
- `touch.ts`: `isTouchFirst(): boolean` is true when `matchMedia('(pointer: coarse)')` matches. It is safe where `matchMedia` is missing (jsdom: false). `setTouchFirst(value: boolean | null)` is for tests and the demo; null goes back to asking the browser.
- **Dialog on a phone** (below 600 px):
  - a sheet the full height of the visible screen
  - the title at the top; the content scrolls inside it; the `.dialog__actions` row is pinned to the bottom (with the safe area)
  - while it is open it follows `window.visualViewport` (resize and scroll) and sets `--dialog-viewport-height`, so on an iPhone the sheet ends just above the on-screen keyboard and **Save** stays visible
  - when the visible screen shrinks, the box being typed in is scrolled into view (`scrollIntoView({ block: 'nearest' })`)
  - the background does not scroll (`overscroll-behavior: contain` on the sheet; the body is held still)

  Above 600 px the dialog looks as it does today.
- **First focus on a phone:** on a touch-first device a dialog focuses its own box (its title is read out), not the first text box, so the keyboard does not cover the dialog as it opens. An explicit `initialFocus` still wins. On computers nothing changes.
- **The right keyboard for each box** (attributes only; nothing about what is accepted changes):

| Box | Attributes |
|---|---|
| Vendor (Add document, Edit details) | `autoCapitalize="words" autoCorrect="off" spellCheck={false} enterKeyHint="next"` |
| Invoice number, credit memo number, PO number | `inputMode="text" autoCapitalize="characters" autoCorrect="off" spellCheck={false} enterKeyHint="next"` |
| Amounts (`MoneyInput`) | unchanged: `inputMode="decimal"` (`text` for a credit memo, because the iPhone number pad has no minus key); tidies on leaving the box |
| What is it? | `autoCapitalize="words" autoCorrect="off"` |
| Reason (Other, File directly) | `autoCapitalize="sentences"` |
| Find an open bill, Find a vendor folder | `enterKeyHint="search" autoCapitalize="none" autoCorrect="off" spellCheck={false}` |
| Username (Sign in, Users) | `autoCapitalize="none" autoCorrect="off" spellCheck={false}` |
| Folder name (New folder, Rename) | `autoCapitalize="words"` |
| Dates | stay `type="date"` (the phone's date picker) |

- In Add document and Edit details the boxes sit inside a `<form>` whose submit does nothing, so Android's keyboard offers **Next** between boxes and Enter never saves by accident. **Save** stays a plain button, as today.

- [ ] **Step 1: Write the failing tests**

```tsx
// Dialog.test.tsx
it('follows the visible screen height while the keyboard is open', ...);   // fake visualViewport: height 400 → --dialog-viewport-height: 400px
it('scrolls the box being typed in into view when the screen shrinks', ...);
it('focuses the dialog itself, not a text box, on a touch-first device', ...); // setTouchFirst(true)
it('focuses the first control on a computer, as before', ...);
// mobileKeyboards.test.tsx (table-driven over the boxes above)
it('turns off autocorrect and asks for capitals in invoice and PO numbers', ...);
it('asks for words in the vendor box and never autocorrects it', ...);
it('offers Search on the keyboard in the two search boxes', ...);
it('does not save when Enter is pressed in a box', ...);                     // no request sent
```
```ts
// phone-layout.spec.ts
test('Add document fills a phone screen and Save stays reachable', ...);   // 320x568: Save visible after focusing the amount box
test('an amount typed as 11 reads 11.00 after tapping the next box, and is sent as 1100', ...);
```

- [ ] **Step 2: Run** `pnpm --filter @manila/web test` and `pnpm e2e`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm -r test && pnpm typecheck && pnpm e2e`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: dialogs and keyboards that suit a phone`.

### Task 4: Lists on a phone: Open Bills ticks, vendor and letter strips

**Models:** implementer Sonnet, medium; reviewers Sonnet, medium.

**Files:**
- Modify: `apps/web/src/pages/OpenBills.tsx`, `pages/OpenBills.test.tsx`, `components/BillRow.tsx`, `components/LetterStrip.tsx`, `components/FolderMenu.tsx`, `pages/Home.tsx` (only if the sticky Open Bills folder overlaps on a phone), `theme.css`, `e2e/phone-layout.spec.ts`

**Interfaces:**
- **Attach bar.** While at least one bill or credit memo is ticked, a bar shows "1 bill ticked" or "N bills ticked" (credit memos are counted with the bills, as in spec 4.1), followed by **Attach receipt**. Below 720 px it is fixed to the bottom of the screen, above the safe area, and the list gets room underneath so the last bill is never hidden behind it. On computers it stays in the page head, as today. **Attach receipt** exists once in the page. Its `aria-describedby` hint is unchanged. When nothing is ticked, the button stays in the page head with the existing hint.
- **Vendor buttons** below 720 px: one row that scrolls sideways inside itself (the page never does), **All vendors** first, the chosen button scrolled into view. The spec's "row of vendor buttons, each showing that vendor's count" is kept.
- **A to Z strip** (`LetterStrip`) below 720 px: the same sideways-scrolling row.
- **Tick boxes:** the whole 44 by 44 tick area responds to a tap, as today; check it on a phone.
- **Folder menu:** the list opens inside the screen at 320 px (it already opens upwards; make sure it never runs off the left edge).
- **Home on a phone:** the Open Bills folder sits above the drawers and stays in view while scrolling (spec 4.6). It must not cover a drawer's link when the page is scrolled to the end; adjust only if the e2e check finds an overlap.

- [ ] **Step 1: Write the failing tests**

```tsx
// OpenBills.test.tsx
it('says how many bills are ticked next to Attach receipt', ...);           // "2 bills ticked"; one Attach receipt button
it('counts a ticked credit memo with the bills', ...);
it('shows no ticked line when nothing is ticked', ...);
```
```ts
// phone-layout.spec.ts
test('Attach receipt is in reach at the bottom while bills are ticked far down the list', ...); // scroll to the last bill, tick it, tap the bar
test('the vendor row scrolls sideways and the page does not', ...);         // 8 vendors with long names
test('the A to Z strip and folder menu stay on screen at 320 wide', ...);
```

- [ ] **Step 2: Run** `pnpm --filter @manila/web test` and `pnpm e2e`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm -r test && pnpm typecheck && pnpm e2e`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: Open Bills, vendor buttons and the A to Z strip on a phone`.

### Task 5: Home-screen icon

**Models:** implementer Sonnet, medium; reviewers Sonnet, medium.

**Files:**
- Create:
  - `apps/web/icons/icon.svg`
  - `apps/web/scripts/render-icons.mjs`
  - `apps/web/public/manifest.webmanifest`
  - `apps/web/public/icons/icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon.png` (180 by 180), `favicon.svg`
  - `apps/web/src/manifest.test.ts`
- Modify: `apps/web/index.html`, `apps/web/package.json` (dev dependency `sharp`, the same version as the server's; script `icons`), `apps/web/vite.config.ts` (`publicDir: false` in demo mode), `apps/web/src/build.test.ts`, `apps/server/src/lib/web.test.ts`, `CLAUDE.md` ("Commands": `pnpm --filter @manila/web icons` redraws the icons after `icon.svg` changes)

**Interfaces:**
- `manifest.webmanifest`:
  - `id: "/"`, `start_url: "/"`, `scope: "/"`
  - `name` and `short_name`: `"Manila"` (the working name, equal to `PRODUCT_NAME`)
  - `display: "minimal-ui"` (owner question 1)
  - `background_color: "#e7e3da"`, `theme_color: "#2f363c"`
  - `icons`: 192 and 512 (`purpose: "any"`), and 512 (`purpose: "maskable"`)

  No `serviceworker`, no `shortcuts`, no outside addresses.
- `index.html` adds `<link rel="manifest" href="/manifest.webmanifest">`, `<link rel="icon" href="/icons/favicon.svg" type="image/svg+xml">`, `<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">` and `<meta name="apple-mobile-web-app-title" content="Manila">`. It does not add `apple-mobile-web-app-capable`; that belongs to the full-screen answer to owner question 1.
- **The icon:** a manila folder (body `#EBD59C`, tab `#E3C87F`) on the top-bar colour `#2F363C`, plain shapes and no lettering, so a new product name needs no new icon. The maskable version keeps the folder inside the middle 80 per cent. The PNGs are drawn from `icon.svg` by `render-icons.mjs` (sharp) and committed. The script is run by hand, never during a build.
- **The server** serves them from `apps/web/dist` as today: `/manifest.webmanifest` as `application/manifest+json` with `Cache-Control: no-cache`, and the icons as PNG. No server code changes are expected. If the type is wrong, set it in `lib/web.ts` `setHeaders`.
- **No service worker:** the built app contains no `serviceWorker` registration, and `/sw.js` is a 404.
- **If the owner chooses the full-screen app look** (question 1, option B): set `display` to `standalone`, add `apple-mobile-web-app-capable`, and in that mode open documents in the same window (an iPhone home-screen app keeps its own sign-in, so a document opened in a new Safari tab would not be signed in). That is a follow-up task, not part of this plan.

- [ ] **Step 1: Write the failing tests**

```ts
// manifest.test.ts (node environment)
it('names the app with PRODUCT_NAME, and index.html and the Apple title agree', ...);
it('lists 192, 512 and maskable 512 icons that exist and have those sizes', ...); // PNG IHDR width and height
it('has no outside address, no service worker and opens as minimal-ui', ...);
// build.test.ts
it('builds no service worker and registers none', ...);
// lib/web.test.ts
it('serves the manifest as application/manifest+json, re-checked every time', ...);
it('serves the icons and answers 404 for /sw.js', ...);
```

- [ ] **Step 2: Run** `pnpm --filter @manila/web test` and `pnpm --filter @manila/server test`. Expected: FAIL.
- [ ] **Step 3: Implement.** Run `pnpm --filter @manila/web icons` once and commit the PNGs.
- [ ] **Step 4: Run** `pnpm -r test && pnpm typecheck && pnpm --filter @manila/web build:demo`. Expected: PASS, and `apps/web/dist-demo` still holds only `index.html`.
- [ ] **Step 5: Commit** `feat: a home-screen icon for phones`.

### Task 6: Scan building blocks: upright photos, page sizes, the scan PDF

**Models:** implementer Opus, high; reviewers Opus, high: it makes the file that becomes the original.

**Files:**
- Create: `apps/web/src/uploadKey.ts`, `uploadKey.test.ts`; `apps/web/src/scan/orientation.ts`, `orientation.test.ts`, `geometry.ts`, `geometry.test.ts`, `prepare.ts`, `makePdf.ts`, `makePdf.test.ts`
- Modify: `apps/web/package.json` (dependency `pdf-lib`, the same version as the server's), `apps/web/src/build.test.ts`

**Interfaces:**
- `newUploadKey(): string`: a version-4 UUID made with `crypto.getRandomValues` (works on plain HTTP), accepted by the server's `z.uuid()`.
- `orientation.ts`:
  - `readJpegInfo(bytes: Uint8Array): { width: number; height: number; orientation: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 } | null` reads the stored size from the frame header and the EXIF orientation tag (1 when there is none), in both byte orders. It reads only the header and never decodes the picture. It returns null for something that is not a JPEG.
  - `browserTurnsPhotos(): Promise<boolean>` decodes a built-in 2-by-1 pixel JPEG tagged orientation 6 and answers true when the result is 1 by 2. It runs once and the answer is kept.
- `geometry.ts` (pure):
  - `uprightSize(width, height, orientation)` swaps the sides for orientations 5 to 8
  - `scaledSize(width, height, longEdge = 3000)` scales down so the longer side is at most `longEdge`, never up, and rounds
  - `uprightTransform(orientation, width, height)` gives the drawing steps that put a picture upright
  - `pageBox(width, height)` fits the picture inside a US Letter page in its own direction: 612 by 792 points for a tall picture, 792 by 612 for a wide one, keeping its proportions (1500 by 2000 gives 594 by 792)
- `prepare.ts` (browser only, checked in the e2e of Tasks 7 and 9): `preparePhoto(file: File): Promise<ScanPage>`, with `type ScanPage = { id: string; jpeg: Uint8Array; width: number; height: number; turn: 0 | 90 | 180 | 270; thumbnail: string }`. The steps:
  1. `readJpegInfo`. A photo over `MAX_PHOTO_PIXELS` is refused before decoding: `PhotoError` "This photo is too large to prepare on the phone. Take it again with the camera's normal setting."
  2. Decode with `createImageBitmap`. On failure: `PhotoError` "This photo could not be opened here. Take it again with the camera, or add it with Choose a file instead."
  3. Draw it upright (applying the tag only if `browserTurnsPhotos()` is false) at `scaledSize`, on one drawing surface never larger than 3000 by 3000.
  4. `toBlob('image/jpeg', 0.85)`, then a 240-pixel `data:` thumbnail.
  5. Close the bitmap and release the surface.

  Constants: `SCAN_LONG_EDGE = 3000`, `SCAN_JPEG_QUALITY = 0.85`, `THUMBNAIL_LONG_EDGE = 240`.
- `makePdf.ts`:
  - `makeScanPdf(pages: Pick<ScanPage, 'jpeg' | 'width' | 'height' | 'turn'>[], takenAt: string): Promise<Uint8Array>` loads pdf-lib with `await import('pdf-lib')`, so it is a separate file fetched only when a scan is made. For each page it embeds the JPEG unchanged (`embedJpg`), adds a page of `pageBox(width, height)`, draws the picture to fill it, and sets the page rotation to `turn`. It sets the title `Scan <takenAt>` and producer and creator `Manila`. It adds no text and no fonts.
  - `scanFileName(now: Date): string` gives `Scan 2027-01-14 10.32.pdf` from the phone's local clock. This is a moment, not a calendar date.
- The built-app test (`build.test.ts`) still finds no outside address. If pdf-lib's own help links inside its error messages are found, add exactly those to `ALLOWED` with a comment; any other address fails. Also check that pdf-lib is in its own file, not in the main script.

- [ ] **Step 1: Write the failing tests**

```ts
// orientation.test.ts
it('reads the size and orientation of a tagged JPEG in either byte order', ...);   // headers built in the test
it('reads orientation 1 when there is no tag, and null for a PNG', ...);
it('knows the built-in test picture is tagged 6 and is 2 by 1', ...);
// geometry.test.ts
it('scales 4032 by 3024 to 3000 by 2250 and never enlarges 1200 by 900', ...);
it('swaps the sides for orientations 5 to 8 only', ...);
it('fits a tall picture in a tall Letter page and a wide one in a wide page', () => {
  expect(pageBox(1500, 2000)).toEqual({ width: 594, height: 792 });
  expect(pageBox(2000, 1500)).toEqual({ width: 792, height: 594 });
});
// makePdf.test.ts (node environment)
it('makes one page per photo, in order, each sized to its picture', ...);
it('embeds each JPEG byte for byte, so nothing is compressed twice', ...);         // output contains each input's bytes
it('turns a page by its rotation, not by redrawing it', ...);                      // getRotation().angle === 90; bytes unchanged
it('names the file Scan <date> <time>.pdf from the phone clock', ...);
// uploadKey.test.ts
it('makes a different version-4 UUID each time, without crypto.randomUUID', ...);  // randomUUID deleted in the test
```

- [ ] **Step 2: Run** `pnpm --filter @manila/web test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm -r test && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: the parts of a scan: upright photos, page sizes and one PDF`.

### Task 7: Scan pages inside Add document

**Models:** implementer Sonnet, medium; reviewers Opus, high: it decides what is sent as the original and how a retry is made safe.

**Files:**
- Create:
  - `apps/web/src/components/ScanPages.tsx`, `ScanPages.test.tsx`
  - `apps/web/scripts/make-scan-fixtures.mjs`
  - `e2e/fixtures/page-1.jpg`, `page-2.jpg`, `page-exif6.jpg`, `page-huge.jpg`, `photo.heic` (a copy of `apps/server/src/test/fixtures/photo.heic`)
  - `e2e/phone-scan.spec.ts`
- Modify:
  - `apps/web/src/components/FileDrop.tsx`, `AddDocumentDialog.tsx`, `AddDocumentDialog.test.tsx`, `ReceiptFiles.tsx`
  - `apps/web/src/pages/BundleReceipts.test.tsx` (receipt upload keys)
  - `apps/web/src/config.ts` (the demo hook)
  - the web fakes `apps/web/src/test/cabinet.ts`, `test/bills.ts`, `test/addDocument.ts`
  - `apps/web/package.json` (script `scan-fixtures`)

**Interfaces:**
- **Add document on a touch-first device** (`isTouchFirst()`, or the demo hook): the file box reads "Choose a file, or scan paper with the camera." and offers **Scan with camera** and **Choose a file**. On computers it is unchanged.
- **Scan pages** (one step of the same dialog, titled "Scan pages"; never a second dialog on top):
  - "Take a photo of each page, in order. Lay the page flat in good light and fill the screen with it."
  - **Take a photo** (after the first page: **Take another page**). This is a file box with `accept="image/*" capture="environment"`. It is emptied after each photo so the next one always registers.
  - **Add photos already taken**: `accept="image/*" multiple`, no `capture`.
  - Always shown: "If the camera does not open, allow this browser to use the camera in the phone's settings, or use Add photos already taken."
  - Photos are prepared one at a time, in the order chosen, with "Preparing page 2…" (`role="status"`).
  - A list headed **Pages**. Each page shows its thumbnail (alt "Page 1"), "Page 1 of 3" and four buttons: **Turn**, **Retake**, **Move up** (not on page 1) and **Remove**, labelled for screen readers "Turn page 1", "Retake page 1", "Move page 2 up", "Remove page 1". **Retake** opens the camera and replaces that page. Tapping a thumbnail shows that page larger, with **Close**, to check that it is readable.
  - A photo that cannot be used gives the `PhotoError` sentence (`role="alert"`) and the other pages stay.
  - At 50 pages the two add buttons give way to `SCAN_TOO_MANY_PAGES_MESSAGE`.
  - **Use these pages** (needs at least one page) builds the PDF with `makeScanPdf` and returns to the details with the file box showing "Scan, 3 pages (2.4 MB)" and **Change pages**. Over `MAX_UPLOAD_BYTES` it stays on Scan pages with "These pages come to 52 MB, over the 50 MB limit. Remove some pages, or save them as two documents." **Back** returns to the details and keeps the pages for later.
  - **Choose a file** after a scan replaces the scan (the pages are dropped), and a new scan replaces a chosen file.
  - The pages live only in the dialog's memory; closing the dialog drops them (owner question 5).
- **Sending:** the `AddDocumentDialog` snapshot gains `source` (`'scan'` for a scan) and `uploadKey`. The key is made (`newUploadKey`) whenever a file is chosen or a scan is used, never at Save, so every Save and every answer to a question resends the same bytes with the same key. `send` adds `source` and `uploadKey` to the `meta`.
  - `alreadySaved` gives "This was already saved before the connection dropped. Nothing was added twice." The dialog closes and the lists refresh.
  - A network failure shows the existing message ("Manila could not reach the server. Check your connection and try again.") and keeps everything as it was.
- **Receipt windows** (`ReceiptFiles`): each chosen receipt file gets its own upload key when it is added, and a retry resends it. These windows get no Scan button (owner question 4).
- **Web fakes:** they accept `source` and `uploadKey` on every kind (the `misc` key list too), keep a map from upload key to document, and answer a repeat with `{ document, alreadySaved: true }` and one stored document. They refuse `source: 'email'` with the server's 400 wording.
- **e2e fixtures:** `make-scan-fixtures.mjs` (sharp) writes small JPEGs:
  - `page-1.jpg`, `page-2.jpg`: tall, 1500 by 2000, with large "PAGE 1" or "PAGE 2" lettering
  - `page-exif6.jpg`: pixels stored 2000 by 1500, tagged orientation 6, upright it reads "PAGE 3"
  - `page-huge.jpg`: 8000 by 6000, a plain picture, so the file is small

  It is run by hand and the files are committed.

- [ ] **Step 1: Write the failing tests**

```tsx
// ScanPages.test.tsx (a stand-in for preparePhoto and makeScanPdf is passed in)
it('adds pages in the order chosen and numbers them', ...);
it('prepares one photo at a time', ...);                                   // the second waits for the first
it('turns, retakes, moves up and removes a page', ...);
it('says plainly when a photo cannot be used, and keeps the other pages', ...);
it('stops offering more pages at 50', ...);
it('hands back one PDF named Scan <date> <time>.pdf', ...);
it('stops before sending when the pages come to more than 50 MB', ...);
it('always shows the camera hint and Add photos already taken', ...);
// AddDocumentDialog.test.tsx
it('offers Scan with camera on a phone and not on a computer', ...);
it('sends a scan with source scan and an upload key, and no confirm flag at first', ...);
it('resends the same bytes and key with each answer to a question', ...);  // Which vendor? → Create new vendor
it('keeps the scanned pages when Go back is chosen at a question', ...);
it('files a scanned credit memo directly after "Are you sure?" and "Why?"', ...);
it('sends the same key again after a network failure and says when it was already saved', ...);
it('makes a new key when a different file is chosen', ...);
// BundleReceipts.test.tsx
it('sends an upload key with each receipt file and the same one on a retry', ...);
```
```ts
// phone-scan.spec.ts (project phone)
test('a two-page invoice is scanned and filed through Add document', ...);
// The camera box has capture="environment" and accept="image/*". Take a photo: page-exif6.jpg; Take another page: page-1.jpg;
// Move page 2 up; Turn page 2 once; Use these pages; "Scan, 2 pages"; Invoice details; Save; "Which vendor?": Create new vendor;
// listed in Open Bills. The stored file (fetched from its link, read with pdf-lib): 2 pages; page 1 is page-1.jpg, a tall page,
// rotation 0; page 2 is page-exif6.jpg, a tall page (so its tag was applied exactly once), rotation 90 (the Turn).
test('a photo the phone cannot open is explained and the other pages stay', ...);   // photo.heic in Chromium
```

- [ ] **Step 2: Run** `pnpm --filter @manila/web test` and `pnpm e2e`. Expected: FAIL.
- [ ] **Step 3: Implement.** Scan pages is a step of `AddDocumentDialog` (like the questions, which already replace its contents), so the typed details and the pages survive questions and **Back**. Pass `preparePhoto` and `makeScanPdf` as props with the real ones as defaults, so screen tests can use stand-ins.
- [ ] **Step 4: Run** `pnpm -r test && pnpm typecheck && pnpm e2e`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: scan paper with the phone camera in Add document`.

### Task 8: A scan demo without a camera

**Models:** implementer Sonnet, medium; reviewers Sonnet, medium.

**Files:**
- Create: `apps/web/src/demo/samplePage.ts`
- Modify: `apps/web/src/demo/DemoApp.tsx`, `demo/demo.test.ts`, `apps/web/vite.config.ts` (demo mode: `build.rollupOptions.output.inlineDynamicImports: true`, so pdf-lib stays inside the one file), `apps/web/src/config.ts`, `apps/web/src/components/ScanPages.tsx` (the sample button, shown only when the demo hook gives a sample page)

**Interfaces:**
- `config.ts`: `scanDemo(): { offered: boolean; samplePage: (() => Promise<File>) | null }` and `setScanDemo(...)`. Only the demo calls the setter. In the real app nothing is set and nothing extra is shown.
- `samplePage.ts`: `SAMPLE_PAGE_LINES` (invented text: "Cedar Ridge Supply", "Invoice CR-2044", "Invoice date 2027-01-11", "PO 30215-PM", "Total $318.40") and `drawSamplePage(): Promise<File>`, which draws those lines on a tall white page in the browser and returns it as `sample-page.jpg`. No picture files are added to the build.
- In the demo, Add document always offers **Scan with camera**. Scan pages adds **Use a sample page (demo)**, which adds a drawn page as if it had been photographed. On a phone the real camera works in the demo too. The stand-in server keeps the scan in the page's memory; nothing is sent anywhere.
- The demo hint on the sign-in page adds: "On a computer, try Add document, then Scan with camera and Use a sample page."
- The coordinator rebuilds the demo and republishes it to the **same** private link as before (`Artifact` publish with the existing URL), then gives the owner the link.

- [ ] **Step 1: Write the failing tests**

```ts
// demo.test.ts
it('offers Scan with camera and a sample page in the demo', ...);
it('the sample page names no real vendor and uses plain letters only', ...);   // SAMPLE_PAGE_LINES against REAL_VENDORS
it('builds to one index.html with nothing beside it', ...);                    // vite build --mode demo into a temporary folder
```

- [ ] **Step 2: Run** `pnpm --filter @manila/web test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm --filter @manila/web test && pnpm --filter @manila/web build:demo && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `chore: a scan demo that needs no camera`.

### Task 9: Phone journeys, owner checklist, release `0.3.0-beta`

**Models:** implementer Sonnet, medium; reviewers Sonnet, medium. The final whole-branch review after this task is Opus, high.

**Files:**
- Create: `docs/checklists/plan-2-owner-checklist.md`
- Modify: `e2e/phone-scan.spec.ts`, `e2e/phone-layout.spec.ts`, `CHANGELOG.md`, `package.json` (version `0.3.0-beta`), the tests that expect "Beta 0.2.0", `README.md` (Status), `docs/IMPLEMENTATION_PLAN.md` (status), `docs/DESIGN_BRIEF.md` ("Phone": the Menu, the sheets, Scan pages), `docs/APP_FLOW.md` (the Scan pages step and the Menu)

**Interfaces:**
- **The phone journeys** (`phone-scan.spec.ts`, project `phone`, serial, each with its own invented vendor):
  1. **Scanned invoice** (Task 7's journey). Also: as Admin, the audit trail shows "(scanned, 2 pages)".
  2. **Scanned receipt into a bundle:** scan a two-page receipt (Receipt, amount equal to an open bill). It is listed under Receipts waiting. **Attach to bills**, tick the bill, Create the folder. The bundle's downloaded PDF has the two receipt pages first, then the invoice.
  3. **Huge photo:** `page-huge.jpg` becomes a page whose stored picture is at most 3000 pixels on its longer side (read the embedded image size from the stored PDF with pdf-lib's low-level objects, or check the page box and the file size). The scan saves.
  4. **Offline and back:** with the details filled in, `context.setOffline(true)`, then **Save**: the network message, and the pages and details are still there. Go back online and **Save**: one document.
  5. **Reply lost:** `page.route('**/api/documents', …)` lets the request reach the server (`route.fetch()`), then aborts the reply. The screen shows the network message. **Save** again: "This was already saved before the connection dropped. Nothing was added twice." Open Bills lists the invoice once.
  6. **Viewer on a phone:** no Add document, no Scan with camera, Menu works.
  7. **Home-screen files:** `/manifest.webmanifest` loads and parses; each icon in it loads; the page links the manifest and the Apple touch icon.
- **Real PostgreSQL pass** (PostgreSQL 16, re-run on the Windows server in Plan 7): run the whole server suite once against it. Specifically race two identical uploads with one key (one document, one audit entry, no deadlock). Apply migration 0008 to a database holding Plan 1b data.
- **Clock pass:** run the whole suite with the clock set into December 2026 and January 2027 under several time zones, as at the end of Plans 1 and 1b. The scan file name uses the phone's local time and must not affect any calendar date.
- **Owner checklist:** `docs/checklists/plan-2-owner-checklist.md` with exactly the content below.
- **CHANGELOG** `0.3.0-beta` in plain English: Manila on a phone, the Menu, the home-screen icon, Scan with camera (one PDF per scan, upright pages, Turn, Retake, up to 50 pages), and safe retries. Also say that Android installs fully only after Plan 7's HTTPS.

**Owner checklist content** (write it to `docs/checklists/plan-2-owner-checklist.md`):

```markdown
# Plan 2 owner checklist (version 0.3.0-beta)

Written for the owner. No commands, no code. You need an iPhone and an Android phone if you have both; one is fine if not.

## 1. What Plan 2 does now

- Every screen fits a phone. The links at the top are under a **Menu** button, windows fill the phone screen with their buttons at the bottom, and nothing needs sideways scrolling.
- In Open Bills, while bills are ticked, a bar at the bottom of the phone screen says how many and has **Attach receipt**, so you do not have to scroll back up.
- **Scan with camera** inside **Add document**: take a photo of each page of a paper invoice, receipt, credit memo or other document. Manila keeps the whole scan as one PDF, one page per photo, and files it exactly like a file you chose.
- Each page can be turned, retaken, moved up or removed before you use it. A scan can have up to 50 pages.
- If the phone loses its connection while saving, pressing **Save** again never files a second copy.
- Manila can be put on the phone's home screen with its own icon.

## 2. Part A: on the demo, any time

The coordinator sends you the demo link (invented data only; nothing is saved). Open it on your phone.

1. Sign in as **filer**. Choose **Menu**, then **Open Bills**. Check that nothing on the screen needs sideways scrolling and every button is easy to tap.
2. Tick two bills of the same vendor. A bar at the bottom says "2 bills ticked" with **Attach receipt**. Tap it; the attach window opens. Choose **Cancel**.
3. Choose **Add document**. The window fills the screen. Tap the **Total** box: the number keys appear and the **Save** button can still be reached. Type 11 and tap another box: it reads 11.00.
4. Choose **Scan with camera**, then **Take a photo**. If your phone asks whether the browser may use the camera, allow it. Photograph a printed page lying flat. It appears as "Page 1 of 1". (If the camera does not open inside the demo page, take the photo with the phone's camera app first and use **Add photos already taken**.)
5. Choose **Take another page** and photograph a second page while holding the phone sideways. It should still appear upright. If a page is sideways, choose **Turn** until it is right.
6. Tap a page's picture to see it larger. Small print should be readable. Choose **Close**.
7. Choose **Retake** on page 1 and take it again. Choose **Move up** on page 2, then **Remove** on one page.
8. Choose **Use these pages**. The window says "Scan, 1 page" (or how many you kept). Choose **Invoice**, fill in the details and **Save**. The invoice appears in Open Bills.
9. On a computer, open the same link, choose **Add document**, **Scan with camera** and **Use a sample page (demo)**, and save it the same way.

## 3. Part B: on the real Manila, once it is installed on the office server (Plan 7)

Do these on the office Wi-Fi first, then once away from the office through Tailscale.

1. **Home-screen icon, iPhone:** open Manila in Safari, tap the Share button, then **Add to Home Screen**. The Manila folder icon appears. Tap it: Manila opens (in Safari) and you are signed in as usual.
2. **Home-screen icon, Android:** open Manila in Chrome, open the menu (three dots), then **Add to Home screen** or **Install app**. Over the office Wi-Fi it makes a shortcut; through Tailscale (HTTPS) it installs as an app.
3. **A real scan:** scan a two-page invoice from a real vendor as in Part A, and file it to Open Bills. On a computer, open it from Open Bills: one PDF, two pages, both upright and readable.
4. **A scanned receipt in a bundle:** scan a receipt, save it (it waits under Receipts waiting to be attached), choose **Attach to bills**, tick the bill and attach. Download the bundle: the receipt's pages come first.
5. **Saving with a bad connection:** fill in a scan, turn on **Airplane mode**, and choose **Save**. Manila says it could not reach the server, and your pages and details are still there. Turn Airplane mode off and choose **Save** again. Open Bills shows the invoice once.
6. **Camera refused:** in the phone's settings, take away the browser's camera permission (iPhone: Settings, Safari, Camera; Android: Settings, Apps, Chrome, Permissions). Choose **Scan with camera**, then **Take a photo**. If the camera does not open, the hint on the screen tells you what to do; **Add photos already taken** still works. Give the permission back afterwards.
7. **Many pages:** scan a statement of 10 pages or more. It saves as one document.
8. **Android only:** while taking a page, if the phone returns to Manila with the pages gone (Android sometimes closes the browser while the camera is open), note it for the coordinator; this is question 5 below.

## 4. Checked only by automatic tests, not on a real phone

- The phone layout at the sizes of a small and a large phone, in Chrome's phone mode on a computer (not on a real iPhone).
- The camera step is tested with photo files handed to the camera box, not a real camera.
- The iPhone's own behaviour (Safari, the keyboard covering the screen, HEIC photos from the photo library) is only checked by you, in Parts A and B.

## 5. Questions for you

The six questions in Plan 2's "Questions for the owner" (how the icon opens, cropping, colour, scanning in the receipt windows, keeping pages on the phone, the 50-page limit). The coordinator will ask them in plain words.
```

- [ ] **Step 1: Write the failing tests** (the journeys above in `phone-scan.spec.ts`; anything still missing from `phone-layout.spec.ts`).
- [ ] **Step 2: Run** `pnpm e2e`. Expected: FAIL.
- [ ] **Step 3: Implement** the helpers, the checklist, the CHANGELOG entry, the version and the document updates.
- [ ] **Step 4: Run** `pnpm -r test && pnpm typecheck && pnpm e2e`, the PostgreSQL pass and the clock pass. Expected: PASS.
- [ ] **Step 5: Commit** `chore: release 0.3.0-beta`, then tag `v0.3.0-beta` (local; pushing is the owner's call).

## Questions for the owner

Six questions. The plan builds the recommended answer for each, so nothing waits on them; changing an answer later is a small follow-up.

1. **How should the home-screen icon open Manila?**
   - *A. As a browser page with Manila's icon (recommended).* On an iPhone it opens in Safari; on Android it opens in its own window with a small back and reload bar. Documents open the way they do in the browser today, and you stay signed in the same way.
   - *B. As a full-screen app, with no browser bar.* It looks more like an app. But on an iPhone the icon keeps its own sign-in, separate from Safari, and opening a document from it needs extra work so you are not asked to sign in again.

   Default: A.

2. **Should you be able to crop a page after taking it?**
   - *No crop (recommended).* Fill the screen with the page and use **Retake** if it is not right. This keeps the scan screen simple.
   - *A simple crop box*, dragged with a finger, on each page. This adds one more task.

   Default: no crop.

3. **Should scans keep their colours?**
   - *Keep the colours as photographed (recommended).* Stamps, highlighter, signatures and coloured logos stay visible, and the scan is the truest record of the paper.
   - *A black-and-white "photocopy" look.* Files are smaller and faded receipts can be easier to read, but colour is lost and the page looks less like the paper.

   Default: colour.

4. **Should Scan with camera also be in the receipt windows** (Attach receipt, Add another receipt, Replace receipt)?
   - *No (recommended).* Scan the receipt with **Add document**; it then waits under Receipts waiting to be attached, and **Attach to bills** attaches it. That is one way to do it, in one place. (On a phone, the receipt windows' file box already lets the phone take a single photo, which is kept as a photo.)
   - *Yes.* The same Scan pages step appears in those windows too.

   Default: no.

5. **If the browser closes before you choose Save, should the pages you took be kept on the phone?**
   - *No, nothing is kept on the phone (recommended).* No image of an invoice stays on a phone that could be lost. The cost: Android phones sometimes close the browser while the camera is open, and then the pages taken so far must be taken again.
   - *Yes.* Unsaved pages stay on that phone until they are saved or thrown away.

   Default: no.

6. **Is 50 pages enough for one scan?** It keeps one scan under the 50 MB upload limit with readable pages. Longer paper documents would be scanned as two documents. Default: 50.

## Plan 1 and 1b carry-overs

**Resolved by this plan:**

- **Plans 2 and 4, source:** `createDocument` records `scan` for scans (Task 1). Plan 4 passes `{ source: 'email' }`, which `DocumentOrigin` already allows.
- **Plans 2 and 4, `storeOriginal`:** scans use the existing upload route and `storeOriginal`; there is no new storing path. `createDocument` now accepts only the branded `StoredOriginal`, so a later caller cannot forget the content lock (Task 1).

**Still open, for Plans 3 to 7** (unchanged; see Plans 1 and 1b): the Windows, HTTPS, firewall, database-role, proxy-origin, time-zone, leftover-file and NTFS items (Plan 7); `requireYearOpen` with `FOR SHARE` and Close the year (Plan 5); the Settings screen (Plan 5); logging redaction; the HEIC licence check before any sale (this plan adds no HEIC code to the phone side); dependency upgrades; test speed; the `documents(sha256)` and audit indexes; the Audit page polish; the owner questions from Plan 1b (the **Reset all sign-in waits** button, and remembering a corrected vendor spelling).

## Notes for later plans

- **Plan 3 (reader):**
  - A scan is a PDF holding only pictures: read it with OCR, page by page, on the server.
  - Honour each page's rotation (`/Rotate`), which is how **Turn** is stored.
  - The pages are JPEGs of up to 3000 pixels on the longer side (about 230 to 270 dots per inch for a Letter page).
  - `source: 'scan'` tells the reader to expect pictures rather than text.
- **Plan 4 (Inbox tray):** call `createDocument` with `{ source: 'email' }`. An email attachment has no upload key; repeat protection there comes from the mail item already being "Already filed, waiting to move" (spec 6.6).
- **Plan 7 (server install):**
  - Once Manila is served over HTTPS with a Tailscale certificate, Android installs it as an app and pages become a secure context.
  - Re-run the owner checklist Part B on the real server, over the office Wi-Fi and over Tailscale.
  - Check that the manifest and icons are served with the right type behind Tailscale Serve.
  - If the office should also get the full install on Android, the office phones would open Manila by its Tailscale (HTTPS) name instead of the plain office address; that is a decision for the owner then.

## Carry-overs from reviews

Notes picked up while building this plan. Each belongs to the task named.

- (none yet)
