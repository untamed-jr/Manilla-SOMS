import { http, HttpResponse, type JsonBodyType } from 'msw';
import {
  amountMismatchMessage,
  bundleAmounts,
  compareOpenBillRows,
  compareOpenBills,
  compareVendorNames,
  duplicateMessage,
  isCalendarDate,
  MAX_CENTS,
  MIN_CENTS,
  multipleReceiptsMessage,
  fileWithAmountMessage,
  folderNotFoundMessage,
  FOLDER_ARCHIVED_MESSAGE,
  noTotalMessage,
  normalizeInvoiceNumber,
  normalizeVendorName,
  parseAmountCents,
  sumCents,
  totalSignAllowed,
  vendorNotFoundMessage,
  type BundleDto,
  type DocumentDto,
  type FolderChoice,
  type FolderItem,
  type Role,
  type SessionUser,
  type YearSummary,
} from '@manila/shared';
import type { FakeFolder } from './cabinet.ts';
import { errorBody } from './errors.ts';

/**
 * A stand-in for the open bills, upload and bundle routes of the real server. It keeps the real answers: the same
 * paths, status codes, error codes and wording, and the same order of checks (read apps/server/src/modules/bundles/
 * service.ts next to this). Bundling moves documents out of Open Bills and into a folder, as the real server does.
 * The one shortcut is the file type, read from the file name.
 */
type BillKey = Parameters<typeof compareOpenBillRows>[0];

export type FakeBill = Partial<DocumentDto> & { vendorName: string; invoiceNumber: string };

/** A receipt that starts out waiting to be attached. */
export type FakeReceipt = Partial<DocumentDto> & { vendorName: string };

export type BillsSent = {
  /** Every call to a bundle route, in order. */
  bundleRequests: { method: string; path: string; body: Record<string, unknown> }[];
  /** The query string of every Open Bills list request. */
  listRequests: string[];
  /** How many times Receipts waiting was asked for. */
  waitingRequests: number;
};

class Refusal extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    readonly details: unknown = null,
  ) {
    super(message);
  }
}
const refuse = (e: unknown) => {
  if (e instanceof Refusal) return errorBody(e.code, e.message, e.status, e.details);
  throw e;
};

let counter = 0;
const nextId = () => `00000000-0000-4000-9000-${String(++counter).padStart(12, '0')}`;

const NOT_FOUND_DOC = 'One of the chosen documents could not be found. Refresh and try again.';
const forbidden = () => new Refusal('FORBIDDEN', 'You do not have permission to do that.', 403);
const plainDoc = (d: DocumentDto): DocumentDto => d;

const docsOf = (item: FolderItem): DocumentDto[] =>
  item.kind === 'document' ? [item.document] : [...item.bundle.receipts, ...item.bundle.creditMemos, ...item.bundle.invoices];

/** What a bundle lists, or will list once a change is made. */
type Members = { receipts: DocumentDto[]; credits: DocumentDto[]; invoices: DocumentDto[] };

export type BillsOptions = {
  folders: FakeFolder[];
  years: YearSummary[];
  getUser: () => SessionUser | null;
  /** Open bills to start with. */
  bills: FakeBill[];
  /** Receipts that start out waiting to be attached. */
  receipts?: FakeReceipt[];
  /** Whether a viewer may see Open Bills (the admin's setting). */
  viewersSee: boolean;
};

export function billsModel(opts: BillsOptions) {
  const sent: BillsSent = { bundleRequests: [], listRequests: [], waitingRequests: 0 };
  const vendors = new Map<string, { id: string; name: string }>();
  const vendorFor = (name: string) => {
    const key = normalizeVendorName(name);
    let v = vendors.get(key);
    if (!v) {
      v = { id: nextId(), name: name.trim().replace(/\s+/g, ' ') };
      vendors.set(key, v);
    }
    return v;
  };
  /** The server asks before it makes a vendor (spec 5.7). Suggestions are a shortcut: known vendors that start alike. */
  const suggestionsFor = (typed: string) => {
    const key = normalizeVendorName(typed);
    return [...vendors.values()]
      .filter((v) => normalizeVendorName(v.name).slice(0, 3) === key.slice(0, 3))
      .sort((a, b) => compareVendorNames(a.name, b.name))
      .slice(0, 3)
      .map(({ id, name }) => ({ id, name }));
  };
  function resolveVendor(typed: string, confirmNewVendor: unknown) {
    const known = vendors.get(normalizeVendorName(typed));
    if (known) return known;
    if (confirmNewVendor !== true) {
      throw new Refusal('VENDOR_NOT_FOUND', vendorNotFoundMessage(typed), 409, { typed, suggestions: suggestionsFor(typed) });
    }
    return vendorFor(typed);
  }
  // Folders given with a vendor already know that vendor, under the id the test chose.
  for (const f of opts.folders) if (f.vendorId) vendors.set(normalizeVendorName(f.title), { id: f.vendorId, name: f.title });
  const role = (): Role | undefined => opts.getUser()?.role;
  const requireFiler = () => {
    if (role() !== 'admin' && role() !== 'filer') throw forbidden();
  };

  const doc = (over: Partial<DocumentDto>): DocumentDto => ({
    id: nextId(),
    type: 'invoice',
    vendorId: null,
    vendorName: null,
    invoiceNumber: null,
    docDate: null,
    poNumber: null,
    totalCents: null,
    location: 'open_bills',
    folderId: null,
    bundleId: null,
    noPayment: false,
    noPaymentReason: null,
    label: null,
    permanent: false,
    source: 'upload',
    originalName: 'document.pdf',
    mime: 'application/pdf',
    splitFrom: null,
    hold: null,
    ...over,
  });

  const openBills: DocumentDto[] = opts.bills.map((b) =>
    doc({ docDate: '2026-12-01', originalName: `${b.invoiceNumber}.pdf`, ...b, vendorId: vendorFor(b.vendorName).id }),
  );
  const unattached: DocumentDto[] = (opts.receipts ?? []).map((r) =>
    doc({
      type: 'receipt',
      docDate: '2027-01-14',
      totalCents: 100,
      originalName: 'receipt.pdf',
      ...r,
      vendorId: vendorFor(r.vendorName).id,
      location: 'unattached',
    }),
  );

  const isClosed = (year: number) => opts.years.some((y) => y.year === year && y.status === 'closed');
  const requireYearOpen = (year: number) => {
    if (isClosed(year)) throw new Refusal('YEAR_CLOSED', `${year} is closed. An admin has to reopen it before it can be changed.`, 409);
  };
  const folderItemsDocs = () => opts.folders.flatMap((f) => (f.items ?? []).flatMap(docsOf));
  const everyDocument = () => [...openBills, ...unattached, ...folderItemsDocs()];

  /**
   * The server's vendor-folder rules (spec 5.7, 4.3): the vendor's own folder, else the questions. Nothing is made, linked
   * or brought back unless the matching answer was sent, and nothing changes when it asks.
   */
  function resolveFolder(vendor: { id: string; name: string }, year: number, choice: FolderChoice): FakeFolder {
    requireYearOpen(year);
    const asked = (folder: FakeFolder) =>
      new Refusal('FOLDER_ARCHIVED', FOLDER_ARCHIVED_MESSAGE, 409, { folderId: folder.id, title: folder.title, year });
    const useExisting = (folder: FakeFolder) => {
      if (folder.archived) {
        if (choice.confirmUnarchive !== true) throw asked(folder);
        folder.archived = false;
      }
      folder.vendorId ??= vendor.id;
      return folder;
    };
    const own = opts.folders.find((f) => f.year === year && f.vendorId === vendor.id);
    if (choice.useFolderId) {
      const chosen = opts.folders.find((f) => f.id === choice.useFolderId && f.year === year && (!f.vendorId || f.vendorId === vendor.id));
      if (!chosen) throw new Refusal('VALIDATION', 'That folder cannot be used for this vendor.', 400);
      if (own && own !== chosen)
        throw new Refusal('VALIDATION', `${vendor.name} already has a folder in ${year}. Use that folder instead.`, 400);
      return useExisting(chosen);
    }
    if (own) return useExisting(own);
    if (choice.confirmCreateFolder !== true) {
      const key = normalizeVendorName(vendor.name);
      const handMadeCandidates = opts.folders
        .filter((f) => f.year === year && !f.vendorId && normalizeVendorName(f.title) === key)
        .map((f) => ({ id: f.id, title: f.title, archived: f.archived ?? false }));
      throw new Refusal('FOLDER_NOT_FOUND', folderNotFoundMessage(vendor.name, year), 409, {
        vendorId: vendor.id,
        vendorName: vendor.name,
        year,
        handMadeCandidates,
      });
    }
    const folder: FakeFolder = { id: nextId(), year, title: vendor.name, vendorId: vendor.id, items: [] };
    opts.folders.push(folder);
    if (!opts.years.some((y) => y.year === year)) opts.years.unshift({ year, status: 'open', folderCount: 0 });
    return folder;
  }

  /** The earliest payment date among the receipts, which decides the year. */
  function earliestDate(receipts: DocumentDto[]): string {
    const dates = receipts.map((r) => r.docDate);
    if (dates.some((d) => d === null)) throw new Refusal('VALIDATION', 'A receipt needs its payment date before it can be bundled.', 400);
    return (dates as string[]).sort()[0]!;
  }

  /** The server's order: receipts by date, then credit memos, then invoices, each by date then number. */
  function bundleDto(id: string, vendorId: string, vendorName: string, folderId: string, year: number, m: Members): BundleDto {
    const sortedReceipts = [...m.receipts].sort((a, b) => (a.docDate ?? '').localeCompare(b.docDate ?? ''));
    return {
      id,
      vendorId,
      vendorName,
      folderId,
      year,
      receiptDate: earliestDate(m.receipts),
      totalCents: m.receipts.some((r) => r.totalCents === null) ? null : sumCents(m.receipts.map((r) => r.totalCents!)),
      receipts: sortedReceipts,
      creditMemos: [...m.credits].sort(compareOpenBills),
      invoices: [...m.invoices].sort(compareOpenBills),
    };
  }

  const findBundle = (id: string) => {
    for (const folder of opts.folders) {
      const item = (folder.items ?? []).find((i) => i.kind === 'bundle' && i.bundle.id === id);
      if (item && item.kind === 'bundle') return { folder, item };
    }
    throw new Refusal('NOT_FOUND', 'That bundle could not be found.', 404);
  };

  const lookup = (ids: string[]): DocumentDto[] => {
    const all = everyDocument();
    return ids.map((id) => {
      const found = all.find((d) => d.id === id);
      if (!found) throw new Refusal('NOT_FOUND', NOT_FOUND_DOC, 404);
      return found;
    });
  };

  function nameBundle(bundleId: string): string {
    try {
      const { item } = findBundle(bundleId);
      const bundle = (item as Extract<FolderItem, { kind: 'bundle' }>).bundle;
      return `the ${bundle.vendorName} bundle paid on ${bundle.receiptDate}`;
    } catch {
      return 'another bundle';
    }
  }

  function checkNewMembers({ invoices, credits, receipts }: Members): void {
    if (invoices.some((d) => d.type !== 'invoice'))
      throw new Refusal('VALIDATION', 'Only invoices can be chosen as the bills a receipt paid.', 400);
    if (credits.some((d) => d.type !== 'credit_memo')) {
      throw new Refusal('VALIDATION', 'Only credit memos can be chosen as the credits used against the bills.', 400);
    }
    if (receipts.some((d) => d.type !== 'receipt')) throw new Refusal('VALIDATION', 'Only a receipt can be attached as the receipt.', 400);
    const notOpen = [...invoices, ...credits].filter((d) => d.location !== 'open_bills');
    if (notOpen.length > 0) {
      throw new Refusal(
        'INVOICE_NOT_OPEN',
        'One of these bills is no longer in Open Bills. Someone may have just filed it. Refresh and try again.',
        409,
        { invoiceIds: notOpen.map((d) => d.id) },
      );
    }
    const held = [...invoices, ...credits].filter((d) => d.hold !== null);
    if (held.length > 0) {
      throw new Refusal('BILL_ON_HOLD', 'This bill is on hold (DO NOT PAY). Clear the hold first.', 409, {
        invoiceIds: held.map((d) => d.id),
      });
    }
    const used = receipts.find((d) => d.location !== 'unattached');
    if (used) {
      const message = used.bundleId
        ? `This receipt is already attached to ${nameBundle(used.bundleId)}. A receipt can belong to only one bundle.`
        : used.location === 'trash'
          ? 'This receipt is in the Trash. Restore it before attaching it to a bundle.'
          : 'This receipt cannot be attached to a bundle from where it is now.';
      throw new Refusal('RECEIPT_IN_USE', message, 409, { bundleId: used.bundleId });
    }
  }

  function oneVendor(docs: DocumentDto[], vendorId?: string): string {
    const ids = new Set(docs.map((d) => d.vendorId));
    if (vendorId) ids.add(vendorId);
    const [only] = ids;
    if (ids.size !== 1 || !only) {
      throw new Refusal('MIXED_VENDORS', 'All invoices, credit memos and receipts in a bundle must be from the same vendor.', 409);
    }
    return only;
  }

  /** A document without a total (made before totals were required) is refused, never counted as $0.00. */
  function requireTotals(vendorName: string, m: Members): void {
    const missing = [...m.receipts, ...m.credits, ...m.invoices].find((d) => d.totalCents === null);
    if (missing) throw new Refusal('VALIDATION', noTotalMessage({ ...missing, vendorName }), 400);
  }

  /** The amount check over the whole bundle as it would be: receipts against invoices minus the size of the credits. */
  function checkAmounts(m: Members, where: 'ticked' | 'bundle', confirmed: boolean | undefined): void {
    const cents = (docs: DocumentDto[]) => docs.map((d) => d.totalCents!);
    const { matches, ...details } = bundleAmounts(cents(m.receipts), cents(m.invoices), cents(m.credits));
    if (!matches && !confirmed) {
      throw new Refusal('AMOUNT_MISMATCH', amountMismatchMessage({ ...details, receiptCount: m.receipts.length }, where), 409, details);
    }
  }

  const unique = (ids: string[]) => [...new Set(ids)];
  const removeFrom = (list: DocumentDto[], docs: DocumentDto[]) => {
    for (const d of docs) {
      const i = list.indexOf(d);
      if (i >= 0) list.splice(i, 1);
    }
  };
  const attachTo = (bundleId: string, docs: DocumentDto[]) => {
    removeFrom(openBills, docs);
    removeFrom(unattached, docs);
    for (const d of docs) Object.assign(d, { location: 'bundle', bundleId, folderId: null });
  };

  /**
   * Filing away a dollar amount needs both answers together (spec 5.5). Returns the reason to store, or null for $0.00.
   * The reason is checked as the server's schema does: card refund, or other with 1 to 120 characters.
   */
  function askFileWithAmount(
    type: 'invoice' | 'credit_memo',
    totalCents: number,
    body: Record<string, unknown>,
  ): DocumentDto['noPaymentReason'] {
    if (totalCents === 0) return null;
    const r = body.noPaymentReason as { code?: unknown; text?: unknown } | undefined;
    const valid =
      r?.code === 'card_refund' ||
      (r?.code === 'other' && typeof r.text === 'string' && r.text.trim().length > 0 && r.text.trim().length <= 120);
    if (body.confirmFileWithAmount !== true || !valid) {
      throw new Refusal('FILE_WITH_AMOUNT', fileWithAmountMessage(type), 409, { type, totalCents });
    }
    return r!.code === 'card_refund' ? { code: 'card_refund' } : { code: 'other', text: String(r!.text).trim() };
  }

  /** Builds an uploaded invoice, credit memo or receipt. An other document is the folder fake's own business. */
  function createFromUpload(meta: Record<string, unknown>, name: string): DocumentDto {
    requireFiler();
    const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
    const bad = () => new Refusal('VALIDATION', 'Some of the information is missing or not valid.', 400);
    // The server's ranges: invoice and receipt amounts 0 to MAX_CENTS, a credit memo MIN_CENTS to -1.
    const isWhole = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
    const type = meta.kind === 'credit_memo' ? 'credit_memo' : meta.kind === 'receipt' ? 'receipt' : 'invoice';
    const inRange = (v: number) => v >= MIN_CENTS && v <= MAX_CENTS && totalSignAllowed(type, v);
    if (meta.totalCents !== undefined && !(isWhole(meta.totalCents) && inRange(meta.totalCents))) throw bad();
    const totalCents = typeof meta.totalCents === 'number' ? meta.totalCents : null;
    if (meta.kind === 'invoice' || meta.kind === 'credit_memo') {
      const credit = meta.kind === 'credit_memo';
      const date = text(credit ? meta.creditMemoDate : meta.invoiceDate);
      const number = text(credit ? meta.creditMemoNumber : meta.invoiceNumber);
      if (!text(meta.vendorName) || !number || !isCalendarDate(date)) throw bad();
      if (meta.destination !== 'open_bills' && meta.destination !== 'direct') throw bad();
      // The total is required; a credit memo's is below zero and an invoice's is not (the server's rule, in Zod, the service and the database).
      if (totalCents === null) throw bad();
      const vendor = resolveVendor(text(meta.vendorName), meta.confirmNewVendor);
      if (!meta.confirmDuplicate) {
        const key = normalizeInvoiceNumber(number);
        const dup = everyDocument().find(
          (d) =>
            d.type === meta.kind &&
            d.vendorId === vendor.id &&
            normalizeInvoiceNumber(d.invoiceNumber ?? '') === key &&
            d.location !== 'trash',
        );
        if (dup) {
          throw new Refusal('DUPLICATE_INVOICE', duplicateMessage(credit ? 'credit_memo' : 'invoice'), 409, { existingId: dup.id });
        }
      }
      const base = {
        type: credit ? ('credit_memo' as const) : ('invoice' as const),
        vendorId: vendor.id,
        vendorName: vendor.name,
        invoiceNumber: number,
        docDate: date,
        poNumber: text(meta.poNumber) || null,
        totalCents,
        originalName: name,
      };
      if (meta.destination === 'open_bills') {
        const created = doc({ ...base, location: 'open_bills' });
        openBills.push(created);
        return created;
      }
      const reason = askFileWithAmount(base.type, totalCents, meta);
      const year = Number(date.slice(0, 4));
      const folder = resolveFolder(vendor, year, meta as FolderChoice);
      const created = doc({ ...base, location: 'folder', folderId: folder.id, noPayment: true, noPaymentReason: reason });
      folder.items!.unshift({ kind: 'document', sortDate: date, document: created });
      return created;
    }
    const paymentDate = text(meta.paymentDate);
    // A receipt's amount is required, as on the server.
    if (meta.kind !== 'receipt' || !text(meta.vendorName) || !isCalendarDate(paymentDate) || totalCents === null) throw bad();
    const vendor = resolveVendor(text(meta.vendorName), meta.confirmNewVendor);
    const created = doc({
      type: 'receipt',
      vendorId: vendor.id,
      vendorName: vendor.name,
      docDate: paymentDate,
      totalCents,
      location: 'unattached',
      originalName: name,
    });
    unattached.push(created);
    return created;
  }

  type Flags = FolderChoice & { confirmMultipleReceipts?: boolean; confirmAmountMismatch?: boolean };
  const vendorById = (id: string) => [...vendors.values()].find((v) => v.id === id)!;

  // The same order of checks as the server: members and vendor, totals, the year, then the questions, then the folder.
  function createBundle(body: { invoiceIds: string[]; creditMemoIds?: string[]; receiptIds: string[] } & Flags): BundleDto {
    requireFiler();
    const invoiceIds = unique(body.invoiceIds);
    const creditMemoIds = unique(body.creditMemoIds ?? []);
    const receiptIds = unique(body.receiptIds);
    if (invoiceIds.length === 0 || receiptIds.length === 0)
      throw new Refusal('VALIDATION', 'A bundle needs at least one invoice and one receipt.', 400);
    const m: Members = { invoices: lookup(invoiceIds), credits: lookup(creditMemoIds), receipts: lookup(receiptIds) };
    checkNewMembers(m);
    const vendorId = oneVendor([...m.invoices, ...m.credits, ...m.receipts]);
    const vendor = vendorById(vendorId);
    requireTotals(vendor.name, m);
    const year = Number(earliestDate(m.receipts).slice(0, 4));
    requireYearOpen(year);
    if (m.receipts.length > 1 && !body.confirmMultipleReceipts) {
      throw new Refusal('MULTIPLE_RECEIPTS', multipleReceiptsMessage(m.receipts.length, 'bundling'), 409);
    }
    checkAmounts(m, 'ticked', body.confirmAmountMismatch);
    const folder = resolveFolder(vendor, year, body);
    const id = nextId();
    attachTo(id, [...m.invoices, ...m.credits, ...m.receipts]);
    const bundle = bundleDto(id, vendorId, vendor.name, folder.id, year, m);
    folder.items!.unshift({ kind: 'bundle', sortDate: bundle.receiptDate, bundle });
    return bundle;
  }

  /** The folder the bundle will be in once its receipts change: this one, or the vendor's folder for a new year. Asks before anything changes. */
  function targetFolder(folder: FakeFolder, old: BundleDto, m: Members, choice: FolderChoice): FakeFolder {
    const year = Number(earliestDate(m.receipts).slice(0, 4));
    requireYearOpen(year);
    return year === old.year ? folder : resolveFolder(vendorById(old.vendorId), year, choice);
  }

  /** Puts the bundle in the target folder and refreshes its figures. */
  function rebuild(folder: FakeFolder, target: FakeFolder, item: Extract<FolderItem, { kind: 'bundle' }>, m: Members): BundleDto {
    const old = item.bundle;
    const year = Number(earliestDate(m.receipts).slice(0, 4));
    const bundle = bundleDto(old.id, old.vendorId, old.vendorName, target.id, year, m);
    folder.items = folder.items!.filter((i) => i !== item);
    target.items!.unshift({ kind: 'bundle', sortDate: bundle.receiptDate, bundle });
    return bundle;
  }

  function addReceipt(bundleId: string, body: { receiptId: string; invoiceIds: string[]; creditMemoIds?: string[] } & Flags): BundleDto {
    requireFiler();
    const { folder, item } = findBundle(bundleId);
    const bundle = (item as Extract<FolderItem, { kind: 'bundle' }>).bundle;
    requireYearOpen(bundle.year);
    const [receipt] = lookup([body.receiptId]);
    const fresh: Members = {
      receipts: [receipt!],
      credits: lookup(unique(body.creditMemoIds ?? [])),
      invoices: lookup(unique(body.invoiceIds)),
    };
    checkNewMembers(fresh);
    oneVendor([...fresh.invoices, ...fresh.credits, receipt!], bundle.vendorId);
    const whole: Members = {
      receipts: [...bundle.receipts, receipt!],
      credits: [...bundle.creditMemos, ...fresh.credits],
      invoices: [...bundle.invoices, ...fresh.invoices],
    };
    requireTotals(bundle.vendorName, whole);
    requireYearOpen(Number(earliestDate(whole.receipts).slice(0, 4)));
    if (!body.confirmMultipleReceipts)
      throw new Refusal('MULTIPLE_RECEIPTS', multipleReceiptsMessage(bundle.receipts.length, 'adding'), 409);
    checkAmounts(whole, 'bundle', body.confirmAmountMismatch);
    const target = targetFolder(folder, bundle, whole, body);
    attachTo(bundleId, [receipt!, ...fresh.invoices, ...fresh.credits]);
    return rebuild(folder, target, item as Extract<FolderItem, { kind: 'bundle' }>, whole);
  }

  function replaceReceipt(bundleId: string, receiptId: string, body: { newReceiptId: string } & Flags): BundleDto {
    requireFiler();
    const { folder, item } = findBundle(bundleId);
    const bundle = (item as Extract<FolderItem, { kind: 'bundle' }>).bundle;
    requireYearOpen(bundle.year);
    const [fresh] = lookup([body.newReceiptId]);
    const old = bundle.receipts.find((r) => r.id === receiptId);
    if (!old) throw new Refusal('NOT_FOUND', 'That receipt is not on this bundle.', 404);
    checkNewMembers({ receipts: [fresh!], credits: [], invoices: [] });
    oneVendor([fresh!], bundle.vendorId);
    const whole: Members = {
      receipts: [...bundle.receipts.filter((r) => r.id !== receiptId), fresh!],
      credits: bundle.creditMemos,
      invoices: bundle.invoices,
    };
    requireTotals(bundle.vendorName, whole);
    requireYearOpen(Number(earliestDate(whole.receipts).slice(0, 4)));
    checkAmounts(whole, 'bundle', body.confirmAmountMismatch);
    const target = targetFolder(folder, bundle, whole, body);
    Object.assign(old, { location: 'unattached', bundleId: null, folderId: null });
    unattached.push(old);
    attachTo(bundleId, [fresh!]);
    return rebuild(folder, target, item as Extract<FolderItem, { kind: 'bundle' }>, whole);
  }

  const guard = (run: () => object) => {
    try {
      return HttpResponse.json(run() as JsonBodyType);
    } catch (e) {
      return refuse(e);
    }
  };
  const recordBundle = (method: string, path: string, body: unknown) =>
    sent.bundleRequests.push({ method, path, body: body as Record<string, unknown> });

  /** One-click File directly: the same questions as an upload that files directly, in the same order. */
  function fileDirectly(
    id: string,
    body: Record<string, unknown>,
  ): { document: DocumentDto; folder: { id: string; title: string; year: number } } {
    requireFiler();
    const [bill] = lookup([id]);
    if (!bill || (bill.type !== 'invoice' && bill.type !== 'credit_memo') || bill.location !== 'open_bills') {
      throw new Refusal(
        'INVOICE_NOT_OPEN',
        'This bill is no longer in Open Bills. Someone may have just filed it. Refresh and try again.',
        409,
      );
    }
    // A held bill needs how the hold was settled first; the hold ends when it is filed. Ignored for a bill that is not held.
    const settled = typeof body.howSettled === 'string' ? body.howSettled.trim() : '';
    if (bill.hold && (settled === '' || settled.length > 500)) {
      throw new Refusal('VALIDATION', 'This bill is on hold (DO NOT PAY). Say how the hold was settled before filing it.', 400);
    }
    const reason = askFileWithAmount(bill.type, bill.totalCents ?? 0, body);
    const vendor = vendorById(bill.vendorId!);
    const folder = resolveFolder(vendor, Number(bill.docDate!.slice(0, 4)), body as FolderChoice);
    removeFrom(openBills, [bill]);
    Object.assign(bill, { location: 'folder', folderId: folder.id, noPayment: true, noPaymentReason: reason, hold: null });
    folder.items!.unshift({ kind: 'document', sortDate: bill.docDate!, document: bill });
    return { document: bill, folder: { id: folder.id, title: folder.title, year: folder.year } };
  }

  /** The DO NOT PAY hold: set on, or cleared from, a bill waiting in Open Bills (apps/server/src/modules/documents/hold.ts). */
  function holdBill(id: string, body: Record<string, unknown>, on: boolean): { document: DocumentDto } {
    requireFiler();
    const bill = openBills.find((d) => d.id === id);
    if (!bill) throw new Refusal('NOT_FOUND', 'That document could not be found.', 404);
    if (on) {
      const who = typeof body.askedBy === 'string' ? body.askedBy.trim() : '';
      const notes = typeof body.notes === 'string' ? body.notes.trim() : '';
      if (who === '') throw new Refusal('VALIDATION', 'Say who asked for the hold.', 400);
      if (who.length > 80) throw new Refusal('VALIDATION', 'Keep it to 80 characters or fewer.', 400);
      if (notes.length > 500) throw new Refusal('VALIDATION', 'Keep the notes to 500 characters or fewer.', 400);
      if (bill.hold) throw new Refusal('BILL_ON_HOLD', 'This bill is already on hold (DO NOT PAY).', 409);
      const user = opts.getUser()!;
      bill.hold = {
        askedBy: who,
        notes: notes === '' ? null : notes,
        byUserId: user.id,
        byName: user.displayName,
        at: new Date().toISOString(),
      };
    } else {
      const how = typeof body.howSettled === 'string' ? body.howSettled.trim() : '';
      if (how === '') throw new Refusal('VALIDATION', 'Say how it was settled.', 400);
      if (!bill.hold) throw new Refusal('VALIDATION', 'This bill is not on hold.', 400);
      bill.hold = null;
    }
    return { document: bill };
  }

  /** Each type has its own fields (spec 5.6); a field the type does not have is refused in plain words, as edit.ts does. */
  function checkEditFields(d: DocumentDto, body: Record<string, unknown>): void {
    const given = (...keys: string[]) => keys.some((k) => body[k] !== undefined);
    if (d.type === 'misc') {
      if (given('vendorName', 'invoiceNumber', 'docDate', 'poNumber', 'totalCents', 'noPaymentReason')) {
        throw new Refusal('VALIDATION', 'An other document has only its "What is it?" label to change.', 400);
      }
    } else {
      if (given('label')) throw new Refusal('VALIDATION', 'Only an other document has a "What is it?" label.', 400);
      if (d.type === 'receipt' && given('invoiceNumber', 'poNumber')) {
        throw new Refusal('VALIDATION', 'Only an invoice or a credit memo has a number or a PO number.', 400);
      }
    }
    if (body.totalCents === null) throw new Refusal('VALIDATION', 'A total cannot be removed. Enter the right amount instead.', 400);
    const total = typeof body.totalCents === 'number' ? body.totalCents : undefined;
    if (total !== undefined && !totalSignAllowed(d.type, total)) {
      throw new Refusal(
        'VALIDATION',
        d.type === 'credit_memo' ? 'A credit memo is an amount below zero.' : 'Only a credit memo can be below zero.',
        400,
      );
    }
    if (typeof body.label === 'string') {
      const label = body.label.trim();
      if (label.length < 1) throw new Refusal('VALIDATION', 'Say what the document is, for example W-9.', 400);
      if (label.length > 80) throw new Refusal('VALIDATION', 'Keep it to 80 characters or fewer.', 400);
    }
    if (body.noPaymentReason !== undefined && !(d.location === 'folder' && d.type !== 'misc' && d.noPayment)) {
      throw new Refusal('VALIDATION', 'Only a document filed directly, with no payment, has a reason to change.', 400);
    }
  }

  /**
   * Edit details (spec 5.6), in the order of apps/server/src/modules/documents/edit.ts. First what no answer lifts: the
   * fields, the year the document is filed in, a bundle's one vendor, and the year a directly filed document would move
   * to (all must be open). Then the questions: vendor, duplicate number, filing away a dollar amount, folder. A receipt
   * date moves its whole bundle to the year of its earliest receipt; an invoice or credit memo date never does.
   * Nothing changes until every question is answered.
   */
  function edit(
    id: string,
    body: Record<string, unknown>,
  ): { document: DocumentDto; moved: { folderId: string; title: string; year: number } | null; bundleAmountsChanged: boolean } {
    requireFiler();
    const d = everyDocument().find((o) => o.id === id);
    if (!d) throw new Refusal('NOT_FOUND', 'That document could not be found.', 404);
    checkEditFields(d, body);
    const home = opts.folders.find((f) => (f.items ?? []).some((i) => docsOf(i).includes(d)));
    if (home) requireYearOpen(home.year);
    const newVendorName = typeof body.vendorName === 'string' ? body.vendorName : undefined;
    if (
      d.bundleId !== null &&
      newVendorName !== undefined &&
      normalizeVendorName(newVendorName) !== normalizeVendorName(d.vendorName ?? '')
    ) {
      throw new Refusal(
        'VALIDATION',
        'This document is part of a bundle, and a bundle has one vendor. Unfile the bundle first, then change the vendor.',
        400,
      );
    }
    const total = typeof body.totalCents === 'number' ? body.totalCents : undefined;
    const date = typeof body.docDate === 'string' ? body.docDate : undefined;
    const filedDirectly = d.location === 'folder' && d.type !== 'misc';
    if (filedDirectly && date !== undefined && home && Number(date.slice(0, 4)) !== home.year) requireYearOpen(Number(date.slice(0, 4)));

    // The questions, in the server's order: vendor, duplicate, filing away a dollar amount, folder.
    const vendor = newVendorName !== undefined && d.bundleId === null ? resolveVendor(newVendorName, body.confirmNewVendor) : undefined;
    const vendorChanged = vendor !== undefined && vendor.id !== d.vendorId;
    const keyOf = (n: string | null) => normalizeInvoiceNumber(n ?? '');
    const keyChanged = typeof body.invoiceNumber === 'string' && keyOf(body.invoiceNumber) !== keyOf(d.invoiceNumber);
    const ownerId = vendor?.id ?? d.vendorId;
    if ((d.type === 'invoice' || d.type === 'credit_memo') && ownerId && (vendorChanged || keyChanged) && !body.confirmDuplicate) {
      const key = typeof body.invoiceNumber === 'string' ? keyOf(body.invoiceNumber) : keyOf(d.invoiceNumber);
      const dup = everyDocument().find((o) => o !== d && o.type === d.type && o.vendorId === ownerId && keyOf(o.invoiceNumber) === key);
      if (dup) throw new Refusal('DUPLICATE_INVOICE', duplicateMessage(d.type), 409, { existingId: dup.id });
    }
    let reason = typeof body.noPaymentReason === 'object' ? (body.noPaymentReason as DocumentDto['noPaymentReason']) : undefined;
    if (
      filedDirectly &&
      d.noPayment &&
      (d.type === 'invoice' || d.type === 'credit_memo') &&
      (d.totalCents ?? 0) === 0 &&
      total !== undefined &&
      total !== 0
    ) {
      reason = askFileWithAmount(d.type, total, body);
    }

    let target: FakeFolder | undefined;
    if (filedDirectly && home) {
      const year = date !== undefined ? Number(date.slice(0, 4)) : home.year;
      const owner = vendor ?? vendorById(d.vendorId!);
      if (vendorChanged || year !== home.year) {
        target = resolveFolder(owner, year, body as FolderChoice);
        if (target === home) target = undefined;
      }
    }
    // A receipt in a bundle: the bundle follows its earliest receipt date.
    const bundleItem =
      home && d.bundleId !== null && d.type === 'receipt' && date !== undefined && date !== d.docDate
        ? (home.items ?? []).find((i): i is Extract<FolderItem, { kind: 'bundle' }> => i.kind === 'bundle' && i.bundle.id === d.bundleId)
        : undefined;
    let bundleTarget: FakeFolder | undefined;
    if (home && bundleItem && date !== undefined) {
      const old = bundleItem.bundle;
      const toYear = Number(earliestDate(old.receipts.map((r) => (r === d ? { ...r, docDate: date } : r))).slice(0, 4));
      if (toYear !== old.year) bundleTarget = resolveFolder(vendorById(old.vendorId), toYear, body as FolderChoice);
    }

    if (vendor) Object.assign(d, { vendorId: vendor.id, vendorName: vendor.name });
    if (typeof body.invoiceNumber === 'string') d.invoiceNumber = body.invoiceNumber;
    if (date !== undefined) d.docDate = date;
    if ('poNumber' in body) d.poNumber = (body.poNumber as string | null) ?? null;
    if (total !== undefined) d.totalCents = total;
    if (typeof body.label === 'string') d.label = body.label.trim();
    if (reason !== undefined) d.noPaymentReason = reason;
    let moved: { folderId: string; title: string; year: number } | null = null;
    if (target && home) {
      for (const f of opts.folders) f.items = (f.items ?? []).filter((i) => !(i.kind === 'document' && i.document === d));
      d.folderId = target.id;
      target.items!.unshift({ kind: 'document', sortDate: d.docDate ?? '2026-01-01', document: d });
      moved = { folderId: target.id, title: target.title, year: target.year };
    }
    if (home && bundleItem) {
      const old = bundleItem.bundle;
      rebuild(home, bundleTarget ?? home, bundleItem, { receipts: old.receipts, credits: old.creditMemos, invoices: old.invoices });
      if (bundleTarget) moved = { folderId: bundleTarget.id, title: bundleTarget.title, year: bundleTarget.year };
    }
    return { document: d, moved, bundleAmountsChanged: d.bundleId !== null && total !== undefined };
  }

  const handlers = [
    // The vendors Manila knows, for the suggestions in Add document. Like the server: admins and filers only.
    http.get('/api/vendors', () =>
      guard(() => {
        requireFiler();
        return { vendors: [...vendors.values()].sort((a, b) => compareVendorNames(a.name, b.name)).map(({ id, name }) => ({ id, name })) };
      }),
    ),
    http.post('/api/documents/:id/hold', async ({ request, params }) => {
      const body = await request.json().catch(() => ({}));
      recordBundle('POST', `/api/documents/${String(params.id)}/hold`, body);
      return guard(() => holdBill(String(params.id), body as Record<string, unknown>, true));
    }),
    http.post('/api/documents/:id/clear-hold', async ({ request, params }) => {
      const body = await request.json().catch(() => ({}));
      recordBundle('POST', `/api/documents/${String(params.id)}/clear-hold`, body);
      return guard(() => holdBill(String(params.id), body as Record<string, unknown>, false));
    }),
    http.post('/api/documents/:id/file-directly', async ({ request, params }) => {
      const body = await request.json().catch(() => ({}));
      recordBundle('POST', `/api/documents/${String(params.id)}/file-directly`, body);
      return guard(() => fileDirectly(String(params.id), body as Record<string, unknown>));
    }),
    // The light count Home uses, and Receipts waiting: the same permissions as the server (a viewer never sees receipts).
    http.get('/api/open-bills/count', () =>
      guard(() => {
        if (role() === 'viewer' && !opts.viewersSee) throw forbidden();
        return { openBills: openBills.length, receiptsWaiting: role() === 'viewer' ? null : unattached.length };
      }),
    ),
    http.get('/api/receipts-waiting', () => {
      sent.waitingRequests += 1;
      return guard(() => {
        requireFiler();
        const receipts = [...unattached].sort(
          (a, b) => compareVendorNames(a.vendorName!, b.vendorName!) || (a.docDate ?? '').localeCompare(b.docDate ?? ''),
        );
        return { receipts };
      });
    }),
    http.get('/api/open-bills', ({ request }) => {
      const url = new URL(request.url);
      sent.listRequests.push(url.search);
      return guard(() => {
        if (role() === 'viewer' && !opts.viewersSee) throw forbidden();
        const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
        const vendorId = url.searchParams.get('vendorId');
        const cents = parseAmountCents(q);
        const counts = new Map<string, { vendorId: string; vendorName: string; count: number }>();
        for (const b of openBills) {
          const v = counts.get(b.vendorId!) ?? { vendorId: b.vendorId!, vendorName: b.vendorName!, count: 0 };
          v.count++;
          counts.set(b.vendorId!, v);
        }
        const byVendor = (a: { vendorName: string; vendorId: string }, b: { vendorName: string; vendorId: string }) =>
          compareVendorNames(a.vendorName, b.vendorName) || (a.vendorId < b.vendorId ? -1 : 1);
        const shown = openBills
          .filter(
            (b) =>
              (!vendorId || b.vendorId === vendorId) &&
              (q === '' ||
                (b.vendorName ?? '').toLowerCase().includes(q) ||
                (b.invoiceNumber ?? '').toLowerCase().includes(q) ||
                (b.poNumber ?? '').toLowerCase().includes(q) ||
                (cents !== null && b.totalCents !== null && Math.abs(b.totalCents) === cents)),
          )
          .sort((a, b) => compareOpenBillRows(a as BillKey, b as BillKey) || a.id.localeCompare(b.id));
        const groups = new Map<string, { vendorId: string; vendorName: string; bills: DocumentDto[] }>();
        for (const b of shown) {
          const g = groups.get(b.vendorId!) ?? { vendorId: b.vendorId!, vendorName: b.vendorName!, bills: [] };
          g.bills.push(plainDoc(b));
          groups.set(b.vendorId!, g);
        }
        return {
          total: openBills.length,
          shown: shown.length,
          vendors: [...counts.values()].sort(byVendor),
          groups: [...groups.values()].sort(byVendor),
        };
      });
    }),

    http.post('/api/bundles', async ({ request }) => {
      const body = await request.json();
      recordBundle('POST', '/api/bundles', body);
      return guard(() => ({ bundle: createBundle(body as Parameters<typeof createBundle>[0]) }));
    }),
    http.post('/api/bundles/:id/receipts', async ({ request, params }) => {
      const body = await request.json();
      recordBundle('POST', `/api/bundles/${String(params.id)}/receipts`, body);
      return guard(() => ({ bundle: addReceipt(String(params.id), body as Parameters<typeof addReceipt>[1]) }));
    }),
    http.put('/api/bundles/:id/receipts/:receiptId', async ({ request, params }) => {
      const body = await request.json();
      recordBundle('PUT', `/api/bundles/${String(params.id)}/receipts/${String(params.receiptId)}`, body);
      return guard(() => ({
        bundle: replaceReceipt(String(params.id), String(params.receiptId), body as Parameters<typeof replaceReceipt>[2]),
      }));
    }),
  ];

  return {
    handlers,
    sent,
    /** Used by the upload route of the folder fake for invoices and receipts. */
    upload: (meta: Record<string, unknown>, name: string): Response => guard(() => ({ document: createFromUpload(meta, name) })),
    /** The cabinet fake calls this when a bundle is unfiled: its invoices and credit memos go back to Open Bills, its receipts wait. */
    unfiled: (bundle: BundleDto) => {
      for (const d of [...bundle.creditMemos, ...bundle.invoices])
        openBills.push(Object.assign(d, { location: 'open_bills', bundleId: null }));
      for (const d of bundle.receipts) unattached.push(Object.assign(d, { location: 'unattached', bundleId: null }));
    },
    /** The cabinet fake calls this for "Move to Trash" on an open bill. Returns false when it is not one. */
    trash: (id: string): boolean => {
      const found = openBills.find((d) => d.id === id) ?? unattached.find((d) => d.id === id);
      if (found) {
        removeFrom(openBills, [found]);
        removeFrom(unattached, [found]);
      }
      return found !== undefined;
    },
    openBills,
    unattached,
    /** Edit details (PATCH a document). The cabinet fake sends every document patch here. */
    edit: (id: string, body: Record<string, unknown>): Response => guard(() => edit(id, body)),
    /** Every document the fake knows, wherever it is, for tests that need an id. */
    everyDocument,
  };
}
