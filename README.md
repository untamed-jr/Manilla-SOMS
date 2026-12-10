<p align="center">
  <img src="docs/logo/banner.svg" alt="Manila: a digital filing cabinet for vendor invoices" width="720">
</p>

<p align="center">
  <a href="https://github.com/untamed-jr/Manilla-SOMS/actions/workflows/ci.yml"><img src="https://github.com/untamed-jr/Manilla-SOMS/actions/workflows/ci.yml/badge.svg" alt="Everyday checks"></a>
  <a href="https://github.com/untamed-jr/Manilla-SOMS/actions/workflows/codeql.yml"><img src="https://github.com/untamed-jr/Manilla-SOMS/actions/workflows/codeql.yml/badge.svg" alt="Code scanning (CodeQL)"></a>
  <a href="https://github.com/untamed-jr/Manilla-SOMS/releases"><img src="https://img.shields.io/github/v/release/untamed-jr/Manilla-SOMS?color=ebd59c&label=release" alt="Latest release"></a>
  <a href="https://github.com/untamed-jr/Manilla-SOMS/commits/main"><img src="https://img.shields.io/github/last-commit/untamed-jr/Manilla-SOMS/main?color=2f363c" alt="Last commit"></a>
  <img src="https://img.shields.io/badge/TypeScript-strict-3178c6" alt="TypeScript, strict mode">
  <img src="https://img.shields.io/badge/node-%E2%89%A5%2022.18-2f363c" alt="Node.js 22.18 or later">
  <img src="https://img.shields.io/badge/PostgreSQL-16-2f363c" alt="PostgreSQL 16">
  <a href="https://github.com/prettier/prettier"><img src="https://img.shields.io/badge/code_style-prettier-ff69b4.svg" alt="Code style: Prettier"></a>
</p>

<p align="center">
  <a href="#features">Features</a> ·
  <a href="#status">Status</a> ·
  <a href="#getting-started">Getting started</a> ·
  <a href="#configuration">Configuration</a> ·
  <a href="#development">Development</a> ·
  <a href="#documentation">Documentation</a>
</p>

---

**Manila** is a private digital filing cabinet for vendor invoices. It replaces the print, post and file routine: bills wait in an **Open Bills** folder, and paid bills are filed in manila folders by vendor and year, with the receipt on top. It runs on your own server, and nothing is ever sent to an outside service.

- **First customer:** Example Medical Supplies
- **Target:** version 1.0 live on January 1, 2027

> [!NOTE]
> "Manila" is a working name only. The final name is undecided.

## Features

**The cabinet**

- Sign-in with Admin, Filer and Viewer roles, and a slowdown after repeated wrong passwords
- One **Add document** flow for invoices, receipts, credit memos and other documents
- **Open Bills** and **Receipts waiting**, with search and a button per vendor
- Bundle a receipt with the invoices and credit memos it paid, and open them as one combined PDF built on the spot
- Manila asks before it creates a vendor or a folder, and warns about a possible duplicate invoice
- **Edit details**, the **Trash**, user management and a tamper-proof audit trail

**Reading** (the reader)

- Choose a file, and Manila reads it on the server and fills in the type, vendor, number, date, PO and total for you to check. Each filled box is tagged **Read by Manila**, and nothing is saved until you press Save
- Reads scans and photos too, with a note that picture reading is less accurate
- Learns where each vendor prints its details when you correct one
- Suggests the open invoices a receipt probably pays (nothing is ever ticked for you)
- Splits a PDF that holds more than one document, keeping the original exactly as uploaded

**The Inbox tray**

- Admins and Filers see the shared mailbox inside Manila, with every mail folder, live from the mail provider (nothing is copied). Each email carries a label (Invoice, Receipt, Other, Likely junk, Ask the Accountant) that one click can change, and Manila remembers corrections per sender
- **File this** on an attachment shows what Manila read and asks the usual questions, then saves the document (to Open Bills or filed directly) and moves the email to RECEIVED. **Attach to bills** does the same for a receipt, including a receipt that is only the email's own text, which Manila saves as a PDF
- After an invoice with a rehab PO is filed, Manila offers to forward it to the rehab address an Admin set in **Inbox settings**
- Forward, move and delete emails; **Done with this email** for the attachments that need no filing
- An email's own layout is shown in a locked frame (no scripts, no forms; pictures that sit on the internet are never loaded, and there is no button to show them)
- When the mailbox cannot be reached the tray says so with **Retry** and the rest of Manila keeps working; a move that failed is retried until it works. Manila never files, moves or deletes an email on its own

**Phone and scanner**

- Every screen fits a phone, and Manila can be added to an iPhone's Home Screen
- Scan paper with the phone's camera using Manila's own scanner: it finds, straightens and trims the page and keeps its colours (one PDF per scan, up to 50 pages, longer scans in two parts)
- Safe retries on a poor connection: pressing Save again never files a second copy

**Rules Manila never breaks**

- Originals are never modified. Stored files are written once and only read after that
- The server enforces every rule and permission; the screens hold none of their own
- Every change writes an audit entry in the same database transaction, and audit entries are never changed or deleted
- Money is whole cents, and calendar dates are plain `YYYY-MM-DD` text
- Nothing leaves the server: no invoice, receipt or card detail goes to an outside service, including AI services

## Status

| Part | State |
|---|---|
| Design | Approved |
| Plan 1 and 1b: the core cabinet and the owner's changes | Built |
| Plan 2: phone layout, iPhone app and scanner | Built |
| Plan 3: the reader and the confirm screen | Built |
| Plan 4: the Inbox tray | Built |
| Plans 5 to 7: search and archives, the card wallet, the Windows server install and backups | Not built yet |

Current version: **v0.5.0** (shown in the app as "Beta 0.5.0").

## Built with

TypeScript throughout, in a pnpm workspace of three packages (`apps/server`, `apps/web`, `packages/shared`).

- **Server:** Node.js 22, Fastify, PostgreSQL with Drizzle, Zod for every request, PDF.js and Tesseract (WebAssembly) for reading, pdf-lib and sharp for PDFs and pictures
- **Screens:** React, Vite and TanStack Query, drawn to work on a phone first
- **Tests:** Vitest, Testing Library and MSW for the code, PGlite or a real PostgreSQL for the server, Playwright for real-browser journeys at computer and phone sizes, Stryker for deliberate-break (mutation) testing

## Getting started

### Requirements

- Node.js 22.18 or later (Manila checks PDFs in separate worker threads, which Node.js runs directly from TypeScript only from 22.18 on)
- pnpm 10
- PostgreSQL

### First run (for a technical helper)

1. Install the packages once with `pnpm install`.
2. Make an empty PostgreSQL database and set `DATABASE_URL` to its address, for example `postgres://user:password@localhost:5432/manila`.
3. Build the screens once with `pnpm build`.
4. Start the server once with `pnpm --filter @manila/server start`. This sets up the database tables. Leave it running.
5. In a second window, with the same `DATABASE_URL`, make the first Admin: `pnpm --filter @manila/server create-admin <username> "<Display Name>"`. It asks for a password (at least 12 characters) twice.
6. Open `http://localhost:3000` and sign in with that login. The Admin adds everyone else from the Users screen.

The server brings the database up to date, then listens on port 3000 and serves the built screens. `/api/health` shows the version.

## Configuration

Set in the server's environment, never in the repository.

| Setting | What it does |
|---|---|
| `DATABASE_URL` | Address of the PostgreSQL database. Required. |
| `PORT` | Port the server listens on. Default `3000`. |
| `MANILA_DATA_DIR` | Folder where uploaded files are kept. Default `./data`, relative to `apps/server`. Keep it backed up. |
| `MANILA_WEB_DIR` | Folder holding the built screens. Default `apps/web/dist`. |
| `LOG_LEVEL` | How much the server writes to its log: `error`, `warn`, `info` (default) or `debug`. Cookies and request bodies are never logged. |
| `ORGANIZATION_NAME` | Company name used by `create-admin` the first time it runs. Default "My Company". |
| `MANILA_MAIL_ADDRESS`, `MANILA_MAIL_USER`, `MANILA_MAIL_PASSWORD` | The shared mailbox's address, its sign-in name and its password (or the "app password" the mail provider issues for programs). All three, or none. |
| `MANILA_MAIL_IMAP_HOST`, `MANILA_MAIL_IMAP_PORT` | Where Manila reads the mailbox. Encrypted from the start; port default `993`. Ports 143 and 25 are refused. |
| `MANILA_MAIL_SMTP_HOST`, `MANILA_MAIL_SMTP_PORT` | Where Manila sends a forward. Port `465` (encrypted from the start, default) or `587` (encryption required). |

The server also reads `apps/server/.env` when that file exists (`apps/server/.env.example` lists the names). The file is never committed. The mail settings are optional: without them the tray says the mailbox is not set up and everything else works. Certificates are always checked; no setting turns that off.

To check the mailbox settings, run `pnpm mail-check` on the server. It prints whether sign-in worked and a few counts (folders, emails in the Inbox, whether RECEIVED, Sent and deleted items exist), never a name, address or subject.

### Setting up the Inbox tray (for whoever runs the server)

1. Make a **test mailbox** at the mail provider first (never the real accounting mailbox before the December trial), with a folder named `RECEIVED`. Ask the provider whether a program may sign in with the mailbox's own password or needs a separate "app password".
2. Put the seven `MANILA_MAIL_*` settings above in the server's environment (or in `apps/server/.env`, which is never committed). Never put them anywhere else, and never send the password in a chat or an email.
3. Run `pnpm mail-check` on the server. It must say sign-in worked and show the folder counts.
4. Restart the server, sign in as an Admin, open **Inbox**, press **Inbox settings** and choose where filed emails go (RECEIVED) and, if wanted, the rehab forwarding address. Without an address the forward to rehab is not offered.

The server only ever connects out, over an encrypted connection, to the mail provider's IMAP and SMTP hosts. Manila does not need to be reachable from the internet for this.

### Checking the mail connector (for developers)

The mail connector's tests always run against an in-memory mailbox. To run them against a real test mail server as well, start GreenMail (Apache-2.0) with encrypted IMAP and SMTP only and one login, then set `MANILA_TEST_MAIL_URL`:

```
docker run --rm -p 3993:3993 -p 3465:3465 -e GREENMAIL_OPTS="-Dgreenmail.setup.test.imaps -Dgreenmail.setup.test.smtps -Dgreenmail.hostname=0.0.0.0 -Dgreenmail.users=boxuser:boxpass@example.com" greenmail/standalone:2.1.3
MANILA_TEST_MAIL_URL='imaps://boxuser:boxpass@localhost:3993?smtp=3465' pnpm --filter @manila/server test
```

GreenMail uses a self-signed certificate, so the tests build the connector with its test-only option that skips the check; the real connector never does. The `Server tests on PostgreSQL 16` job on GitHub does this automatically.

### Sign-in slowdown

Not a setting; fixed.

- 5 wrong passwords for one username, or 20 from one network address, make sign-in wait 30 seconds. Each further wrong password doubles the wait, up to 15 minutes.
- There is never a permanent lock-out. Counts are forgotten after an hour without a wrong password.
- Manila counts by the network address it sees. Behind a proxy (Tailscale Serve and the like) the real client address must be passed through (Fastify's `trustProxy` set to match the proxy). Otherwise everyone shares one address count, and 20 wrong passwords from anyone pause sign-in for the whole office. The Admin then sees "Sign-ins from an address are paused" on the Users screen and can press **Reset all sign-in waits**.
- Manila must run as a single server process, because the check-then-count step is locked inside the process.

To clear a sign-in wait in an emergency (for example when the only Admin is waiting), run this on the server with the same `DATABASE_URL`:

```bash
pnpm --filter @manila/server reset-sign-in <username>
```

Use `--all` instead of a username for every username and network address. It prints one sentence and records "Server command" in the audit trail. An Admin can reset one person from the Users screen instead.

## Development

| Task | Command |
|---|---|
| Run all tests | `pnpm -r test` |
| Check the code for type errors | `pnpm typecheck` |
| Tidy the code layout (Prettier; run before committing) | `pnpm format` |
| Check the layout without changing anything | `pnpm format:check` |
| Run only the screen tests | `pnpm --filter @manila/web test` |
| Run the end-to-end check in a real browser | `pnpm e2e` |
| Build the screens | `pnpm build` |
| Start the server | `pnpm --filter @manila/server start` |
| Work on the screens (with the server running) | `pnpm --filter @manila/web dev` |
| Redraw the Home Screen icons after `apps/web/icons/icon.svg` changes | `pnpm --filter @manila/web icons` |

### Checking how well Manila reads

`pnpm read-check "<full path of the folder>" --answers "<full path of the answers file>" --org "<your company name>" --learn` reads every PDF and picture in a folder with the same code the server uses and prints **only counts**: how many documents were read, how many from pictures, how many split offers, how long a file took, and for each detail (type, vendor, number, date, PO, total) how many were right, blank and wrong. A document that missed something is named only by its place in the sorted list ("document 12: number, total"). It never prints a file name, a word, a value or an amount, nothing is saved, and nothing leaves the computer. `--org` is your own company name, so the reader never takes it for a vendor. Always give full paths (the command runs inside the `apps/server` folder).

The answers file is plain text with a tab between columns and this first line: `file`, `pages`, `document_type`, `vendor`, `invoice_or_memo_number`, `date`, `po_number`, `total_dollars`. One row per document; a PDF holding two documents has a row each, with its pages (`1-2`, `3-4`). `document_type` is `invoice`, `credit_memo`, `receipt` or `other`. For a receipt the number column lists the invoices it pays, separated by commas. A vendor with two spellings is written `Name (Other name)`. Without `--answers` only the reading counts are given; `--learn` then reads again after one correction per vendor, as a person's confirm would teach Manila.

### Trying the phone screens on a computer

Apple's own iPhone Simulator only runs on a Mac. On a Windows PC (or any computer) the project opens the demo in a phone-sized window that uses Safari's engine (WebKit), with touch and an iPhone's screen. It is close, but it is not a real iPhone: full-screen from the Home Screen, the status bar and the real camera still need a real phone.

1. Open a terminal in the project folder (in File Explorer, open the `manilla` folder, click the address bar, type `cmd`, press Enter).
2. First time only, type `pnpm install` and press Enter, then `pnpm phone:setup` and press Enter. This downloads the Safari engine (a few minutes).
3. Type `pnpm phone` and press Enter. A phone-sized window opens with the demo. Sign in as `filer` with password `demo-password`.
4. To try scanning: Open Bills, Add document, Scan with camera. On a computer it offers "Use a sample page", or choose a photo file.
5. Close the window to stop. Other phone shapes: `set PHONE_DEVICE=iPhone SE` before `pnpm phone` (names are Playwright's device names).

### Automatic checks

Every time work is saved to GitHub, GitHub checks it by itself. A green tick next to a save means everything passed; a red cross means something broke, and the run page says which step.

- **Everyday checks (CI):** checks the types, runs every test, builds the screens and drives a real browser through the main journeys. A second run repeats the server tests on a real PostgreSQL 16 database, where timing and locking problems would show.
- **Deliberate-break testing (Mutation testing):** once a week, or on request, a tool makes small deliberate mistakes in the money, amount, upload and sign-in code and checks that a test notices each one.
- **Security scan (CodeQL):** looks through the code for common security mistakes.

`main` is protected: changes reach it only through a pull request whose checks are green.

## Documentation

| Document | What it is |
|---|---|
| [Design spec](docs/superpowers/specs/2026-10-06-manila-design.md) | The source of truth for what the product does |
| [PRD](docs/PRD.md) | Product requirements: who it is for, what it must do, what is out of scope |
| [TRD](docs/TRD.md) | Technical requirements: stack, constraints, security, performance |
| [App flow](docs/APP_FLOW.md) | Every screen and how a user moves between them |
| [Design brief](docs/DESIGN_BRIEF.md) | Look and feel |
| [Backend schema](docs/BACKEND_SCHEMA.md) | Database tables and the rules the server enforces |
| [Implementation plan](docs/IMPLEMENTATION_PLAN.md) | The build plans and the schedule |
| [Detailed plans](docs/superpowers/plans/) | The task-by-task plan for each part |
| [Architecture](ARCHITECTURE.md) | How the parts of the system fit together |
| [Changelog](CHANGELOG.md) | What changed in each version, in plain English |
| [Versioning](VERSIONING.md) | How versions are numbered and released |
| [CLAUDE.md](CLAUDE.md), [AGENTS.md](AGENTS.md) | Standing instructions for the AI coding sessions that build this project |

## Versions

Versions follow the owner's rules in [`VERSIONING.md`](VERSIONING.md). While Manila is being built and only the owner tests it, each plan is a 0.x release (`v0.4.0`, `v0.5.0` …). When building is complete and employees start testing, releases become numbered betas (`v1.0-beta.1`, `v1.0-beta.2` …), then a release candidate `v1.0-rc.1`, then go-live `v1.0`.

## License

No licence has been chosen yet, so all rights are reserved.
