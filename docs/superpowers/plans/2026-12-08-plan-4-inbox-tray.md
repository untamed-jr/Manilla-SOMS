# Manila Plan 4: The Inbox Tray Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Follow the loop in `AGENTS.md`, the "Usage budget rules" and the "Lighter review process" in `docs/IMPLEMENTATION_PLAN.md`; pass each subagent the model named in its task.

**Goal:** Admins and Filers see the shared mailbox inside Manila, with every mail folder. Each email carries a label (Invoice, Receipt, Other, Likely junk, Ask the Accountant) that a person can change with one click; corrections are remembered per sender. **File this** on an attachment shows what Manila read, asks the usual questions, saves the document to Open Bills or files it directly, offers the forward to rehab, and then moves the email to RECEIVED. **Attach to bills** on a receipt email saves the receipt (the email itself as a PDF when there is no attachment) and opens the attach window with suggestions. Emails can be forwarded, moved and deleted. When the mailbox cannot be reached, the tray says so with **Retry** and the rest of Manila keeps working; a move that failed is retried until it succeeds, and the email cannot be filed twice meanwhile. Manila never files, moves or deletes an email on its own.

**Architecture:** Unchanged: the server decides, the screens show. Three new server modules, each `service.ts` plus `routes.ts` as usual:

- **`mail/`, the mail connector.** One interface (`MailConnector`) with two implementations: `ImapConnector` (IMAP to read and organise, SMTP to forward, both encrypted, spec 11.2) and `FakeMailbox` (in memory, for server tests, `e2e/server.ts` and nothing else). The same contract tests run against both; in CI they also run against a real IMAP and SMTP test server in a container, so the fake cannot drift from the real thing.
- **`classifier/`.** Plain rules on the sender, the subject, the start of the text and the attachment names, plus what people corrected per sender. Never an outside service, never the reader's workers.
- **`inbox/`.** The tray: listing (live from the mailbox, nothing mirrored), filing from an email through the existing `createDocument`, the owed-move retrier, and the mail actions (label, move, delete, forward, forward to rehab).

**Tech Stack:** As Plan 3. New server dependencies, pinned to exact versions (they handle untrusted mail; check each licence at the pinned version and note it in the commit): **imapflow** (IMAP client, MIT), **nodemailer** (SMTP, MIT-0), **html-to-text** (turns an HTML-only email into plain text, MIT). Test only: the **GreenMail** standalone container (Apache-2.0) as a CI service. No new web dependency. Charset decoding uses Node's built-in `TextDecoder`.

**Spec:** `docs/superpowers/specs/2026-10-06-manila-design.md`: section 6 (6.1 to 6.6) is this plan's scope; it also uses 3 (the Inbox tray row of the permissions table), 4.1 (Receipts waiting in the tray; DO NOT PAY), 5.1 (sources, split), 5.2 to 5.5 (bundles, receipts, suggestions "and the body of its email", File directly), 5.7 (asking before creating), 8 (the tray has its own search; emails are not in the top search), 9 (audit: forwards, mail moves and deletions), 10 (mailbox password), 11.1 to 11.4 (mail connector, classifier, mail items, sender hints, settings, the two mail rules), 12 (versions) and 14 (mail safety: a separate test mailbox).

**Ends at:** `v0.5.0` (`0.5.0` in `package.json`, shown as "Beta 0.5.0").

**Coordinator:** Sonnet, medium effort, in a fresh session. Each task names the implementer and reviewer models; pass them when spawning subagents ("This switches automatically. You don't need to do anything.").

## Questions for the owner

None blocks the build. Each has a default the plan builds; each default sits in one place so it can change cheaply.

1. **How does Manila sign in to the mailbox?** *Default: with the mailbox's user name and a password (or a special "app password" the mail provider can issue for programs).* Some mail providers no longer allow that for shared mailboxes and insist on their own sign-in page; if so, one extra task adds that, and nothing else in the plan changes. Please ask whoever manages the mailbox which one applies.
2. **Where is the mailbox password kept?** The spec says "stored encrypted on the server"; the project rules say "in the server's own settings". *Default: in the server's own settings, never in Manila's records, never in the code, never shown or written to any log; when the server is installed (Plan 7) those settings are kept encrypted.* So both hold once Plan 7 is done.
3. **An email with several attachments.** *Default: each attachment (and each part of a split PDF) is filed on its own and cannot be filed twice; the email moves to RECEIVED after the first filing; the other attachments can still be filed from RECEIVED.* (Alternative: wait until every attachment is filed, which needs a "Done with this email" button.)
4. **A receipt email whose Attach is cancelled.** Spec 6.3 moves the email when the bundle is filed. *Default: the receipt is saved first (it then waits in Receipts waiting, as any receipt does); the email stays where it is, tagged "Receipt saved, waiting to be attached", and moves as soon as that receipt is attached to bills, from the tray or from Open Bills.*
5. **Delete.** *Default: Delete moves the email to the mailbox's own deleted-items folder, where the mail provider's portal can bring it back. Deleting an email that is already in that folder removes it for good, after "Delete forever?".*
6. **Does opening an email in the tray mark it as read in the mailbox?** *Default: no. Manila changes nothing in the mailbox by looking.*
7. **Are the labels visible in the mail provider's portal?** *Default: no. Labels and corrections stay inside Manila; nothing is written into the mailbox for them.*
8. **How emails look in the tray.** *Default: as plain text. HTML layout and pictures from the internet are never shown, because loading them would tell senders when the email was opened and could carry harmful content. Attachments open on their own.*
9. **Forward to rehab: when, and the subject without a PO.** *Default: offered after filing an invoice from the tray only (where spec 6.4 places it), not for credit memos and not for Add document. When the box is ticked but the invoice has no PO, the subject ends after the invoice number ("PALMWOOD INVOICE # 123456").*
10. **What goes first if time runs short?** *Default order:* (a) the tray search, (b) remembering label corrections per sender, (c) saving a body-only receipt email as a PDF. Spec 8 gives the tray its own search; the plan builds a simple one (sender or subject, in the folder shown) in Task 2.
11. **Admin settings before the Settings screen (Plan 5).** The spec makes auto-move and the rehab address Admin settings, but the Settings screen comes in Plan 5. *Default: a small Admin-only **Inbox settings** panel on the tray: move filed emails automatically (on), the folder they move to (RECEIVED, chosen from the mailbox's folders), and the rehab forwarding address (empty until the Admin types it). Plan 5 moves the panel into the Settings screen. While the rehab address is empty, the forward is not offered.* The real address is typed on the screen, never written into the repository.
12. **Forwarding an email (spec 6.5).** *Default: forwarded like the portal does: "Fwd:" subject, the original text below a short header, the original attachments attached, and a copy saved in the mailbox's Sent folder so the portal shows it.*

## Owner's answers of December 8, 2026 (they replace the defaults above where they differ)

1. **Mailbox provider and sign-in.** The owner's mail provider is a hosted IMAP/SMTP service; sign in with the full address and a password over an encrypted connection (IMAP port 993, SMTP port 465). Whether it needs an "app password" is still to be confirmed with the provider (the owner will ask). Keep every provider and host name out of the repository: configuration only, and only invented names (`mail.example.com`) in docs and tests. Switching to a cheaper provider is a later job and must need no code change.
2. **Password:** in the server's own settings (default).
3. **Several attachments: the email does NOT move until every attachment has been dealt with.** The tray shows how many of the attachments are filed. If the person tries to move the email (or the auto-move would run) while some are not dealt with, Manila warns and asks before going on. A **"Done with this email"** button marks the remaining attachments as dealt with (not needed) and lets the email move. This changes Tasks 4, 6 and 7 and needs its own audit entry.
4. **Cancelled receipt attach:** the default (the receipt waits in Receipts waiting; the email stays tagged until attached, then moves).
5. **Delete:** the default (to the mailbox's deleted items; "Delete forever?" from there).
6. **Read marker: Manila marks an email as read in the mailbox only when it is filed (when it moves).** Opening or looking changes nothing. The connector therefore needs a `markSeen` action (a person-triggered mail action, in the audit trail with the move). This changes Tasks 1 and 4.
7. **Labels:** stay inside Manila (default).
8. **Emails are shown with their real formatting** (layout, colours, tables), as the mail provider's own portal does, with **pictures from the internet hidden until the person presses "Show pictures" on that email.** The server cleans the HTML (no scripts, no forms, no embedded frames, no links that run code, no automatic fetching) and the screen shows it in a sandboxed frame with a strict content policy; images inside the email itself (attached) may show; remote images load only after "Show pictures", for that email only. Links open in a new tab with no referrer. This replaces the plain-text-only default and changes Tasks 2 and 6.
9. **Forward to rehab:** the subject never includes the PO: `VENDOR INVOICE # <invoice number>` (spec 6.4 amended). The box is still pre-ticked automatically when the PO matches the rehab pattern of spec 6.4 (five digits and two letters, with or without a dash); the person still presses to send (Manila does not send mail by itself). If the owner meant automatic sending with no press, that needs a separate decision.
10. **Nothing is cut for time:** build all of it, including the tray search, the per-sender label learning, and saving a text-only receipt email as a PDF.
11. **Inbox settings:** the small Admin-only panel on the tray (the technical choice was left to the coordinator).
12. **Forwarding other emails:** the default (the way ordinary mail does it: "Fwd:", original text and attachments, a copy in Sent).

## Where this plan sits

| Plan | Covers (spec sections) | Status |
|---|---|---|
| 1, 1b, 2, 3 | Core cabinet, owner changes, phone and scanner, the reader (and the DO NOT PAY hold) | Built, `v0.4.1` |
| **4. Inbox tray (this plan)** | 6 | Written, 8 tasks |
| 5 to 7 | Search, years and settings; card wallet; server install | To write |

## Models and effort

| Task | Implementer | Reviewer | Why |
|---|---|---|---|
| 1. The mail connector and its test double | Sonnet, medium | One Opus, medium | The mailbox login, encryption, and never changing mail by reading it |
| 2. Mail records and reading the tray | Sonnet, medium | One Opus, medium | A migration, organization filters, serving untrusted attachments |
| 3. Labels and the classifier | Sonnet, medium | One Sonnet, medium | Plain rules; tests and mutation testing guard them |
| 4. Filing from an email, and moves owed | Opus, high | Two Opus, high | Originals, audit, locking and repeat protection (full process) |
| 5. Move, delete, forward, forward to rehab | Sonnet, medium | One Opus, medium | Sends mail out of the server; audit before acting |
| 6. The tray screens | Sonnet, medium | One Sonnet, medium | Screens |
| 7. File this and Attach to bills screens | Sonnet, medium | One Sonnet, medium | Screens over Task 4's server rules |
| 8. Journeys, demo, owner checklist, release `v0.5.0` | Sonnet, medium | One Sonnet, medium | Tests and release work |
| Coordinating (the main session) | Sonnet, medium | | The plan carries the decisions |
| Final whole-branch review (after Task 8) | Opus, high | | |

If a Sonnet implementer fails the same task twice, retry once on Opus, then stop and tell the owner (`AGENTS.md`).

**If time runs short** (the default cut order is question 10 above): the tray search goes first, then learning labels per sender (labels still show, Manila's own guess only), then saving a body-only receipt email as a PDF (the person saves it by hand from the portal).

## Decisions made in this plan, and why

**D1. The tray is live; nothing is mirrored.** The folder list and each page of emails come from the mailbox when the tray asks (50 per page, newest first), so a change made in the portal shows on the next refresh, and a change made in Manila shows in the portal at once (spec 6). The screen refreshes every 60 seconds while the tray is open, and on **Retry**. Manila keeps rows only for what spec 11.3 names: which email a document came from, its label when a person set one, and any move still owed (D5). Email text and attachments are never stored, except an attachment that is filed, which becomes an original.

**D2. Two ways to name an email.** For acting on an email now: its folder, the folder's `uidValidity` and the email's `uid` (`MailRef`); a stale reference (the email moved in the portal) answers `NOT_FOUND` "That email has moved. Refresh the tray." For remembering an email across moves: its **message key**, the `Message-ID` header lower-cased without `<>` (at most 250 characters), or, when an email has none, `h:` plus the SHA-256 of its From, Date, Subject and size. "Already filed" and owed moves use the key.

**D3. Reading never changes the mailbox.** Bodies and attachments are fetched with `BODY.PEEK`, so the read state stays as it was (question 6). Labels are never written into the mailbox (question 7). The only things that change the mailbox are a person's **Move**, **Delete**, **Forward** and **Forward to rehab**, and the move after a person's filing (spec 6.2 step 5, 6.3 step 4, retried by D5). The background retrier only completes moves that a person's filing created; it never starts one.

**D4. The server fetches every byte.** A tray request names an email and an attachment (`part`, or `body` for the email itself), never carries a file. The server downloads the attachment (at most `MAX_UPLOAD_BYTES`; bigger is refused with "This attachment is too large to file.") and then follows exactly the upload path: the same sniffing, PDF guard, split and `storeOriginal`, extracted from the upload route into `documents/save-upload.ts` so both routes share it. The reader is called with `source: 'email'`. The **email as a PDF** (spec 6.3, a receipt with no attachment) is made on the server with pdf-lib from the email's plain text: header lines (From, To, Date, Subject) then the text, Helvetica, Letter pages, at most 20 pages (then a last line "The rest of the email is not included."), characters the standard font cannot show written as `?`, no dates in the PDF's own metadata, saved without object streams. The same email therefore always gives the same bytes, which matters because a request repeats after every question. The stored name is `Email from <sender address> <YYYY-MM-DD>.pdf`.

**D5. Filing has two steps, and the second is remembered** (spec 6.6, 11.4).
- **Step A, one transaction:** take the mail-item lock (`pg_advisory_xact_lock` on `mail-item:<orgId>:<messageKey>`, first in the lock order), refuse with `EMAIL_ALREADY_FILED` (409, "This email was already filed.") if this attachment (and split range) is already filed, store the original, `createDocument(…, { source: 'email', email })`, record the filing, and record the owed move: for an invoice, credit memo or other document `moveWhen = 'now'`; for a receipt `moveWhen = 'attached'` (question 4). When one email gives both, `now` wins: an email with an invoice filed moves now, whatever its receipts.
- **Filed means a live document.** A filing counts while its document exists and is not in Manila's Trash. A document moved to the Trash (filed by mistake) frees that attachment to be filed again; a permanent delete removes the filing row with it (`mail_filings.document_id` references `documents` `on delete cascade`, so the Trash's permanent delete and Empty Trash keep working). Restoring a trashed document after the attachment was filed again is caught by the usual possible-duplicate question. For `attached`, receipts in the Trash are left out; when no live receipt from that email remains, the owed move is cancelled with `mail.not_done` ("its receipt was moved to the Trash"). No owed move when auto-move is off, when the email is already in the target folder, or when the target folder does not exist (Manila never creates a mail folder; the tray tells the Admin to create it in the portal).
- **Step B, after the commit:** the same request tries the move once (10-second limit) and answers `email: 'moved' | 'waiting_to_move' | 'stays'`. A move that fails stays owed.
- **The retrier** (`inbox/mover.ts`, started by `main.ts` every 60 seconds; never in tests or e2e, which call it directly): for each owed move that is due and whose condition holds (`now`; or `attached`: every receipt filed from that email is in a bundle), it looks for the email by its key in exactly two folders: the folder where it was filed (found: move it; done), then the target folder (found: someone moved it already; done). In neither (moved elsewhere or deleted in the portal): stop, record why, never search any other folder. A failure waits 1, 2, 4 … minutes, at most 15, and tries again, forever. Each attempt's failure is written to the server log by error kind only, never subject, sender or content.
- **Meanwhile** the email shows **Already filed, waiting to move** and **File this** on that attachment is refused by the server.

**D6. Audit first, then act** (spec 9, and "every change writes an audit entry in the same transaction"). A mailbox action cannot sit inside a database transaction. So: the audit entry is written and committed **before** the action (`mail.move`, `mail.delete`, `mail.forward`, `mail.label`); if the action then fails, a second entry `mail.not_done` says so ("… was not done: the mailbox did not answer"). A crash between the two leaves an entry saying a person asked, which is true. Filing: the `document.create` entry (same transaction as the document) names the email in `after.email = { from, subject }` and the owed move; the move's completion is `mail.moved` and a stopped move is `mail.not_done`, both under the name of the person whose filing asked for it. Entries name an email by sender address and subject (subject cut to 80 characters); never its text, attachments or anything from the mailbox login.

**D7. The classifier is cheap and local** (`classifier/rules.ts`, pure). Input: sender address, subject, `preview` (the first 2,000 characters of the plain text), attachment names and types, and `bulk` (the email carries `List-Unsubscribe` or `Precedence: bulk/list`). All of these come with every `MailSummary` (Task 1), so listing and opening classify from the same inputs and give the same label, which the sender hints rely on. Output: `invoice`, `receipt`, `other`, `junk`, or `ask`.
- A **document attachment** is a PDF, JPEG, PNG or HEIC.
- **Receipt words** (subject, text, attachment names): receipt, payment receipt, payment confirmation, payment received, thank you for your payment, amount paid. **Invoice words:** invoice, inv #, credit memo, credit note, bill for. **Other words:** statement, W-9, contract, quote, order confirmation. Matched as whole words, ignoring case; patterns are linear (Plan 3's hostile-text rule).
- `invoice` needs invoice words and a document attachment; `receipt` needs receipt words (an attachment is not needed: spec 6.3); `other` needs other words; `junk` needs a bulk header or "unsubscribe" in the text, **and** no document attachment, **and** no invoice or receipt words.
- **Confident means exactly one category qualifies.** None or several: `ask` (Ask the Accountant, spec 6.1).
- **Corrections per sender** (spec 6.1, 11.3): when a person changes a label, Manila stores the label on that email and a sender hint (sender address, what Manila said, what the person chose). For a later email from that sender, when the rules say the same thing they said then, the person's choice is used. So a vendor whose invoices were "Ask the Accountant" becomes "Invoice", while that vendor's receipts, which the rules already know, stay "Receipt".
- The reader's workers are never used to label (one reading at a time, up to 20 s per picture page): labelling never slows the tray or Add document.

**D8. Plain text only, safe attachments** (question 8). The server sends the screen only plain text: the `text/plain` part, or the `text/html` part turned into text with `html-to-text` (links shown as text, pictures dropped), at most 256 KB (then "The rest of this email is not shown."). The screen never renders mail HTML. An attachment is opened through `GET …/attachments/:part`: PDF, JPEG, PNG and HEIC (checked by sniffing the bytes, as uploads are) inline with their own type; anything else only as a download, `application/octet-stream`, with `nosniff`. The same Content-Disposition helper as documents.

**D9. Configuration and the organization** (question 2). `mail/config.ts` reads `MANILA_MAIL_ADDRESS`, `MANILA_MAIL_USER`, `MANILA_MAIL_PASSWORD`, `MANILA_MAIL_IMAP_HOST`, `MANILA_MAIL_IMAP_PORT` (default 993, encrypted from the start), `MANILA_MAIL_SMTP_HOST`, `MANILA_MAIL_SMTP_PORT` (465 encrypted from the start, or 587 with STARTTLS required). None set: the tray says "The mailbox is not set up yet. Whoever runs the server adds its login to the server's settings." Some set: the server starts anyway (the cabinets must keep working, spec 6.6), logs which variable is missing (never a value), and the tray says "The mailbox settings on the server are incomplete. Whoever runs the server should check them." Certificates are always checked; no environment variable can turn that off (a test-only constructor option exists for the CI container, and a test proves `mailConfigFromEnv` can never set it). The server reads `apps/server/.env` when present (`--env-file-if-exists`; `.env` is already in `.gitignore`); `apps/server/.env.example` lists the names with empty values. The mailbox belongs to the installation, which has one organization: `buildApp({ mail })` takes the connector, and every row the tray writes carries that organization's id. Add to the list of deliberate exceptions: the connector itself is per installation (multi-company later moves it per organization).

**D10. One test double, checked against a real server.** `FakeMailbox` implements `MailConnector` in memory: folders with special uses, emails built from invented parts, switches `unreachable`, `failNextMove`, `failNextSend`, and a list of what was sent. `mail/contract.test.ts` is one suite run against the fake always, and against `ImapConnector` when `MANILA_TEST_MAIL_URL` is set; the `server-tests-postgres` CI job gains a GreenMail service container and that variable (the job keeps its name, so branch protection is unchanged). No hand-written IMAP server. Nobody needs a real mailbox until the owner checklist.

**D11. Rehab forward** (spec 6.4; `packages/shared/src/rehab.ts`, pure, mutation-tested). `isRehabPo(po)`: after trimming, five digits, an optional dash, two letters (`12345-PM`, `12345PM`; letters in either case). `rehabSubject(vendorName, invoiceNumber)`: `VENDOR INVOICE # <number>` all in capitals, with no PO in the subject (spec 6.4 as amended, owner answer 9); `rehabPo` was not built. The forward attaches the document's stored file (for a split part, the part), is sent to the setting `rehab_forward_address`, and is shown as sent only after the mail server accepts it; a failure answers `MAILBOX_UNAVAILABLE` and the screen offers **Try again**.

**D12. Suggestions read the email too** (spec 5.4). `suggestFor` gains an optional `extraText` argument whose words are added to the receipt's words for the "by number" rule. The suggestions route passes the email's plain text when the receipt was filed from an email and the mailbox answers within 5 seconds; otherwise the receipt alone, as today. Nothing else about suggestions changes; a held (DO NOT PAY) bill is still never suggested and still refused when attaching.

## Global Constraints

Everything in the Global Constraints of Plans 1, 1b, 2 and 3 still holds. In particular:

- **Manila never files, moves or deletes an email on its own** (spec 6). Every mailbox change starts from a person's click; the retrier only finishes moves a person's filing created (D3, D5).
- **Originals are never modified.** A filed attachment is stored exactly as decoded from the email; a split part follows Plan 3. The email-as-PDF is a new file made once, deterministically (D4).
- **Nothing leaves the server** except what a person sends on purpose (a forward) and the mailbox connection itself. No email, attachment or text goes to any outside service, AI included; no remote content is loaded, by the server or by the screen (D8).
- **No secrets in the repository.** The mailbox login is only in the server's environment configuration; never stored in the database, never shown, never logged, never in an audit entry, error message or test fixture (D9). `imapflow` and `nodemailer` loggers are off.
- **Encrypted connections only** (spec 11.2): IMAP over TLS, SMTP over TLS or required STARTTLS, certificates checked.
- **The server enforces every rule.** Viewers get 403 on every `/api/inbox` route; "already filed", the owed move, the questions of Plan 1b, the DO NOT PAY refusal and the amount check are all checked on the server.
- **Every change writes an audit entry** (D6). Audit entries never hold email text, attachment content, passwords or card details.
- **Every table except `organizations` has `organization_id`, and every query filters by it**: `mail_items`, `mail_filings`, `sender_hints`, and the retrier.
- **Money is integer cents; calendar dates are `YYYY-MM-DD` strings.** An email's own date is a timestamp, shown as received; any calendar date taken from it (the email-as-PDF name) is cut from the ISO text, never built through a `Date` from a calendar date.
- **Errors** are `AppError` codes from `packages/shared/src/errors.ts`. Two new codes: `MAILBOX_UNAVAILABLE` (503, with `Retry-After`) and `EMAIL_ALREADY_FILED` (409).
- **Lock order** (Plan 3, extended at the front): mail-item lock → upload-key lock → content locks → vendor-key lock → bundle row → document rows in id order → invoice-key lock → vendor-folder lock → folder-name lock → folder rows → vendor reading hint rows.
- **Real names stay out of the repository.** Fixtures use invented vendors ("Cedar Ridge Supply", "Harbor Mobility", "Northwind Medical") and `example.com` or `.example` addresses; the mail provider is never named.
- **Test first; one task per commit** with the session's attribution lines; plain-English wording as given in each task.

## Review Focus

1. **Never on its own.** No code path moves, deletes or flags an email except a person's request or an owed move recorded by a person's filing; listing, opening, labelling, reading an attachment and suggestions leave the mailbox unchanged, read state included (contract test: the `\Seen` flag is unchanged after `open` and `attachment`, on the fake and on GreenMail). Tasks 1, 2, 4.
2. **Filed once, moved after.** Two Filers pressing **File this** on the same attachment at the same moment: one document, the other gets `EMAIL_ALREADY_FILED` (real PostgreSQL race). The move is never tried before step A commits; a refused question (unknown vendor, duplicate, folder) leaves no filing and no owed move; a failed move stays owed through a server restart and is done by the retrier; an email moved away in the portal stops the owed move with an audit entry and is never searched for elsewhere. Deliberate breaks: drop the mail-item lock, try the move inside the transaction, let the retrier search every folder: a test must fail each time. Task 4.
3. **The mailbox goes away.** With `FakeMailbox.unreachable`, every tray request answers `MAILBOX_UNAVAILABLE` within its time limit, Open Bills, uploads and bundles keep working, and the tray shows the message with **Retry**. A mailbox that drops mid-filing after step A leaves the document saved and the move owed. Tasks 2, 4, 6.
4. **Hostile email.** An attachment over 50 MB is refused before it is stored; a "PDF" attachment that is really HTML is refused like an upload; a hostile PDF attachment goes through the guard; an HTML-only email with scripts, styles and remote pictures reaches the screen as plain text with no tag and no remote address loaded; a 10 MB text body is cut at 256 KB; an email with no Message-ID gets a stable key; a subject full of symbols does not slow the classifier. Tasks 2, 3, 4.
5. **The rules spec 14 names.** The rehab PO pattern and the subject line (every example of spec 6.4, the dash added, no PO), and "an email is moved only after its document is saved" and "an email already filed cannot be filed again" (spec 11.4) are tested and in the mutation list. Tasks 4, 5.
6. **The login stays secret.** A failed sign-in to the mailbox, a wrong certificate and a refused SMTP send produce messages and log lines without the password or user name; `GET /api/inbox/status` and the settings never return them. Task 1.
7. **Viewers and other organizations.** Every `/api/inbox` route answers 403 to a Viewer; rows written for one organization are never read for another. Tasks 2, 3, 4, 5.

## Migrations and data

| Migration | What it does |
|---|---|
| `0012_mail.sql` (Task 2) | **`mail_items`**: `id uuid`, `organization_id`, `message_key text` (1 to 300 characters), `sender text` (lower case), `folder text`, `uid_validity text`, `uid int` (where it was when last acted on), `label text` null (a person's label: `invoice`, `receipt`, `other`, `junk`, `ask`), `move_to text` null, `move_when text` null (`now`, `attached`), `move_by uuid` null and `move_by_name text` null, `move_attempts int` default 0, `move_next_try_at timestamptz` null, `created_at`. Unique on (`organization_id`, `message_key`); `move_to`, `move_when`, `move_by` and `move_by_name` all set or all null. **`mail_filings`**: `id`, `organization_id`, `mail_item_id`, `part text` (an IMAP part id or `body`), `split_first int` null, `split_last int` null, `document_id` (references `documents`, `on delete cascade`), `created_by`, `created_at`. Indexed on (`organization_id`, `mail_item_id`); not unique, because an attachment whose document went to the Trash can be filed again (D5); the mail-item lock makes the check safe. **`sender_hints`**: `id`, `organization_id`, `sender`, `manila_label`, `person_label`, `updated_by`, `updated_at`; unique on (`organization_id`, `sender`, `manila_label`). Checks on the allowed values. |

Write `schema.ts` first, run `drizzle-kit generate`, check the SQL, run it again to confirm no changes. Additive only. `docs/BACKEND_SCHEMA.md` gains the three tables (Task 2). Settings keys are added in code (Task 2): `mail_auto_move` (boolean, default `true`), `mail_filed_folder` (text, default `RECEIVED`), `rehab_forward_address` (an email address or `null`, default `null`).

## File Structure

New and changed files only.

```
packages/shared/src/
  errors.ts                      MAILBOX_UNAVAILABLE, EMAIL_ALREADY_FILED                         (Task 2)
  inbox.ts                       MailRef (Task 1); labels, InboxStatus, tray DTOs, Zod schemas     (Tasks 1 to 5)
  rehab.ts                       isRehabPo, rehabSubject                                         (Task 5)
  messages.ts                    tray wording                                                       (Tasks 2 to 7)
apps/server/src/
  app.ts                         buildApp({ mail? })                                                (Task 2)
  main.ts                        connector from the environment; the retrier every 60 s            (Tasks 2, 4)
  lib/errors.ts                  statuses of the two new codes                                      (Task 2)
  modules/mail/connector.ts      MailConnector, MailRef, MailSummary, MailMessage, MailUnavailable  (Task 1)
  modules/mail/config.ts         mailConfigFromEnv                                                  (Task 1)
  modules/mail/imap.ts           ImapConnector (imapflow, nodemailer, html-to-text)                 (Task 1)
  modules/mail/message-key.ts    messageKey                                                         (Task 1)
  modules/mail/email-pdf.ts      emailPdf: the email as a PDF                                       (Task 4)
  modules/mail/test/fake-mailbox.ts   FakeMailbox, invented emails                                  (Task 1)
  modules/mail/contract.test.ts  one suite, the fake and (in CI) GreenMail                          (Task 1)
  modules/classifier/rules.ts    classify (pure)                                                    (Task 3)
  modules/classifier/hints.ts    loadSenderHints, saveSenderHint                                    (Task 3)
  modules/inbox/service.ts       status, folders, list, open, attachment                            (Task 2)
  modules/inbox/labels.ts        setLabel                                                           (Task 3)
  modules/inbox/file.ts          fileFromEmail (step A, then B)                                     (Task 4)
  modules/inbox/mover.ts         runOwedMove, runOwedMoves                                          (Task 4)
  modules/inbox/actions.ts       moveEmails, deleteEmails, forwardEmail, forwardToRehab             (Task 5)
  modules/inbox/routes.ts        /api/inbox/*                                                       (Tasks 2 to 5)
  modules/documents/save-upload.ts   the upload path, shared by both routes                         (Task 4)
  modules/trash/service.ts       unchanged code; tests that a permanent delete removes the filing   (Task 4)
  modules/documents/routes.ts    uses save-upload                                                   (Task 4)
  modules/documents/service.ts   DocumentOrigin email gains { from, subject }                       (Task 4)
  modules/bundles/suggestions.ts, routes.ts   extraText from the email                              (Task 5)
  modules/settings/service.ts    three mail settings                                                (Task 2)
  cli/mail-check.ts              connects with the configuration, prints counts only                (Task 1)
  db/schema.ts, db/migrations/0012_mail.sql (and snapshot)                                          (Task 2)
apps/server/.env.example         variable names, empty values                                       (Task 1)
apps/server/stryker.config.json  classifier/rules.ts, inbox/file.ts, inbox/mover.ts                 (Tasks 3, 4)
packages/shared/stryker.config.json   rehab.ts                                                      (Task 5)
.github/workflows/ci.yml         GreenMail service and MANILA_TEST_MAIL_URL in server-tests-postgres (Task 1)
apps/web/src/
  inbox.ts                       tray queries and requests                                          (Tasks 6, 7)
  pages/Inbox.tsx                the tray page                                                      (Task 6)
  components/inbox/FolderList.tsx, EmailList.tsx, EmailView.tsx, LabelChip.tsx, MoveDialog.tsx,
    ForwardDialog.tsx, InboxSettings.tsx, MailboxProblem.tsx                                         (Task 6)
  components/inbox/RehabForward.tsx                                                                  (Task 7)
  components/AddDocumentDialog.tsx   a file can come from an email                                  (Task 7)
  components/AppBar.tsx, App.tsx, auditActions.ts                                                   (Task 6)
  test/fakeApi.ts, demo/         a stand-in tray for tests and the demo                             (Tasks 6, 8)
e2e/server.ts                    FakeMailbox with invented emails                                   (Task 8)
e2e/inbox.spec.ts, e2e/phone-layout.spec.ts                                                         (Task 8)
docs/checklists/plan-4-owner-checklist.md                                                           (Task 8)
```

---

### Task 1: The mail connector and its test double

**Models:** implementer Sonnet, medium; one reviewer Opus, medium.

**Files:** create `packages/shared/src/inbox.ts` (`MailRef` only), `mail/connector.ts`, `config.ts`, `imap.ts`, `message-key.ts`, `test/fake-mailbox.ts`, `contract.test.ts`, `config.test.ts`, `message-key.test.ts`, `cli/mail-check.ts`, `apps/server/.env.example`; modify `apps/server/package.json` (exact `imapflow`, `nodemailer`, `html-to-text`; script `mail-check`; `start` reads `.env` when present), root `package.json` (`"mail-check": "pnpm --filter @manila/server mail-check"`), `.github/workflows/ci.yml`, `CLAUDE.md` ("Commands"), `README.md` ("Configuration": the mail variables and `mail-check`).

**Interfaces:**
- `type MailRef = { folder: string; uidValidity: string; uid: number }` in `packages/shared/src/inbox.ts`. Folder paths can hold `/` and other characters, so a `MailRef` always travels in a query string or a request body, never in a URL path.
- `type MailFolder = { path: string; name: string; special: 'inbox' | 'sent' | 'trash' | 'junk' | 'drafts' | null; total: number; unseen: number }`.
- `type MailAttachment = { part: string; filename: string; mime: string; size: number }`.
- `type MailSummary = { ref: MailRef; key: string; from: { name: string | null; address: string }; to: string[]; subject: string; receivedAt: string /* ISO timestamp */; seen: boolean; bulk: boolean; preview: string; attachments: MailAttachment[] }` (`preview`: the first 2,000 characters of the plain text, D7); `type MailMessage = MailSummary & { text: string; textCut: boolean }`.
- `type OutgoingMail = { to: string; subject: string; text: string; attachments: { filename: string; mime: string; bytes: Buffer }[]; saveToSent: boolean }`.
- `interface MailConnector { folders(): Promise<MailFolder[]>; list(folder: string, o: { offset: number; limit: number; search?: string }): Promise<{ total: number; messages: MailSummary[] }>; open(ref: MailRef): Promise<MailMessage | null>; attachment(ref: MailRef, part: string): Promise<{ filename: string; mime: string; bytes: Buffer } | 'too_large' | null>; find(folder: string, key: string): Promise<MailRef | null>; move(ref: MailRef, toFolder: string): Promise<void>; remove(ref: MailRef, o: { permanently: boolean }): Promise<void>; send(mail: OutgoingMail): Promise<void>; close(): Promise<void> }`. `null` means the email or part is not there (stale `uidValidity` included).
- `class MailUnavailable extends Error { kind: 'connect' | 'sign_in' | 'certificate' | 'timeout' | 'refused' }`: every connection, sign-in, certificate and time-out failure, and a send the server refused. Its message never holds the user name or password.
- `messageKey(h: { messageId: string | null; from: string; date: string; subject: string; size: number }): string` (D2).
- `mailConfigFromEnv(env: NodeJS.ProcessEnv): MailConfig | null`, throwing `Error('MANILA_MAIL_SMTP_HOST is not set …')` naming only the variable (D9).
- `new ImapConnector(config: MailConfig, testOnly?: { insecureTls: true })`: one IMAP connection, opened when first needed, re-opened after a failure; commands one at a time; 10 s to connect, 20 s per command; `list` newest first using `SEARCH` (`search` matches sender or subject), fetching per email the envelope, the body structure, the `List-Unsubscribe` and `Precedence` header fields and the first 2,000 bytes of the first text part, all with `PEEK` (an HTML part's preview goes through `html-to-text`); `open` and `attachment` with `BODY.PEEK`, text part decoded with `TextDecoder` (the part's charset, else UTF-8), HTML through `html-to-text` (D8), cut at 256 KB; `attachment` refuses parts over `MAX_UPLOAD_BYTES` without downloading them; `remove` moves to the `\Trash` folder unless `permanently` or there is none (then permanent); `send` through nodemailer with TLS required, then IMAP `APPEND` to the `\Sent` folder when `saveToSent`. Loggers off.
- `FakeMailbox` implements the same interface; `new FakeMailbox({ folders, emails })`, `addEmail(folder, invented)`, switches `unreachable`, `failNextMove`, `failNextSend`, and `sent: OutgoingMail[]`. Changing `uidValidity` of a folder is possible, to test stale references.
- `pnpm mail-check` connects with the server's configuration and prints only: whether sign-in worked, the number of folders, the number of emails in Inbox, whether a RECEIVED folder exists, whether the Sent and deleted-items folders were found. Never a name, address or subject.

**Tests (write first):**
- `contract.test.ts`, on the fake, and on `ImapConnector` against GreenMail when `MANILA_TEST_MAIL_URL` is set (seed by sending invented emails through GreenMail's SMTP): folders list Inbox and the special folders; `list` pages newest first with `bulk` and `preview` filled and `search` matches sender and subject; `open` returns the text of a plain email and the text of an HTML-only email with no `<` tag left and no remote address loaded; **`\Seen` is unchanged after `open` and `attachment`**; a 10 MB body comes back cut with `textCut`; an attachment comes back byte for byte; an attachment over the limit is `too_large`; a stale `uidValidity` gives `null`; `find` finds by key in a folder and not in another; `move` and `remove` (to deleted items, and permanently) do what they say; `send` delivers with attachments and saves to Sent.
- `config.test.ts`: nothing set gives `null`; one missing variable throws naming it, with no value in the message; port 143 or 25 is refused; no environment value can set `insecureTls`.
- `message-key.test.ts`: `<ABC@x.example>` and `abc@x.example` give the same key; no Message-ID gives a stable `h:` key.
- With a wrong password on GreenMail, `MailUnavailable` has kind `sign_in` and neither the message nor any log line contains the user name or password.

- [x] **Step 1:** Write the failing tests. **Step 2:** Run `pnpm --filter @manila/server test`: FAIL.
- [x] **Step 3:** Implement; add the GreenMail service (`greenmail/standalone`, a pinned tag) and `MANILA_TEST_MAIL_URL` to the `server-tests-postgres` job. **Step 4:** Run the server tests and `pnpm typecheck`: PASS; push and see the contract suite pass in CI against GreenMail.
- [x] **Step 5:** Commit `feat: the mail connector, a test mailbox, and a connection check`.

### Task 2: Mail records and reading the tray

**Models:** implementer Sonnet, medium; one reviewer Opus, medium.

**Files:** create `inbox/service.ts`, `inbox/routes.ts`, `inbox/service.test.ts`, `db/migrations/0012_mail.sql`; modify `shared/inbox.ts`, `shared/errors.ts`, `messages.ts`, `index.ts`, `lib/errors.ts`, `db/schema.ts`, `settings/service.ts`, `app.ts`, `main.ts`, `test/` helper (`createTestApp({ mail })`), `docs/BACKEND_SCHEMA.md`, `ARCHITECTURE.md` (Plan 4 row, dependencies, the per-installation connector exception).

**Interfaces:**
- `type MailLabel = 'invoice' | 'receipt' | 'other' | 'junk' | 'ask'`; `MAIL_LABEL_WORDS = { invoice: 'Invoice', receipt: 'Receipt', other: 'Other', junk: 'Likely junk', ask: 'Ask the Accountant' }` (spec 6.1).
- `type InboxStatus = { state: 'ok' | 'not_set_up' | 'unreachable'; address: string | null }`.
- `type TrayEmail = MailSummary-without-to & { label: MailLabel; labelBy: 'manila' | 'person'; state: 'new' | 'filed' | 'waiting_to_move' | 'receipt_waiting'; filedParts: { part: string; split: { first: number; last: number } | null }[] }`.
- Routes (Admin and Filer; Viewer 403; Zod on params and query): `GET /api/inbox/status`; `GET /api/inbox/folders`; `GET /api/inbox/emails?folder=&page=&search=` (50 per page, `search` up to 100 characters); `GET /api/inbox/email?folder=&uidValidity=&uid=` (a `TrayEmail` with `text`, `textCut`); `GET /api/inbox/attachment?folder=&uidValidity=&uid=&part=` (D8). `main.ts` builds the connector with `mailConfigFromEnv` and passes it to `buildApp` (an incomplete configuration: no connector, and `status` answers `not_set_up` with `MAILBOX_INCOMPLETE_MESSAGE`).
- `MailUnavailable` becomes `AppError('MAILBOX_UNAVAILABLE', MAILBOX_UNAVAILABLE_MESSAGE)` with `Retry-After: 30`; no connector: `status` answers `not_set_up` and the other routes answer the same code with `MAILBOX_NOT_SET_UP_MESSAGE`.
- Labels in this task: `label` is the row's person label if any, else `'ask'` (Task 3 fills in the classifier). `state` comes from `mail_items` and `mail_filings` for the keys on the page (one query, filtered by organization).
- Messages: `MAILBOX_UNAVAILABLE_MESSAGE = 'The mailbox cannot be reached right now. Open Bills, the cabinet and uploads keep working. Try again in a moment.'`, `MAILBOX_NOT_SET_UP_MESSAGE = 'The mailbox is not set up yet. Whoever runs the server adds its login to the server's settings.'`, `MAILBOX_INCOMPLETE_MESSAGE = 'The mailbox settings on the server are incomplete. Whoever runs the server should check them.'`, `EMAIL_MOVED_MESSAGE = 'That email has moved. Refresh the tray.'`, `EMAIL_ALREADY_FILED_MESSAGE = 'This email was already filed.'`, `WAITING_TO_MOVE_TAG = 'Already filed, waiting to move'` (spec 6.6), `FILED_TAG = 'Filed'`, `RECEIPT_WAITING_TAG = 'Receipt saved, waiting to be attached'`, `TEXT_CUT_MESSAGE = 'The rest of this email is not shown.'`.
- Settings: the three keys of "Migrations and data", with Zod rules; `rehab_forward_address` is `z.email().max(254).nullable()`.

**Tests (write first):** a Viewer gets 403 on every route; status `not_set_up` without a connector and `unreachable` with the fake switched off, and every other route answers 503 `MAILBOX_UNAVAILABLE` within 25 s; folders and a page of emails come from the fake; search narrows the page; an email filed in another organization shows as `new` here; opening an HTML-only email sends plain text; an attachment that sniffs as PDF is served inline as `application/pdf`, a `.pdf` that is really HTML is served as `application/octet-stream` download with `nosniff`; a stale reference answers 404 with `EMAIL_MOVED_MESSAGE`; the settings accept and audit the three keys and refuse a bad address; the migration applies on a real PostgreSQL 16 and the unique and check constraints hold.

- [x] **Steps 1 to 5** as Task 1, plus the PostgreSQL run. Commit `feat: the Inbox tray lists the mailbox's folders and emails`.

### Task 3: Labels and the classifier

**Models:** implementer Sonnet, medium; one reviewer Sonnet, medium. Add `src/modules/classifier/rules.ts` to `apps/server/stryker.config.json`.

**Files:** create `classifier/rules.ts`, `classifier/hints.ts`, `inbox/labels.ts` and their tests; modify `inbox/service.ts` (labels on listing), `inbox/routes.ts`, `shared/inbox.ts`, `shared/messages.ts`.

**Interfaces:**
- `classify(e: { sender: string; subject: string; text: string; attachments: { filename: string; mime: string }[]; bulk: boolean }): MailLabel` (D7). Called with the `MailSummary` fields only (`preview`, never the full text), at listing and at opening alike.
- `loadSenderHints(db, ctx, senders: string[]): Promise<Map<string, Map<MailLabel, MailLabel>>>`; the label shown is `mail_items.label ?? hint(sender, classify(…)) ?? classify(…)`.
- `setLabel(tx, ctx, input: { ref: MailRef; key: string; sender: string; manilaLabel: MailLabel; label: MailLabel })`: upserts the `mail_items` row (label), upserts the sender hint, audit `mail.label` ("Ana labelled the email from billing@cedar-ridge.example "Invoice 2044" as Invoice (Manila said Ask the Accountant)"). `POST /api/inbox/label` with `{ ref, label }`; the server re-reads the email to get `key`, `sender` and `manilaLabel` (never from the screen).

**Tests (write first):** invoice words and a PDF give Invoice; invoice words and no attachment give Ask the Accountant; receipt words with no attachment give Receipt; a newsletter with `List-Unsubscribe`, no attachment and no invoice words gives Likely junk; the same newsletter with a PDF invoice attached gives Invoice; invoice and receipt words together give Ask the Accountant; "statement" gives Other; a person's change to Invoice on an Ask email makes the next Ask email from that sender Invoice, while that sender's receipt email stays Receipt; another sender is unaffected; another organization is unaffected; a label change writes one audit entry and changes nothing in the fake mailbox; a Viewer gets 403; 20,000 characters of repeated symbols classify in under 50 ms.

- [x] **Steps 1 to 5** as Task 1. Commit `feat: label tray emails, and remember corrections per sender`.

### Task 4: Filing from an email, and moves owed

**Models:** implementer Opus, high; two reviewers Opus, high (plan and spec; bugs and risk). Full process: the deliberate breaks of Review Focus 2, and a real PostgreSQL run racing two filings of the same attachment. Add `src/modules/inbox/file.ts` and `src/modules/inbox/mover.ts` to `apps/server/stryker.config.json`.

**Files:** create `documents/save-upload.ts`, `mail/email-pdf.ts`, `inbox/file.ts`, `inbox/mover.ts`, `inbox/file.test.ts`, `inbox/mover.test.ts`, `mail/email-pdf.test.ts`; modify `documents/routes.ts` (uses `save-upload.ts`, behaviour unchanged: its existing tests must pass untouched), `documents/service.ts` (`DocumentOrigin` `{ source: 'email'; email: { from: string; subject: string } }`, the audit `after.email`, summary ending ` (from an email)`), `inbox/routes.ts`, `main.ts`, `shared/inbox.ts`, `messages.ts`, `trash/trash.test.ts` (the filing tests; `trash/service.ts` itself should need no change).

**Interfaces:**
- `saveUpload(db, ctx, dataDir, file: { buffer: Buffer; name: string }, meta: UploadMeta, origin: DocumentOrigin, hooks?: { before?: (tx: Tx) => Promise<void>; after?: (tx: Tx, document: DocumentDto) => Promise<void> }): Promise<UploadResult>`: the checks and transaction now in `POST /api/documents` (scan check, split part, `putFile`, upload key, `storeOriginal(s)`, `createDocument`). Inside the one transaction, `before` runs first (the mail-item lock and the already-filed check, which throws) and `after` runs right after `createDocument` (the filing row and the owed move).
- `fileFromEmail(db, ctx, deps: { mail: MailConnector; dataDir: string }, input: FileFromEmailInput): Promise<FileFromEmailResult>`, where `fileFromEmailInput = z.strictObject({ ref, part: z.string().max(50) /* or 'body' */, meta: uploadMeta /* uploadKey, source and scanPart refused */ })` and `FileFromEmailResult = UploadResult & { email: 'moved' | 'waiting_to_move' | 'stays' }`. `part: 'body'` is allowed only for a receipt or an Other document and uses `emailPdf`. Order: role; fetch the email and the bytes (unreachable: 503, nothing saved); `saveUpload` with `before` = mail-item lock, upsert `mail_items` (folder, `uidValidity`, uid, sender), refuse `EMAIL_ALREADY_FILED` when a live filing (D5) exists for the same part and split range; and `after` = insert the filing and the owed move (D5); commit; then `runOwedMove` once with a 10 s limit.
- `emailPdf(e: { from: string; to: string[]; receivedAt: string; subject: string; text: string }): Promise<Uint8Array>` (D4).
- `runOwedMove(db, mail, orgId, itemId): Promise<'moved' | 'waiting' | 'stopped' | 'not_due'>`; `runOwedMoves(db, mail, orgId, now = new Date())`; one at a time (an in-process flag). Audit `mail.moved` and `mail.not_done` (D6) under `move_by` / `move_by_name`. `main.ts` calls `runOwedMoves` every 60 s when a connector exists.
- Routes: `POST /api/inbox/read` with `{ ref, part }` answers a `Reading` (Plan 3's `readDocument` with `source: 'email'`; the `body` part reads the email PDF); `POST /api/inbox/file` with `fileFromEmailInput`; `POST /api/inbox/move-now` with `{ ref }` runs that email's owed move now (used after an attach, Task 7).

**Tests (write first):**
- An invoice PDF attachment files into Open Bills with `source: 'email'`, the audit entry names the email and the owed move, and the email is in RECEIVED afterwards (`email: 'moved'`).
- The stored original's fingerprint equals the attachment's bytes.
- The questions of Plan 1b (unknown vendor, duplicate, filing away a dollar amount, folder) come back as for an upload; answering them files once; a refused attempt leaves no filing, no owed move and no document.
- Filing the same part again answers `EMAIL_ALREADY_FILED`; another attachment of the same email still files; a split PDF attachment files part 1 and part 2 separately and refuses part 1 twice.
- **Race (real PostgreSQL):** two simultaneous filings of the same part make one document; the other gets `EMAIL_ALREADY_FILED`.
- With `failNextMove`: the document is saved, `email: 'waiting_to_move'`, the listing shows `waiting_to_move`, filing again is refused; `runOwedMoves` later moves it and writes `mail.moved`; the waits grow 1, 2, 4 … to 15 minutes; a fresh app (restart) still finds and does the owed move.
- An email moved away in the portal before the retry: the move stops with `mail.not_done`, and only the filing folder and the target folder were searched (the fake records every folder it was asked about); an email already moved to RECEIVED in the portal: done, no move sent.
- **Trash:** the filed invoice moved to Manila's Trash: the attachment can be filed again; permanently deleting a filed document, and Empty Trash, succeed and remove the filing; a `attached` email whose only receipt goes to the Trash gets its owed move cancelled with `mail.not_done`; an email with an invoice and a receipt filed moves now.
- Auto-move off: no owed move, `email: 'stays'`. No RECEIVED folder: no owed move, `email: 'stays'`.
- A receipt files to Receipts waiting with `moveWhen: 'attached'`; nothing moves until the receipt is bundled (through the existing `createBundle`), then `move-now` or the retrier moves it; a held (DO NOT PAY) bill is still refused when that receipt is attached.
- `part: 'body'`: the email PDF of the same email is identical byte for byte on two requests; non-WinAnsi characters become `?`; a 21-page text stops at 20 pages with the last line.
- A Viewer gets 403; a 60 MB attachment is refused before anything is stored; a hostile PDF attachment is stopped by the guard as an upload is.
- The existing `upload.test.ts`, `split.test.ts` and `phone-scan.test.ts` pass unchanged.

- [x] **Steps 1 to 5** as Task 1, plus the PostgreSQL run and the deliberate breaks. Commit `feat: file an email's attachment from the tray, then move the email`.

### Task 5: Move, delete, forward, forward to rehab

**Models:** implementer Sonnet, medium; one reviewer Opus, medium. Add `src/rehab.ts` to `packages/shared/stryker.config.json`.

**Files:** create `packages/shared/src/rehab.ts`, `rehab.test.ts`, `inbox/actions.ts`, `inbox/actions.test.ts`; modify `inbox/routes.ts`, `bundles/suggestions.ts` and `routes.ts` (D12), `suggestions.test.ts`, `shared/inbox.ts`, `messages.ts`.

**Interfaces:**
- `isRehabPo(po: string | null): boolean`, `rehabSubject(vendorName: string, invoiceNumber: string): string` (D11; the subject has no PO).
- `moveEmails(db, ctx, mail, input: { refs: MailRef[]; to: string })`, `deleteEmails(db, ctx, mail, input: { refs: MailRef[]; permanently: boolean })`: 1 to 100 emails; audit first, then act, then `mail.not_done` for each that failed (D6); answer `{ done: number; notDone: number }`. `permanently: true` is refused unless the emails are already in the deleted-items folder or the mailbox has none (question 5). Moving or deleting an email that has an owed move cancels that move (recorded in the same audit entry).
- `forwardEmail(db, ctx, mail, input: { ref: MailRef; to: string /* z.email() */ })` (question 12): subject `Fwd: <subject>`, text `---------- Forwarded message ----------` then From, Date, Subject, To lines, a blank line and the email's text; the original attachments, together at most 25 MB (more: `VALIDATION`, "These attachments are too large to forward. Forward it from the mail provider's portal."); `saveToSent: true`.
- `forwardToRehab(db, ctx, mail, dataDir, input: { documentId: string })`: the document must be this organization's invoice, not in the Trash; `rehab_forward_address` must be set (else `VALIDATION`, "The rehab forwarding address is not set. An Admin sets it in Inbox settings."); the subject from `rehabSubject`; the text `Invoice attached.`; the stored file attached under its stored name. Answers `{ sent: true }` only after `send` resolves.
- Routes: `POST /api/inbox/move`, `POST /api/inbox/delete`, `POST /api/inbox/forward`, `POST /api/inbox/forward-rehab` (Admin, Filer). Messages: `rehabPrompt(address)` gives "Forward to rehab@example.com?" for that address (spec 6.4); `FORWARD_FAILED_MESSAGE` is "The email was not sent: the mail server did not confirm it. Try again."; `deleteConfirm(n)` gives "Delete this email? It goes to the mailbox's deleted items, where the mail provider's portal can bring it back." for one, and "Delete 12 emails? They go to the mailbox's deleted items, where the mail provider's portal can bring them back." for 12; `DELETE_FOREVER_CONFIRM` is "Delete forever? This cannot be undone."
- `suggestFor(db, ctx, dataDir, receiptId, extraText?: string)`.

**Tests (write first):**
- `rehab.test.ts`: `12345-PM` and `12345PM` and ` 12345-pm ` are rehab; `1234-PM`, `123456-PM`, `12345-P`, `12345-PMX`, `12345 PM` are not; `rehabSubject('Palmwood', '123456')` is `PALMWOOD INVOICE # 123456` (spec 6.4 as amended, owner answer 9: no PO in the subject).
- Move and delete act on the fake and write one entry each before acting; a failure adds `mail.not_done` and the email is where it was; permanent delete is refused outside the deleted-items folder; 101 emails are refused; a Viewer gets 403.
- Forward sends to the address with the attachments and a Sent copy; a failed send answers `MAILBOX_UNAVAILABLE` with `FORWARD_FAILED_MESSAGE`, an audit pair (asked, not done), and nothing in `sent`.
- Forward to rehab sends the invoice's stored file with the spec's subject to the setting's address; refused for a receipt, a document in the Trash, another organization's invoice, and when the address is not set.
- A receipt filed from an email whose text names an open invoice number gets that invoice suggested; with the mailbox unreachable the suggestions are the receipt's alone and come within 6 s.

- [x] **Steps 1 to 5** as Task 1. Commit `feat: move, delete and forward emails, and forward invoices to rehab`.

### Task 6: The tray screens

**Models:** implementer Sonnet, medium; one reviewer Sonnet, medium.

**Files:** create `apps/web/src/inbox.ts`, `pages/Inbox.tsx`, `components/inbox/FolderList.tsx`, `EmailList.tsx`, `EmailView.tsx`, `LabelChip.tsx`, `MoveDialog.tsx`, `ForwardDialog.tsx`, `InboxSettings.tsx`, `MailboxProblem.tsx` and tests; modify `App.tsx` (route `/inbox`, Admin and Filer only), `AppBar.tsx` (an **Inbox** link for Admins and Filers), `auditActions.ts` (the new actions in plain words), `test/fakeApi.ts`.

**What the screen does** (the screen holds no rules; every refusal shows the server's words):
- **Layout.** Computer: folders on the left (Inbox first, then RECEIVED, then the rest A to Z, each with its unread count), the email list in the middle, the open email on the right. Phone (390 and 320 pixels): a folder picker at the top, the list, and the open email as its own view with **Back**. The **Receipts waiting** section (the existing `ReceiptsWaiting` component) sits above the list when there are some (spec 6.3).
- **List.** Each row: sender, subject, received date and time, a paper-clip when there are attachments, the label chip, and the tags **Filed**, **Already filed, waiting to move** or **Receipt saved, waiting to be attached**. A search box (sender or subject) above the list. 50 per page with **Older** and **Newer**. Ticking rows shows **Move** and **Delete** for the ticked emails; **Select all Likely junk** ticks the junk on this page.
- **Label chip.** One click opens the five labels (spec 6.1 words); choosing one sends the change and the chip shows it at once.
- **Open email.** Sender, to, date, subject, the plain text (with `TEXT_CUT_MESSAGE` when cut), the attachments each with **Open** and, for a PDF or picture, **File this** (Task 7) and, on a Receipt-labelled email, **Attach to bills** (Task 7; also **Attach to bills** on the email itself when it has no document attachment). **Forward**, **Move to…**, **Delete**.
- **Delete** asks `deleteConfirm(n)` (or `DELETE_FOREVER_CONFIRM` inside the deleted-items folder) and shows how many were done and not done.
- **Mailbox problems** (`MailboxProblem`): `not_set_up` shows `MAILBOX_NOT_SET_UP_MESSAGE`; `unreachable` or any 503 shows `MAILBOX_UNAVAILABLE_MESSAGE` with **Retry** (spec 6.6). The app bar, Open Bills and the cabinet are untouched.
- **Inbox settings** (Admin only, a small panel opened from the tray's header; question 11): **Move filed emails automatically** (on or off), **Move them to** (the mailbox's folders), **Rehab forwarding address** (an email address or empty). Saved through `PUT /api/settings/:key`.
- The list refreshes every 60 seconds while the page is open and after every action.

**Tests (write first):** a Viewer has no Inbox link and `/inbox` shows the usual not-allowed page; folders, list, tags and the label chip render from the fake; changing a label sends one request; search sends the text; ticking two rows and **Delete** asks the plural sentence and sends both; **Select all Likely junk** ticks only junk; opening an HTML-only email shows text only (no element from the email's HTML in the page); a 503 shows the message and **Retry** refetches; `not_set_up` shows its message; Inbox settings show for an Admin only and send the three keys; receipts waiting show above the list; the phone layout shows the folder picker and **Back**; every interactive element has a name (`a11y.test.tsx`).

- [x] **Steps 1 to 5** with `pnpm --filter @manila/web test`. Commit `feat: the Inbox tray screens`.

### Task 7: File this and Attach to bills screens

**Models:** implementer Sonnet, medium; one reviewer Sonnet, medium.

**Files:** create `components/inbox/RehabForward.tsx` and its test; modify `AddDocumentDialog.tsx` (and its reading test), `reading.ts`, `components/inbox/EmailView.tsx`, `inbox.ts`, `test/fakeApi.ts`.

**Interfaces:**
- `AddDocumentDialog` gains `from?: { kind: 'email'; ref: MailRef; part: string; fileName: string }`. With it, the dialog shows no file picker (the file named instead), reads through `POST /api/inbox/read` instead of `/api/reader/read`, saves through `POST /api/inbox/file` (`meta` without `uploadKey`) instead of `POST /api/documents`, and everything else is unchanged: the type choice, Read by Manila, the split offer, Open Bills or **File directly**, and every question through `useConfirmFlow`. Implement the switch as one small `source` object (`read`, `save`) chosen when the dialog opens, not as branches through the dialog.
- **File this** (spec 6.2) opens that dialog for the attachment. After a save the dialog says, by `email`: `moved`: "Saved. The email moved to RECEIVED." (the folder's real name); `waiting_to_move`: "Saved. The email will move to RECEIVED when the mailbox answers."; `stays`: "Saved."
- **Rehab forward** (`RehabForward`, spec 6.4, question 9): after an **invoice** is saved from the tray and the rehab address is set, the dialog shows the checkbox `rehabPrompt(address)`, ticked when `isRehabPo(po)` of the saved document, with the subject it will use (`rehabSubject`) and **Done**. **Done** with the box ticked sends `POST /api/inbox/forward-rehab` and shows "Sent." only after the server answers; a failure shows `FORWARD_FAILED_MESSAGE` with **Try again** and **Close without sending**.
- **Attach to bills** (spec 6.3) opens the same dialog with Receipt chosen (for `part: 'body'`, the file named "The email itself, saved as a PDF"); after the receipt saves, the existing `AttachWaitingReceiptDialog` opens for that receipt (Suggested and **Accept suggestions** as in Plan 3; the server now adds the email's words). When the bundle is filed the screen calls `move-now` for the email and refreshes the tray. Cancelling leaves the receipt in Receipts waiting and the email tagged **Receipt saved, waiting to be attached**.
- An attachment already filed shows **Filed** instead of **File this**; an `EMAIL_ALREADY_FILED` answer shows its message and refreshes.

**Tests (write first):** File this reads through the tray route and fills the boxes with Read by Manila; Save sends `/api/inbox/file` with `ref` and `part` and no upload key; a vendor question and a folder question are asked and repeated with the answers; the three `email` outcomes show their sentences; a split offer saves part 1 then part 2 through the tray route; the rehab box is ticked for `12345PM` and not for `4417-3`, shows the subject `VENDOR INVOICE # <number>` (no PO), and is not shown for a credit memo, an Add document upload, or an empty address; a failed forward shows **Try again** and never "Sent."; Attach to bills on a body-only email saves the email PDF as a receipt and then opens the attach window with suggestions; cancelling the attach shows the receipt-waiting tag; a held bill in the attach window cannot be ticked (Plan 3 behaviour unchanged).

- [x] **Steps 1 to 5** with `pnpm --filter @manila/web test`. Commit `feat: File this and Attach to bills from the Inbox tray`.

### Task 8: Journeys, demo, owner checklist, release `v0.5.0`

**Models:** implementer Sonnet, medium; one reviewer Sonnet, medium. The final whole-branch review after this task is Opus, high.

**Files:** create `e2e/inbox.spec.ts`, `docs/checklists/plan-4-owner-checklist.md`; modify `e2e/server.ts` (a `FakeMailbox` with invented emails: two invoices with PDFs made by `e2e/reader-fixtures.ts`, a receipt with a PDF, a body-only receipt, a newsletter, an unclear email; test-only, never shipped), `e2e/phone-layout.spec.ts` (the Inbox at 390 and 320 pixels), `apps/web/src/demo/*` (a stand-in tray with the same invented emails), `CHANGELOG.md`, `VERSIONING.md` (history row `v0.5.0`), `package.json` (`0.5.0`), the tests that expect "Beta 0.4.1", `README.md` (Status, the mailbox configuration), `docs/IMPLEMENTATION_PLAN.md` (Plan 4 status), `docs/APP_FLOW.md` and `docs/DESIGN_BRIEF.md` (the tray), `docs/it-deployment-outline.md` (the mailbox connection is outbound IMAP and SMTP over TLS to the mail provider; the login lives in the server's configuration).

**Journeys** (`inbox.spec.ts`): (1) computer: open the tray, the invoice email is labelled Invoice; **File this**; the boxes fill; answer the folder question; Save; the bill is in Open Bills and the email in RECEIVED; tick the rehab box (rehab PO) and **Done**: "Sent."; as Admin the audit trail shows the filing, the move and the forward. (2) the same email cannot be filed again. (3) the move fails once (the fake's switch through a test-only route of `e2e/server.ts`): the tag shows **Already filed, waiting to move**; after the retrier runs it is in RECEIVED. (4) the receipt email: **Attach to bills**, **Accept suggestions**, attach; the email moves. (5) the newsletter: change its label to Likely junk, **Select all Likely junk**, **Delete**. (6) the mailbox switched off: the message and **Retry**; Open Bills still opens. (7) phone project: open an email, **Back**, label change.

**Owner checklist** (`plan-4-owner-checklist.md`), in plain words: (A) on the demo: the tray, the labels, File this with the confirm screen, the rehab box, Attach to bills, Delete, the mailbox-problem message; (B) after Plan 7, on the real server with the **test mailbox** (never accounting@ before the December trial, spec 14): whoever runs the server adds the mailbox login to the server's settings and runs `pnpm mail-check` (exact keystrokes) and reports what it prints; send the test mailbox a few invoices, a receipt with a PDF, a receipt in the email text only and a newsletter (forwarded from real mail is fine; it stays in the mailbox and on the server); then check each label, file two invoices (one with a rehab PO, sending the forward to an address you can read), attach the receipt, save the text-only receipt, move and delete an email, and confirm each change shows in the mail provider's portal and that a change made in the portal shows in the tray after **Retry**; set the Inbox settings. (C) the December trial on accounting@. What is checked only by tests: two people filing the same email at once, a move retried after a restart, hostile attachments, other organizations.

**CHANGELOG `v0.5.0`:** the Inbox tray shows the shared mailbox and all its folders; each email is labelled and the label can be changed with one click, and Manila remembers corrections per sender; File this saves an invoice or credit memo from an email with what Manila read and moves the email to RECEIVED; Attach to bills saves a receipt (even one that is only the email's text) and attaches it with suggestions; forward to rehab after filing an invoice with a rehab PO; forward, move and delete emails; when the mailbox cannot be reached, the tray says so and the rest of Manila keeps working, and a move that failed is retried; Manila never files, moves or deletes an email on its own; nothing is sent outside the server except the forwards you send.

- [x] **Steps 1 to 4** (`pnpm -r test && pnpm typecheck && pnpm e2e`, then CI green on the pushed commit). **Step 5:** Commit `chore: release v0.5.0, the Inbox tray`; the tag and GitHub Release are made automatically from `VERSIONING.md` when the branch reaches `main`.

## Plan 1 to 3 carry-overs

**Resolved here:** Plan 1b "Plan 4: reuse `createDocument`, `useConfirmFlow` and the Receipts waiting section; filing from the tray asks the same vendor and folder questions; `createDocument` must record `source: 'email'`" (Tasks 4, 6, 7). Plan 2 "Plan 4: an email attachment has no upload key; repeat protection comes from the mail item" (Task 4, D5). Plan 1 and 2 "any code that stores a file and then adds a document row must call `storeOriginal`" (Task 4 reuses the upload path through `save-upload.ts`). Plan 3 "call `readDocument(…, { source: 'email' })` for File this and `suggestFor` for Attach to bills, adding the email body's words; a receipt that is the email itself is saved as a PDF first" (Tasks 4, 5, D4, D12). Plan 1's owner question "a list of unattached receipts is planned for the Inbox tray plan" was built in Plan 1b; the tray shows it (Task 6).

**Still open, for Plans 5 to 7:** see Plan 3's list. Added for Plan 5: move the Inbox settings panel into the Settings screen; the top search still leaves tray emails out until filed (spec 8). Added for Plan 7: keep the server's environment configuration (with the mailbox password) encrypted on the Windows server and readable only by the Manila service (spec 10, question 2); allow outbound IMAP (993) and SMTP (465 or 587) to the mail provider in the firewall; run `pnpm mail-check` on the server; one server process (the retrier and its in-process flag assume it); check the time zone shown for an email's received time.

## Notes for later plans

- **Plan 5 (search):** tray emails are not in the top search; filed documents are (with `source: 'email'`).
- **Multi-company (after 1.0.0):** the mailbox configuration moves from the environment to one per organization; `buildApp({ mail })` becomes a lookup by organization.

## Carry-overs from reviews

(Filled in while building.)

- **Owner's decisions (December 10, 2026):** Show pictures was removed by the owner's decision of December 10, 2026; remote pictures never load (the cleaner never emits a remote `img`, and the content policy allows only `data:` pictures). The mailbox's own address is told only to an Admin: a Filer's `GET /api/inbox/status` carries `address: null`; the rehab address and filed folder are still told to Filers. This replaces the "Show pictures" part of question 8's answer.

- **Final review (December 10, 2026):** migration 0013's `mail_filings_split_shape` does not refuse a split range whose `split_of` is empty (the comparison is unknown, so it passes); the migration is applied and left as is, `docs/BACKEND_SCHEMA.md` now says so, and a later migration may tighten it.

- **Task 2 (December 9, 2026, owner's decision):** a picture inside an email with a Content-ID and no `attachment` disposition is hidden from the attachment list only when it is under 50 KB (a logo or signature image); a larger one (a phone photo of a receipt, as Apple Mail and Gmail send them) is listed and fileable, named `picture.<ext>` when it has no file name. Task 4 must file such a photo like any attachment, and spec 6.3's "no attachment" path does not apply to an email that has one.
- **Task 5 review (December 10, 2026):** a person's move or delete cancels an owed move before the mailbox is asked, so if that action then fails, the filed email stays where it is and is not moved automatically afterwards. The owner is to be told.
