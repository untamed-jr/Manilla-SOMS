# Technical Requirements

Derived from the spec (sections 10, 11, 14) and Plan 1. The spec wins if they disagree.

## Stack

| Layer | Choice |
|---|---|
| Language | TypeScript 5, strict mode, everywhere |
| Runtime | Node.js 22 LTS, 22.18 or later (the PDF worker threads run TypeScript directly), pnpm workspaces |
| Server | Fastify 5, running as a Windows service |
| Database | PostgreSQL 16 through Drizzle ORM; PGlite for tests |
| Validation | Zod on every request |
| Screens | React 18, Vite, React Router, TanStack Query, built as an installable web app (PWA) |
| Mail | IMAP to read and organise, SMTP to forward, both encrypted |
| Reader | PDF text extraction, Tesseract OCR for scans and images |
| Files and PDFs | pdf-lib to combine, sharp to convert images (HEIC included) |
| Passwords | `@node-rs/argon2` |
| Tests | Vitest, Testing Library, MSW, Playwright |

## Global constraints

- Version comes from the root `package.json`. Pre-release is `0.y.z-beta`, shown as "Beta 0.y.z". Go-live is 1.0.0.
- Roles are exactly `admin`, `filer`, `viewer`; the server enforces every permission.
- Every table except `organizations` has `organization_id`, and every query filters by it.
- Money is integer cents; a credit memo's total is below zero, every other amount is zero or more. Calendar dates are PostgreSQL `date`, exchanged as `YYYY-MM-DD` strings with no time zones. Never build a `Date` from a calendar date; take the year with `Number(s.slice(0, 4))`.
- Uploads: PDF, JPG, PNG, HEIC, detected from content, not the extension; 50 MB maximum; empty files rejected.
- Originals are written once, read-only, in `<dataDir>/files/<2 hex>/<2 hex>/<sha256>`, through a temporary file and atomic rename. Identical content is stored once. A file is removed from disk only when permanently deleted and no other record shares its fingerprint.
- Every state change writes an audit entry in the same transaction. A database trigger refuses updates and deletes of audit entries.
- Open Bills order: vendor (case-insensitive); within a vendor, credit memos come first, then by invoice date, then invoice number in natural order.
- Errors are `AppError` with a code from `packages/shared/src/errors.ts`; body `{ error: { code, message, details } }`.

## Security

- Manila is never exposed to the public internet. Off-site access is through Tailscale only.
- Passwords are one-way hashes, at least 12 characters. Repeated wrong passwords make sign-in wait (5 per username or 20 per address start a 30-second wait that doubles up to 15 minutes; never a permanent lock-out); the Admin can reset a person's attempts, and a server command clears every wait. Session tokens are 32 random bytes; only their SHA-256 is stored; cookie is HttpOnly, SameSite=Lax. Idle sign-out after 30 minutes (Admin setting). Deactivating a user ends their sessions.
- The last active Admin cannot be deactivated or demoted.
- Nothing leaves the server: no invoice, receipt or card detail goes to an outside service, AI services included. The reader runs locally.
- Mailbox password and all secrets live in server environment configuration, never in the repository, never displayed.
- Card wallet: separate encryption with a key outside the database; backups hold only the encrypted form; every open, reveal, copy and change is audited without card values. Built as a separate module, off unless enabled, excluded from published builds.
- Manila never files, moves or deletes email on its own.

## Backups and recovery

- Every night the database and all files are copied to a second drive, and an encrypted copy goes off-site. Archives are included.
- One full restore is tested before go-live. The Windows Server and backup guides are written with Plan 7.

## Performance expectations

Small business scale: a few users at once, tens of thousands of documents over the years. Pages and searches should feel immediate (under about a second on the office network). Combined PDFs are built on request and may take a few seconds. Opening an archived document may take a few seconds longer. A mailbox outage never slows the cabinets.

## Testing

- Test first on every task: failing test, watch it fail, code, watch it pass.
- Automated checks cover every rule in spec section 11.4, plus sorting, year assignment, the rehab PO pattern (`12345-PM` or `12345PM`) and the forward subject format. They run on every change.
- Each plan lists "Review Focus" cases that must have tests (near-duplicate numbers, bad files, simultaneous bundling, year boundary under different time zones, vendor name variants).
- End-to-end tests run in Chromium with Playwright against a server on PGlite.
- Development and early testing use a separate test mailbox; accounting@ is connected only for the December trial.
- Owner checks each build step against a short checklist in `docs/checklists/`.
- December trial on real 2026 invoices alongside paper; one restore test before go-live.

## Commands

All tests `pnpm -r test`; server `pnpm --filter @manila/server test`; web `pnpm --filter @manila/web test`; end-to-end `pnpm e2e`. These are added by Plan 1.
