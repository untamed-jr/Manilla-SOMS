import { http, HttpResponse } from 'msw';
import { FOLDER_ARCHIVED_MESSAGE, naturalCompare, type BundleDto, DocumentDto, FolderDetail, FolderItem, FolderListItem, Role, SessionUser, YearSummary } from '@manila/shared';
import type { billsModel } from './bills.ts';
import { errorBody } from './errors.ts';

/**
 * A stand-in for the folder, document and bundle routes of the real server. It follows the real answers: the same
 * paths, filters, status codes, error codes and wording. The one shortcut is upload: the real server reads the file
 * type from its content, this one from the file name (.pdf, .jpg, .jpeg, .png, .heic).
 */
export type FakeFolder = {
  id: string;
  year: number;
  title: string;
  vendorId?: string | null;
  archived?: boolean;
  /** Newest first, as the server sends them. Includes Permanent documents carried from earlier years: the server counts them in itemCount too. */
  items?: FolderItem[];
};

export type CabinetSent = {
  created: { year: number; title: string }[];
  patched: { id: string; body: Record<string, unknown> }[];
  deleted: string[];
  uploads: { name: string; meta: Record<string, unknown> }[];
  documentsPatched: { id: string; body: Record<string, unknown> }[];
  /** Every request to the Permanent tag route, with its body exactly as sent. */
  permanentPosted: { id: string; body: Record<string, unknown> }[];
  trashed: string[];
  unfiled: string[];
  /** The query string of every drawer list request, e.g. '?q=al&archived=false'. */
  listRequests: string[];
};

let counter = 0;
const nextId = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`;

export const makeDocument = (over: Partial<DocumentDto> = {}): DocumentDto => ({
  id: nextId(),
  type: 'misc',
  vendorId: null,
  vendorName: null,
  invoiceNumber: null,
  docDate: null,
  poNumber: null,
  totalCents: null,
  location: 'folder',
  folderId: null,
  bundleId: null,
  noPayment: false,
  noPaymentReason: null,
  label: null,
  permanent: false,
  source: 'upload',
  originalName: 'document.pdf',
  mime: 'application/pdf',
  ...over,
});

export const documentItem = (over: Partial<DocumentDto> = {}, sortDate = over.docDate ?? '2026-01-01'): FolderItem => ({
  kind: 'document',
  sortDate,
  document: makeDocument(over),
});

export const bundleItem = (
  over: Partial<Omit<BundleDto, 'receipts' | 'creditMemos' | 'invoices'>> & {
    receipts?: Partial<DocumentDto>[];
    creditMemos?: Partial<DocumentDto>[];
    invoices?: Partial<DocumentDto>[];
  } = {},
): FolderItem => {
  const id = over.id ?? nextId();
  const inBundle = (d: Partial<DocumentDto>, type: 'invoice' | 'receipt' | 'credit_memo') =>
    makeDocument({ type, location: 'bundle', bundleId: id, vendorName: over.vendorName ?? 'Permobil', ...d });
  const receipts = (over.receipts ?? [{}]).map((d) => inBundle(d, 'receipt'));
  const creditMemos = (over.creditMemos ?? []).map((d) => inBundle(d, 'credit_memo'));
  const invoices = (over.invoices ?? [{}]).map((d) => inBundle(d, 'invoice'));
  const bundle: BundleDto = {
    id,
    vendorId: over.vendorId ?? 'vendor-1',
    vendorName: over.vendorName ?? 'Permobil',
    folderId: over.folderId ?? 'folder',
    year: over.year ?? 2026,
    receiptDate: over.receiptDate ?? receipts[0]?.docDate ?? '2026-01-01',
    totalCents: over.totalCents ?? null,
    receipts,
    creditMemos,
    invoices,
  };
  return { kind: 'bundle', sortDate: bundle.receiptDate, bundle };
};

const FORBIDDEN = () => errorBody('FORBIDDEN', 'You do not have permission to do that.', 403);
const NOT_FOUND = () => errorBody('NOT_FOUND', 'That folder does not exist.', 404);

function docsOf(item: FolderItem): DocumentDto[] {
  return item.kind === 'document' ? [item.document] : [...item.bundle.receipts, ...item.bundle.creditMemos, ...item.bundle.invoices];
}

export function cabinetHandlers(opts: {
  folders: FakeFolder[];
  years: YearSummary[];
  getUser: () => SessionUser | null;
  /** Holds every upload reply until released. */
  holdUpload?: Promise<void>;
  /** Open bills, receipts and bundles: invoice and receipt uploads and the Trash for an open bill go here. */
  bills: ReturnType<typeof billsModel>;
}) {
  const sent: CabinetSent = { created: [], patched: [], deleted: [], uploads: [], documentsPatched: [], permanentPosted: [], trashed: [], unfiled: [], listRequests: [] };
  // The caller's own objects, so a test can change the cabinet behind the screen's back (as another person would).
  const folders = opts.folders;
  for (const f of folders) f.items ??= [];
  const isClosed = (year: number) => opts.years.some((y) => y.year === year && y.status === 'closed');
  const closed = (year: number) =>
    errorBody('YEAR_CLOSED', `${year} is closed. An admin has to reopen it before it can be changed.`, 409);
  const role = (): Role | undefined => opts.getUser()?.role;
  const mayFile = () => role() === 'admin' || role() === 'filer';

  const summary = (f: (typeof folders)[number]): FolderListItem => {
    const dates = f.items!.flatMap(docsOf).map((d) => d.docDate).filter((d): d is string => d !== null);
    return {
      id: f.id,
      title: f.title,
      vendorId: f.vendorId ?? null,
      itemCount: f.items!.length,
      lastFiledOn: dates.length ? dates.sort().at(-1)! : null,
      archived: f.archived ?? false,
    };
  };
  const find = (id: string | readonly string[] | undefined) => folders.find((f) => f.id === id);
  const folderOfDocument = (id: string) => folders.find((f) => f.items!.some((i) => docsOf(i).some((d) => d.id === id)));

  const handlers = [
    http.get('/api/years/:year/folders', ({ request, params }) => {
      const url = new URL(request.url);
      sent.listRequests.push(url.search);
      const q = url.searchParams.get('q')?.trim().toLowerCase();
      const letter = url.searchParams.get('letter')?.trim().toLowerCase();
      const archived = url.searchParams.get('archived') === 'true';
      const rows = folders
        .filter((f) => f.year === Number(params.year) && (f.archived ?? false) === archived)
        .filter((f) => !q || f.title.toLowerCase().includes(q))
        .filter((f) => !letter || f.title.slice(0, 1).toLowerCase() === letter)
        .map(summary)
        .sort((a, b) => naturalCompare(a.title, b.title) || a.id.localeCompare(b.id));
      return HttpResponse.json(rows);
    }),

    http.get('/api/folders/:id', ({ params }) => {
      const f = find(params.id);
      if (!f) return NOT_FOUND();
      const { lastFiledOn: _unused, ...rest } = summary(f);
      const folder: FolderDetail = { ...rest, year: f.year };
      return HttpResponse.json({ folder });
    }),

    http.post('/api/folders', async ({ request }) => {
      if (!mayFile()) return FORBIDDEN();
      const body = (await request.json()) as { year: number; title: string; confirmUnarchive?: boolean };
      const title = body.title.trim();
      if (!title) return errorBody('VALIDATION', 'A folder needs a title.', 400);
      if (isClosed(body.year)) return closed(body.year);
      // A new folder with an archived folder's name asks to bring that one back instead (spec 4.3).
      const archivedSame = folders.find((f) => f.year === body.year && f.archived && f.title.toLowerCase() === title.toLowerCase());
      if (archivedSame) {
        if (body.confirmUnarchive !== true) {
          return errorBody('FOLDER_ARCHIVED', FOLDER_ARCHIVED_MESSAGE, 409, { folderId: archivedSame.id, title: archivedSame.title, year: body.year });
        }
        archivedSame.archived = false;
        sent.created.push({ year: body.year, title });
        return HttpResponse.json({ folder: summary(archivedSame) });
      }
      if (folders.some((f) => f.year === body.year && f.title.toLowerCase() === title.toLowerCase())) {
        return errorBody('VALIDATION', `A folder called "${title}" already exists in ${body.year}.`, 400);
      }
      sent.created.push({ year: body.year, title });
      const folder: FakeFolder = { id: nextId(), year: body.year, title, items: [] };
      folders.push(folder);
      if (!opts.years.some((y) => y.year === body.year)) opts.years.push({ year: body.year, status: 'open', folderCount: 0 });
      return HttpResponse.json({ folder: summary(folder) });
    }),

    http.patch('/api/folders/:id', async ({ request, params }) => {
      if (!mayFile()) return FORBIDDEN();
      const f = find(params.id);
      if (!f) return NOT_FOUND();
      const body = (await request.json()) as { title?: string; archived?: boolean };
      sent.patched.push({ id: f.id, body });
      // Like the server: only a change to `archived` alone works in a closed year (spec 4.3, 4.4).
      if (isClosed(f.year) && body.title !== undefined) return closed(f.year);
      if (body.title !== undefined) {
        const title = body.title.trim();
        if (!title) return errorBody('VALIDATION', 'A folder needs a title.', 400);
        if (folders.some((o) => o.id !== f.id && o.year === f.year && o.title.toLowerCase() === title.toLowerCase())) {
          return errorBody('VALIDATION', `A folder called "${title}" already exists in ${f.year}.`, 400);
        }
        f.title = title;
      }
      if (body.archived !== undefined) f.archived = body.archived;
      return HttpResponse.json({ folder: summary(f) });
    }),

    http.delete('/api/folders/:id', ({ params }) => {
      if (role() !== 'admin') return errorBody('FORBIDDEN', 'Only an admin can permanently delete a folder.', 403);
      const f = find(params.id);
      if (!f) return NOT_FOUND();
      sent.deleted.push(f.id);
      if (isClosed(f.year)) return closed(f.year);
      if (f.items!.length > 0) {
        return errorBody(
          'FOLDER_NOT_EMPTY',
          'This folder has documents in it, or items in the Trash that came from it. Archive it instead.',
          409,
        );
      }
      folders.splice(folders.indexOf(f), 1);
      return HttpResponse.json({ ok: true });
    }),

    http.get('/api/folders/:id/items', ({ params }) => {
      const f = find(params.id);
      return f ? HttpResponse.json({ items: f.items! }) : NOT_FOUND();
    }),

    http.post('/api/documents', async ({ request }) => {
      if (!mayFile()) return FORBIDDEN();
      if (opts.holdUpload) await opts.holdUpload;
      const form = await request.formData();
      const file = form.get('file');
      const meta = JSON.parse(String(form.get('meta'))) as { kind: string; folderId: string; label?: unknown; confirmUnarchive?: boolean };
      // Not `instanceof Blob`: the request's file is Node's own kind, not the jsdom one this test world calls Blob.
      if (file === null || typeof file === 'string') return errorBody('VALIDATION', 'Choose a file to upload.', 400);
      const name = file.name;
      sent.uploads.push({ name, meta });
      if (file.size === 0) return errorBody('UNSUPPORTED_FILE', 'That file is empty.', 400);
      if (!/\.(pdf|jpe?g|png|heic)$/i.test(name)) {
        return errorBody('UNSUPPORTED_FILE', 'Only PDF, JPG, PNG and HEIC files can be stored.', 400);
      }
      if (file.size > 50 * 1024 * 1024) return errorBody('FILE_TOO_LARGE', 'That file is too large (limit 50 MB).', 413);
      if (meta.kind !== 'misc') return opts.bills.upload(meta, name);
      // The server requires the "What is it?" label (trimmed, 1 to 80 characters) and takes nothing but folderId and label.
      const label = typeof meta.label === 'string' ? meta.label.trim() : '';
      if (label === '' || label.length > 80 || Object.keys(meta).some((k) => !['kind', 'folderId', 'label', 'confirmUnarchive'].includes(k))) {
        return errorBody('VALIDATION', 'Some of the information is missing or not valid.', 400);
      }
      const f = find(meta.folderId);
      if (!f) return NOT_FOUND();
      if (isClosed(f.year)) return closed(f.year);
      if (f.archived) {
        if (meta.confirmUnarchive !== true) {
          return errorBody('FOLDER_ARCHIVED', FOLDER_ARCHIVED_MESSAGE, 409, { folderId: f.id, title: f.title, year: f.year });
        }
        f.archived = false;
      }
      const document = makeDocument({ folderId: f.id, originalName: name, label });
      f.items!.unshift({ kind: 'document', sortDate: '2026-10-07', document });
      return HttpResponse.json({ document });
    }),

    http.patch('/api/documents/:id', async ({ request, params }) => {
      if (!mayFile()) return FORBIDDEN();
      const body = (await request.json()) as Record<string, unknown>;
      sent.documentsPatched.push({ id: String(params.id), body });
      return opts.bills.edit(String(params.id), body);
    }),

    // The Permanent tag, like the server: admins and filers, an other document, also in a closed year (spec 5.1a), and a
    // removal without confirmRemovePermanent is refused with nothing changed.
    http.post('/api/documents/:id/permanent', async ({ request, params }) => {
      if (!mayFile()) return FORBIDDEN();
      const body = (await request.json()) as { permanent: boolean; confirmRemovePermanent?: boolean };
      sent.permanentPosted.push({ id: String(params.id), body });
      if (!body.permanent && body.confirmRemovePermanent !== true) {
        return errorBody('VALIDATION', 'Removing the Permanent tag needs both confirmations.', 400);
      }
      const doc = folderOfDocument(String(params.id))?.items!.flatMap(docsOf).find((d) => d.id === params.id);
      if (!doc) return errorBody('NOT_FOUND', 'That document could not be found.', 404);
      if (doc.type !== 'misc') return errorBody('VALIDATION', 'Only an other document can be marked Permanent.', 400);
      doc.permanent = body.permanent;
      return HttpResponse.json({ document: doc });
    }),

    http.delete('/api/documents/:id', ({ params }) => {
      if (!mayFile()) return FORBIDDEN();
      const f = folderOfDocument(String(params.id));
      sent.trashed.push(String(params.id));
      if (!f && opts.bills.trash(String(params.id))) return new HttpResponse(null, { status: 204 });
      if (!f) return errorBody('NOT_FOUND', 'That document does not exist.', 404);
      if (isClosed(f.year)) return closed(f.year);
      f.items = f.items!.filter((i) => !(i.kind === 'document' && i.document.id === params.id));
      return new HttpResponse(null, { status: 204 });
    }),

    http.post('/api/bundles/:id/unfile', ({ params }) => {
      if (!mayFile()) return FORBIDDEN();
      sent.unfiled.push(String(params.id));
      const f = folders.find((o) => o.items!.some((i) => i.kind === 'bundle' && i.bundle.id === params.id));
      if (!f) return errorBody('NOT_FOUND', 'That bundle does not exist.', 404);
      if (isClosed(f.year)) return closed(f.year);
      const gone = f.items!.find((i) => i.kind === 'bundle' && i.bundle.id === params.id);
      f.items = f.items!.filter((i) => i !== gone);
      if (gone?.kind === 'bundle') opts.bills.unfiled(gone.bundle);
      return new HttpResponse(null, { status: 204 });
    }),
  ];
  return { handlers, sent };
}
