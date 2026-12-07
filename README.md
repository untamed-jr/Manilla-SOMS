# Manila (working name)

A digital filing cabinet for vendor invoices. It replaces the print, post and file routine: bills wait in an Open Bills folder, and paid bills are filed in manila folders by vendor with the receipt on top.

First customer: Example Medical Supplies. Target: version 1.0.0 live on January 1, 2027.

"Manila" is a working name only. The final name is undecided.

## Status

Design approved. Plan 1 (core cabinet), Plan 1b (the owner's changes after trying Plan 1) and Plan 2 (phone layout, iPhone app and built-in scanner) are built (v0.3.0). Plan 1 and 1b gave: sign-in with a slowdown after repeated wrong passwords, the cabinet and its folders, one Add document flow (invoices, receipts, credit memos, other documents), Open Bills and Receipts waiting, Manila asking before it creates a vendor or folder, Edit details, bundling a receipt with its invoices and credit memos, the combined PDF, the Trash, users and the audit trail. Plan 2 added: every screen fits a phone with a Menu, Manila can be added to an iPhone's Home Screen and opens full screen with a Back button, and Add document can scan paper with the phone's camera using Manila's own scanner (it finds, straightens and trims the page and keeps its colours; one PDF per scan, up to 50 pages, longer scans in two parts), with safe retries on a poor connection. Plan 3 added: Manila reads a chosen file or a phone scan on the server and fills in the details for you to check (nothing is saved until you press Save), learns where each vendor prints its details, suggests the open invoices a receipt pays, and can split a PDF that holds more than one document while keeping the original. Current version: v0.4.0 (shown as "Beta 0.4.0"). Plans 4 to 7 are not built yet.

## Where things are

| Document | What it is |
|---|---|
| `docs/superpowers/specs/2026-10-06-manila-design.md` | The design spec. The source of truth for what the product does. |
| `docs/PRD.md` | Product requirements: who it is for, what it must do, what is out of scope |
| `docs/TRD.md` | Technical requirements: stack, constraints, security, performance |
| `docs/APP_FLOW.md` | Every screen and how a user moves between them |
| `docs/DESIGN_BRIEF.md` | Look and feel of the Simple view |
| `docs/BACKEND_SCHEMA.md` | Database tables and the rules the server enforces |
| `docs/IMPLEMENTATION_PLAN.md` | The build plans (1, 1b, 2 to 7) and the schedule |
| `docs/superpowers/plans/` | The detailed, task-by-task plan for each part |
| `ARCHITECTURE.md` | How the parts of the system fit together |
| `CLAUDE.md` | Standing instructions for AI coding sessions in this repository |
| `AGENTS.md` | How AI workers and reviewers divide the work |
| `CHANGELOG.md` | What changed in each version, in plain English |

Two documents are written later, with the plan that builds what they describe: the Windows Server setup guide and the backup and recovery guide (both Plan 7).

## Running it

Needs Node.js 22.18 or later and pnpm 10. (Manila checks PDFs in separate worker threads, which Node.js runs directly from TypeScript only from 22.18 on.) Install once with `pnpm install`.

- Run all tests: `pnpm -r test`
- Check the code for type errors: `pnpm typecheck`
- Run only the screen tests: `pnpm --filter @manila/web test`
- Run the end-to-end check in a real browser: `pnpm e2e`
- Build the screens: `pnpm build`
- Start the server: `pnpm --filter @manila/server start` (needs `DATABASE_URL`; brings the database up to date, then listens on port 3000 and serves the built screens; `/api/health` shows the version)
- Work on the screens: `pnpm --filter @manila/web dev` (with the server running)
- Clear a sign-in wait in an emergency (for example when the only Admin is waiting): `pnpm --filter @manila/server reset-sign-in <username>`, or `pnpm --filter @manila/server reset-sign-in --all` for every username and network address. Run it on the server with the same `DATABASE_URL`. It prints one sentence and records "Server command" in the audit trail. An Admin can reset one person from the Users screen instead.

### First run (for a technical helper)

1. Make an empty PostgreSQL database and set `DATABASE_URL` to its address, for example `postgres://user:password@localhost:5432/manila`.
2. Build the screens once with `pnpm build`.
3. Start the server once with `pnpm --filter @manila/server start`. This sets up the database tables. Leave it running.
4. In a second window, with the same `DATABASE_URL`, make the first Admin: `pnpm --filter @manila/server create-admin <username> "<Display Name>"`. It asks for a password (at least 12 characters) twice.
5. Open `http://localhost:3000` and sign in with that login. The Admin adds everyone else from the Users screen.

### Settings

Set in the server's environment, never in the repository.

| Setting | What it does |
|---|---|
| `DATABASE_URL` | Address of the PostgreSQL database. Required. |
| `PORT` | Port the server listens on. Default `3000`. |
| `MANILA_DATA_DIR` | Folder where uploaded files are kept. Default `./data`, relative to `apps/server`. Keep it backed up. |
| `MANILA_WEB_DIR` | Folder holding the built screens. Default `apps/web/dist`. |
| `LOG_LEVEL` | How much the server writes to its log: `error`, `warn`, `info` (default) or `debug`. Cookies and request bodies are never logged. |
| `ORGANIZATION_NAME` | Company name used by `create-admin` the first time it runs. Default "My Company". |

Sign-in slowdown (not a setting; fixed): 5 wrong passwords for one username, or 20 from one network address, make sign-in wait 30 seconds; each further wrong password doubles the wait, up to 15 minutes. There is never a permanent lock-out. Counts are forgotten after an hour without a wrong password. Manila counts by the network address it sees. Behind a proxy (Tailscale Serve and the like) the real client address must be passed through (Fastify's `trustProxy` set to match the proxy), or everyone shares one address count and 20 wrong passwords from anyone pause sign-in for the whole office. The Admin sees "Sign-ins from an address are paused" on the Users screen and can press **Reset all sign-in waits**. Manila must run as a single server process, because the check-then-count step is locked inside the process.

## Checking how well Manila reads

`pnpm read-check "<full path of the folder>" --answers "<full path of the answers file>" --org "<your company name>" --learn` reads every PDF and picture in a folder with the same code the server uses and prints **only counts**: how many documents were read, how many from pictures, how many split offers, how long a file took, and for each detail (type, vendor, number, date, PO, total) how many were right, blank and wrong. A document that missed something is named only by its place in the sorted list ("document 12: number, total"). It never prints a file name, a word, a value or an amount, nothing is saved, and nothing leaves the computer. `--org` is your own company name, so the reader never takes it for a vendor. Always give full paths (the command runs inside the `apps/server` folder).

The answers file is plain text with a tab between columns and this first line: `file`, `pages`, `document_type`, `vendor`, `invoice_or_memo_number`, `date`, `po_number`, `total_dollars`. One row per document; a PDF holding two documents has a row each, with its pages (`1-2`, `3-4`). `document_type` is `invoice`, `credit_memo`, `receipt` or `other`. For a receipt the number column lists the invoices it pays, separated by commas. A vendor with two spellings is written `Name (Other name)`. Without `--answers` only the reading counts are given; `--learn` then reads again after one correction per vendor, as a person's confirm would teach Manila.

## Trying the phone screens on a computer

Apple's own iPhone Simulator only runs on a Mac. On a Windows PC (or any computer) the project opens the demo in a phone-sized window that uses Safari's engine (WebKit), with touch and an iPhone's screen. It is close, but it is not a real iPhone: full-screen from the Home Screen, the status bar and the real camera still need a real phone.

1. Open a terminal in the project folder (in File Explorer, open the `manilla` folder, click the address bar, type `cmd`, press Enter).
2. First time only, type `pnpm install` and press Enter, then `pnpm phone:setup` and press Enter. This downloads the Safari engine (a few minutes).
3. Type `pnpm phone` and press Enter. A phone-sized window opens with the demo. Sign in as `filer` with password `demo-password`.
4. To try scanning: Open Bills, Add document, Scan with camera. On a computer it offers "Use a sample page", or choose a photo file.
5. Close the window to stop. Other phone shapes: `set PHONE_DEVICE=iPhone SE` before `pnpm phone` (names are Playwright's device names).

## Automatic checks

Every time work is saved to GitHub, GitHub checks it by itself, with no one running anything. A green tick next to a save means these all passed; a red cross means something broke, and the run page says which step.

- **Everyday checks (CI).** Checks the types, runs every test, builds the screens and drives a real browser through the main journeys. A second run repeats the server tests on a real PostgreSQL 16 database, the same kind the server uses for real, which is where timing and locking problems would show.
- **Deliberate-break testing (Mutation testing).** Once a week, and whenever someone presses the button, a tool makes small deliberate mistakes in the money, amount, upload and sign-in code and checks that a test notices each one. A mistake no test notices points at a missing test. This is slow, so it is not part of the everyday checks.
- **Security scan (CodeQL).** Looks through the code for common security mistakes. On a private repository this only works with GitHub's paid Advanced Security; if it is not available the scan quietly does nothing and never turns the everyday checks red.
- **Package updates (Dependabot).** Once a week it opens a few pull requests that update out-of-date packages, so security fixes do not pile up. Nothing changes until a pull request is merged.

Results are in the repository on GitHub under the **Actions** tab (everyday checks, mutation testing, CodeQL) and under **Security** then **Code scanning** (CodeQL findings).

## Versions

Versions follow the owner's rules in `VERSIONING.md`. While Manila is being built and only the owner tests it, each plan is a 0.x release (`v0.4.0`, `v0.5.0` …). When building is complete and employees start testing, releases become numbered betas (`v1.0-beta.1`, `v1.0-beta.2` …), then a release candidate `v1.0-rc.1`, then go-live `v1.0`. After that, `v1.1` adds features and `v1.0.1` fixes.
