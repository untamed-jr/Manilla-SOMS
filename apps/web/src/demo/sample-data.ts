import type { Role } from '@manila/shared';
import { trashItem, type FakeAuditEntry, type FakeUser } from '../test/admin.ts';
import { bundleItem, documentItem, type FakeFolder } from '../test/cabinet.ts';
import type { Reading, ReadFields } from '@manila/shared';
import type { FakeOptions, TestUser } from '../test/fakeApi.ts';

/**
 * Everything the clickable demo shows. All of it is invented: no real company, person, invoice or amount.
 * Plain letters only (no accents). Each call builds fresh data, because the screens change what they are given.
 */
export const DEMO_PASSWORD = 'demo-password';

const person = (role: Role, displayName: string): TestUser => ({ id: `demo-${role}`, displayName, role });
const admin = person('admin', 'Demo Admin');
const filer = person('filer', 'Demo Filer');
const viewer = person('viewer', 'Demo Viewer');

/** The three people to try, by username. */
export const DEMO_ACCOUNTS: Record<string, TestUser> = { admin, filer, viewer };

const BRIGHT = { vendorId: 'v-brightwater', vendorName: 'Brightwater Mobility Parts' };
const CEDAR = { vendorId: 'v-cedar', vendorName: 'Cedar Ridge Supply' };
const HARBOR = { vendorId: 'v-harbor', vendorName: 'Harbor Lane Linens' };
const OAK = { vendorId: 'v-oak', vendorName: 'Old Oak Tools' };

function folders(): FakeFolder[] {
  // The Permanent W-9 is one document, shown in its own year and carried into the later folder.
  const w9 = documentItem(
    { ...CEDAR, folderId: 'f-cedar-2026', label: 'W-9 form', permanent: true, originalName: 'w9.pdf', docDate: '2026-02-03' },
    '2026-02-03',
  );
  return [
    {
      id: 'f-bright-2027',
      year: 2027,
      title: BRIGHT.vendorName,
      vendorId: BRIGHT.vendorId,
      items: [
        bundleItem({
          ...BRIGHT,
          folderId: 'f-bright-2027',
          year: 2027,
          receiptDate: '2027-01-12',
          totalCents: 18000,
          receipts: [{ docDate: '2027-01-12', totalCents: 18000, originalName: 'receipt-0112.pdf' }],
          creditMemos: [{ docDate: '2027-01-05', totalCents: -1500, invoiceNumber: 'CM-1900', originalName: 'CM-1900.pdf' }],
          invoices: [{ docDate: '2027-01-03', totalCents: 19500, invoiceNumber: 'BW-0990', originalName: 'BW-0990.pdf' }],
        }),
        documentItem(
          { ...BRIGHT, folderId: 'f-bright-2027', label: 'Price list', originalName: 'price-list.pdf', docDate: '2027-01-02' },
          '2027-01-02',
        ),
      ],
    },
    {
      id: 'f-cedar-2027',
      year: 2027,
      title: CEDAR.vendorName,
      vendorId: CEDAR.vendorId,
      items: [
        documentItem(
          {
            ...CEDAR,
            type: 'invoice',
            invoiceNumber: 'CR-6900',
            docDate: '2027-01-08',
            totalCents: 7250,
            noPayment: true,
            noPaymentReason: { code: 'other', text: 'Billed in error, vendor confirmed' },
            folderId: 'f-cedar-2027',
            originalName: 'CR-6900.pdf',
          },
          '2027-01-08',
        ),
        w9,
      ],
    },
    {
      id: 'f-harbor-2027',
      year: 2027,
      title: HARBOR.vendorName,
      vendorId: HARBOR.vendorId,
      items: [
        documentItem(
          {
            ...HARBOR,
            type: 'credit_memo',
            invoiceNumber: 'HL-CM-12',
            docDate: '2027-01-10',
            totalCents: -2400,
            noPayment: true,
            noPaymentReason: { code: 'card_refund' },
            folderId: 'f-harbor-2027',
            originalName: 'HL-CM-12.pdf',
          },
          '2027-01-10',
        ),
      ],
    },
    { id: 'f-oak-2027', year: 2027, title: OAK.vendorName, vendorId: OAK.vendorId, archived: true, items: [] },
    {
      id: 'f-contracts-2027',
      year: 2027,
      title: 'Contracts',
      items: [
        documentItem(
          { folderId: 'f-contracts-2027', label: 'Office lease', originalName: 'lease.pdf', docDate: '2027-01-04' },
          '2027-01-04',
        ),
      ],
    },
    {
      id: 'f-bright-2026',
      year: 2026,
      title: BRIGHT.vendorName,
      vendorId: BRIGHT.vendorId,
      items: [
        bundleItem({
          ...BRIGHT,
          folderId: 'f-bright-2026',
          year: 2026,
          receiptDate: '2026-11-20',
          totalCents: 33000,
          receipts: [{ docDate: '2026-11-20', totalCents: 33000, originalName: 'receipt-1120.pdf' }],
          invoices: [{ docDate: '2026-11-02', totalCents: 33000, invoiceNumber: 'BW-0870', originalName: 'BW-0870.pdf' }],
        }),
      ],
    },
    { id: 'f-cedar-2026', year: 2026, title: CEDAR.vendorName, vendorId: CEDAR.vendorId, items: [w9] },
    {
      id: 'f-harbor-2026',
      year: 2026,
      title: HARBOR.vendorName,
      vendorId: HARBOR.vendorId,
      items: [
        documentItem(
          {
            ...HARBOR,
            type: 'invoice',
            invoiceNumber: 'HL-290',
            docDate: '2026-12-14',
            totalCents: 0,
            folderId: 'f-harbor-2026',
            originalName: 'HL-290.pdf',
          },
          '2026-12-14',
        ),
      ],
    },
  ];
}

const users = (): FakeUser[] =>
  Object.entries(DEMO_ACCOUNTS).map(([username, u]) => ({
    id: u.id,
    username,
    displayName: u.displayName,
    role: u.role,
    active: true,
    createdAt: '2026-12-01T09:00:00.000Z',
  }));

const entry = (
  n: number,
  at: string,
  who: TestUser,
  action: string,
  summary: string,
  vendor: { vendorId: string; vendorName: string } | null,
): FakeAuditEntry => ({
  id: `a-${n}`,
  at,
  userId: who.id,
  userName: who.displayName,
  action,
  entityType: action.split('.')[0]!,
  entityId: `e-${n}`,
  summary,
  before: null,
  after: null,
  vendorId: vendor?.vendorId ?? null,
  vendorName: vendor?.vendorName ?? null,
});

const auditEntries = (): FakeAuditEntry[] => [
  entry(5, '2027-01-12T15:30:00.000Z', filer, 'bundle.create', 'Bundled invoice BW-0990 with a receipt and credit memo CM-1900', BRIGHT),
  entry(4, '2027-01-10T11:05:00.000Z', filer, 'document.file_directly', 'Filed credit memo HL-CM-12 directly: card refund', HARBOR),
  entry(3, '2027-01-08T10:20:00.000Z', filer, 'document.file_directly', 'Filed invoice CR-6900 directly: billed in error', CEDAR),
  entry(2, '2027-01-04T09:45:00.000Z', admin, 'folder.archive', 'Archived the folder Old Oak Tools (2027)', OAK),
  entry(1, '2026-12-01T09:00:00.000Z', admin, 'user.create', 'Added the users Demo Filer and Demo Viewer', null),
];

const noFields: ReadFields = { vendorName: null, number: null, date: null, poNumber: null, totalCents: null, paidInvoiceNumbers: [] };

/**
 * The demo's stand-in reader: an invented reading, so the confirm screen and the split offer can be shown with no server.
 * A scan (the sample page) reads as the words on the sample page, from a picture; a file with "two" in its name holds
 * two invoices; any other file reads as one invoice.
 */
export function demoReading(fileName: string, source: string | undefined): Reading {
  const invoice = (number: string, totalCents: number): ReadFields => ({
    ...noFields,
    vendorName: CEDAR.vendorName,
    number,
    date: '2027-01-11',
    poNumber: '30215-PM',
    totalCents,
  });
  if (source === 'scan') return { status: 'read', type: 'invoice', fields: invoice('CR-2044', 31840), fromPicture: true, parts: null };
  const parts = /two/i.test(fileName)
    ? [
        { first: 1, last: 1, type: 'invoice' as const, fields: invoice('CR-7101', 21000) },
        { first: 2, last: 2, type: 'invoice' as const, fields: invoice('CR-7102', 9500) },
      ]
    : null;
  return { status: 'read', type: 'invoice', fields: invoice('CR-7101', 21000), fromPicture: false, parts };
}

/** The settings the clickable demo gives the stand-in server. */
export function demoOptions(): FakeOptions {
  const cabinet = folders();
  const open = (
    v: { vendorId: string; vendorName: string },
    invoiceNumber: string,
    totalCents: number,
    docDate: string,
    type: 'invoice' | 'credit_memo' = 'invoice',
  ) => ({ vendorName: v.vendorName, invoiceNumber, totalCents, docDate, type, originalName: `${invoiceNumber}.pdf` });
  return {
    user: null,
    accounts: DEMO_ACCOUNTS,
    password: DEMO_PASSWORD,
    version: 'Demo',
    folders: cabinet,
    years: [
      { year: 2027, status: 'open', folderCount: cabinet.filter((f) => f.year === 2027 && !f.archived).length },
      { year: 2026, status: 'closed', folderCount: cabinet.filter((f) => f.year === 2026 && !f.archived).length },
    ],
    viewersSeeOpenBills: false,
    openBills: [
      open(BRIGHT, 'BW-1001', 20000, '2027-01-14'),
      open(BRIGHT, 'BW-1002', 14000, '2027-01-15'),
      open(BRIGHT, 'BW-1003', 6400, '2027-01-18'),
      open(BRIGHT, 'CM-2001', -2750, '2027-01-16', 'credit_memo'),
      open(CEDAR, 'CR-7001', 48000, '2027-01-11'),
      open(CEDAR, 'CR-7002', 12900, '2027-01-19'),
      open(HARBOR, 'HL-310', 9500, '2027-01-20'),
      open(OAK, 'OT-55', 3500, '2027-01-09'),
    ],
    receiptsWaiting: [
      { ...BRIGHT, docDate: '2027-01-21', totalCents: 31250, originalName: 'receipt-0121.pdf' },
      { ...BRIGHT, docDate: '2027-01-22', totalCents: 5000, originalName: 'receipt-0122.pdf' },
      { ...OAK, docDate: '2027-01-23', totalCents: 3500, originalName: 'receipt-0123.pdf' },
    ],
    admin: {
      trash: {
        items: [
          trashItem({
            id: 't-1',
            ...CEDAR,
            invoiceNumber: 'CR-6800',
            docDate: '2027-01-02',
            totalCents: 15500,
            trashedBy: filer.id,
            trashedByName: filer.displayName,
            originalName: 'CR-6800.pdf',
          }),
          trashItem({
            id: 't-2',
            ...BRIGHT,
            type: 'misc',
            label: 'Old quote',
            invoiceNumber: null,
            docDate: '2026-12-20',
            totalCents: null,
            trashedBy: admin.id,
            trashedByName: admin.displayName,
            originalName: 'old-quote.pdf',
          }),
        ],
      },
      users: users(),
      audit: {
        entries: auditEntries(),
        users: [admin, filer, viewer].map((u) => ({ id: u.id, name: u.displayName })),
        vendors: [BRIGHT, CEDAR, HARBOR, OAK].map((v) => ({ id: v.vendorId, name: v.vendorName })),
      },
    },
  };
}
