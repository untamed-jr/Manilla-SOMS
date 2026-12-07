# Manila Plan 2: Phone Layout, iPhone App and Built-in Scanner Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Follow the loop in `AGENTS.md` and the "Lighter review process" in `docs/IMPLEMENTATION_PLAN.md`; pass each subagent the model named in its task.

**Goal:** Every screen is comfortable on a phone (top bar, dialogs, Open Bills with tick boxes, folder pages, on-screen keyboards, safe areas, no sideways scrolling). On an iPhone, Manila can be added to the Home Screen and opens full screen like an app. A paper invoice, receipt or other document of one or more pages can be photographed with the phone; Manila finds the page in each photo, straightens it and trims the background (like the iPhone Notes "Scan Documents"), and files the pages as one PDF through the same **Add document** flow. A scan longer than 50 pages is saved in parts.

**Architecture:** Unchanged. The server owns every rule; the screens show its answers. Three additions run through the plan:

- **A scan is one PDF made on the phone.** The phone finds and straightens each page, turns the pages into one PDF (one page per photo) and sends it through the ordinary `POST /api/documents` request, marked `source: 'scan'`. The server checks it and stores it exactly as received, written once, like any other original. A scan of more than 50 pages is sent as two PDFs, Part 1 and Part 2, each its own document.
- **Manila's own scanner, in the browser, with no outside code.** Finding the page and straightening it is a small purpose-built image routine written for Manila in TypeScript (no OpenCV, no WebAssembly, no outside service). It is a separate file loaded only when the scan screen opens.
- **An upload key makes a retry safe.** Every upload from the screens carries a random key made when the file (or scan part) was chosen. If the reply is lost and the person presses Save again, the server recognises the key and answers with the document it already saved instead of filing a second copy.

**Tech Stack:** As Plan 1b (Node.js 22, pnpm, TypeScript strict, Fastify 5, Drizzle, PostgreSQL 16 / PGlite in tests, Zod, Vitest, React 18, Vite, TanStack Query, pdf-lib, sharp, Playwright). New in the web app: **pdf-lib** as a runtime dependency (already used by the server and the e2e tests), bundled into the web build and loaded only when pages are used; **Manila's scanner** (`apps/web/src/scan/`, our own code, no new library); **sharp** as a web *dev* dependency, used by two small scripts run by hand that draw the home-screen icons and the e2e photo fixtures. No service worker, no outside service, no CDN.

**Spec:** `docs/superpowers/specs/2026-10-06-manila-design.md` (amended October 8, 2026): section 5.1 (sources: "phone camera"; originals never changed), section 10 ("Phones: the same site with a small-screen layout and a home-screen icon. No app store."), section 11.2 (installable web app), section 13 build step 4. The spec is silent on how a scan is prepared and on long scans; the owner's decisions of October 10, 2026 (below) settle both.

**Ends at:** `0.3.0-beta`.

**Coordinator:** Sonnet, medium effort, in a fresh session (see `docs/IMPLEMENTATION_PLAN.md`, "Models and effort"). Each task names the implementer and reviewer models; pass them when spawning subagents ("This switches automatically. You don't need to do anything.").

## Where this plan sits

| Plan | Covers (spec sections) | Status |
|---|---|---|
| 1. Core cabinet | 3, 4.1 to 4.4, 4.6, 5 (except 5.4 reading), 9, 12 | Built, `0.1.0-beta` |
| 1b. Owner changes | Amendments of October 8 | Built, `0.2.0-beta` |
| **2. Phone layout, iPhone app and built-in scanner (this plan)** | 5.1 sources, 10 phones, 11.2 installable web app | Written, 11 tasks |
| 3. Reader | 7, 5.4 suggestions by amount and number | To write |
| 4. Inbox tray | 6 | To write |
| 5. Search, Close the year, archives, settings | 4.4 close, 4.5, 8 | To write |
| 6. Card wallet (first customer only) | 6a | To write |
| 7. Windows Server install, backups, Tailscale | 10 | To write |

## Models and effort

This plan follows the **Lighter review process** in `docs/IMPLEMENTATION_PLAN.md`:

- **Full process** (Opus high implementer; two Opus high reviewers, one for the plan and spec and one for bugs and risk; deliberate-break checks on the delicate rules; a real PostgreSQL run for anything that locks or races) for the upload route and for everything that makes the file that becomes the original: Tasks 1, 6, 7 and 8.
- **Lighter process** (one Sonnet medium implementer, one Sonnet medium reviewer; deliberate-break checks only on money, permission and locking rules) for screens, static files, the demo and release work: Tasks 2, 3, 4, 5, 9, 10 and 11.

| Task | Implementer | Reviewers | Why |
|---|---|---|---|
| 1. Scans, scan parts and safe retries on the server | Opus, high | Two Opus, high | The documents upload route, originals, a migration, a lock |
| 2. The phone frame: top bar, safe areas, sizes | Sonnet, medium | One Sonnet, medium | Screens |
| 3. Dialogs and on-screen keyboards | Sonnet, medium | One Sonnet, medium | Screens |
| 4. Lists on a phone: Open Bills ticks, vendor and letter strips | Sonnet, medium | One Sonnet, medium | Screens |
| 5. Manila as an iPhone app: Home Screen icon, full screen, Back | Sonnet, medium | One Sonnet, medium | Static files and screens |
| 6. Scan building blocks: upright photos, sizes, parts, the scan PDF | Opus, high | Two Opus, high | It makes the file that becomes the original |
| 7. The page finder: finding the page in a photo | Opus, high | One Opus, medium | Hard algorithm; usage budget rules apply (one reviewer) |
| 8. Straightening and trimming: from photo to page | Sonnet, medium | One Opus, medium | Straightforward geometry; the reviewer guards what becomes the original |
| 9. Scan pages inside Add document | Sonnet, medium | One Sonnet, medium (deliberate-break checks on the upload keys) | Screens that use Tasks 6 to 8 |
| 10. A scan demo without a camera | Sonnet, medium | One Sonnet, medium | Demo build only |
| 11. Phone journeys, owner checklist, release `0.3.0-beta` | Sonnet, medium | One Sonnet, medium | Tests and release work |
| Coordinating the plan (the main session) | Sonnet, medium | | The plan carries the decisions |
| Final whole-branch review (after Task 11) | Opus, high | | |

If a Sonnet implementer fails the same task twice, retry it once on Opus, then stop and tell the owner (`AGENTS.md`).

## Decisions made by the owner (October 10, 2026)

The owner answered the questions in the first version of this plan. These are now part of what Manila does.

1. **The Home Screen icon opens Manila full screen on an iPhone** (option B). Add to Home Screen gives a Manila icon that opens with no Safari bar, like an app. It keeps no invoices, lists or documents on the phone (no service worker that stores anything). Honest consequences, written into the owner checklist:
   - On an iPhone the Home Screen app and Safari do not share a sign-in. A person signs in once inside the app. The 30-minute idle sign-out works the same in both. Manila's sign-in lasts while the app is open, so fully closing the app (swiping it away) may also sign the person out.
   - The full-screen look is expected to work over the office's plain HTTP address, but this has not been confirmed on a real iPhone. The owner checklist checks it, and the fallback, if it misbehaves, is a one-line change that makes the icon open Manila in Safari instead.
   - Android: almost no Android users, so no work is spent on Android installing. The manifest stays valid; Android installs it as an app only over HTTPS (Plan 7).
   - Computers: the "install as an app" window in Chrome and Edge needs the secure (HTTPS) address, so it belongs to Plan 7 (see Notes for later plans).
2. **No manual cropping tools; Manila trims the page itself.** The owner wants a real document-scanner experience, like "Scan Documents" in the iPhone Notes app: Manila finds the page in the photo, straightens it (corrects the slant of a page photographed at an angle) and trims the background away automatically. There are no crop handles or corners to drag. If Manila cannot find the page, or the result looks wrong, the person sees the result and chooses **Retake** or **Use the whole photo**.
3. **Colour stays as the paper is.** A colour page stays in colour and a black-and-white page stays black and white. **Rule:** the scanner only straightens and trims. It never changes colours, brightness or contrast, never sharpens, never removes shadows or glare, and never turns a page into black and white.
4. **Manila has its own scanner, built in two stages.**
   - **Stage 1 (this plan):** the person takes each photo with the phone's own camera through the camera box; Manila finds, straightens and trims the page on the phone; the pages go into the same one-PDF scan as before. It works on the office's plain HTTP address today.
   - **Stage 2 (a later plan, after Plan 7):** a live camera view inside Manila that outlines the page as the person aims and takes the photo automatically when the page is steady. A live camera view only works on a secure (HTTPS) address, which Plan 7 provides through Tailscale.
   - The receipt windows (Attach receipt, Add another receipt, Replace receipt) still get **no** scan button: receipts are scanned with **Add document**, then attached from Receipts waiting.
5. **Unsaved pages are not kept if the browser closes.** No image of an invoice stays on a phone that could be lost. On a phone that closes the browser while the camera is open, the pages taken so far must be taken again.
6. **50 pages per scan is enough; longer scans are split.** If a person adds more than 50 pages, the screen saves the scan as **Part 1** and **Part 2**, separate documents of at most 50 pages each. How the parts are filed was decided by the owner on October 10 (option A, below): only an Other document can be saved in parts.

## Questions for the owner

None open. The one question in this plan has been answered.

1. **How should a scan longer than 50 pages be filed?** **Decided by the owner (October 10, 2026): option A.** A total can only belong to one invoice, and an invoice number is checked for duplicates, so one invoice cannot simply be saved twice.
   - *A. Long scans are saved as Other documents only (recommended).* One **Save** asks the usual questions once. Part 1 and Part 2 go into the same folder with the same "What is it?" label, followed by ", part 1 of 2" and ", part 2 of 2" (for example "Statement, part 1 of 2"). An invoice, credit memo or receipt stays at 50 pages at most, and the screen says so plainly. Long paper is almost always a statement or contract, which this covers. Nothing about totals, duplicates or bundles changes.
   - *B. The first part is the invoice, the rest are attachments.* Part 1 is saved as the invoice (or credit memo or receipt) with its number and total; Part 2 is saved as an Other document named "Invoice 100, part 2 of 2" in the vendor's folder for that year. Part 2 would not be in Open Bills or in the bundle's combined PDF. One more task.
   - *C. Each part is filed separately.* The person files Part 1, then Part 2, answering the questions for each. A second invoice with the same number triggers the duplicate question, and the total would be typed twice; easy to get wrong.

   A scan holds at most 100 pages (Part 1 and Part 2), because the phone keeps every page in its memory until **Save**; anything longer is scanned as a new document. This can be raised to three parts if the owner checklist shows phones cope.

   **Decided: A.** Long scans are allowed only for an Other document, saved as Part 1 and Part 2 in one **Save**; an invoice, credit memo or receipt stays at 50 pages.

## Decisions made in this plan, and why

These are technical choices inside the plan.

**D1. Stage 1 uses the phone's own camera through the file box.** The scan screen uses `<input type="file" accept="image/*" capture="environment">`, which opens the phone's camera app and hands back the photo. The alternative, `navigator.mediaDevices.getUserMedia` (a live camera view inside the page), only works in a *secure context*: a page served over HTTPS, or from the same machine (`localhost`). In the office Manila is opened over plain HTTP on the local network (spec 10), so a camera view inside the page would not work there at all. The file box works over plain HTTP and HTTPS alike, gives full-resolution photos with the phone's own focus, flash and "Retake / Use Photo" step, and leaves the camera permission to the phone. Because Manila never calls `getUserMedia` in this plan, the end-to-end tests drive the camera box with Playwright's `setInputFiles` and real photo files.

**D2. Why two stages.** Stage 1 builds and proves the hard part, finding and straightening a page, on still photos that can be tested exactly, and it works today on every address. Stage 2 (a live outline and automatic capture) needs HTTPS, so it cannot work in the office until Plan 7, and it reuses Stage 1's page finder unchanged: the finder works on a small 640-pixel copy of the picture, which is the size of a live camera frame, and is written to take well under a tenth of a second there (D11). Stage 2 would be tested with Chromium's fake camera switches (`--use-fake-device-for-media-stream`, `--use-file-for-fake-video-capture`).

**D3. One scan is one document, stored as one PDF made on the phone.** When the person chooses **Use these pages**, the phone builds one PDF with one page per photo and that PDF becomes the file of the Add document request, marked `source: 'scan'`. The server checks it and stores it with `storeOriginal`, exactly as received and written once, like every other original (spec 5.1). The camera photos themselves are not kept anywhere: what is stored is the scan, as with a paper scanner. Why on the phone:
- What is stored is exactly what the server received, so "stored once, exactly as received" stays literally true.
- The upload request keeps its shape (one file plus `meta`), so a scan passes through the same route, the same questions and the same retry protection as any other file.
- A retry resends the same bytes.

Rejected alternatives: storing each page as its own original under one document (a new table, and changes to download, the Trash, permanent delete, bundles and Permanent documents), and the server finding pages and merging photos itself (the stored file would be something the server produced rather than what it received, the photos would have to be sent and kept as well to stay honest, and the server's processor time is better kept for Plan 3's reading). A one-page scan is also a PDF, so there is one rule. A photo chosen with **Choose a file** is still stored as the photo itself, unchanged, with no page finding.
- **Download:** `GET /api/documents/:id/file` returns the scan PDF, named for example `Scan 2027-01-14 10.32.pdf`.
- **Bundles:** the combined PDF already copies a PDF's pages in order (`bundles/pdf.ts`), so a scanned receipt contributes all its pages, in order, in the receipt's place. Each page counts toward the 500-page bundle limit.

**D4. Preparing each page on the phone** (`scan/prepare.ts`), one photo at a time so phone memory stays low:
1. Read the size from the file's header (JPEG) without decoding. A photo over `MAX_PHOTO_PIXELS` (100 million) is refused before decoding.
2. Decode it with `createImageBitmap`.
3. Draw it upright (D7) on one drawing surface, scaled down so its longer side is at most **4000 pixels** (`SCAN_SOURCE_LONG_EDGE`, never scaled up). That is about a 12-megapixel phone photo at full size and stays well under the iPhone's limit of about 16.7 million pixels per surface.
4. Make a small grey working copy, 640 pixels on the longer side, used only to find the page (Task 7). It is never stored.
5. **Page found:** straighten and trim it (Task 8) into a picture the measured size of the page, scaled down so its longer side is at most **3000 pixels** (`SCAN_LONG_EDGE`), never enlarged. A Letter page that fills three quarters of the photo comes out at about 270 dots per inch, legible and good for Plan 3's reading. **Page not found, or the person chose Use the whole photo:** the upright photo scaled to 3000 pixels on its longer side, as a paper scanner would keep it.
6. Save as a JPEG at quality **0.85** (`SCAN_JPEG_QUALITY`), then a 240-pixel `data:` thumbnail.
7. Close the bitmap and release every drawing surface (set to 0 by 0).

About 0.4 to 1.5 MB per page, so 50 pages fit inside the 50 MB upload limit. The PDF embeds each JPEG byte for byte (pdf-lib `embedJpg` does not re-encode), so every page is compressed only once. **Turn** sets the PDF page's rotation instead of redrawing the picture. Re-encoding drops the photo's hidden details, including the phone's location (GPS), so no location is stored. Thumbnails and the larger "check" view are `data:` images, which the existing Content-Security-Policy (`img-src 'self' data:`) already allows; no `blob:` addresses are used. Nothing is sent to any other service, and there is no OCR here (reading is Plan 3).

Peak memory for one page is about 130 MB on a 12-megapixel photo (the decoded photo, the 4000-pixel surface and the straightened page), released before the next page. If the oldest iPhone in the office struggles (owner checklist), `SCAN_SOURCE_LONG_EDGE` is lowered to 3000, one constant.

**D5. Colour is never changed.** The grey working copy exists only to find the page. The straightened page is made by sampling the colour photo's own pixels (bilinear: each new pixel is a weighted average of the four nearest photo pixels, which is what any resize does). No curve, filter, contrast, brightness, white-balance, sharpening, shadow or glare change is ever applied, and nothing is turned grey or black and white. Tests in Task 8 check that coloured patches keep their colour and a grey page stays grey.

**D6. HEIC: what the plan assumes, and where it is handled.** The in-browser scanner needs a picture the browser can decode.
- **Assumed:** a photo taken through the camera box on an iPhone arrives as a JPEG (Safari hands the page `image.jpg`, converted from the camera's own HEIC). A photo chosen from the iPhone's photo library through a box with exactly `accept="image/*"` is also converted to JPEG by iOS when it is handed to the page. This is iOS's long-standing behaviour, but it has varied between iOS versions (some pass HEIC through when the box asks for `image/heic` by name). So the two scan boxes use exactly `accept="image/*"` and never name HEIC; the ordinary **Choose a file** box keeps naming HEIC, because it stores the file as it is.
- **If a HEIC photo still arrives** (recognised by its `ftyp` brand, as the server's sniff does), the scanner tries the browser's own decoder: Safari 17 and later can open HEIC. If decoding fails (Chrome on Android, older Safari), the screen says "This photo could not be opened here. Take it again with the camera, or add it with Choose a file instead." and the other pages are kept.
- **Not on the phone:** no HEIC decoder is bundled into the web app. It would be large, and the HEIC reader carries the LGPL licence noted in spec 15.3.
- **Not on the server:** the server never converts a scan. It stores originals as received; its HEIC conversion (`heic-convert`, then sharp) is only used when drawing a bundle's combined PDF, as today.
- The owner checklist confirms on a real iPhone that a library photo is accepted by the scanner.

**D7. Orientation.** Phone photos usually carry an orientation tag instead of upright pixels. `scan/orientation.ts` reads that tag from the JPEG header. A one-time check with a tiny built-in test picture tells whether this browser already turns pictures upright when it decodes them (current Chrome and Safari do). The tag is applied only when the browser did not apply it, so a picture is never turned twice. The page finder always works on the upright picture. Paper photographed sideways is put right with **Turn**.

**D8. What the server checks** (the screens hold no rules of their own):
- the role (Admin or Filer)
- the `meta` with Zod: `source` is `upload` or `scan` only (`email` is never accepted from a screen); `uploadKey` is a UUID; `scanPart` only on an Other document and only with `source: 'scan'`
- the content sniff, the 50 MB limit and an empty file, all as today
- for a scan: it must be a PDF; it must open; it must not be locked with a password; it must have 1 to 50 pages
- for a scan part: the label with ", part 1 of 2" added must still fit 80 characters
- every question of Plan 1b, in the same order
- the audit entry in the same transaction, which names the scan, its page count and its part
- `organization_id` on everything, upload keys included

**D9. A retry never files twice.** Mobile connections drop. The screen makes a random `uploadKey` when a file is chosen or when **Use these pages** makes a scan (one key per part), and sends it with every attempt for that file, including the repeats after questions. The server stores it on the new document (unique per organization). When a request arrives with a key that already has a document, the server saves nothing and changes nothing. It answers `{ document, alreadySaved: true }` with the earlier document, and the screen says "This was already saved before the connection dropped. Nothing was added twice." A key sent with a different file, or by a different person, is refused. A request that ended in a question saved nothing, so its key is still free. The key is made with `crypto.getRandomValues`, because `crypto.randomUUID` exists only on HTTPS pages.

**D10. Questions and dollar boxes are unchanged.** A scan goes through the same `AddDocumentDialog`, `DocumentFields`, `MoneyInput` and `useConfirmFlow` as any other file:
- The flow's snapshot holds the scan PDF, `source`, `uploadKey` and `scanPart`, so every answer resends the same bytes and the same key.
- **Go back** at a question leaves the dialog and the scanned pages as they were.
- The first request never carries a confirm flag.
- A scan in two parts sends Part 1, then Part 2, each through the same flow with its own key; a question is asked where it arises.
- `MoneyInput` keeps tidying on leaving the box ("11" becomes "11.00"). On a phone that happens when the person taps another box or **Save**.

**D11. The page finder: purpose-built in TypeScript, not OpenCV.js.**

| | OpenCV.js | Manila's own finder (chosen) |
|---|---|---|
| Download | about 8 to 10 MB for the standard build (the WebAssembly is packed inside the script), 3 MB or more compressed; a trimmed custom build is still about 2 to 3 MB and needs its own compiler toolchain to make and update | about 15 to 25 KB of script (about 6 to 9 KB compressed), budget 40 KB in the build test |
| Start-up | compiling the WebAssembly takes one to several seconds on a phone, every time the scan screen opens | none |
| Security policy | needs `'wasm-unsafe-eval'` added to the Content-Security-Policy | no change |
| Demo | the one-file demo would grow from about 0.7 MB to over 10 MB | grows by a few KB (plus pdf-lib, Task 10) |
| Testing | a large library run as a black box | small pure functions on plain number arrays, tested in Node with exact synthetic pictures |
| Quality | more tools available, but the same classic method underneath | the classic method (edges, outline, four corners), tuned for paper on a table |

The finder (Task 7) works on the 640-pixel grey copy: blur, edge detection (Canny), joining small gaps, then two independent ways to find a four-cornered outline (along the strongest edges, and the brightest large area, because paper is almost always lighter than the table), a score for each candidate (size, square-ish corners, how much of each side lies on a real edge), and a final fit of each side to its edge for accuracy. When nothing scores well enough, it says so rather than guess. The straightener (Task 8) computes the perspective mapping from the four corners to a rectangle and fills the new page by sampling the photo, in strips, giving the screen a chance to update between strips. Both are plain TypeScript working on `Uint8Array`s, with no browser drawing calls, so every case is tested in Node.

**Loading:** the scanner (`scan/scanner.ts` and what it imports) is its own file, loaded with `import()` only when the Scan pages step opens; the Scan pages screen itself is loaded with `React.lazy` at the same moment, and pdf-lib is loaded only when **Use these pages** is chosen. The rest of the app does not load or wait for any of it. The build test checks that the main script contains neither the scanner nor pdf-lib, and that the scanner file stays under 40 KB.

**Demo:** the demo build puts everything inside its one file (`inlineDynamicImports`), so it grows by pdf-lib (about 400 to 500 KB) and the scanner (a few KB): from about 0.7 MB to about 1.3 MB. The demo test keeps it under 2 MB.

**D12. Honest quality expectation.** Stage 1 should do well on a flat page on a plain, darker surface in even light: it finds the page, straightens it and trims the background. It will not be as polished as Apple's own scanner, which uses machine-learning page detection, several frames, and image clean-up (shadow and glare removal, whitening) that the owner's colour rule rules out anyway. Expect it to struggle with a white page on a white table, very busy backgrounds, a page partly outside the photo, fingers over a corner, and strong glare across an edge; in those cases it says it could not find the page and offers **Use the whole photo** or **Retake**, rather than cutting off part of the page. A curled or crumpled page is straightened by its outline only; the curl itself stays. Glare and shadows stay as photographed.

**D13. The iPhone app (full screen).** A web app manifest (`manifest.webmanifest`, `"display": "standalone"`), icons, the Apple touch icon and the Apple meta tags (`apple-mobile-web-app-capable`, `apple-mobile-web-app-status-bar-style` `black-translucent`, `apple-mobile-web-app-title`) are added. There is **no service worker**, so nothing is stored on the phone for offline use: no lists, no documents, no invoice images. In full-screen mode there is no browser bar, so:
- **Back:** the top bar shows a **Back** button on every page except Home and Sign in. It goes back within Manila, or to Home when there is nothing to go back to. The product name in the top bar still goes Home.
- **Opening a document or bundle PDF:** in full-screen mode it opens in the same window instead of a new tab, because a new tab would open outside the app, where the person is not signed in. The iPhone shows the PDF or picture with its own viewer; the person returns with the iPhone's swipe from the left edge. This is to be confirmed on a real iPhone (owner checklist); if the swipe does not bring the person back, the follow-up is a document page inside Manila with its own Back button (Notes for later plans).
- **Links to other sites:** Manila's screens have none, so nothing can leave the app.
- **The camera box** works the same in full-screen mode (owner checklist).
- **Keyboard and safe areas:** as in Safari (Tasks 2 and 3); with the translucent status bar the top bar pads by `env(safe-area-inset-top)` so the clock and battery never cover it.
- **Refreshing:** there is no reload button; lists already refresh when the app comes back to the front (TanStack Query refetches on focus, `staleTime` 30 seconds).
- **How to add it:** on an iPhone or iPad in Safari (not already in the app), the Sign in page shows "Tip: add Manila to your Home Screen to open it like an app. In Safari, tap the Share button, then Add to Home Screen." Nothing is stored to remember it.

**D14. Phone layout.** The screens are already mostly narrow-first (44 px targets, a 16 px gutter, 18 px body text). This plan adds:
- a **Menu** button in the top bar below 720 px
- dialogs as full-height sheets below 600 px, with their buttons kept above the on-screen keyboard
- room for the safe areas (`viewport-fit=cover` and `env(safe-area-inset-*)`, the top one included)
- at least 16 px text in every box, so iPhones do not zoom in on a box being typed in
- the right on-screen keyboard for each box
- one sideways-scrolling row for vendor buttons and for the A to Z strip
- a bar at the bottom of Open Bills with **Attach receipt** while bills are ticked
- no sideways page scrolling down to 320 px wide

Pinch zoom is never switched off. **Scan with camera** is offered where touch is the main way of pointing (phones and tablets: `(pointer: coarse)`); computers keep **Choose a file** and drag and drop.

**D15. Long scans in parts** (owner decision 6; question 1 decided by the owner: option A).
- Pages 1 to 50 are Part 1 and pages 51 to 100 are Part 2 (`MAX_SCAN_PAGES = 50`, `MAX_SCAN_PARTS = 2`). When page 51 is added, the screen says "This scan will be saved as Part 1 and Part 2. Only an Other document can be saved in parts." and the page list shows the headings **Part 1** and **Part 2**.
- At 100 pages the add buttons give way to "A scan can have at most 100 pages, saved as Part 1 and Part 2. Use these pages, then scan the rest as a new document."
- **Use these pages** builds one PDF per part, one after the other, each with its own upload key, and each checked against the 50 MB limit.
- With more than 50 pages and Invoice, Credit memo or Receipt chosen, the screen says "An invoice, credit memo or receipt can have at most 50 pages. Remove pages with Change pages, or choose Other document to save this scan as Part 1 and Part 2." and sends nothing. The server refuses it anyway (51 pages in one PDF, or `scanPart` on those kinds).
- With Other document, the "What is it?" box allows 67 characters (80 minus ", part 1 of 2") and the screen shows how the parts will be named. One **Save** sends Part 1 then Part 2, each with `scanPart: { index, of }` and the same folder and label. The server stores the label as `"<label>, part 1 of 2"` (`partLabel` in `packages/shared`), so lists and the audit trail name each part: for example `Ana added the document Statement, part 1 of 2 (scanned, 50 pages)`, with `after.part = { index: 1, of: 2 }`. File names: `Scan 2027-01-14 10.32, part 1 of 2.pdf`.
- If Part 1 saves and Part 2 does not, the screen says "Part 1 was saved. Part 2 was not saved: Manila could not reach the server. Check your connection and try again." **Save** then sends only the parts not yet confirmed; a part whose reply was lost comes back as already saved. All saved: "Saved as Part 1 and Part 2."

## Global Constraints

Everything in Plan 1's and Plan 1b's Global Constraints still holds. In particular, and in addition:

- **Originals are never modified.** Stored files are written once and only read after that. A scan is stored as the one PDF the phone sent (one per part), through `storeOriginal`, never rewritten, never merged with anything; finding, straightening and Turn all happen on the phone before it is sent. Bundles stay lists of documents; the combined PDF is built on request and never stored.
- **The scanner never changes colours** (D5). It straightens and trims only.
- **The server enforces every rule and permission.** The screens hold none. The page limit (50), the part limit (2), the size limit (50 MB) and the picture limit live in `packages/shared/src/limits.ts` so the screen can stop early with the same numbers, but the server refuses anything over them whatever the screen did.
- **Every change writes an audit entry in the same database transaction.** A replayed upload (D9) changes nothing and writes nothing. Audit entries never contain passwords or card details.
- **Money is integer cents. Calendar dates are `YYYY-MM-DD` strings.** Never build a `Date` from a calendar date. (The scan's file name uses the phone's clock for "when it was taken"; that is a moment, not a calendar date.)
- **Every table except `organizations` has `organization_id`, and every query filters by it**, the upload-key lookup included.
- **Manila never files, moves or deletes an email on its own.** (Nothing in this plan touches mail.)
- **Nothing leaves the server.** No photo, invoice, receipt or card detail is sent to an outside service, including AI services. The scanner, pdf-lib and every other library are bundled and served by Manila's server; the built-app test refuses any outside address. No service worker; nothing is kept on the phone after the dialog closes.
- **The card wallet** is untouched; nothing here imports it or adds to it.
- **No secrets in the repository.**
- **Zod validates every request.** New fields: `source` and `uploadKey` on every `uploadMeta` kind; `scanPart` on the Other document kind.
- **Confirm flags answer only their own question.** An upload key is not a confirm flag: a new key runs every check; a known key only reports what was already saved.
- **Lock order** (Plan 1b, extended): upload-key advisory lock → content lock → vendor-key advisory lock → bundle row → document rows in id order → invoice-key advisory lock → vendor-folder advisory lock → folder-name advisory lock → folder rows.
- **The screen asks before it confirms.** First requests carry no confirm flag; web tests assert the body of the first request, scans and parts included.
- **Test first.** Write the failing test, watch it fail, write the code, watch it pass. Layout work is tested in the browser (Playwright, Chromium with phone emulation) because jsdom has no layout. The page finder and straightener are tested in Node on synthetic pictures whose true corners are known.
- **One task per commit**, with a `feat:`, `fix:`, `test:`, `chore:` or `docs:` prefix and the attribution lines from the session.
- **Plain-English wording**, matching the spec where the spec has words; new sentences are given exactly in each task.
- **Invented sample names use plain letters only**, no accents (e2e vendors, demo data, fixtures).
- **The demo build (`apps/web/src/demo`) keeps working** as one self-contained file, and gets a scan demo that needs no camera (Task 10).
- **Existing end-to-end journeys** (`e2e/core.spec.ts`, `e2e/owner-changes.spec.ts`) keep running at computer size, unchanged.

## Review Focus

1. **The stored scan is the file the phone sent, unchanged.** Its fingerprint equals the fingerprint of the bytes sent; building a bundle PDF leaves it byte-identical; Turn does not re-encode a page (the JPEG bytes appear unchanged inside the PDF). Tests in Tasks 1 and 6.
2. **A retry never files twice.** A reply lost after the server saved (the browser sees a network failure), a Save pressed again after going offline and back, a double tap, two identical requests arriving together: one document, one audit entry, and the screen says it was already saved. A key from another organization is never found. A key reused with another file, or by another person, is refused. A request that ended in a question leaves the key free. Each part has its own key; Part 1 saved and Part 2 lost resends only what is needed. Tests in Tasks 1, 9 and 11 (PostgreSQL run in Task 1 and again in Task 11).
3. **Finding the page** (Task 7, on synthetic pictures with known corners; Task 11 on photo fixtures; the owner checklist on real paper). When the finder says it found the page, every corner is within 3 per cent of the picture's diagonal of the true corner; otherwise it says it did not find it. It must never claim a wrong outline. The cases:
   - a white page on a dark table: found
   - glare across one edge: found, or not found; never wrong
   - a curled or bowed page: found by its corners
   - a page partly outside the photo: not found, with the "outside the photo" hint
   - two pages in view: one of them, or not found; never an outline around both
   - a thermal-paper receipt (long and narrow, low contrast) on a lighter table: found when the contrast allows, otherwise not found
   - a white page on a white table, a blank picture, noise only, a page that fills less than 15 per cent of the photo: not found
4. **Straightening never changes colours** (D5): coloured patches keep their colour, a grey page stays grey, no value goes outside the photo's own range, and grid lines come out straight. Tests in Task 8.
5. **Huge photos and memory.** A 48-megapixel photo becomes a page whose longer side is at most 3000 pixels. A photo over 100 megapixels is refused on the phone with a plain message, without being decoded. Pages are prepared one at a time and every drawing surface is released. Tests in Tasks 6, 8 and 11; the oldest iPhone in the office on the owner checklist.
6. **Wrong orientation.** Photos tagged 3, 6 and 8 come out upright exactly once, whether or not the browser applies the tag itself, and the page finder sees the upright picture. A turned page stays turned in the stored PDF and in the bundle's combined PDF. Tests in Tasks 6, 8 and 11 (and Task 1 for the bundle).
7. **HEIC.** A HEIC photo the browser cannot open gives "This photo could not be opened here. Take it again with the camera, or add it with Choose a file instead." and the other pages are kept. The scan boxes accept exactly `image/*`. **Choose a file** still stores a HEIC as it is. Tests in Tasks 9 and 11; the owner checklist checks a library photo on a real iPhone.
8. **Many pages and parts.** 50 pages are accepted and 51 are refused by the server in one PDF. The screen splits at 51 into Part 1 and Part 2, stops at 100, allows parts only for an Other document, and the server refuses `scanPart` on any other kind, without `source: 'scan'`, or with a label too long for the part number. Pages adding up to more than 50 MB in one part are stopped on the phone before sending. A bundle counts every scan page toward 500. Tests in Tasks 1, 6 and 9.
9. **Upload interrupted.** A request cut off part way stores no document and no audit entry. The screen keeps every page and every typed detail, and Save sends the same file and key again. Tests in Tasks 1, 9, 11.
10. **Same photo twice.** The same picture taken twice in one scan simply gives two pages; both are visible and one can be removed. The same paper scanned again as a new document is a new file: an invoice or credit memo still gets the possible-duplicate question by its number. Tests in Tasks 9 and 11.
11. **The camera does not open or is refused.** With the file box, the phone handles the camera permission, and Manila cannot tell whether the camera was refused. The hint and **Add photos already taken** are therefore always shown, and the owner checklist has the person deny the camera once. Tests in Tasks 9 and 11.
12. **Lazy loading.** The main script contains neither the scanner nor pdf-lib; the scanner file is under 40 KB; nothing scan-related is fetched until Scan pages opens. Tests in Tasks 8 and 11.
13. **The iPhone app.** The manifest says `standalone`; the Apple meta tags are present; in full-screen mode every page except Home and Sign in shows **Back**, and document and bundle links open in the same window; there is no service worker and no `navigator.serviceWorker` call. Tests in Task 5 and 11; the full-screen look over plain HTTP, the swipe back from a document, the camera box and the separate sign-in are owner checklist steps.
14. **iPhone Safari quirks:**
    - every camera photo is named `image.jpg`
    - the camera box must be emptied after each photo, or choosing the same photo again does nothing
    - `crypto.randomUUID` is missing on HTTP
    - drawing surfaces are limited to about 16.7 million pixels, and memory is tight
    - `createImageBitmap` lacks the resize options
    - the on-screen keyboard covers fixed bars, and `100vh` is taller than the screen
    - boxes with text under 16 px zoom the page
    - the background can scroll behind a dialog
    - `type="date"` boxes collapse when empty
    - the full-screen app keeps its own sign-in, separate from Safari, and a new tab would leave the app

    Tests where a browser can show them (Tasks 3, 5, 6, 8, 9, 11); the rest are owner checklist steps.
15. **The server's checks for scans.** `source: 'email'` from a screen is a 400. A "scan" that is not a PDF, cannot be opened or is locked is refused with nothing stored and no row. The content sniff still decides the stored type. The audit entry is in the same transaction and names the page count and the part. Tests in Task 1.
16. **The questions with a scan.** The first request has no flag. Each answer resends the same bytes and the same key. **Go back** keeps the pages. A scanned invoice can be filed directly with the "Are you sure?" and "Why?" questions. Tests in Task 9.
17. **Phone layout.** At 320 and 390 pixels wide on every screen:
    - no sideways page scrolling
    - every button, link in a menu or action row, box and tick box is at least 44 by 44 pixels
    - every box shows text of at least 16 px
    - the Menu works by touch and by keyboard
    - a dialog's buttons stay reachable with the keyboard open
    - a Viewer sees no Add document and no scan

    Tests in Tasks 2, 3, 4, 11.
18. **Nothing leaves the server; nothing is kept on the phone.** The built app refers to no outside address. Scanned pages live only in the open dialog's memory. Tests in Tasks 5, 8, 10.
19. **The demo is still one self-contained file**, under 2 MB, and its scan demo works without a camera. Test in Task 10.

## Migrations and data

| Migration | What it does |
|---|---|
| `0008_upload_keys.sql` (Task 1) | Adds `upload_key uuid` (nullable) to `documents`, and a unique index `documents_org_upload_key_idx` on (`organization_id`, `upload_key`) where `upload_key is not null`. |

- Write `schema.ts` first, run `drizzle-kit generate`, check the SQL, and run it again to confirm it reports no changes.
- Additive only: existing rows keep `upload_key` null and nothing is rewritten. Nothing is in production. Task 11 applies it to a real PostgreSQL 16 database that already holds Plan 1b data.
- `upload_key` is never shown to anyone and never put in `DocumentDto` or the audit trail. A permanently deleted document takes its key with it.
- Scan parts need no column: the part is in the label and in the audit entry's `after`.
- `docs/BACKEND_SCHEMA.md` gains the column (Task 1).

## File Structure

New and changed files only. Plans 1 and 1b describe the rest.

```
packages/shared/src/
  limits.ts                        MAX_UPLOAD_BYTES, MAX_SCAN_PAGES, MAX_SCAN_PARTS, MAX_PHOTO_PIXELS (Task 1)
  scan-parts.ts                    partLabel, MAX_PART_LABEL_LENGTH                               (Task 1)
  schemas.ts                       uploadSource, uploadKey on every kind, scanPart on misc        (Task 1)
  api-types.ts                     UploadResult                                                   (Task 1)
  messages.ts                      scan, part and upload-key sentences                            (Task 1)
apps/server/src/
  db/migrations/0008_upload_keys.sql (and snapshot)                                                (Task 1)
  modules/documents/scan.ts        checkScan: PDF, opens, not locked, 1 to 50 pages               (Task 1)
  modules/documents/upload-key.ts  lockUploadKey, findUpload                                      (Task 1)
  modules/documents/upload.test.ts the upload route: scans, parts and retries                     (Task 1)
  modules/documents/routes.ts, service.ts, files/store.ts, files/store-original.ts, bundles/pdf.ts (Task 1)
  lib/web.test.ts                  the manifest and icons are served                              (Task 5)
apps/web/
  index.html                       viewport, manifest, icon and Apple meta tags                   (Tasks 2, 5)
  public/manifest.webmanifest, public/icons/*                                                      (Task 5)
  icons/icon.svg                   the drawing the icons are made from                            (Task 5)
  scripts/render-icons.mjs         draws the PNG icons from icon.svg (run by hand)                (Task 5)
  scripts/make-scan-fixtures.mjs   makes the e2e photos (run by hand)                             (Task 9)
  src/touch.ts                     isTouchFirst                                                   (Task 3)
  src/standalone.ts                isStandalone, isAppleTouchBrowser, fileLinkTarget              (Task 5)
  src/uploadKey.ts                 newUploadKey                                                   (Task 6)
  src/scan/orientation.ts          readJpegInfo, browserTurnsPhotos                               (Task 6)
  src/scan/geometry.ts             scaledSize, uprightSize, uprightTransform, pageBox             (Task 6)
  src/scan/parts.ts                splitIntoParts                                                 (Task 6)
  src/scan/makePdf.ts              makeScanPdf, scanFileName (pdf-lib, loaded on demand)          (Task 6)
  src/scan/image.ts                GrayImage, RgbaImage, toWorkingGray                            (Task 7)
  src/scan/edges.ts                blur, Sobel, Canny, dilate                                     (Task 7)
  src/scan/outline.ts              components, convex hull, best four corners, side fitting       (Task 7)
  src/scan/findPage.ts             findPage: corners, or not found with a hint                    (Task 7)
  src/scan/testImages.ts           synthetic pictures for tests only (never imported by the app)  (Task 7)
  src/scan/warp.ts                 homography, outputSize, warpInStrips                           (Task 8)
  src/scan/prepare.ts              preparePhoto (browser drawing; tested in e2e)                  (Task 8)
  src/scan/scanner.ts              the lazily loaded entry: preparePhoto, SCANNER_MARK            (Task 8)
  src/components/AppBar.tsx        Menu on a phone (Task 2); Back in the iPhone app (Task 5)
  src/components/Dialog.tsx        sheet on a phone, keyboard-aware                              (Task 3)
  src/components/ScanPages.tsx     the Scan pages step                                            (Task 9)
  src/components/ScanPageCheck.tsx the "Check page" view: Use this page, Use the whole photo, Retake (Task 9)
  src/components/ScanPageList.tsx  the Pages list, with Part headings                             (Task 9)
  src/components/sendScanParts.ts  sends each part not yet saved, in order                        (Task 9)
  src/components/FileDrop.tsx, AddDocumentDialog.tsx, ReceiptFiles.tsx                            (Task 9)
  src/components/DocumentRow.tsx, BillRow.tsx, BundleRow.tsx, ReceiptsWaiting.tsx (same-window links in the app) (Task 5)
  src/demo/samplePage.ts           an invented page drawn in the browser, on a dark "table"       (Task 10)
e2e/
  phone.ts                         phone layout checks                                            (Task 2)
  phone-layout.spec.ts             every screen at 390 and 320 wide                               (Tasks 2 to 5)
  phone-scan.spec.ts               the scan journeys                                              (Tasks 9, 11)
  fixtures/                        table-page-1.jpg, table-page-2.jpg, table-exif6.jpg, white-on-white.jpg, page-huge.jpg, photo.heic, corners.json (Task 9)
playwright.config.ts               computer, phone and small-phone projects                       (Task 2)
docs/checklists/plan-2-owner-checklist.md                                                           (Task 11)
```

---

### Task 1: Scans, scan parts and safe retries on the server

**Models:** implementer Opus, high; two reviewers Opus, high (plan and spec; bugs and risk): the documents upload route, originals, a migration and a lock. Full process: deliberate-break checks (remove the upload-key lock, the organization filter in `findUpload`, the page-count check, the `scanPart` kind check: a test must fail each time) and the PostgreSQL run below.

**Files:**
- Create: `packages/shared/src/limits.ts`, `scan-parts.ts`, `scan-parts.test.ts`; `apps/server/src/db/migrations/0008_upload_keys.sql` (and its snapshot); `apps/server/src/modules/documents/scan.ts`, `upload-key.ts`, `upload.test.ts`
- Modify: `packages/shared/src/schemas.ts`, `schemas.test.ts`, `api-types.ts`, `messages.ts`, `messages.test.ts`, `index.ts`; `apps/server/src/db/schema.ts`; `apps/server/src/modules/files/store.ts` (takes `MAX_UPLOAD_BYTES` from shared and still exports it), `files/store-original.ts`; `apps/server/src/modules/documents/routes.ts`, `service.ts`; `apps/server/src/modules/bundles/pdf.ts` (`MAX_IMAGE_PIXELS` keeps its name and takes its value from the shared `MAX_PHOTO_PIXELS`, so the phone and the combined PDF use one number), `pdf.test.ts`; `docs/BACKEND_SCHEMA.md`

**Interfaces:**
- Produces:
  - `limits.ts`: `MAX_UPLOAD_BYTES = 50 * 1024 * 1024`, `MAX_SCAN_PAGES = 50`, `MAX_SCAN_PARTS = 2`, `MAX_PHOTO_PIXELS = 100_000_000` (no side effects; plain constants).
  - `scan-parts.ts`: `partLabel(label: string, part: { index: number; of: number }): string` gives `"Statement, part 1 of 2"` (the label trimmed first); `MAX_PART_LABEL_LENGTH = 67` (80 minus the length of ", part 9 of 9").
  - `schemas.ts`:
    - `uploadSource = z.enum(['upload', 'scan'])`; every `uploadMeta` kind gains `source: uploadSource.optional()` (missing means `upload`) and `uploadKey: z.uuid().optional()`. `email` is not in the enum: only the server (Plan 4) ever records it.
    - the `misc` kind gains `scanPart: z.strictObject({ index: z.int().min(1).max(MAX_SCAN_PARTS), of: z.int().min(2).max(MAX_SCAN_PARTS) }).optional()`, with `index <= of`. The other kinds stay strict, so `scanPart` on them is a 400.
  - `api-types.ts`: `type UploadResult = { document: DocumentDto; alreadySaved?: true }`.
  - `messages.ts`:
    - `SCAN_TOO_MANY_PAGES_MESSAGE = 'A scan can have at most 50 pages.'`
    - `SCAN_UNREADABLE_MESSAGE = 'This scan could not be read. Please scan the pages again.'`
    - `SCAN_NOT_PDF_MESSAGE = 'A scan must be sent as a PDF.'`
    - `SCAN_PART_NOT_SCAN_MESSAGE = 'Only a scan can be saved in parts.'`
    - `SCAN_PART_LABEL_TOO_LONG_MESSAGE = 'Keep it to 67 characters or fewer, so the part number fits.'`
    - `SCAN_PARTS_OTHER_ONLY_MESSAGE = 'An invoice, credit memo or receipt can have at most 50 pages. Remove pages with Change pages, or choose Other document to save this scan as Part 1 and Part 2.'` (used by the screen, Task 9)
    - `UPLOAD_KEY_REUSED_MESSAGE = 'This upload was already used for a different file. Close the window and add the document again.'`
  - `checkScan(buf: Buffer): Promise<{ pages: number }>` in `documents/scan.ts`. It refuses with `VALIDATION`:
    - a file the sniff does not call `application/pdf`: `SCAN_NOT_PDF_MESSAGE`
    - a file pdf-lib cannot load, or one whose trailer names an `/Encrypt` dictionary (`PDFDocument.load(buf)` without `ignoreEncryption`): `SCAN_UNREADABLE_MESSAGE`
    - 0 pages: `SCAN_UNREADABLE_MESSAGE`
    - more than `MAX_SCAN_PAGES` pages: `SCAN_TOO_MANY_PAGES_MESSAGE`

    It only reads the bytes.
  - `lockUploadKey(tx, ctx, key)`: advisory lock on `upload-key:<orgId>:<key>`, held to the end of the transaction. `findUpload(tx, ctx, key): Promise<DocRow | undefined>`: this organization's document with that key, whatever its location.
  - `storeOriginal` returns a branded `StoredOriginal` (the type `putFile` returns plus a brand), and `createDocument` accepts only that. A caller can no longer pass a file saved without the content lock. This resolves the Plan 1 carry-over "consider making `createDocument` accept only a locked stored file".
  - `createDocument(tx, ctx, file: StoredOriginal, originalName, meta, origin?: DocumentOrigin)`, where `type DocumentOrigin = { source: 'upload'; uploadKey?: string } | { source: 'scan'; pages: number; part?: { index: number; of: number }; uploadKey?: string } | { source: 'email' }` (the last is for Plan 4; nothing uses it yet). The default is `{ source: 'upload' }`. It records `source` and `upload_key`, and for a part stores the label as `partLabel(meta.label, part)`. `meta.source`, `meta.uploadKey` and `meta.scanPart` are read by the route, never by `createDocument`.
  - The audit summary for a scan ends with ` (scanned, 3 pages)` (` (scanned, 1 page)` for one page). Examples: `Ana added invoice 100 from Palmwood (scanned, 3 pages)`; `Ana filed credit memo CM-7 from Palmwood directly, no payment: refunded to our credit card (scanned, 1 page)`; `Ana added the document Statement, part 1 of 2 (scanned, 50 pages)` (with whatever the existing summary says about the folder). Its `after` gains `pages: 3`, and `part: { index: 1, of: 2 }` for a part. `auditView` already carries `source`.
  - `POST /api/documents` answers `UploadResult`. In order:
    1. role
    2. read the parts as today
    3. `uploadMeta.parse`
    4. `scanPart` without `source: 'scan'`: `VALIDATION`, `SCAN_PART_NOT_SCAN_MESSAGE`; `scanPart` with a label over `MAX_PART_LABEL_LENGTH` (trimmed): `VALIDATION`, `SCAN_PART_LABEL_TOO_LONG_MESSAGE`
    5. when `source` is `scan`, `checkScan(file)`
    6. the early `putFile` refusal, as today
    7. one transaction: if `uploadKey`, `lockUploadKey`, then `findUpload`. If found, and its `created_by` is this user and its `sha256` equals the new file's fingerprint, answer `{ document: <that document>, alreadySaved: true }` with no audit entry and no question. If it does not match, refuse `VALIDATION` with `UPLOAD_KEY_REUSED_MESSAGE`. If nothing is found, `storeOriginal`, then `createDocument(…, origin)`.
  - A request that ends in a question (409) stores no row, so the same key works for the answer.

- [ ] **Step 1: Write the failing tests**

```ts
// upload.test.ts
it('stores a scan exactly as sent, marked scan, and names its pages in the audit trail', async () => {
  const bytes = await scanPdf(3);                           // pdf-lib, three pages
  const res = await upload(inv({ vendorName: 'Palmwood', source: 'scan', uploadKey: KEY_A }), bytes, 'Scan 2027-01-14 10.32.pdf');
  expect(res.statusCode).toBe(200);
  expect(res.json().document).toMatchObject({ source: 'scan', mime: 'application/pdf', originalName: 'Scan 2027-01-14 10.32.pdf' });
  expect(sha256(await readStored(res.json().document.id))).toBe(sha256(bytes));
  expect(await lastAudit()).toMatchObject({ summary: expect.stringMatching(/\(scanned, 3 pages\)$/), after: expect.objectContaining({ pages: 3, source: 'scan' }) });
});
it('refuses a scan that is not a PDF, storing nothing and adding no row', ...);          // VALIDATION, SCAN_NOT_PDF_MESSAGE
it('refuses a scan it cannot open, and a locked PDF', ...);                              // SCAN_UNREADABLE_MESSAGE
it('accepts a scan of 50 pages and refuses 51', ...);                                    // SCAN_TOO_MANY_PAGES_MESSAGE
it('saves Part 1 and Part 2 of an Other document with the part in the label and the audit entry', ...); // "Statement, part 1 of 2"; after.part
it('refuses scanPart on an invoice, credit memo or receipt', ...);                       // 400 VALIDATION
it('refuses scanPart without source scan, and a label too long for the part number', ...); // SCAN_PART_NOT_SCAN_MESSAGE, SCAN_PART_LABEL_TOO_LONG_MESSAGE
it('refuses source "email" from a screen', ...);                                         // 400 VALIDATION
it('treats a request without source as an ordinary upload', ...);                        // source 'upload'
it('answers a repeat with the same upload key with the document it already saved', async () => {
  const first = await upload(rcpt({ uploadKey: KEY_B }), bytes);
  const again = await upload(rcpt({ uploadKey: KEY_B }), bytes);
  expect(again.json()).toEqual({ document: first.json().document, alreadySaved: true });
  expect(await countRows(documents)).toBe(1);
  expect(await countAudit('document.create')).toBe(1);
});
it('answers a repeat that arrives while the first is still saving with the same document', ...); // logic on PGlite; locks on PostgreSQL below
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
it('accepts scanPart only on an Other document, with index at most of, and of at most 2', ...);
// scan-parts.test.ts
it('names a part "<label>, part 1 of 2" and keeps the longest allowed label within 80 characters', ...);
```

- [ ] **Step 2: Run** `pnpm --filter @manila/server test` and `pnpm --filter @manila/shared test`. Expected: FAIL.
- [ ] **Step 3: Implement.** Migration as in "Migrations and data". Keep `documents/service.ts` under 300 lines (put the route's upload steps in `upload-key.ts` and `scan.ts`, not in `service.ts`). Lock order as in the Global Constraints. Add `upload_key` to `docs/BACKEND_SCHEMA.md` ("a random key the screen sends with an upload, so a repeated request returns the document already saved; unique per organization; never shown").
- [ ] **Step 4: Run** `pnpm -r test && pnpm typecheck`. Expected: PASS. Then run the documents tests once against a real PostgreSQL 16 and race two identical uploads with one key: one document, one audit entry, no deadlock.
- [ ] **Step 5: Commit** `feat: scans, scan parts and safe retries on the upload route`.

### Task 2: The phone frame: top bar, safe areas, sizes

**Models:** implementer Sonnet, medium; one reviewer Sonnet, medium.

**Files:**
- Create: `apps/web/src/components/AppBar.test.tsx`, `e2e/phone.ts`, `e2e/phone-layout.spec.ts`
- Modify: `apps/web/index.html`, `apps/web/src/theme.css`, `apps/web/src/components/AppBar.tsx`, `playwright.config.ts`, `CLAUDE.md` ("Commands": the e2e line says it runs the computer and phone journeys)

**Interfaces:**
- `index.html` viewport: `width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content`. Never `maximum-scale` or `user-scalable=no`.
- **Top bar below 720 px:** the product name (a link to Home) and a **Menu** button (`aria-expanded`, `aria-controls`) in one row. The button opens a panel with the same links, then the person's name and **Sign out**. The panel closes when a link is chosen, on Escape (focus back on **Menu**), and on a tap outside it. Opening it moves focus to its first link. At 720 px and wider the bar looks as it does today and the Menu button is not shown. There is one set of links in the page; CSS decides how it is shown, so tests and screen readers find each link once. Leave room at the left of the bar for Task 5's **Back** button.
- **Safe areas:** the top bar pads its top with `env(safe-area-inset-top)` (so in the iPhone app, Task 5, the status bar never covers it) and its sides with `max(var(--gutter), env(safe-area-inset-left))` and so on. The main area, the footer, dialogs (Task 3) and fixed bars (Task 4) pad their sides the same way. The footer and fixed bars add `env(safe-area-inset-bottom)`.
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
- [ ] **Step 4: Run** `pnpm --filter @manila/web test && pnpm typecheck && pnpm e2e`. Expected: PASS (the computer journeys unchanged).
- [ ] **Step 5: Commit** `feat: a phone-sized top bar with a Menu, safe areas and readable boxes`.

### Task 3: Dialogs and on-screen keyboards

**Models:** implementer Sonnet, medium; one reviewer Sonnet, medium.

**Files:**
- Create: `apps/web/src/touch.ts`, `apps/web/src/touch.test.ts`, `apps/web/src/mobileKeyboards.test.tsx`
- Modify: `apps/web/src/components/Dialog.tsx`, `Dialog.test.tsx`, `theme.css`, `DocumentFields.tsx`, `EditDetailsDialog.tsx`, `FlowQuestions.tsx`, `NewFolderDialog.tsx`, `FolderNameDialog.tsx`, `ReceiptFiles.tsx`, `AddDocumentDialog.tsx`, `apps/web/src/pages/OpenBills.tsx`, `Drawer.tsx`, `Login.tsx`, `Users.tsx`, `e2e/phone-layout.spec.ts`

**Interfaces:**
- `touch.ts`: `isTouchFirst(): boolean` is true when `matchMedia('(pointer: coarse)')` matches. It is safe where `matchMedia` is missing (jsdom: false). `setTouchFirst(value: boolean | null)` is for tests and the demo; null goes back to asking the browser.
- **Dialog on a phone** (below 600 px):
  - a sheet the full height of the visible screen
  - the title at the top; the content scrolls inside it; the `.dialog__actions` row is pinned to the bottom (with the safe area)
  - while it is open it follows `window.visualViewport` (resize and scroll) and sets `--dialog-viewport-height`, so on an iPhone the sheet ends just above the on-screen keyboard and **Save** stays visible (in Safari and in the full-screen app alike)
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
- [ ] **Step 4: Run** `pnpm --filter @manila/web test && pnpm typecheck && pnpm e2e`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: dialogs and keyboards that suit a phone`.

### Task 4: Lists on a phone: Open Bills ticks, vendor and letter strips

**Models:** implementer Sonnet, medium; one reviewer Sonnet, medium.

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
- [ ] **Step 4: Run** `pnpm --filter @manila/web test && pnpm typecheck && pnpm e2e`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: Open Bills, vendor buttons and the A to Z strip on a phone`.

### Task 5: Manila as an iPhone app: Home Screen icon, full screen, Back

**Models:** implementer Sonnet, medium; one reviewer Sonnet, medium.

**Files:**
- Create:
  - `apps/web/icons/icon.svg`
  - `apps/web/scripts/render-icons.mjs`
  - `apps/web/public/manifest.webmanifest`
  - `apps/web/public/icons/icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon.png` (180 by 180), `favicon.svg`
  - `apps/web/src/standalone.ts`, `standalone.test.ts`, `apps/web/src/manifest.test.ts`
- Modify: `apps/web/index.html`, `apps/web/package.json` (dev dependency `sharp`, the same version as the server's; script `icons`), `apps/web/vite.config.ts` (`publicDir: false` in demo mode), `apps/web/src/build.test.ts`, `apps/web/src/components/AppBar.tsx`, `AppBar.test.tsx`, `DocumentRow.tsx`, `BillRow.tsx`, `BundleRow.tsx`, `ReceiptsWaiting.tsx`, `apps/web/src/pages/Login.tsx`, `Login.test.tsx`, `apps/server/src/lib/web.test.ts`, `e2e/phone-layout.spec.ts`, `CLAUDE.md` ("Commands": `pnpm --filter @manila/web icons` redraws the icons after `icon.svg` changes)

**Interfaces:**
- `manifest.webmanifest`:
  - `id: "/"`, `start_url: "/"`, `scope: "/"`
  - `name` and `short_name`: `"Manila"` (the working name, equal to `PRODUCT_NAME`)
  - `display: "standalone"` (owner decision 1)
  - `background_color: "#e7e3da"`, `theme_color: "#2f363c"`
  - `icons`: 192 and 512 (`purpose: "any"`), and 512 (`purpose: "maskable"`)

  No `serviceworker`, no `shortcuts`, no outside addresses. It stays valid for Android, which installs it only over HTTPS (Plan 7); no Android-specific work.
- `index.html` adds `<link rel="manifest" href="/manifest.webmanifest">`, `<link rel="icon" href="/icons/favicon.svg" type="image/svg+xml">`, `<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">`, `<meta name="apple-mobile-web-app-capable" content="yes">`, `<meta name="mobile-web-app-capable" content="yes">`, `<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">` and `<meta name="apple-mobile-web-app-title" content="Manila">`. No start-up pictures (`apple-touch-startup-image`); the background colour shows while Manila opens.
- **The icon:** a manila folder (body `#EBD59C`, tab `#E3C87F`) on the top-bar colour `#2F363C`, plain shapes and no lettering, so a new product name needs no new icon. The maskable version keeps the folder inside the middle 80 per cent. The PNGs are drawn from `icon.svg` by `render-icons.mjs` (sharp) and committed. The script is run by hand, never during a build.
- `standalone.ts`:
  - `isStandalone(): boolean`: true when `matchMedia('(display-mode: standalone)')` matches or `navigator.standalone === true` (the iPhone's own flag). Safe where either is missing. `setStandalone(value: boolean | null)` for tests.
  - `isAppleTouchBrowser(): boolean`: an iPhone, iPod or iPad (including an iPad that reports itself as a Mac with a touch screen).
  - `fileLinkTarget(): '_blank' | undefined`: `'_blank'` in a normal browser, as today; `undefined` (the same window) in the app.
- **Back in the app:** when `isStandalone()`, the top bar shows a **Back** button at its left on every page except Home and Sign in. It calls `navigate(-1)` when Manila's own history has an earlier page (React Router's `history.state.idx > 0`), and goes Home otherwise. In a normal browser it is not shown (the browser has its own Back).
- **Document and bundle links:** `DocumentRow`, `BillRow`, `ReceiptsWaiting` and `BundleRow` use `target={fileLinkTarget()}` (keeping `rel="noopener noreferrer"`), so in the app a document opens in the same window, where the person is signed in, and the iPhone's swipe from the left edge comes back. **Download bundle** keeps its `download` attribute.
- **The tip on Sign in:** when `isAppleTouchBrowser()` and not `isStandalone()`, the Sign in page shows, under the form, "Tip: add Manila to your Home Screen to open it like an app. In Safari, tap the Share button, then Add to Home Screen." Nowhere else, and nothing is stored.
- **The server** serves the files from `apps/web/dist` as today: `/manifest.webmanifest` as `application/manifest+json` with `Cache-Control: no-cache`, and the icons as PNG. No server code changes are expected. If the type is wrong, set it in `lib/web.ts` `setHeaders`.
- **No service worker:** the built app contains no `serviceWorker` registration, and `/sw.js` is a 404.
- **Fallback, only if the owner checklist finds the full-screen app misbehaves on the office's plain HTTP address:** set `display` to `"browser"` and remove the two `*-web-app-capable` meta tags; the icon then opens Manila in Safari. That is a one-line follow-up, not part of this task.

- [ ] **Step 1: Write the failing tests**

```ts
// manifest.test.ts (node environment)
it('names the app with PRODUCT_NAME, and index.html and the Apple title agree', ...);
it('lists 192, 512 and maskable 512 icons that exist and have those sizes', ...); // PNG IHDR width and height
it('opens full screen, with no outside address and no service worker', ...);    // display standalone; index.html has the Apple meta tags
// standalone.test.ts
it('knows the app is full screen from display-mode or navigator.standalone', ...);
it('opens files in a new tab in a browser and in the same window in the app', ...);
// AppBar.test.tsx
it('shows Back in the app on every page except Home and Sign in, and none in a browser', ...);
it('goes back within Manila, or Home when there is nothing to go back to', ...);
// Login.test.tsx
it('shows the Home Screen tip on an iPhone in Safari only', ...);              // not in the app, not on a computer
// build.test.ts
it('builds no service worker and registers none', ...);
// lib/web.test.ts
it('serves the manifest as application/manifest+json, re-checked every time', ...);
it('serves the icons and answers 404 for /sw.js', ...);
```
```ts
// phone-layout.spec.ts (navigator.standalone set to true with an init script)
test('in the app, Back is shown and a document opens in the same window', ...);
```

- [ ] **Step 2: Run** `pnpm --filter @manila/web test` and `pnpm --filter @manila/server test`. Expected: FAIL.
- [ ] **Step 3: Implement.** Run `pnpm --filter @manila/web icons` once and commit the PNGs.
- [ ] **Step 4: Run** `pnpm -r test && pnpm typecheck && pnpm --filter @manila/web build:demo`. Expected: PASS, and `apps/web/dist-demo` still holds only `index.html`.
- [ ] **Step 5: Commit** `feat: Manila opens full screen from an iPhone Home Screen`.

### Task 6: Scan building blocks: upright photos, sizes, parts, the scan PDF

**Models:** implementer Opus, high; two reviewers Opus, high (plan and spec; bugs and risk): it makes the file that becomes the original. Deliberate-break checks: re-encode a JPEG inside `makeScanPdf`, apply an orientation tag twice, put page 51 in Part 1: a test must fail each time.

**Files:**
- Create: `apps/web/src/uploadKey.ts`, `uploadKey.test.ts`; `apps/web/src/scan/orientation.ts`, `orientation.test.ts`, `geometry.ts`, `geometry.test.ts`, `parts.ts`, `parts.test.ts`, `makePdf.ts`, `makePdf.test.ts`
- Modify: `apps/web/package.json` (dependency `pdf-lib`, the same version as the server's), `apps/web/src/build.test.ts`

**Interfaces:**
- `newUploadKey(): string`: a version-4 UUID made with `crypto.getRandomValues` (works on plain HTTP), accepted by the server's `z.uuid()`.
- `orientation.ts`:
  - `readJpegInfo(bytes: Uint8Array): { width: number; height: number; orientation: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 } | null` reads the stored size from the frame header and the EXIF orientation tag (1 when there is none), in both byte orders. It reads only the header and never decodes the picture. It returns null for something that is not a JPEG.
  - `browserTurnsPhotos(): Promise<boolean>` decodes a built-in 2-by-1 pixel JPEG tagged orientation 6 and answers true when the result is 1 by 2. It runs once and the answer is kept.
- `geometry.ts` (pure):
  - `uprightSize(width, height, orientation)` swaps the sides for orientations 5 to 8
  - `scaledSize(width, height, longEdge)` scales down so the longer side is at most `longEdge`, never up, and rounds
  - `uprightTransform(orientation, width, height)` gives the drawing steps that put a picture upright
  - `pageBox(width, height)` fits the picture inside a US Letter page in its own direction: 612 by 792 points for a tall picture, 792 by 612 for a wide one, keeping its proportions (1500 by 2000 gives 594 by 792)
  - constants `SCAN_SOURCE_LONG_EDGE = 4000`, `SCAN_LONG_EDGE = 3000`, `SCAN_JPEG_QUALITY = 0.85`, `THUMBNAIL_LONG_EDGE = 240`, `FIND_LONG_EDGE = 640`
- `parts.ts`: `splitIntoParts<T>(pages: T[]): { index: number; of: number; pages: T[] }[]`: one part for 1 to 50 pages (`of` 1, and no `scanPart` is sent), two parts for 51 to 100 (1 to 50, then the rest); it throws for 0 or more than `MAX_SCAN_PAGES * MAX_SCAN_PARTS`.
- `makePdf.ts`:
  - `makeScanPdf(pages: Pick<ScanPage, 'jpeg' | 'width' | 'height' | 'turn'>[], takenAt: string): Promise<Uint8Array>` loads pdf-lib with `await import('pdf-lib')`, so it is a separate file fetched only when pages are used. For each page it embeds the JPEG unchanged (`embedJpg`), adds a page of `pageBox(width, height)`, draws the picture to fill it, and sets the page rotation to `turn`. It sets the title `Scan <takenAt>` and producer and creator `Manila`. It adds no text and no fonts. It refuses more than `MAX_SCAN_PAGES` pages. It saves with `save({ useObjectStreams: false })`: the server refuses a scan with object streams or cross-reference streams, or with more than `MAX_SCAN_OBJECTS` (520) objects (see Carry-overs from reviews).
  - `scanFileName(now: Date, part?: { index: number; of: number }): string` gives `Scan 2027-01-14 10.32.pdf`, or `Scan 2027-01-14 10.32, part 1 of 2.pdf`, from the phone's local clock. This is a moment, not a calendar date.
  - `type ScanPage` (defined here, filled by Task 8): `{ id: string; source: File; jpeg: Uint8Array; width: number; height: number; turn: 0 | 90 | 180 | 270; thumbnail: string; corners: Corners | null; use: 'page' | 'whole'; hint: 'not-found' | 'cut-off' | null }`. `corners` are the found corners as fractions (0 to 1) of the upright photo, so switching between the found page and the whole photo can redo either from `source` without searching again.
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
// parts.test.ts
it('keeps up to 50 pages as one part and splits 51 to 100 into 50 and the rest', ...);
it('refuses no pages and more than 100', ...);
// makePdf.test.ts (node environment)
it('makes one page per photo, in order, each sized to its picture', ...);
it('embeds each JPEG byte for byte, so nothing is compressed twice', ...);         // output contains each input's bytes
it('turns a page by its rotation, not by redrawing it', ...);                      // getRotation().angle === 90; bytes unchanged
it('names the file Scan <date> <time>.pdf from the phone clock, with the part when there is one', ...);
// uploadKey.test.ts
it('makes a different version-4 UUID each time, without crypto.randomUUID', ...);  // randomUUID deleted in the test
```

- [ ] **Step 2: Run** `pnpm --filter @manila/web test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm -r test && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: the parts of a scan: upright photos, sizes, scan parts and one PDF`.

### Task 7: The page finder: finding the page in a photo

**Models:** implementer Opus, high; two reviewers Opus, high (plan and spec; bugs and risk): image processing that decides what is kept of the paper. Deliberate-break checks: remove the edge-support check, remove the "touches the border" check, lower the minimum size to zero: a test must fail each time.

**Files:**
- Create: `apps/web/src/scan/image.ts`, `edges.ts`, `edges.test.ts`, `outline.ts`, `outline.test.ts`, `findPage.ts`, `findPage.test.ts`, `testImages.ts`

**Interfaces:**
- `image.ts`: `type GrayImage = { width: number; height: number; data: Uint8Array }` (one byte per pixel); `type RgbaImage = { width: number; height: number; data: Uint8ClampedArray }` (as `ImageData`); `type Point = { x: number; y: number }`; `type Corners = { tl: Point; tr: Point; br: Point; bl: Point }`; `toWorkingGray(rgba: RgbaImage, longEdge = FIND_LONG_EDGE): { gray: GrayImage; scale: number }` makes the small grey copy by averaging blocks of pixels (luminance `0.299 R + 0.587 G + 0.114 B`). It only reads `rgba`.
- `edges.ts` (pure): `gaussianBlur5(gray)`, `sobel(gray): { magnitude: Float32Array; direction: Uint8Array }`, `canny(gray, low?, high?)`: non-maximum suppression and hysteresis; when no thresholds are given, `high` is the 90th percentile of the gradient strength (at least a floor of 20) and `low` is half of it. `dilate3(edges)` joins one-pixel gaps.
- `outline.ts` (pure):
  - `components(mask, minPixels)`: 8-connected groups of set pixels
  - `convexHull(points)` (monotone chain)
  - `bestQuad(hull)`: simplifies the hull to at most 12 points, then picks the four that enclose the largest area, ordered top-left, top-right, bottom-right, bottom-left
  - `edgeSupport(quad, edges)`: for each side, the share of points along it that lie within 2 pixels of an edge pixel
  - `fitSides(quad, edges)`: refits each side as a straight line through the edge pixels within 3 pixels of it (least squares) and intersects neighbouring lines for more accurate corners; keeps the original side if too few pixels are found
- `findPage(gray: GrayImage): { corners: Corners; score: number } | { corners: null; hint: 'not-found' | 'cut-off' }` (pure, working-copy coordinates):
  1. Blur, then Canny, then `dilate3`.
  2. **Candidates from edges:** each large edge group (bounding box at least a quarter of the picture's width and height) → convex hull → `bestQuad`.
  3. **Candidates from brightness:** an Otsu threshold of the blurred picture; the largest bright group (after removing specks) → convex hull → `bestQuad`.
  4. **Checks for each candidate:** convex; every corner angle between 45 and 135 degrees; area at least 15 per cent of the picture (the screen asks people to fill the photo with the page); every side's `edgeSupport` at least 0.6.
  5. **Cut off:** a candidate with any corner within 1 per cent of the picture's edge counts as "the page goes outside the photo". If the best candidate is cut off, the answer is `{ corners: null, hint: 'cut-off' }`.
  6. **Score:** area share times the lowest side support. The best candidate that passes wins; `fitSides` refines it. None passes: `{ corners: null, hint: 'not-found' }`.

  It never changes the picture it is given, and holds no state between calls (Stage 2 will call it on camera frames). It must take under 100 ms for a 640 by 480 picture in Node on the CI machine (a generous check; on phones the 640-pixel copy is the same size).
- `testImages.ts` (imported only by tests): `drawScene(options): { gray: GrayImage; rgba: RgbaImage; corners: Corners }`, which draws, with smooth (anti-aliased) edges, a page given by four corners onto a background: `background` (a grey level, or a noisy "wood" texture with a seed), `page` (a grey level or colour, with optional lines of "text"), `bow` (how far one side bulges, as a share of its length, for a curled page), `glare` (a bright oval at a position), `secondPage` (another page's corners), `noise` (seeded). The same seed always gives the same picture.

- [ ] **Step 1: Write the failing tests**

```ts
// edges.test.ts
it('finds the edges of a light square on a dark background and nothing on a flat picture', ...);
it('joins a one-pixel gap in an edge', ...);
// outline.test.ts
it('finds the convex hull and the four corners of the largest quadrilateral, in order', ...);
it('measures how much of each side lies on an edge', ...);
it('refits a side to its edge pixels for a more accurate corner', ...);
// findPage.test.ts (each case drawn by drawScene at 640 by 480 and 480 by 640; "never wrong" means: found → every corner within 3% of the diagonal of the true corner)
it('finds a white page on a dark table, slanted by perspective, within 1.5 pixels', ...);
it('finds a page turned 20 degrees, and one on a noisy wood texture', ...);
it('finds a page with glare across one edge, or says not found; never wrong', ...);
it('finds a curled page (one side bowed by 2 per cent) by its corners', ...);
it('says cut-off when a corner of the page is outside the photo', ...);
it('picks one of two separate pages, or says not found; never an outline around both', ...);
it('finds a long, narrow receipt on a lighter table when the contrast allows (25 levels)', ...);
it('says not found for a white page on a white table (8 levels), a blank picture and noise only', ...);
it('says not found for a page smaller than 15 per cent of the photo', ...);
it('leaves the picture it was given unchanged and gives the same answer twice', ...);
it('takes under 100 ms for a 640 by 480 picture', ...);
```

- [ ] **Step 2: Run** `pnpm --filter @manila/web test`. Expected: FAIL.
- [ ] **Step 3: Implement.** Plain TypeScript on typed arrays; no canvas, no DOM, no library. Keep each file small enough to hold in one's head (about 200 lines at most). The thresholds above are starting values: tune them against the synthetic cases, and write any change and its reason as a comment beside the constant.
- [ ] **Step 4: Run** `pnpm --filter @manila/web test && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: Manila's page finder finds the page in a photo`.

### Task 8: Straightening and trimming: from photo to page

**Models:** implementer Opus, high; two reviewers Opus, high (plan and spec; bugs and risk): it makes the picture that goes into the original. Deliberate-break checks: add a contrast stretch to the warp, enlarge a small page past its own size, apply the orientation before and after finding: a test must fail each time.

**Files:**
- Create: `apps/web/src/scan/warp.ts`, `warp.test.ts`, `prepare.ts`, `scanner.ts`
- Modify: `apps/web/src/build.test.ts`

**Interfaces:**
- `warp.ts` (pure):
  - `homography(from: Corners, toWidth: number, toHeight: number): Matrix3` maps the output rectangle's corners onto the four found corners (solving the usual 8-by-8 system), for inverse mapping: each output pixel looks up where it comes from in the photo.
  - `outputSize(corners: Corners, longEdge = SCAN_LONG_EDGE): { width; height }`: width is the longer of the top and bottom sides, height the longer of the left and right sides, measured in photo pixels, then scaled down so the longer side is at most `longEdge`; never enlarged.
  - `warpInStrips(src: RgbaImage, corners: Corners, size, yieldEvery = 64, pause = () => new Promise(r => setTimeout(r, 0))): Promise<RgbaImage>` fills the output row by row with bilinear sampling of `src`, pausing every `yieldEvery` rows so the screen can update. It never alters `src` and creates exactly one output array.
  - **The colour rule (D5)** is part of this file's contract and its tests: the only operation on colours is the weighted average of the four nearest photo pixels.
- `prepare.ts` (browser only, checked in the e2e of Tasks 9 and 11): `preparePhoto(file: File, choice?: { use: 'page' | 'whole'; corners?: Corners | null }): Promise<ScanPage>`. The steps of D4: size from the header and the 100-megapixel refusal; `createImageBitmap`; upright at `SCAN_SOURCE_LONG_EDGE` on one surface; `getImageData`; `toWorkingGray`; `findPage` (skipped when `choice` already carries corners or asks for the whole photo); `warpInStrips` with the corners scaled up to the source surface, or the whole upright photo at `SCAN_LONG_EDGE`; `toBlob('image/jpeg', SCAN_JPEG_QUALITY)`; a 240-pixel thumbnail; every surface set to 0 by 0 and the bitmap closed, in a `finally`. Errors are `PhotoError` with:
  - too large: "This photo is too large to prepare on the phone. Take it again with the camera's normal setting."
  - cannot decode: "This photo could not be opened here. Take it again with the camera, or add it with Choose a file instead."
- `scanner.ts`: the entry the screen loads with `import('../scan/scanner.ts')`. It exports `preparePhoto`, `browserTurnsPhotos` and `SCANNER_MARK = 'manila-scanner-1'` (a plain string the build test looks for to tell which file is the scanner).
- `build.test.ts`: the file containing `SCANNER_MARK` is not the main script and is under 40 KB; the main script contains neither `SCANNER_MARK` nor pdf-lib; still no outside address.

- [ ] **Step 1: Write the failing tests**

```ts
// warp.test.ts (pictures from testImages.ts, plus an independent forward renderer written in the test)
it('maps the four corners exactly', ...);                                     // within 1e-6
it('returns the same pixels for a page that already fills the picture square-on', ...);
it('straightens a slanted page so its grid lines come out straight', ...);    // each line's position varies by at most 1.5 px
it('keeps colours: red, blue and yellow patches keep their colour and a grey page stays grey', ...); // interiors within 2 levels; R = G = B within 1
it('never makes a value outside the photo's own range, and leaves the photo untouched', ...);
it('sizes the page from its longest sides, capped at 3000 and never enlarged', ...);
it('pauses between strips', ...);                                              // pause called ceil(height / 64) - 1 times
// build.test.ts
it('loads the scanner and pdf-lib as their own files, and the scanner stays under 40 KB', ...);
```

- [ ] **Step 2: Run** `pnpm --filter @manila/web test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm -r test && pnpm typecheck && pnpm build`. Expected: PASS. Write the scanner file's size into the commit message.
- [ ] **Step 5: Commit** `feat: Manila straightens and trims the page, keeping its colours`.

### Task 9: Scan pages inside Add document

**Models:** implementer Sonnet, medium; one reviewer Sonnet, medium (lighter process). The reviewer runs deliberate-break checks on the upload keys (a key made at Save instead of at Use these pages, Part 2 sent with Part 1's key: a test must fail each time). The final Opus review looks at this task again.

**Files:**
- Create:
  - `apps/web/src/components/ScanPages.tsx`, `ScanPages.test.tsx`, `ScanPageCheck.tsx`, `ScanPageList.tsx`, `sendScanParts.ts`, `sendScanParts.test.ts`
  - `apps/web/scripts/make-scan-fixtures.mjs`
  - `e2e/fixtures/table-page-1.jpg`, `table-page-2.jpg`, `table-exif6.jpg`, `white-on-white.jpg`, `page-huge.jpg`, `corners.json`, `photo.heic` (a copy of `apps/server/src/test/fixtures/photo.heic`)
  - `e2e/phone-scan.spec.ts`
- Modify:
  - `apps/web/src/components/FileDrop.tsx`, `AddDocumentDialog.tsx`, `AddDocumentDialog.test.tsx`, `DocumentFields.tsx` (the 67-character "What is it?" box for parts), `ReceiptFiles.tsx`
  - `apps/web/src/pages/BundleReceipts.test.tsx` (receipt upload keys)
  - `apps/web/src/config.ts` (the demo hook)
  - the web fakes `apps/web/src/test/cabinet.ts`, `test/bills.ts`, `test/addDocument.ts`
  - `apps/web/package.json` (script `scan-fixtures`)

**Interfaces:**
- **Add document on a touch-first device** (`isTouchFirst()`, or the demo hook): the file box reads "Choose a file, or scan paper with the camera." and offers **Scan with camera** and **Choose a file**. On computers it is unchanged.
- **Scan pages** (one step of the same dialog, titled "Scan pages"; never a second dialog on top). `ScanPages` is loaded with `React.lazy` and loads the scanner (`import('../scan/scanner.ts')`) when it opens, showing "Getting the scanner ready…" until then.
  - "Take a photo of each page, in order. Lay the page flat on a dark, plain surface in good light, and keep the whole page in the photo."
  - **Take a photo** (after the first page: **Take another page**). This is a file box with exactly `accept="image/*" capture="environment"`. It is emptied after each photo so the next one always registers.
  - **Add photos already taken**: exactly `accept="image/*" multiple`, no `capture`.
  - Always shown: "If the camera does not open, allow this browser to use the camera in the phone's settings, or use Add photos already taken."
  - Photos are prepared one at a time, in the order chosen, with "Finding and straightening page 2…" (`role="status"`).
- **Check page** (`ScanPageCheck`), shown after each photo taken with **Take a photo** or **Retake** (photos added with **Add photos already taken** go straight to the list, each with the same result line):
  - page found: the straightened page large, titled "Check page 2", with "Manila found the page and straightened it. Make sure the whole page is there and readable." and **Use this page**, **Use the whole photo**, **Retake**
  - not found: the whole photo, with "Manila could not find the edges of this page. Retake it on a darker, plain surface, or use the whole photo." and **Use the whole photo**, **Retake**
  - cut off: the whole photo, with "Part of the page seems to be outside the photo. Retake it with the whole page in view, or use the whole photo." and **Use the whole photo**, **Retake**
  - there are no crop handles and no corners to drag (owner decision 2)
- **The Pages list** (`ScanPageList`), headed **Pages**:
  - each page shows its thumbnail (alt "Page 1"), "Page 1 of 3", "Whole photo" when the whole photo is used, and the buttons **Turn**, **Retake**, **Move up** (not on page 1), **Remove**, and **Use the whole photo** or **Use the found page** (the second only when a page was found), labelled for screen readers "Turn page 1", "Retake page 1", "Move page 2 up", "Remove page 1", "Use the whole photo for page 1", "Use the found page for page 1". Switching redoes the page from its photo (`preparePhoto` with the kept corners), without searching again.
  - tapping a thumbnail shows that page larger, with **Close**, to check that it is readable
  - a photo that cannot be used gives the `PhotoError` sentence (`role="alert"`) and the other pages stay
  - with more than 50 pages, the headings **Part 1** (before page 1) and **Part 2** (before page 51) appear, and when page 51 is added the screen says "This scan will be saved as Part 1 and Part 2. Only an Other document can be saved in parts." (`role="status"`)
  - at 100 pages the two add buttons give way to "A scan can have at most 100 pages, saved as Part 1 and Part 2. Use these pages, then scan the rest as a new document."
- **Use these pages** (needs at least one page): `splitIntoParts`, then `makeScanPdf` for each part, one after the other, each named by `scanFileName` and each given its own `newUploadKey()`. It returns to the details with the file box showing "Scan, 3 pages (2.4 MB)", or "Scan in two parts: Part 1, 50 pages (38 MB); Part 2, 12 pages (9 MB)", and **Change pages**. A part over `MAX_UPLOAD_BYTES` keeps the person on Scan pages with "These pages come to 52 MB, over the 50 MB limit. Remove some pages, or save them as two documents." (one part) or "Part 2 comes to 52 MB, over the 50 MB limit. Remove some pages." (two parts). **Back** returns to the details and keeps the pages for later. **Change pages** keeps the pages; using them again makes new PDFs and new keys.
- **Choose a file** after a scan replaces the scan (the pages are dropped), and a new scan replaces a chosen file.
- The pages live only in the dialog's memory; closing the dialog drops them (owner decision 5).
- **Details with two parts:**
  - with Invoice, Credit memo or Receipt chosen, `SCAN_PARTS_OTHER_ONLY_MESSAGE` shows under the type and **Save** sends nothing
  - with Other document chosen, the "What is it?" box allows `MAX_PART_LABEL_LENGTH` characters and a line under it says, for example, `Saved as "Statement, part 1 of 2" and "Statement, part 2 of 2".`
- **Sending:** the `AddDocumentDialog` snapshot gains `source` (`'scan'` for a scan), `uploadKey` and, for parts, `scanPart`. The key is made whenever a file is chosen or pages are used, never at Save, so every Save and every answer to a question resends the same bytes with the same key. `send` adds them to the `meta`.
  - `sendScanParts` sends each part not yet confirmed saved, in order, each through the same `useConfirmFlow`; a question is asked where it arises.
  - `alreadySaved` gives "This was already saved before the connection dropped. Nothing was added twice." The dialog closes and the lists refresh.
  - Both parts saved: "Saved as Part 1 and Part 2." Part 1 saved and Part 2 not: "Part 1 was saved. Part 2 was not saved: Manila could not reach the server. Check your connection and try again." and the next **Save** sends only Part 2 (or Part 1 again with its key, if its reply was lost).
  - A network failure shows the existing message ("Manila could not reach the server. Check your connection and try again.") and keeps everything as it was.
- **Receipt windows** (`ReceiptFiles`): each chosen receipt file gets its own upload key when it is added, and a retry resends it. These windows get no scan button (owner decision 4).
- **Web fakes:** they accept `source`, `uploadKey` and `scanPart` (the `misc` key list too), keep a map from upload key to document, answer a repeat with `{ document, alreadySaved: true }` and one stored document, and store a part's label with `partLabel`. They refuse `source: 'email'` and `scanPart` on other kinds with the server's 400 wording.
- **e2e fixtures:** `make-scan-fixtures.mjs` (sharp, plus its own small inverse-perspective drawing in plain JavaScript, independent of `scan/warp.ts`) writes:
  - `table-page-1.jpg`, `table-page-2.jpg`: a white Letter-shaped page with large "PAGE 1" or "PAGE 2" lettering and lines of "text", slanted by perspective on a dark table, 2000 by 1500 stored upright as tall pictures (1500 by 2000)
  - `table-exif6.jpg`: the same with "PAGE 3", pixels stored 2000 by 1500 and tagged orientation 6
  - `white-on-white.jpg`: a white page on a white table (the finder says not found)
  - `page-huge.jpg`: 8000 by 6000, a page on a table drawn in plain shapes, so the file is small
  - `corners.json`: the true corners of each page

  It is run by hand and the files are committed.

- [ ] **Step 1: Write the failing tests**

```tsx
// ScanPages.test.tsx (stand-ins for preparePhoto and makeScanPdf are passed in)
it('adds pages in the order chosen and numbers them', ...);
it('prepares one photo at a time', ...);                                   // the second waits for the first
it('shows Check page with Use this page, Use the whole photo and Retake when the page was found', ...);
it('explains not found and cut off, and offers Use the whole photo and Retake', ...);
it('has no crop handles or corners to drag', ...);
it('turns, retakes, moves up, removes, and switches a page between found and whole photo', ...);
it('says plainly when a photo cannot be used, and keeps the other pages', ...);
it('says the scan will be saved as Part 1 and Part 2 when page 51 is added, and stops at 100', ...);
it('hands back one PDF per part, each with its own upload key and file name', ...);
it('stops before sending when a part comes to more than 50 MB', ...);
it('always shows the camera hint and Add photos already taken, both accepting exactly image/*', ...);
// sendScanParts.test.ts
it('sends Part 1 then Part 2, and after a failure sends only what is not yet saved', ...);
// AddDocumentDialog.test.tsx
it('offers Scan with camera on a phone and not on a computer', ...);
it('sends a scan with source scan and an upload key, and no confirm flag at first', ...);
it('resends the same bytes and key with each answer to a question', ...);  // Which vendor? → Create new vendor
it('keeps the scanned pages when Go back is chosen at a question', ...);
it('files a scanned credit memo directly after "Are you sure?" and "Why?"', ...);
it('sends the same key again after a network failure and says when it was already saved', ...);
it('makes a new key when a different file is chosen', ...);
it('allows parts only for an Other document, and names the parts under What is it?', ...);
it('says "Saved as Part 1 and Part 2." and refreshes the lists', ...);
// BundleReceipts.test.tsx
it('sends an upload key with each receipt file and the same one on a retry', ...);
```
```ts
// phone-scan.spec.ts (project phone)
test('a two-page invoice is scanned, straightened and filed through Add document', ...);
// The camera box has capture="environment" and accept="image/*". Take a photo: table-exif6.jpg; Check page: Use this page;
// Take another page: table-page-1.jpg; Use this page; Move page 2 up; Turn page 2 once; Use these pages; "Scan, 2 pages";
// Invoice details; Save; "Which vendor?": Create new vendor; listed in Open Bills. The stored file (fetched from its link,
// read with pdf-lib): 2 pages; page 1 is from table-page-1.jpg, page 2 from table-exif6.jpg; both pictures are tall and
// close to the page's own proportions (the table was trimmed away; checked against corners.json); page 2 has rotation 90.
test('a photo with no page found is kept as the whole photo when the person chooses so', ...);   // white-on-white.jpg
test('a photo the phone cannot open is explained and the other pages stay', ...);                // photo.heic in Chromium
```

- [ ] **Step 2: Run** `pnpm --filter @manila/web test` and `pnpm e2e`. Expected: FAIL.
- [ ] **Step 3: Implement.** Scan pages is a step of `AddDocumentDialog` (like the questions, which already replace its contents), so the typed details and the pages survive questions and **Back**. Pass `loadScanner` and `makeScanPdf` as props with the real ones as defaults, so screen tests can use stand-ins.
- [ ] **Step 4: Run** `pnpm --filter @manila/web test && pnpm typecheck && pnpm e2e`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: scan paper with the phone camera in Add document`.

### Task 10: A scan demo without a camera

**Models:** implementer Sonnet, medium; one reviewer Sonnet, medium.

**Files:**
- Create: `apps/web/src/demo/samplePage.ts`
- Modify: `apps/web/src/demo/DemoApp.tsx`, `demo/demo.test.ts`, `apps/web/vite.config.ts` (demo mode: `build.rollupOptions.output.inlineDynamicImports: true`, so the scanner and pdf-lib stay inside the one file), `apps/web/src/config.ts`, `apps/web/src/components/ScanPages.tsx` (the sample buttons, shown only when the demo hook gives a sample page)

**Interfaces:**
- `config.ts`: `scanDemo(): { offered: boolean; samplePage: (() => Promise<File>) | null }` and `setScanDemo(...)`. Only the demo calls the setter. In the real app nothing is set and nothing extra is shown.
- `samplePage.ts`: `SAMPLE_PAGE_LINES` (invented text: "Cedar Ridge Supply", "Invoice CR-2044", "Invoice date 2027-01-11", "PO 30215-PM", "Total $318.40") and `drawSamplePage(): Promise<File>`, which draws those lines on a white page, turned slightly, on a dark "table" in the browser, and returns it as `sample-page.jpg`, so the scanner has a page to find and straighten. No picture files are added to the build.
- In the demo, Add document always offers **Scan with camera**. Scan pages adds **Use a sample page (demo)**, which adds a drawn page as if it had been photographed (with Check page), and **Use 10 sample pages (demo)**, which adds ten at once, so the Part 1 and Part 2 split can be tried in six taps. On a phone the real camera works in the demo too. The stand-in server keeps the scan in the page's memory; nothing is sent anywhere.
- The demo hint on the sign-in page adds: "On a computer, try Add document, then Scan with camera and Use a sample page."
- The coordinator rebuilds the demo and republishes it to the **same** private link as before (`Artifact` publish with the existing URL), then gives the owner the link.

- [ ] **Step 1: Write the failing tests**

```ts
// demo.test.ts
it('offers Scan with camera and the sample page buttons in the demo', ...);
it('the sample page names no real vendor and uses plain letters only', ...);   // SAMPLE_PAGE_LINES against REAL_VENDORS
it('builds to one index.html under 2 MB with nothing beside it', ...);        // vite build --mode demo into a temporary folder
```

- [ ] **Step 2: Run** `pnpm --filter @manila/web test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm --filter @manila/web test && pnpm --filter @manila/web build:demo && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `chore: a scan demo that needs no camera`.

### Task 11: Phone journeys, owner checklist, release `0.3.0-beta`

**Models:** implementer Sonnet, medium; one reviewer Sonnet, medium. The final whole-branch review after this task is Opus, high.

**Files:**
- Create: `docs/checklists/plan-2-owner-checklist.md`
- Modify: `e2e/phone-scan.spec.ts`, `e2e/phone-layout.spec.ts`, `CHANGELOG.md`, `package.json` (version `0.3.0-beta`), the tests that expect "Beta 0.2.0", `README.md` (Status), `docs/IMPLEMENTATION_PLAN.md` (status), `docs/DESIGN_BRIEF.md` ("Phone": the Menu, the sheets, the iPhone app and Back, Scan pages and Check page), `docs/APP_FLOW.md` (the Scan pages step, Check page, parts, and the Menu)

**Interfaces:**
- **The phone journeys** (`phone-scan.spec.ts`, project `phone`, serial, each with its own invented vendor):
  1. **Scanned invoice** (Task 9's journey). Also: as Admin, the audit trail shows "(scanned, 2 pages)".
  2. **Scanned receipt into a bundle:** scan a two-page receipt (Receipt, amount equal to an open bill). It is listed under Receipts waiting. **Attach to bills**, tick the bill, Create the folder. The bundle's downloaded PDF has the two receipt pages first, then the invoice.
  3. **Huge photo:** `page-huge.jpg` becomes a page whose stored picture is at most 3000 pixels on its longer side (read the embedded image size from the stored PDF with pdf-lib's low-level objects, or check the page box and the file size). The scan saves.
  4. **A long scan in parts:** add `table-page-1.jpg` 51 times with **Add photos already taken** (`setInputFiles` with many files). The screen says it will be saved as Part 1 and Part 2. With Invoice chosen it refuses to send. Choose Other document, "Statement", a folder; **Save**: two documents, "Statement, part 1 of 2" (50 pages) and "Statement, part 2 of 2" (1 page); the audit trail names both.
  5. **Offline and back:** with the details filled in, `context.setOffline(true)`, then **Save**: the network message, and the pages and details are still there. Go back online and **Save**: one document.
  6. **Reply lost:** `page.route('**/api/documents', …)` lets the request reach the server (`route.fetch()`), then aborts the reply. The screen shows the network message. **Save** again: "This was already saved before the connection dropped. Nothing was added twice." Open Bills lists the invoice once.
  7. **Viewer on a phone:** no Add document, no Scan with camera, Menu works.
  8. **Home Screen files and the app:** `/manifest.webmanifest` loads and parses with `display` `standalone`; each icon in it loads; the page links the manifest and the Apple touch icon and has the Apple meta tags. With `navigator.standalone` set, Back works and a document opens in the same window.
  9. **Lazy loading:** opening Home and Open Bills fetches no scanner or pdf-lib file; opening Scan pages fetches the scanner.
- **Real PostgreSQL pass** (PostgreSQL 16, re-run on the Windows server in Plan 7): run the whole server suite once against it. Specifically race two identical uploads with one key (one document, one audit entry, no deadlock). Apply migration 0008 to a database holding Plan 1b data.
- **Clock pass:** run the whole suite with the clock set into December 2026 and January 2027 under several time zones, as at the end of Plans 1 and 1b. The scan file name uses the phone's local time and must not affect any calendar date.
- **Owner checklist:** `docs/checklists/plan-2-owner-checklist.md` with exactly the content below.
- **CHANGELOG** `0.3.0-beta` in plain English: Manila on a phone, the Menu, the iPhone Home Screen app (full screen, Back, sign in once inside the app), Scan with camera with Manila's own scanner (it finds the page, straightens it and trims the background, keeping the paper's colours; Use the whole photo when it cannot), one PDF per scan, Turn, Retake, up to 50 pages per document and longer scans in two parts, and safe retries. Also say that the live camera scanner and installing Manila as an app on a computer or Android phone come after Plan 7's secure address.

**Owner checklist content** (write it to `docs/checklists/plan-2-owner-checklist.md`):

```markdown
# Plan 2 owner checklist (version 0.3.0-beta)

Written for the owner. No commands, no code. You need an iPhone. If someone in the office has an older iPhone, use it once too (step 3.12).

## 1. What Plan 2 does now

- Every screen fits a phone. The links at the top are under a **Menu** button, windows fill the phone screen with their buttons at the bottom, and nothing needs sideways scrolling.
- On an iPhone, Manila can be added to the Home Screen. It then opens full screen, like an app, with a **Back** button at the top.
- In Open Bills, while bills are ticked, a bar at the bottom of the phone screen says how many and has **Attach receipt**, so you do not have to scroll back up.
- **Scan with camera** inside **Add document**: take a photo of each page of a paper invoice, receipt, credit memo or other document. Manila finds the page in the photo, straightens it and trims the table away, like the Notes app's scanner. It keeps the paper's colours as they are. If it cannot find the page, you can use the whole photo or take it again.
- Manila keeps the whole scan as one PDF, one page per photo, and files it exactly like a file you chose. Pages can be turned, retaken, moved up or removed first.
- A document can have up to 50 pages. A longer scan is saved as Part 1 and Part 2, as an Other document (for example a statement).
- If the phone loses its connection while saving, pressing **Save** again never files a second copy.

What to expect from the scanner: it does well with a flat page on a darker, plain surface in good light. It is good, but not as polished as the iPhone's own scanner: it does not remove shadows or glare and does not whiten the paper, and it may not find a white page on a white desk.

## 2. Part A: on the demo, any time

The coordinator sends you the demo link (invented data only; nothing is saved). Open it on your iPhone in Safari.

1. Sign in as **filer**. Choose **Menu**, then **Open Bills**. Check that nothing on the screen needs sideways scrolling and every button is easy to tap.
2. Tick two bills of the same vendor. A bar at the bottom says "2 bills ticked" with **Attach receipt**. Tap it; the attach window opens. Choose **Cancel**.
3. Choose **Add document**. The window fills the screen. Tap the **Total** box: the number keys appear and the **Save** button can still be reached. Type 11 and tap another box: it reads 11.00.
4. Choose **Scan with camera**, then **Take a photo**. If your phone asks whether the browser may use the camera, allow it. Put a printed page on a dark table and photograph it from a slight angle. Manila shows "Check page 1" with the page straightened and the table trimmed away. Choose **Use this page**. (If the camera does not open inside the demo page, take the photo with the phone's camera app first and use **Add photos already taken**.)
5. Choose **Take another page** and photograph a second page while holding the phone sideways. It should still appear upright. If a page is sideways, choose **Turn** until it is right.
6. Tap a page's picture to see it larger. Small print should be readable, and the colours should look like the paper (a coloured logo stays coloured). Choose **Close**.
7. Choose **Use the whole photo** on page 2: it now shows the whole photo, table included. Choose **Use the found page** to go back.
8. Choose **Retake** on page 1 and take it again. Choose **Move up** on page 2, then **Remove** on one page.
9. Choose **Use these pages**. The window says "Scan, 1 page" (or how many you kept). Choose **Invoice**, fill in the details and **Save**. The invoice appears in Open Bills.
10. **The 50-page split:** choose **Add document**, **Scan with camera**, then **Use 10 sample pages (demo)** six times. When page 51 arrives, Manila says "This scan will be saved as Part 1 and Part 2." Choose **Use these pages**, then **Invoice**: Manila says an invoice can have at most 50 pages. Choose **Other document**, type "Statement", choose a folder and **Save**. Two documents appear in that folder: "Statement, part 1 of 2" and "Statement, part 2 of 2".
11. On a computer, open the same link, choose **Add document**, **Scan with camera** and **Use a sample page (demo)**, and save it the same way.

## 3. Part B: on the real Manila, once it is installed on the office server (Plan 7)

Do these on the office Wi-Fi first, then once away from the office through Tailscale.

1. **Add Manila to the Home Screen:** open Manila in Safari. The Sign in page shows a tip about the Home Screen. Tap the Share button, then **Add to Home Screen**, then **Add**. The Manila folder icon appears on the Home Screen.
2. **Full screen:** tap the icon. Manila should open full screen, with no Safari address bar, and the top bar should sit below the clock and battery, not under them. **If it opens inside Safari instead, or looks wrong, tell the coordinator:** the fallback is a small change that makes the icon open Manila in Safari, which works the same way otherwise.
3. **Sign in inside the app:** the app asks you to sign in even if you are signed in in Safari. That is expected: on an iPhone the app and Safari keep separate sign-ins. Sign in once. Leave the app alone for more than 30 minutes and come back: it asks you to sign in again, just like Safari.
4. **Moving around without a browser bar:** open a drawer, then a folder. The **Back** button at the top takes you back one step; the name Manila at the top takes you Home.
5. **Opening a document in the app:** open an invoice from Open Bills. The iPhone shows it full screen. Swipe from the left edge of the screen to the right to come back to Manila. **If you cannot get back, tell the coordinator.**
6. **A real scan in the app:** scan a two-page invoice from a real vendor as in Part A, and file it to Open Bills. On a computer, open it from Open Bills: one PDF, two pages, both upright, straight, trimmed and readable.
7. **Try the hard cases** and note for each whether Manila found the page, and whether the result is good enough to read:
   1. a page on a dark table
   2. a crumpled receipt (smooth it a little, but not flat)
   3. a page with glare from a lamp or window across part of it
   4. a long, thin till receipt on a light-coloured desk
   5. a page with one corner outside the photo (Manila should say part of the page is outside the photo)
   6. two pages side by side in one photo
   7. a white page on a white desk (Manila may not find it; **Use the whole photo** should still work)
8. **A photo from the photo library:** take a photo of a page with the iPhone's Camera app, then in Manila choose **Scan with camera** and **Add photos already taken** and pick it. It should be accepted and straightened. If Manila says the photo could not be opened, tell the coordinator.
9. **A scanned receipt in a bundle:** scan a receipt, save it (it waits under Receipts waiting to be attached), choose **Attach to bills**, tick the bill and attach. Download the bundle: the receipt's pages come first.
10. **Saving with a bad connection:** fill in a scan, turn on **Airplane mode**, and choose **Save**. Manila says it could not reach the server, and your pages and details are still there. Turn Airplane mode off and choose **Save** again. Open Bills shows the invoice once.
11. **Camera refused:** in the iPhone's Settings, take away the camera permission (Settings, Safari, Camera, then Deny). Choose **Scan with camera**, then **Take a photo**. If the camera does not open, the hint on the screen tells you what to do; **Add photos already taken** still works. Give the permission back afterwards.
12. **Many pages, and an older iPhone:** scan a statement of 10 pages or more, once on your iPhone and once on the oldest iPhone in the office. It saves as one document. If the older phone slows down badly, closes the page, or restarts Safari, tell the coordinator.

## 4. Checked only by automatic tests, not on a real phone

- The phone layout at the sizes of a small and a large phone, in Chrome's phone mode on a computer (not on a real iPhone).
- The camera step is tested with photo files handed to the camera box, not a real camera.
- The page finder is tested on drawn pictures (pages on tables, glare, curled pages, two pages, low-contrast receipts) and a few drawn photos, not on photos of real paper. Part B, step 7 is the real test.
- The iPhone's own behaviour (Safari, the full-screen app, the keyboard covering the screen, photos from the photo library) is only checked by you, in Parts A and B.

## 5. Questions for you

One question: how a scan longer than 50 pages is filed (Plan 2's "Questions for the owner"). The coordinator will ask it in plain words.
```

- [ ] **Step 1: Write the failing tests** (the journeys above in `phone-scan.spec.ts`; anything still missing from `phone-layout.spec.ts`).
- [ ] **Step 2: Run** `pnpm e2e`. Expected: FAIL.
- [ ] **Step 3: Implement** the helpers, the checklist, the CHANGELOG entry, the version and the document updates.
- [ ] **Step 4: Run** `pnpm -r test && pnpm typecheck && pnpm e2e`, the PostgreSQL pass and the clock pass. Expected: PASS.
- [ ] **Step 5: Commit** `chore: release 0.3.0-beta`, then tag `v0.3.0-beta` (local; pushing is the owner's call).

## Plan 1 and 1b carry-overs

**Resolved by this plan:**

- **Plans 2 and 4, source:** `createDocument` records `scan` for scans (Task 1). Plan 4 passes `{ source: 'email' }`, which `DocumentOrigin` already allows.
- **Plans 2 and 4, `storeOriginal`:** scans use the existing upload route and `storeOriginal`; there is no new storing path. `createDocument` now accepts only the branded `StoredOriginal`, so a later caller cannot forget the content lock (Task 1).

**Still open, for Plans 3 to 7** (unchanged; see Plans 1 and 1b): the Windows, HTTPS, firewall, database-role, proxy-origin, time-zone, leftover-file and NTFS items (Plan 7); `requireYearOpen` with `FOR SHARE` and Close the year (Plan 5); the Settings screen (Plan 5); logging redaction; the HEIC licence check before any sale (this plan adds no HEIC code to the phone side); dependency upgrades; test speed; the `documents(sha256)` and audit indexes; the Audit page polish; the owner questions from Plan 1b (the **Reset all sign-in waits** button, and remembering a corrected vendor spelling).

## Notes for later plans

- **Plan 3 (reader):**
  - A scan is a PDF holding only pictures: read it with OCR, page by page, on the server.
  - Honour each page's rotation (`/Rotate`), which is how **Turn** is stored.
  - The pages are JPEGs of up to 3000 pixels on the longer side, usually already straightened and trimmed (about 270 dots per inch for a Letter page that filled three quarters of the photo); a "whole photo" page still has the table around it.
  - `source: 'scan'` tells the reader to expect pictures rather than text. Parts of a long scan are Other documents and need no reading of amounts.
  - If the owner checklist shows the swipe back from a document does not work in the iPhone app, Plan 3's page pictures can feed a document page inside Manila with its own **Back** button.
- **Plan 4 (Inbox tray):** call `createDocument` with `{ source: 'email' }`. An email attachment has no upload key; repeat protection there comes from the mail item already being "Already filed, waiting to move" (spec 6.6).
- **Plan 7 (server install), hand-off from Plan 2:**
  - Once Manila is served over HTTPS with a Tailscale certificate, pages become a secure context.
  - **Installing Manila as an app on a computer** (the "install" window in Chrome and Edge) needs that secure address. Check it works and write the steps for the owner. Android also installs as an app then; no Android work is planned (almost no Android users).
  - **The live camera scanner (Stage 2)** becomes possible on the secure address: a camera view inside Manila that outlines the page live (Task 7's `findPage` on each 640-pixel frame), takes the photo automatically when the page is steady, and feeds the same Check page, Pages list and scan PDF. It would be its own plan or task after Plan 7, tested with Chromium's fake camera switches. In the office it only works if office phones open Manila by its secure Tailscale name rather than the plain office address; that is a decision for the owner then.
  - Re-run the owner checklist Part B on the real server, over the office Wi-Fi and over Tailscale, including the full-screen iPhone app on both addresses (it keeps a separate sign-in per address).
  - Check that the manifest and icons are served with the right type behind Tailscale Serve.
- **Possible follow-ups, only if the owner checklist asks for them:** a four-corner adjust on Check page if the finder is often wrong on real paper; three parts instead of two for very long scans; a lower `SCAN_SOURCE_LONG_EDGE` if older iPhones struggle; the Home Screen fallback (open in Safari) if the full-screen app misbehaves over plain HTTP.

## Carry-overs from reviews

Notes picked up while building this plan. Each belongs to the task named.

- **Untrusted PDFs are opened only through the guarded parser (Task 1 reviews).** A crafted PDF of a few kilobytes made pdf-lib work for many seconds and fill gigabytes of memory on the server's main thread (a 20 KB compressed bomb: 4.1 s and about 700 MB; 50 KB: 10 s and 1.5 GB; a 2 KB page tree that lists the same branch twice per level: 33 million pages, 11.4 s; 400,000 tiny objects: about 6 s). Every request froze meanwhile. Since Task 1's fixes:
  - `apps/server/src/modules/files/pdf-guard.ts` opens each PDF in its own worker thread: 3 s (`PDF_CHECK_TIMEOUT_MS`), a 256 MB heap (`PDF_WORKER_HEAP_MB`), and a stop when the worker's **own** memory (heap plus unpacked data, as the worker reports it) passes 512 MB (`PDF_WORKER_MEMORY_MB`); memory used elsewhere in the server never counts against a PDF. At most 2 PDF jobs run at once (`PDF_JOBS_AT_ONCE`), each taking and giving back its slot; a job that waits more than 10 s in line is refused with `SERVICE_BUSY` (503, Retry-After 5, "Manila is busy checking other files. Please try again in a moment."). A worker that cannot start or crashes is a server fault (`PdfWorkerFailed`): logged, answered 500, never "could not be read". `countPdfPages` counts the pages really in the page tree (never the declared `/Count`), refuses a tree that names a node twice, and walks at most 4 entries per allowed page plus 64.
  - Scans (`documents/scan.ts`) must also be shaped like Manila's own scan PDF, checked **inside the worker** while pdf-lib reads it: no object streams and no cross-reference streams (recognised by their real `/Type`, escapes like `/Obj#53tm` decoded, and never unpacked) and at most `MAX_SCAN_OBJECTS` = 520 objects (Manila's scan uses 3 per page plus 3), stopping as soon as there are more. No byte search is done, so picture data that happens to contain such words never refuses a good scan. **Task 6:** `makeScanPdf` must save with `useObjectStreams: false`, or every scan is refused.
  - The combined bundle PDF (`bundles/pdf.ts`): each PDF is checked once in its own worker (the slot is given back between PDFs, so scans never wait behind a whole bundle); a stopped or refused PDF becomes a placeholder page and is remembered by fingerprint for 15 minutes (at most 1,000 remembered), so the next download does not repeat the work. One download spends at most `BUNDLE_CHECK_BUDGET_MS` (6 s) of worker time on checks, and after one slow PDF the rest get 1 s each (`BUNDLE_CHECK_AFTER_SLOW_MS`; a normal PDF needs 0.2 to 0.4 s); PDFs left over get a placeholder for that download only. Then one worker combines the survivors, reading each PDF from disk itself (`pdf-combine.worker.ts`). PDFs chosen with **Choose a file** may use object streams (iPhone, Notes and Drive scanners do); for them the guard is the time and memory limit, not the scan shape.
  - **Memory of a combined PDF:** the server keeps the pictures (as JPEGs) until combining starts, and the combining worker holds about the sum of the PDFs' content (at most 500 pages; its own memory is capped at 2 GB). Ten 50 MB scans make a combined PDF of about 500 MB.
  - **Tasks 6 and 9:** nothing on the server parses a PDF outside this guard. **Plan 3 (reader):** read PDFs (text and OCR) only inside a guarded worker of this kind, reusing `runPdfWorker`, `pdfSlots` and `countTreePages`.
  - **Plan 7:** the worker files (`*.worker.ts`, `files/pdf-tree.ts`, `bundles/pdf-layout.ts`) import only pdf-lib, Node built-ins and each other, so Node loads them without a TypeScript loader. That needs Node.js 22.18 or later (now in `package.json` `engines` and the README); keep these files free of TypeScript-only syntax (no enums, no parameter properties, no `@manila/shared` imports).
- **Upload keys are lower-cased (Task 1 review).** `uploadMeta` lower-cases `uploadKey` once, so the same key in capitals takes the same lock and finds the same document.
- **Scan building blocks, for Tasks 7 and 8 (Task 6 reviews).**
  - **Task 8:** `readJpegInfo` needs the whole header area of the photo: pass it the whole file (or a slice large enough to hold every segment up to the picture data), never a short prefix, or it answers null for a good photo.
  - **Task 8:** every page is drawn and saved again as a JPEG at 0.85 (D4), which is what removes the phone's hidden details, location included. `makeScanPdf` also runs each page through `cleanJpeg` (drops EXIF, GPS, XMP, IPTC, comments, MPF, anything after the end, filler bytes and stray restart markers) as a second line of defence, and refuses a page that is not upright, over 3000 pixels, of another size, or not a plain JPEG.
  - **Task 11 (owner checklist):** the tiny built-in test picture `browserTurnsPhotos` decodes (2 by 1 pixels, tagged orientation 6) is checked in Chromium only; check on a real iPhone that a photo tagged sideways comes out upright exactly once.
  - **Task 7:** `Point` and `Corners` are defined in `scan/geometry.ts` (Task 6, for `ScanPage`); `image.ts` imports them from there instead of defining its own.
