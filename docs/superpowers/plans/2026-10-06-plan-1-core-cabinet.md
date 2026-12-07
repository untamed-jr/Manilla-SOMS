# Manila Plan 1: Core Cabinet Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A working web app where signed-in users file invoices into Open Bills, attach receipts to make bundles, and browse year drawers and vendor folders, with roles, a Trash and an audit trail.

**Architecture:** One TypeScript monorepo. A Fastify server owns every rule and talks to PostgreSQL through Drizzle; original files live content-addressed on disk. A React single-page app is the only client and holds no rules of its own.

**Tech Stack:** Node.js 22 LTS, pnpm workspaces, TypeScript 5 (strict), Fastify 5, Drizzle ORM, PostgreSQL 16 (PGlite in tests), Zod, Vitest, React 18, Vite, React Router, TanStack Query, pdf-lib, sharp, @node-rs/argon2.

**Spec:** `docs/superpowers/specs/2026-10-06-manila-design.md`

## Where this plan sits

The spec covers several independent subsystems, so it is built as a sequence of plans. Each ends with software that works on its own.

| Plan | Covers (spec sections) | Status |
|---|---|---|
| **1. Core cabinet (this plan)** | 3, 4.1 to 4.4, 4.6, 5 (except 5.4 reading), 9, 12 | Written |
| 2. Phone layout and camera scan | 5.1 sources, 10 phones | To write after Plan 1 |
| 3. Reader | 7, 5.4 suggestions by amount and number | To write |
| 4. Inbox tray | 6 | To write |
| 5. Search, Close the year, archives, settings | 4.4 close, 4.5, 8 | To write |
| 6. Card wallet (first customer only) | 6a | To write |
| 7. Windows Server install, backups, Tailscale | 10 | To write |

## Global Constraints

- Version shown in the app is read from the root `package.json`; pre-release versions are `0.y.z-beta` and display as `Beta 0.y.z`. This plan ends at `0.1.0-beta`.
- Roles are exactly `admin`, `filer`, `viewer`. Every permission in spec section 3 is enforced on the server.
- Every table except `organizations` carries `organization_id`.
- Money is stored as integer cents. Calendar dates are stored as PostgreSQL `date` and exchanged as `YYYY-MM-DD` strings; no time zones are applied to them.
- Accepted upload types: PDF, JPG, PNG, HEIC, detected from file content, not the extension. Maximum upload size 50 MB.
- Original files are never modified after they are stored.
- Open Bills order: vendor name (case-insensitive), then invoice date, then invoice number (natural order, so `99` sorts before `100`).
- A bundle's year is the year of its earliest receipt date. A directly filed invoice's year is the year of its invoice date.
- Sessions expire after 30 minutes without a request.
- Every state-changing action writes an audit entry in the same database transaction. Audit entries cannot be updated or deleted.
- All server tests run with `pnpm --filter @manila/server test`; all web tests with `pnpm --filter @manila/web test`.
- Commit after every task with a `feat:`, `test:` or `chore:` prefix.

## Review Focus

1. **Near-duplicate invoice numbers.** `INV-100`, `inv-100` and ` INV-100 ` for one vendor are the same invoice; the duplicate warning must fire. Test in Task 8.
2. **Bad files.** A zero-byte file, a `.pdf` that is really a Word document, and a 51 MB file are each rejected with a clear message and nothing is stored. Test in Task 6.
3. **Two people bundling the same invoice at once.** The second request fails with `INVOICE_NOT_OPEN` and leaves no half-made bundle. Test in Task 10.
4. **Year boundary.** A receipt dated `2027-01-01` files into 2027 and one dated `2026-12-31` into 2026, whatever the server's time zone. Test in Task 10.
5. **Vendor name variants.** `Palmwood`, `PALMWOOD ` and `palmwood` resolve to one vendor and one folder per year. Test in Task 7.

## File Structure

```
package.json                      root scripts, version
pnpm-workspace.yaml
packages/shared/src/
  roles.ts                        Role type, permission table
  errors.ts                       ErrorCode union
  schemas.ts                      Zod request and response schemas
  sort.ts                         compareOpenBills, naturalCompare
  normalize.ts                    normalizeVendorName, normalizeInvoiceNumber
apps/server/src/
  app.ts                          buildApp({ db, dataDir })
  db/schema.ts                    Drizzle tables
  db/client.ts                    createDb(url) | createTestDb()
  db/migrations/                  generated SQL
  lib/errors.ts                   AppError
  lib/context.ts                  request user, organization
  modules/audit/                  service.ts
  modules/auth/                   service.ts, routes.ts
  modules/users/                  service.ts, routes.ts
  modules/files/                  store.ts, sniff.ts
  modules/folders/                service.ts, routes.ts  (vendors, years, folders)
  modules/documents/              service.ts, routes.ts
  modules/open-bills/             service.ts, routes.ts
  modules/bundles/                service.ts, routes.ts, pdf.ts
  modules/trash/                  service.ts, routes.ts
  test/helpers.ts                 createTestApp()
apps/web/src/
  api.ts                          typed fetch client
  auth.tsx                        session context, RequireRole
  pages/Login.tsx Home.tsx Drawer.tsx Folder.tsx OpenBills.tsx Trash.tsx Users.tsx
  components/                     AppBar, FolderTab, DocumentRow, BundleRow, UploadDialog, AttachReceiptDialog, ConfirmDialog
```

Each server module exposes a `service.ts` of plain functions taking `(db, ctx, input)` and a `routes.ts` that only validates, calls the service, and maps errors to HTTP. Tests sit beside the code as `*.test.ts`.

---

### Task 1: Workspace, health check and version

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `.gitignore`, `README.md`
- Create: `packages/shared/package.json`, `packages/shared/src/version.ts`
- Create: `apps/server/package.json`, `apps/server/src/app.ts`, `apps/server/src/main.ts`, `apps/server/src/test/helpers.ts`
- Test: `packages/shared/src/version.test.ts`, `apps/server/src/app.test.ts`

**Interfaces:**
- Produces: `displayVersion(v: string): string`; `buildApp(opts: { db: Db; dataDir: string }): Promise<FastifyInstance>`; `createTestApp(): Promise<{ app: FastifyInstance; db: Db; dataDir: string; close(): Promise<void> }>`; route `GET /api/health -> { ok: true, version: string }`.

- [x] **Step 1: Write the failing tests**

```ts
// version.test.ts
it('formats versions', () => {
  expect(displayVersion('0.1.0-beta')).toBe('Beta 0.1.0');
  expect(displayVersion('1.0.0')).toBe('1.0.0');
  expect(displayVersion('1.2.3')).toBe('1.2.3');
});
// app.test.ts
it('reports health and version', async () => {
  const t = await createTestApp();
  const res = await t.app.inject({ method: 'GET', url: '/api/health' });
  expect(res.statusCode).toBe(200);
  expect(res.json()).toEqual({ ok: true, version: 'Beta 0.1.0' });
});
```

- [x] **Step 2: Run** `pnpm -r test`. Expected: FAIL, modules not found.
- [x] **Step 3: Implement.** Root `package.json` version `0.1.0-beta`. `createTestApp` uses a temporary directory for `dataDir`; `db` may be a stub until Task 2.
- [x] **Step 4: Run** `pnpm -r test`. Expected: PASS.
- [x] **Step 5: Commit** `chore: workspace, health check and version display`.

### Task 2: Database schema

**Files:**
- Create: `apps/server/src/db/schema.ts`, `apps/server/src/db/client.ts`, `apps/server/drizzle.config.ts`, `apps/server/src/db/migrations/*`
- Modify: `apps/server/src/test/helpers.ts`
- Test: `apps/server/src/db/schema.test.ts`

**Interfaces:**
- Produces: `createDb(url: string): Db`, `createTestDb(): Promise<Db>` (PGlite, migrations applied, one organization seeded with id exported as `TEST_ORG_ID`), and these tables:

| Table | Columns beyond `id uuid pk`, `organization_id`, `created_at` |
|---|---|
| `organizations` | `name` |
| `users` | `username` (unique per org, lower-cased), `display_name`, `password_hash`, `role`, `active bool` |
| `sessions` | `user_id`, `token_hash` unique, `last_seen_at` |
| `settings` | `key`, `value jsonb`; unique (org, key) |
| `vendors` | `name`, `name_key` (normalized); unique (org, name_key) |
| `vendor_aliases` | `vendor_id`, `alias_key`; unique (org, alias_key) |
| `years` | `year int`, `status` `open`\|`closed`; unique (org, year) |
| `folders` | `year int`, `title`, `vendor_id` nullable, `archived_at` nullable; unique (org, year, vendor_id) where vendor_id is not null |
| `documents` | `sha256`, `mime`, `size_bytes`, `original_name`, `type` `invoice`\|`receipt`\|`misc`, `vendor_id` nullable, `invoice_number`, `invoice_number_key`, `doc_date date`, `po_number`, `total_cents int`, `source` `upload`\|`email`\|`scan`, `location` `open_bills`\|`unattached`\|`bundle`\|`folder`\|`trash`, `folder_id` nullable, `bundle_id` nullable, `no_payment bool`, `permanent bool`, `trashed_from jsonb` nullable, `created_by` |
| `bundles` | `vendor_id`, `folder_id`, `created_by` |
| `audit_entries` | `at timestamptz`, `user_id` nullable, `user_name`, `action`, `entity_type`, `entity_id`, `summary`, `before jsonb`, `after jsonb` |

`doc_date` is the invoice date for invoices and the payment date for receipts. A database trigger raises an exception on `UPDATE` or `DELETE` of `audit_entries`.

- [x] **Step 1: Write the failing tests**

```ts
it('applies migrations and seeds one organization', async () => {
  const db = await createTestDb();
  expect((await db.select().from(organizations)).length).toBe(1);
});
it('refuses to change audit entries', async () => {
  const db = await createTestDb();
  const [row] = await db.insert(auditEntries).values(sampleAudit()).returning();
  await expect(db.update(auditEntries).set({ summary: 'x' }).where(eq(auditEntries.id, row.id))).rejects.toThrow();
  await expect(db.delete(auditEntries).where(eq(auditEntries.id, row.id))).rejects.toThrow();
});
it('allows only one vendor folder per vendor per year', async () => { /* second insert rejects */ });
```

- [x] **Step 2: Run** server tests. Expected: FAIL.
- [x] **Step 3: Implement** the schema, generate the migration with `drizzle-kit generate`, add the trigger in a hand-written migration, wire `createTestApp` to `createTestDb`.
- [x] **Step 4: Run** server tests. Expected: PASS.
- [x] **Step 5: Commit** `feat: database schema and migrations`.

### Task 3: Errors, request context and audit service

**Files:**
- Create: `packages/shared/src/errors.ts`, `apps/server/src/lib/errors.ts`, `apps/server/src/lib/context.ts`, `apps/server/src/modules/audit/service.ts`
- Test: `apps/server/src/modules/audit/service.test.ts`, `apps/server/src/lib/errors.test.ts`

**Interfaces:**
- Produces:
  - `type ErrorCode = 'UNAUTHENTICATED' | 'FORBIDDEN' | 'NOT_FOUND' | 'VALIDATION' | 'UNSUPPORTED_FILE' | 'FILE_TOO_LARGE' | 'FOLDER_NOT_EMPTY' | 'DUPLICATE_INVOICE' | 'MULTIPLE_RECEIPTS' | 'RECEIPT_IN_USE' | 'MIXED_VENDORS' | 'INVOICE_NOT_OPEN' | 'YEAR_CLOSED'`
  - `class AppError extends Error { constructor(code: ErrorCode, message: string, details?: unknown) }`; HTTP mapping: `UNAUTHENTICATED` 401, `FORBIDDEN` 403, `NOT_FOUND` 404, `VALIDATION` and `UNSUPPORTED_FILE` 400, `FILE_TOO_LARGE` 413, all others 409. Error body: `{ error: { code, message, details } }`.
  - `type Ctx = { orgId: string; user: { id: string; name: string; role: Role } }`
  - `recordAudit(tx: Tx, ctx: Ctx, e: { action: string; entityType: string; entityId: string; summary: string; before?: unknown; after?: unknown }): Promise<void>`
  - `listAudit(db, ctx, filter: { userId?: string; action?: string; from?: string; to?: string; limit?: number }): Promise<AuditEntry[]>` (admin only, newest first, default limit 200)

- [x] **Step 1: Write the failing tests**

```ts
it('records who, what and before/after', async () => {
  await db.transaction(tx => recordAudit(tx, adminCtx, { action: 'folder.rename', entityType: 'folder', entityId: 'f1', summary: 'Renamed folder', before: { title: 'A' }, after: { title: 'B' } }));
  const [e] = await listAudit(db, adminCtx, {});
  expect(e).toMatchObject({ userName: 'Admin User', action: 'folder.rename', before: { title: 'A' }, after: { title: 'B' } });
});
it('hides the audit trail from non-admins', async () => {
  await expect(listAudit(db, filerCtx, {})).rejects.toMatchObject({ code: 'FORBIDDEN' });
});
it('maps FOLDER_NOT_EMPTY to 409 with the error body', async () => { /* register a throwing route, inject, assert */ });
```

- [x] **Step 2: Run.** Expected: FAIL.
- [x] **Step 3: Implement.** Register one Fastify error handler in `buildApp` that maps `AppError` and Zod errors.
- [x] **Step 4: Run.** Expected: PASS.
- [x] **Step 5: Commit** `feat: errors, request context and audit trail`.

### Task 4: Sign-in, sessions and role guard

**Files:**
- Create: `packages/shared/src/roles.ts`, `apps/server/src/modules/auth/service.ts`, `apps/server/src/modules/auth/routes.ts`
- Modify: `apps/server/src/app.ts`, `apps/server/src/test/helpers.ts`
- Test: `apps/server/src/modules/auth/auth.test.ts`

**Interfaces:**
- Produces:
  - `type Role = 'admin' | 'filer' | 'viewer'`
  - Routes: `POST /api/auth/login { username, password } -> { user: { id, displayName, role } }` and sets cookie `manila_session` (HttpOnly, SameSite=Lax); `POST /api/auth/logout`; `GET /api/auth/me`.
  - Fastify decorators: `requireUser(req): Ctx`, `requireRole(req, ...roles: Role[]): Ctx`.
  - Test helper: `t.as(role: Role): Promise<{ inject(opts): Promise<Response>; ctx: Ctx }>` creates a user of that role and returns an authenticated injector.
- Session token is 32 random bytes; only its SHA-256 is stored. Idle limit comes from setting `session_idle_minutes`, default 30.

- [x] **Step 1: Write the failing tests**

```ts
it('signs in with the right password and rejects the wrong one', ...);     // 200 then 401 UNAUTHENTICATED
it('rejects inactive users', ...);                                          // 401
it('expires a session after 30 idle minutes', async () => {                 // vi.useFakeTimers
  /* login, advance 31 minutes, GET /api/auth/me -> 401 */ });
it('keeps a session alive while it is used', ...);                          // 20 min, request, 20 min, still 200
it('requireRole blocks other roles with 403 FORBIDDEN', ...);
it('writes auth.login and auth.logout audit entries', ...);
```

- [x] **Step 2: Run.** Expected: FAIL.
- [x] **Step 3: Implement** with `@node-rs/argon2` for hashing and `@fastify/cookie`.
- [x] **Step 4: Run.** Expected: PASS.
- [x] **Step 5: Commit** `feat: sign-in, sessions and role guard`.

### Task 5: User management and first-admin setup

**Files:**
- Create: `apps/server/src/modules/users/service.ts`, `apps/server/src/modules/users/routes.ts`, `apps/server/src/cli/create-admin.ts`
- Test: `apps/server/src/modules/users/users.test.ts`

**Interfaces:**
- Produces: `GET /api/users`, `POST /api/users { username, displayName, password, role }`, `PATCH /api/users/:id { displayName?, role?, active?, password? }`, all admin only. CLI `pnpm --filter @manila/server create-admin <username> <displayName>` prompts for a password.
- Passwords need at least 12 characters. The last active admin cannot be deactivated or demoted (`VALIDATION`).

- [x] **Step 1: Write the failing tests**

```ts
it('lets an admin create a filer who can then sign in', ...);
it('refuses user management to filers and viewers', ...);                   // 403
it('rejects passwords shorter than 12 characters', ...);                    // 400 VALIDATION
it('will not deactivate or demote the last active admin', ...);             // 400 VALIDATION
it('signs a user out everywhere when deactivated', ...);                    // their sessions are deleted
it('audits user.create and user.update without storing passwords', ...);    // before/after contain no hash
```

- [x] **Step 2: Run.** Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run.** Expected: PASS.
- [x] **Step 5: Commit** `feat: user management`.

### Task 6: File store

**Files:**
- Create: `apps/server/src/modules/files/sniff.ts`, `apps/server/src/modules/files/store.ts`
- Test: `apps/server/src/modules/files/store.test.ts`, fixtures in `apps/server/src/test/fixtures/` (`one-page.pdf`, `photo.jpg`, `image.png`, `photo.heic`, `fake.pdf` containing DOCX bytes)

**Interfaces:**
- Produces:
  - `sniffMime(buf: Buffer): 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/heic' | null`
  - `putFile(dataDir: string, buf: Buffer): Promise<{ sha256: string; mime: string; sizeBytes: number }>` throws `UNSUPPORTED_FILE` or `FILE_TOO_LARGE`
  - `openFile(dataDir: string, sha256: string): fs.ReadStream`
  - `MAX_UPLOAD_BYTES = 50 * 1024 * 1024`
- Files are written to `<dataDir>/files/<first 2 hex>/<next 2 hex>/<sha256>` through a temporary file and an atomic rename, then set read-only.

- [x] **Step 1: Write the failing tests**

```ts
it('stores a PDF under its sha256 and returns its details', ...);
it('stores identical content once', ...);                                   // two puts, one file on disk
it('detects type from content, not name', async () => {
  await expect(putFile(dir, fixture('fake.pdf'))).rejects.toMatchObject({ code: 'UNSUPPORTED_FILE' });
});
it('rejects an empty file', ...);                                           // UNSUPPORTED_FILE
it('rejects a file over 50 MB and stores nothing', ...);                    // FILE_TOO_LARGE, files dir empty
it('accepts JPG, PNG and HEIC', ...);
it('returns bytes identical to what was stored', ...);
```

- [x] **Step 2: Run.** Expected: FAIL.
- [x] **Step 3: Implement.** Sniff by magic bytes: `%PDF-`, `FF D8 FF`, the PNG signature, and an `ftyp` box with brand `heic`, `heix`, `mif1` or `msf1`.
- [x] **Step 4: Run.** Expected: PASS.
- [x] **Step 5: Commit** `feat: content-addressed file store`.

### Task 7: Vendors, years and folders

**Files:**
- Create: `packages/shared/src/normalize.ts`, `apps/server/src/modules/folders/service.ts`, `apps/server/src/modules/folders/routes.ts`
- Test: `packages/shared/src/normalize.test.ts`, `apps/server/src/modules/folders/folders.test.ts`

**Interfaces:**
- Produces:
  - `normalizeVendorName(s: string): string` trims, collapses inner whitespace, lower-cases, and strips a trailing `inc`, `inc.`, `llc`, `corp`, `corp.`, `co`, `co.` and any trailing comma or period.
  - `resolveVendor(tx, ctx, name: string): Promise<Vendor>` finds by `name_key` or alias, else creates it with the name as typed.
  - `ensureYear(tx, ctx, year: number): Promise<void>`
  - `ensureVendorFolder(tx, ctx, vendorId: string, year: number): Promise<Folder>`
  - `isFolderEmpty(tx, folderId: string): Promise<boolean>` false if any document or bundle references it, including documents in the Trash whose `trashed_from.folderId` is this folder.
  - Routes: `GET /api/years -> [{ year, status, folderCount }]` newest first; `GET /api/years/:year/folders?q=&letter=&archived=false -> [{ id, title, vendorId, itemCount, lastFiledOn, archived }]` A to Z; `POST /api/folders { year, title }` (filer, admin); `PATCH /api/folders/:id { title?, archived? }` (filer, admin); `DELETE /api/folders/:id` (admin).

- [x] **Step 1: Write the failing tests**

```ts
it('normalizes vendor names', () => {
  for (const s of ['Palmwood', 'PALMWOOD ', ' palmwood', 'Palmwood, Inc.', 'Palmwood  Inc'])
    expect(normalizeVendorName(s)).toBe('palmwood');
});
it('resolves name variants to one vendor and one folder per year', async () => { /* Review Focus 5 */ });
it('creates the year the first time something needs it', ...);
it('lists folders A to Z, ignoring case, and filters by q and letter', ...);
it('hides archived folders unless asked', ...);
it('lets a filer create, rename and archive but not delete', ...);          // DELETE -> 403
it('deletes an empty folder', ...);
it('refuses to delete a folder holding a document', ...);                   // 409 FOLDER_NOT_EMPTY
it('refuses to delete a folder whose only document is in the Trash', ...);  // 409 FOLDER_NOT_EMPTY
it('gives viewers read-only access', ...);                                  // GET 200, POST 403
it('audits folder.create, folder.rename, folder.archive, folder.restore, folder.delete', ...);
```

- [x] **Step 2: Run.** Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run.** Expected: PASS.
- [x] **Step 5: Commit** `feat: vendors, years and folders`.

### Task 8: Uploading and editing documents

**Files:**
- Create: `packages/shared/src/schemas.ts`, `apps/server/src/modules/documents/service.ts`, `apps/server/src/modules/documents/routes.ts`
- Test: `apps/server/src/modules/documents/documents.test.ts`

**Interfaces:**
- Consumes: `putFile`, `openFile`, `resolveVendor`, `ensureVendorFolder`, `recordAudit`.
- Produces:
  - `normalizeInvoiceNumber(s: string): string` trims, upper-cases (after Unicode NFKC folding), and removes whitespace and hyphens or dashes, so `INV 100` and `INV-100` are the same invoice.
  - `POST /api/documents` (multipart; filer, admin) with field `meta` as JSON, one of:
    - `{ kind: 'invoice', vendorName, invoiceNumber, invoiceDate, poNumber?, totalCents?, destination: 'open_bills' | 'direct', confirmDuplicate?: boolean }`
    - `{ kind: 'receipt', vendorName, paymentDate, totalCents? }` stored with location `unattached`
    - `{ kind: 'misc', folderId, title? }`
    Returns `{ document: DocumentDto }`.
  - `createDocument(tx, ctx, file: StoredFile, originalName: string, meta: UploadMeta): Promise<DocumentDto>` (exported for Plan 4's Inbox tray).
  - `PATCH /api/documents/:id { vendorName?, invoiceNumber?, docDate?, poNumber?, totalCents?, permanent? }` (filer, admin). `permanent` is allowed only on `misc` documents.
  - `GET /api/documents/:id/file` streams the original with its stored mime type; viewers may fetch only documents in a folder or bundle.
  - `DELETE /api/documents/:id` moves it to the Trash (Task 12 supplies `moveToTrash`; until then return 501).
  - `DocumentDto = { id, type, vendorId, vendorName, invoiceNumber, docDate, poNumber, totalCents, location, folderId, bundleId, noPayment, permanent, source, originalName, mime }`
- `destination: 'direct'` sets `noPayment: true`, location `folder`, and the folder from `ensureVendorFolder(vendor, year of invoiceDate)`.

- [x] **Step 1: Write the failing tests**

```ts
it('files an invoice into Open Bills and creates the vendor', ...);
it('warns on a duplicate invoice number for the same vendor', async () => {
  await upload(inv({ invoiceNumber: 'INV-100' }));
  for (const n of ['INV-100', 'inv-100', ' INV-100 ', 'INV 100']) {
    const res = await upload(inv({ invoiceNumber: n }));
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('DUPLICATE_INVOICE');
  }
});
it('accepts the duplicate when confirmDuplicate is true', ...);
it('allows the same invoice number for a different vendor', ...);
it('files directly into the folder for the invoice year, marked no payment', async () => {
  /* invoiceDate 2026-12-30 -> folder.year 2026, noPayment true, location 'folder' */ });
it('stores a receipt as unattached', ...);
it('adds a misc document to a folder', ...);
it('lets a filer tag a misc document permanent and refuses it on an invoice', ...);
it('refuses uploads from viewers', ...);                                    // 403
it('serves the original bytes back', ...);
it('refuses a viewer the file of an open bill', ...);                       // 403
it('audits document.create and document.update with before and after', ...);
```

- [x] **Step 2: Run.** Expected: FAIL.
- [x] **Step 3: Implement** with `@fastify/multipart`, limit `MAX_UPLOAD_BYTES`.
- [x] **Step 4: Run.** Expected: PASS.
- [x] **Step 5: Commit** `feat: document upload, edit and download`.

### Task 9: Open Bills list

**Files:**
- Create: `packages/shared/src/sort.ts`, `apps/server/src/modules/open-bills/service.ts`, `apps/server/src/modules/open-bills/routes.ts`
- Test: `packages/shared/src/sort.test.ts`, `apps/server/src/modules/open-bills/open-bills.test.ts`

**Interfaces:**
- Produces:
  - `naturalCompare(a: string, b: string): number`; `compareOpenBills(a, b): number` over `{ vendorName, docDate, invoiceNumber }`.
  - `GET /api/open-bills?q=&vendorId= -> { total: number, shown: number, vendors: [{ vendorId, vendorName, count }], groups: [{ vendorId, vendorName, bills: DocumentDto[] }] }`. `q` matches vendor name, invoice number, PO number, or amount (`4210`, `4,210.00` and `$4,210.00` all match 421000 cents). `vendors` always lists every vendor with open bills, unfiltered.
  - `getSetting<T>(db, ctx, key, fallback: T)`, `setSetting(tx, ctx, key, value)` (admin; audited). Setting `viewers_see_open_bills`, default `false`.
  - `GET /api/settings`, `PUT /api/settings/:key` (admin).

- [x] **Step 1: Write the failing tests**

```ts
it('orders by vendor, then date, then natural invoice number', () => {
  const rows = [b('palmwood', '2027-01-08', '100'), b('Ironbark', '2027-01-10', '7'), b('Palmwood', '2027-01-08', '99'), b('Ironbark', '2027-01-03', '12')];
  expect(rows.sort(compareOpenBills).map(r => `${r.vendorName}:${r.invoiceNumber}`))
    .toEqual(['Ironbark:12', 'Ironbark:7', 'Palmwood:99', 'palmwood:100']);
});
it('lists only invoices whose location is open_bills', ...);
it('filters by q across vendor, invoice number, PO and amount formats', ...);
it('filters by vendorId and still reports every vendor count', ...);
it('hides Open Bills from viewers by default', ...);                        // 403
it('shows Open Bills to viewers once the admin turns the setting on', ...);
```

- [x] **Step 2: Run.** Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run.** Expected: PASS.
- [x] **Step 5: Commit** `feat: Open Bills list, search and viewer setting`.

### Task 10: Bundles

**Files:**
- Create: `apps/server/src/modules/bundles/service.ts`, `apps/server/src/modules/bundles/routes.ts`
- Test: `apps/server/src/modules/bundles/bundles.test.ts`

**Interfaces:**
- Consumes: `ensureVendorFolder`, `recordAudit`, `compareOpenBills`.
- Produces:
  - `POST /api/bundles { invoiceIds: string[], receiptIds: string[], confirmMultipleReceipts?: boolean } -> { bundle: BundleDto }`
  - `POST /api/bundles/:id/receipts { receiptId, invoiceIds: string[], confirmMultipleReceipts?: boolean } -> { bundle }` adds a later receipt and any extra invoices.
  - `PUT /api/bundles/:id/receipts/:receiptId { newReceiptId } -> { bundle }` replaces a receipt; the old one returns to `unattached`.
  - `POST /api/bundles/:id/unfile -> 204` returns invoices to `open_bills` and receipts to `unattached`, then deletes the bundle row.
  - `GET /api/bundles/:id -> { bundle }`
  - `GET /api/folders/:id/items -> { items: Array<{ kind: 'bundle'; sortDate; bundle: BundleDto } | { kind: 'document'; sortDate; document: DocumentDto }> }` newest first. `sortDate` is the earliest receipt date for a bundle, `docDate` for a document with one, else its created date. Permanent documents whose folder shares this folder's vendor or title in an earlier year are included.
  - `BundleDto = { id, vendorId, vendorName, folderId, year, receiptDate, totalCents, receipts: DocumentDto[], invoices: DocumentDto[] }`; receipts ordered by date, invoices by `compareOpenBills`.
- Rules, all inside one transaction that locks the chosen documents with `SELECT ... FOR UPDATE`:
  - at least one invoice and one receipt, else `VALIDATION`
  - every invoice has location `open_bills`, else `INVOICE_NOT_OPEN`
  - every receipt has location `unattached`, else `RECEIPT_IN_USE` with `details.bundleId`
  - invoices and receipts share one vendor, else `MIXED_VENDORS`
  - a bundle ending with more than one receipt needs `confirmMultipleReceipts: true`, else `MULTIPLE_RECEIPTS`
  - the folder is `ensureVendorFolder(vendor, year of the earliest receipt date)`; adding an earlier receipt later moves the bundle to that year's folder

- [x] **Step 1: Write the failing tests**

```ts
it('bundles three invoices under one receipt, in date and number order', ...);
it('removes bundled invoices from Open Bills', ...);
it('files by receipt year, not invoice year', async () => {
  const b1 = await bundle({ invoiceDate: '2026-12-18', paymentDate: '2027-01-01' });
  const b2 = await bundle({ invoiceDate: '2026-12-18', paymentDate: '2026-12-31' });
  expect(b1.year).toBe(2027); expect(b2.year).toBe(2026);
});
it('gives the same years with TZ=Pacific/Honolulu and TZ=Asia/Tokyo', ...); // run service under each TZ
it('rejects invoices from two vendors', ...);                               // MIXED_VENDORS
it('rejects a receipt for a different vendor', ...);                        // MIXED_VENDORS
it('asks before bundling with two receipts and accepts on confirm', ...);   // MULTIPLE_RECEIPTS then 200
it('asks before adding a second receipt later and can add invoices with it', ...);
it('moves the bundle to the earlier year when an earlier receipt is added', ...);
it('refuses a receipt already on another bundle and names that bundle', ...); // RECEIPT_IN_USE
it('lets only one of two simultaneous requests bundle the same invoice', async () => {
  const [a, b] = await Promise.all([post(body), post(body)]);
  expect([a.statusCode, b.statusCode].sort()).toEqual([200, 409]);
  expect((await db.select().from(bundles)).length).toBe(1);
});
it('unfiles a bundle back to Open Bills', ...);
it('replaces a receipt and frees the old one', ...);
it('lists a folder newest first, mixing bundles and documents', ...);
it('shows a permanent document in the same folder of later years', ...);
it('refuses bundling to viewers', ...);                                     // 403
it('audits bundle.create, bundle.add_receipt, bundle.replace_receipt, bundle.unfile', ...);
```

- [x] **Step 2: Run.** Expected: FAIL.
- [x] **Step 3: Implement.** Derive the year with `Number(dateString.slice(0, 4))`; never construct a `Date` from a calendar date.
- [x] **Step 4: Run.** Expected: PASS.
- [x] **Step 5: Commit** `feat: bundles`.

### Task 11: Combined PDF

**Files:**
- Create: `apps/server/src/modules/bundles/pdf.ts`
- Modify: `apps/server/src/modules/bundles/routes.ts`
- Test: `apps/server/src/modules/bundles/pdf.test.ts`

**Interfaces:**
- Produces: `buildBundlePdf(dataDir: string, docs: Array<{ sha256: string; mime: string }>): Promise<Uint8Array>`; `GET /api/bundles/:id/pdf` streams it as `application/pdf` with filename `<VENDOR> <receiptDate>.pdf`.
- PDFs are appended page by page with pdf-lib. Images are converted to JPEG with sharp (HEIC included) and placed one per US Letter page, scaled to fit inside half-inch margins, never enlarged.

- [x] **Step 1: Write the failing tests**

```ts
it('puts the receipt first, then invoices in order', async () => {
  /* receipt 1 page, invoices 2 and 1 pages -> output has 4 pages; page sizes match sources in order */ });
it('turns a JPG and a HEIC into one page each', ...);
it('leaves the stored originals byte-identical', ...);                      // sha256 before === after
it('falls back to a placeholder page when a PDF cannot be parsed', ...);    // page text names the file
```

- [x] **Step 2: Run.** Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run.** Expected: PASS.
- [x] **Step 5: Commit** `feat: combined bundle PDF`.

### Task 12: Trash

**Files:**
- Create: `apps/server/src/modules/trash/service.ts`, `apps/server/src/modules/trash/routes.ts`
- Modify: `apps/server/src/modules/documents/routes.ts`
- Test: `apps/server/src/modules/trash/trash.test.ts`

**Interfaces:**
- Produces:
  - `moveToTrash(tx, ctx, documentId)`: allowed for location `open_bills`, `unattached` or `folder`; a document inside a bundle must be unfiled first (`VALIDATION`). Saves `trashed_from = { location, folderId }`.
  - `GET /api/trash -> { items: Array<DocumentDto & { trashedAt, trashedBy }>, promptToClear: boolean }` (filer, admin). `promptToClear` is true for an admin when the Trash is not empty and setting `trash_prompt_last_answered` is more than 90 days old or unset.
  - `POST /api/trash/:id/restore` (filer, admin) returns the document to `trashed_from`; if that folder was deleted, to `ensureVendorFolder` for its vendor and year.
  - `DELETE /api/trash/:id` and `DELETE /api/trash` (admin). Removes rows; removes the file from disk only when no other document row shares its `sha256`.
  - `POST /api/trash/prompt-answered` (admin) stores today's date.

- [x] **Step 1: Write the failing tests**

```ts
it('moves an open bill to the Trash and out of Open Bills', ...);
it('restores it exactly where it was', ...);
it('refuses to trash a document inside a bundle', ...);                     // 400 VALIDATION
it('lets a filer restore but not permanently delete', ...);                 // DELETE -> 403
it('permanently deletes one item and leaves the rest', ...);
it('keeps the file on disk while another document uses the same content', ...);
it('empties the Trash', ...);
it('prompts the admin after 90 days and not before', ...);                  // fake timers
it('audits trash.move, trash.restore, trash.delete and trash.empty', ...);
```

- [x] **Step 2: Run.** Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run.** Expected: PASS.
- [x] **Step 5: Commit** `feat: Trash with restore and permanent delete`.

### Task 13: Web app shell, sign-in and home screen

**Files:**
- Create: `apps/web/package.json`, `apps/web/vite.config.ts`, `apps/web/index.html`, `apps/web/src/main.tsx`, `apps/web/src/api.ts`, `apps/web/src/auth.tsx`, `apps/web/src/theme.css`, `apps/web/src/components/AppBar.tsx`, `apps/web/src/pages/Login.tsx`, `apps/web/src/pages/Home.tsx`
- Modify: `apps/server/src/app.ts` to serve `apps/web/dist` and fall back to `index.html` for non-`/api` routes
- Test: `apps/web/src/pages/Login.test.tsx`, `apps/web/src/pages/Home.test.tsx` (Vitest, Testing Library, MSW)

**Interfaces:**
- Consumes: every `/api` route above.
- Produces: `api.get/post/patch/put/del<T>(path, body?)` throwing `ApiError { code, message, details }`; `useSession(): { user, signOut }`; `<RequireRole roles={[...]}>`; routes `/login`, `/` (Home), `/years/:year`, `/folders/:id`, `/open-bills`, `/trash`, `/users`.
- Look follows design D on the "Cabinet layout options" canvas: steel cabinet (`#55616B` body, `#7C8892` drawer fronts), manila folders (`#EBD59C` body, `#E3C87F` tab), page ground `#E7E3DA`, top bar `#2F363C`, text `#2B2620`; fonts Public Sans and IBM Plex Mono; every control at least 44 px tall.
- Home shows drawers newest first; the two newest as drawers and, when there are more, a `View older years (N)` button that toggles the rest. The Open Bills folder shows the open count, uses `position: sticky`, and is hidden from viewers unless the setting allows it. The version from `/api/health` appears in the footer of every page.

- [x] **Step 1: Write the failing tests**

```tsx
it('signs in and lands on Home', ...);
it('shows the server message when the password is wrong', ...);
it('shows one drawer for a single year and no older-years button', ...);
it('shows two drawers and "View older years (2)" for four years, and reveals them on click', ...);
it('hides the Open Bills folder from a viewer', ...);
it('shows "Beta 0.1.0" in the footer', ...);
```

- [x] **Step 2: Run** `pnpm --filter @manila/web test`. Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run.** Expected: PASS.
- [x] **Step 5: Commit** `feat: web shell, sign-in and cabinet home`.

### Task 14: Drawer and folder screens

**Files:**
- Create: `apps/web/src/pages/Drawer.tsx`, `apps/web/src/pages/Folder.tsx`, `apps/web/src/components/FolderTab.tsx`, `DocumentRow.tsx`, `BundleRow.tsx`, `UploadDialog.tsx`, `ConfirmDialog.tsx`
- Test: `apps/web/src/pages/Drawer.test.tsx`, `apps/web/src/pages/Folder.test.tsx`

**Interfaces:**
- Consumes: `GET /api/years/:year/folders`, `POST/PATCH/DELETE /api/folders`, `GET /api/folders/:id/items`, `POST /api/documents`, `PATCH /api/documents/:id`, `GET /api/bundles/:id/pdf`.
- Drawer: search box labelled `Find a vendor folder` (filters as you type, debounced 150 ms), an `All` plus A to Z strip with letters that have no folders disabled, the line `Showing N of M folders`, `+ New folder`, and per-folder Rename, Archive and Delete in a menu. Delete is shown only to admins and only when `itemCount` is 0.
- Folder: items newest first. A bundle row expands to show receipts then invoices, each opening its file in a new tab, plus `Download bundle`. Tags: `Paid`, `No payment`, `Permanent`. `Upload document` accepts PDF and images by button or drag and drop. Filers and admins see `Unfile` on a bundle and `Move to Trash` on a document.

- [x] **Step 1: Write the failing tests**

```tsx
it('filters folders by typing and by letter, and reports the count', ...);
it('disables letters that have no folders', ...);
it('offers Delete only to an admin on an empty folder', ...);
it('shows the server reason when a delete is refused', ...);                // FOLDER_NOT_EMPTY message
it('lists items newest first with their tags', ...);
it('expands a bundle to receipt first, then invoices', ...);
it('hides upload, unfile and trash actions from a viewer', ...);
```

- [x] **Step 2: Run.** Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run.** Expected: PASS.
- [x] **Step 5: Commit** `feat: drawer and folder screens`.

### Task 15: Open Bills screen and bundling

**Files:**
- Create: `apps/web/src/pages/OpenBills.tsx`, `apps/web/src/components/AttachReceiptDialog.tsx`, `apps/web/src/components/InvoiceForm.tsx`
- Test: `apps/web/src/pages/OpenBills.test.tsx`

**Interfaces:**
- Consumes: `GET /api/open-bills`, `POST /api/documents`, `POST /api/bundles`, `POST /api/bundles/:id/receipts`.
- Screen: search box `Find an open bill`, vendor buttons with counts and `All vendors`, the line `Showing N of M open bills`, bills grouped by vendor with tick boxes, `Add invoice` (file plus `InvoiceForm`: vendor, invoice number, invoice date, PO number, total, and the choice `Open Bills` or `File directly`; a total of `0.00` pre-selects `File directly`), and `Attach receipt`.
- `Attach receipt` is enabled when at least one bill is ticked and all ticked bills share a vendor. The dialog takes one or more receipt files with a payment date each, uploads them as receipts, then creates the bundle.
- On `DUPLICATE_INVOICE` show `This vendor already has invoice # <n>. File it anyway?`. On `MULTIPLE_RECEIPTS` show `You've selected two receipts for this bundle. Did you mean to include both?` when bundling, or `This bundle already has a receipt. Did you mean to include two?` when adding later. Confirming repeats the request with the confirm flag. After confirming a second receipt added later, reopen the invoice selection with the bundle's invoices marked as included.

- [x] **Step 1: Write the failing tests**

```tsx
it('groups bills by vendor and filters by search and vendor button', ...);
it('keeps Attach receipt disabled across two vendors', ...);
it('creates a bundle and removes its bills from the list', ...);
it('pre-selects File directly for a 0.00 total', ...);
it('asks before filing a duplicate invoice and proceeds on confirm', ...);
it('asks before bundling two receipts and proceeds on confirm', ...);
it('shows which bundle already has a receipt when the server says RECEIPT_IN_USE', ...);
```

- [x] **Step 2: Run.** Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run.** Expected: PASS.
- [x] **Step 5: Commit** `feat: Open Bills screen and bundling`.

### Task 16: Trash, users and audit screens, and the end-to-end check

**Files:**
- Create: `apps/web/src/pages/Trash.tsx`, `apps/web/src/pages/Users.tsx`, `apps/web/src/pages/Audit.tsx`, `apps/server/src/modules/audit/routes.ts`, `e2e/core.spec.ts`, `playwright.config.ts`, `docs/checklists/plan-1-owner-checklist.md`
- Test: `apps/web/src/pages/Trash.test.tsx`, `apps/web/src/pages/Users.test.tsx`, `e2e/core.spec.ts`

**Interfaces:**
- Consumes: Task 12 and Task 5 routes; `listAudit`.
- Produces: `GET /api/audit?userId=&action=&from=&to=` (admin). Trash page with per-item `Restore` and, for admins, `Delete permanently` and `Empty Trash`, plus the 90-day prompt `The Trash has N items. Clear it now?`. Users page (admin). Audit page (admin) with filters for user, action and date range.
- The Playwright config launches Chromium from `/opt/pw-browsers/chromium` when that path exists.

- [x] **Step 1: Write the failing tests**

```ts
// e2e/core.spec.ts, against a server started on PGlite with one admin and one filer
test('a bill goes from upload to a filed bundle', async ({ page }) => {
  /* sign in as filer; add two Palmwood invoices dated 2026-12-18 and 2026-12-29;
     attach a receipt dated 2027-01-14; expect Open Bills count 0;
     open the 2027 drawer, the Palmwood folder; expect one "Paid" bundle with 2 invoices;
     download the bundle and expect a PDF response */ });
test('a viewer can browse the cabinet but sees no Open Bills and no upload', ...);
test('an admin sees the bundle steps in the audit trail', ...);
```

Component tests: restore removes the row; `Delete permanently` is absent for a filer; the 90-day prompt appears when `promptToClear` is true.

- [x] **Step 2: Run** `pnpm --filter @manila/web test && pnpm exec playwright test`. Expected: FAIL.
- [x] **Step 3: Implement.** Write the owner checklist as numbered plain-English steps that mirror the three end-to-end tests.
- [x] **Step 4: Run** `pnpm -r test && pnpm exec playwright test`. Expected: PASS.
- [x] **Step 5: Commit** `feat: Trash, users and audit screens; end-to-end check`, then tag `v0.1.0-beta`.

## Carry-overs from reviews

Notes picked up while building. Each belongs to the task named.

- **Task 16, audit trail:** spec section 9 says the trail is filterable by vendor. `listAudit` and the Audit page need a vendor filter as well as user, action and dates.
- **Task 16 (audit route):** validate `from` and `to` as `YYYY-MM-DD` with Zod before calling `listAudit`.
- **Task 6, uploads:** Fastify's own 413 already maps to `FILE_TOO_LARGE`; set the multipart limit to `MAX_UPLOAD_BYTES`.
- **Task 13, serving the app / go-live:** `main.ts` does not yet run migrations or close the database pool on shutdown. Add a migrate-on-start step and an `onClose` hook before the server is first run for real (no later than Plan 7).
- **Test speed:** each test makes a fresh in-memory database (about 2 seconds). If the suite becomes slow, migrate once per file and clear tables between tests.
- **Plan 7 / CI, real PostgreSQL:** **DONE on PostgreSQL 16 by the final review (re-run on the Windows server in Plan 7).** The tests run on an in-memory database that handles one query at a time, so concurrency tests (last-admin rule in Task 5, simultaneous bundling in Task 10) show the counting logic but cannot prove row locking. Run those two tests once against a real PostgreSQL before go-live.
- **create-admin CLI (polish):** when there is no keyboard attached it should print a plain message and exit 1 instead of a stack trace.
- **Plan 7, Windows server and housekeeping:** keep the data folder on NTFS (the file store uses hard links). On the real server, run `store.test.ts` once and confirm a stored file stays read-only after upload. The backup or housekeeping job should ignore or remove `.tmp-*` files older than a day (left only by a crash). On Linux the file store would also need a directory fsync.
- **Task 8, upload wording:** Fastify's own 413 says "That upload is too large." while the file store says "That file is too large (limit 50 MB)."; make them match.
- **Task 8 and later:** call `requireYearOpen` (exported from the folders module) before any change inside a year, so a closed year stays read-only.
- **Task 10 and later, locking:** when one request resolves several vendors or folders, do it in a fixed order (sorted by vendor name key) so two requests cannot deadlock.
- **Plan 5, Close the year:** lock the year row (`FOR UPDATE` when closing, `FOR SHARE` in `requireYearOpen`) so a close cannot slip past a filing that is in progress.
- **Ask the owner at the Plan 1 checklist:** archiving a folder inside a closed year is currently refused (spec 11.4: a closed year cannot be changed), although spec 4.3 says archive is "always allowed". Reopening the year allows it. Also: a folder title that is already used in a year (even by an archived folder) cannot be reused in that year.
- **Folder sorting:** folders sort A to Z ignoring case; "Vendor 10" sorts before "Vendor 2". Open Bills (Task 9) uses natural number order. Confirm with the owner whether folders should too.
- **Plan 1 owner checklist, questions for the owner:** (1) On a filed document, changing the vendor, or moving its date into a different year, is refused; should these corrections instead move the document to the right folder? (2) A misc document's optional `title` is accepted by the upload but not stored (no column); should a title be kept? (3) Misc documents can currently be filed into an archived folder.
- **Task 12:** remove the temporary 501 `NOT_IMPLEMENTED` reply for deleting a document in documents/routes.ts.
- **Plans 2 and 4:** `createDocument` records the source as `upload`; scans and email need to pass `scan` and `email`.
- **Real PostgreSQL test pass (before go-live):** **DONE on PostgreSQL 16 by the final review (re-run on the Windows server in Plan 7).** Also cover simultaneous duplicate-invoice uploads (the advisory lock in documents/service.ts), besides Tasks 5 and 10.
- **Ask the owner at the Plan 1 checklist (bundles):** (1) The Permanent tag cannot be added or removed on a document once its year is closed (spec 11.4 locks closed years; spec 5.1a lets Admins and Filers change the tag). Should the Permanent tag be an exception? (2) "Stays visible in the years up to that point" was built as: up to and including the calendar year in which the tag was removed. Confirm. (3) A bundle's total shows the sum of its receipts' totals. (4) For three or more receipts the warning reads "You've selected N receipts for this bundle. Did you mean to include all of them?"
- **Task 15 (web):** show the server's message for MULTIPLE_RECEIPTS rather than fixed "two" wording, so the 3+ wording is not lost. The API has no separate "add invoices" step: when a second receipt is added later, the screen must collect the extra invoices first and send one request with the receipt, the extra invoices and the confirm flag.
- **Plan 7:** set the database session time zone explicitly (items without a date sort by their created day, which uses the database time zone).
- **Later hardening (optional):** a clear message instead of a 500 if an admin deletes an empty folder at the very moment a bundle is filed into it; move `requireFiler` into `lib/context.ts`; share the test helpers that insert vendors and documents.
- **End of plan:** **DONE: seven clocks and time zones, all passed.** Run the whole suite once with the clock set into December 2026 and January 2027, to catch any test that depends on today's date.
- **Before the product is published or sold (licensing):** the HEIC decoder (`heic-convert`, via `libheif-js`) contains LGPL-3.0 code; check that shipping it is acceptable. `heic-convert` itself is lightly maintained. Everything runs on the server and nothing is sent anywhere.
- **Combined PDF limits (tell the owner in plain English):** a bundle can be at most 500 pages; a photo bigger than 100 megapixels, or a HEIC photo bigger than 50 megapixels (above any phone camera), gets a placeholder page naming the file instead of the picture. The original is always kept and opens on its own.
- **Plan 7 (Windows install):** confirm the combined PDF with a real iPhone HEIC photo on the Windows server (tests used a generated HEVC sample).
- **Plans 2 and 4 (scan, Inbox tray):** any code that stores a file and then adds a document row must call `storeOriginal` inside its transaction (it takes the content lock), or a concurrent permanent delete could remove the file. Consider making `createDocument` accept only a "locked" stored-file type so this cannot be forgotten.
- **Plan 7 (leftover files and Windows):** leftover unused files can come from a crash between commit and cleanup, a failed delete, or an upload whose transaction failed. A sweep job must take the content lock for each file, check rows across all organizations, and skip files younger than a grace period. Run the `deleteFile` tests on the NTFS server; also check deleting while a download of the same file is in progress, and an identical upload straight after a delete. In `deleteFile`, only retry the read-only fix on Windows.
- **Later (performance):** add an index on `documents(sha256)`; avoid per-item reloads in empty-Trash; log the reason when removing a file fails.
- **Task 16 and Plan 5 (screens):** the Settings screen should hide `trash_prompt_last_answered` (admin-only, audited, visible in GET /api/settings). The Trash screen shows `trashedByName`.
- **Real PostgreSQL pass:** **DONE on PostgreSQL 16 by the final review (re-run on the Windows server in Plan 7).** Also run the content-lock race (an upload against a permanent delete).
- **Owner checklist (Trash):** restoring an item can put it back inside an archived folder (hidden); a Permanent document in a closed year cannot be moved to the Trash; until the 90-day question has ever been answered, the admin is asked as soon as the Trash has an item.
- **Final review note:** the deliberate queries not filtered by organization are: `removeUnusedFiles` (a read-only existence check across companies, because stored files are shared by content); `authenticate` (finds the session by its token hash, which is how the organization is learned); and the first-organization pick in sign-in (`loginOrgId`) and in `create-admin` (one organization per installation).
- **Later (web performance):** Home reads the whole Open Bills list just to show its count and refetches on window focus; add a light `/api/open-bills/count` when convenient. Forward TanStack Query's abort signal to `fetch`.
- **Plan 7:** the server sends a Content-Security-Policy and `nosniff` on the web app; no HSTS because the site runs over plain HTTP on the office network and Tailscale.
- **Ask the owner at the Plan 1 checklist (screens):** (1) Receipts left unattached (uploaded, then the person cancelled) are saved but no screen lists them yet; the Attach screens say so after Cancel. A list of unattached receipts is planned for the Inbox tray plan (Plan 4). (2) Typing a search or choosing a vendor button un-ticks any ticked bills it hides. (3) Archive and Restore on a folder happen at once, without a confirmation. (4) The Add invoice dialog has no drag and drop; the folder upload dialog does. (5) Misc documents show as "Document".
- **Later (tests and polish):** the web test fake (`test/bills.ts`) re-implements some server rules and wording; add a test that pins the messages the fake uses to the server's. Split `OpenBills.test.tsx` (about 540 lines). Add a Settings screen (Plan 5) so the admin can switch on Viewer access to Open Bills.
- **Later polish (screens):** the Audit page shows times in the browser's time zone while the date filter uses the database's; set `TZ` in the web test config so tests do not depend on the machine; keep the previous Audit table on screen while a filter changes; skip a heading level fix under Audit details; tell a person who changes their own password why they were signed out; hide raw ids and internal codes in Audit "Details" when it is polished.
- **Later (performance):** add `(organization_id, action)` index or a fixed action list for `GET /api/audit/filters`.
- **Later (e2e):** add the Users screen and the 90-day Trash question to the end-to-end run; add screenshot-on-failure.
- **Plan 7, sign-in attempts:** throttle sign-in attempts per username and per address, and record failed sign-ins. Owner question: how strict? Suggested: 5 wrong tries, then a short growing wait, no lock-out.
- **Plan 7, HTTPS:** serve Manila over HTTPS (Tailscale certificates or an internal certificate), then set the cookie Secure flag and HSTS.
- **Plan 7, production mode:** set `NODE_ENV=production` on the server.
- **Plan 7, firewall:** the Windows firewall should allow only the office network and the tailnet.
- **Plan 7, database role:** connect the app with a database role that has no TRUNCATE or DDL rights (the audit trail also refuses UPDATE, DELETE and TRUNCATE by trigger, but a role without those rights is a second lock).
- **Plan 7, first run:** the order is: start the server (it sets up the database), then run `create-admin`.
- **Dependencies, when convenient:** upgrade vitest (4.1.11 or later) and react-router (7.18 or later). `pnpm audit` reported two critical advisories in tinypool via vitest (test-only) and an open-redirect advisory in react-router 6 that this app does not trigger.
- **Ask the owner at the Plan 1 checklist (final review):** (a) Credit memos: spec 5.5 files them directly, but totals cannot be negative. Should a credit memo carry a negative total? (b) What should renaming a vendor folder do beyond what was built? The new name now also counts as a spelling of the same vendor; should it also rename the vendor in other years and in Open Bills? (c) There is no screen to correct a document's vendor, invoice number, dates, PO or total (the server supports it). Assign to Plan 2 or 3; today a typo means Trash and upload again. (d) New behaviour: a Permanent document counts as content of the later-year folders that show it, so those folders cannot be deleted while it shows. (e) New behaviour: a folder made by hand with the same title as a vendor is adopted by that vendor when the vendor's invoice is filed that year, instead of a second folder being made.
- **Ask the owner at the Plan 1 checklist (archived folders):** a folder that is archived is hidden from the drawer. If a document is then filed into it (a hand-made folder adopted by a vendor, or an archived vendor folder), new invoices disappear from view. Should filing into an archived folder bring it back (un-archive it) automatically? Suggested: yes. Not built; ask first.
- **Plan 7, cross-site guard behind a proxy:** the guard compares the Origin header with the Host header. Behind Tailscale Serve or any proxy that rewrites Host, every change would be refused. Keep the original Host, or add a `MANILA_PUBLIC_ORIGIN` setting (or `trustProxy` and X-Forwarded-Host), and test on the real setup.
- **Later (logging):** redact `err.params`, or log only the message and code, for database errors; a failed users or sessions write could otherwise log a password hash or token hash.
- **Later (folders):** renaming a hand-made folder to a vendor's spelling bypasses the new "already has a folder" refusal (call the same check from rename); when the vendor's folder that year is archived the refusal should say so and that it can be restored; two hand-made folders that are both spellings of one vendor in one year: only the first is adopted.
