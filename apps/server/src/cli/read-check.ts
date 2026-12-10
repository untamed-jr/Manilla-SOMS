import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { normalizeInvoiceNumber, normalizeVendorName, parseAmountCents } from '@manila/shared';
import { AppError } from '../lib/errors.ts';
import { PdfWorkerFailed } from '../modules/files/pdf-guard.ts';
import { sniffMime } from '../modules/files/sniff.ts';
import { findFields, type FindContext, type Found, type Hint } from '../modules/reader/fields.ts';
import { learnHints } from '../modules/reader/hints.ts';
import type { PageWords } from '../modules/reader/extract.ts';
import { take } from '../modules/reader/service.ts';
import { findParts } from '../modules/reader/split.ts';
import type { KnownVendor } from '../modules/reader/vendor.ts';
import { todayString } from '../modules/trash/service.ts';

// The accuracy check (plan 3, task 7): reads every document in a folder with the same reader code as the server, with no
// database, and prints ONLY counts. A document is named by its position in the sorted file list, never by its name; no
// word read, value or amount is ever printed. Safe to run on real invoices on the computer that holds them.

export const DETAILS = ['type', 'vendor', 'number', 'date', 'po', 'total'] as const;
export type Detail = (typeof DETAILS)[number];
type Verdict = 'right' | 'blank' | 'wrong';
export type Tally = { right: number; blank: number; wrong: number };
export type Pass = { details: Record<Detail, Tally>; misses: { position: string; details: Detail[] }[] };
export type Report = {
  files: number;
  documents: number;
  fromPicture: number;
  unreadable: number;
  missingFiles: number;
  split: { offered: number; expected: number; right: number; unexpected: number };
  medianMs: number;
  slowestMs: number;
  first: Pass | null;
  second: Pass | null;
};

export type Answer = {
  file: string;
  first: number | null;
  last: number | null;
  type: 'invoice' | 'credit_memo' | 'receipt' | 'other' | string;
  vendors: string[];
  number: string;
  /** What a receipt pays, one entry per invoice. */
  numbers: string[];
  date: string;
  po: string;
  totalCents: number | null;
};

const COLUMNS = ['file', 'pages', 'document_type', 'vendor', 'invoice_or_memo_number', 'date', 'po_number', 'total_dollars'];

/** The tab-separated answers (plan 3, task 7). Extra columns are ignored; a file holding two documents has a row each. */
export function parseAnswers(text: string): Answer[] {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((l) => l.trim() !== '');
  const head = (lines[0] ?? '').split('\t').map((h) => h.trim().toLowerCase());
  const at = COLUMNS.map((name) => head.indexOf(name));
  if (at.some((i) => i < 0))
    throw new Error(`The answers file must start with a header line holding these columns, separated by tabs: ${COLUMNS.join(', ')}.`);
  return lines.slice(1).map((line) => {
    const cells = line.split('\t');
    const [file, pages, type, vendor, number, date, po, total] = at.map((i) => (cells[i] ?? '').trim());
    const range = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(pages!);
    const kind = type!.toLowerCase().replace(/[\s-]+/g, '_');
    const named = /^(.*?)\s*\((.*)\)\s*$/.exec(vendor!);
    const cents = total === '' ? null : parseAmountCents(total!.replace(/^\((.*)\)$/, '$1'));
    return {
      file: file!,
      first: range ? Number(range[1]) : null,
      last: range ? Number(range[2] ?? range[1]) : null,
      type: kind.startsWith('other') ? 'other' : kind,
      vendors: vendor === '' ? [] : named ? [named[1]!, named[2]!] : [vendor!],
      number: number!,
      numbers: number!
        .split(',')
        .map((n) => n.trim())
        .filter(Boolean),
      date: date!,
      po: po!,
      totalCents: cents,
    };
  });
}

const squash = (s: string) => s.toLowerCase().replace(/\s+/g, '');
const same = (expected: string, got: string | null, norm: (s: string) => string): Verdict => {
  if (got === null || got === '') return expected === '' ? 'right' : 'blank';
  return expected !== '' && norm(expected) === norm(got) ? 'right' : 'wrong';
};

/**
 * Right, blank or wrong for each detail of one document (null: not measured, e.g. a receipt has no PO). An answer that
 * is blank where the reader found something counts as wrong: Manila would have put a value where a person says none belongs.
 */
export function judge(a: Answer, found: Found): Record<Detail, Verdict | null> {
  const f = found.fields;
  const receipt = a.type === 'receipt';
  let number: Verdict;
  if (receipt) {
    const want = new Set(a.numbers.map(normalizeInvoiceNumber));
    const got = new Set(f.paidInvoiceNumbers.map(normalizeInvoiceNumber));
    number = want.size === got.size && [...want].every((n) => got.has(n)) ? 'right' : got.size === 0 ? 'blank' : 'wrong';
  } else number = same(a.number, f.number, normalizeInvoiceNumber);
  const vendorKeys = a.vendors.map(normalizeVendorName);
  return {
    type:
      a.type === 'other'
        ? found.type === null
          ? 'right'
          : 'wrong'
        : found.type === a.type
          ? 'right'
          : found.type === null
            ? 'blank'
            : 'wrong',
    vendor:
      f.vendorName === null
        ? vendorKeys.length === 0
          ? 'right'
          : 'blank'
        : vendorKeys.includes(normalizeVendorName(f.vendorName))
          ? 'right'
          : 'wrong',
    number,
    date: same(a.date, f.date, (s) => s),
    po: receipt ? null : same(a.po, f.poNumber, squash),
    total:
      a.totalCents === null
        ? f.totalCents === null
          ? 'right'
          : 'wrong'
        : f.totalCents === null
          ? 'blank'
          : Math.abs(f.totalCents) === a.totalCents
            ? 'right'
            : 'wrong',
  };
}

const emptyPass = (): Pass => ({
  details: Object.fromEntries(DETAILS.map((d) => [d, { right: 0, blank: 0, wrong: 0 }])) as Record<Detail, Tally>,
  misses: [],
});
const NOTHING: Found = {
  type: null,
  vendorId: null,
  fields: { vendorName: null, number: null, date: null, poNumber: null, totalCents: null, paidInvoiceNumbers: [] },
};

/** One document to judge: its answer (if any), its words, and where it is in the sorted list. */
type Unit = { position: string; answer: Answer | null; pages: PageWords[] };

function tally(units: Unit[], context: FindContext, unreadable: Set<string>): { pass: Pass; founds: Found[] } {
  const pass = emptyPass();
  const founds = units.map((u) => (unreadable.has(u.position) ? NOTHING : findFields(u.pages, context)));
  units.forEach((u, i) => {
    if (!u.answer) return;
    const verdicts = judge(u.answer, founds[i]!);
    const missed: Detail[] = [];
    for (const d of DETAILS) {
      const v = verdicts[d];
      if (v === null) continue;
      pass.details[d][v] += 1;
      if (v !== 'right') missed.push(d);
    }
    if (missed.length > 0) pass.misses.push({ position: u.position, details: missed });
  });
  return { pass, founds };
}

const median = (xs: number[]) => (xs.length === 0 ? 0 : [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!);

/** Reads every PDF and picture in the folder (not its subfolders) and counts how well the details were found. */
export async function checkFolder(folder: string, answersFile: string | null, opts: { learn: boolean; orgName?: string }): Promise<Report> {
  const names = readdirSync(folder, { withFileTypes: true })
    .filter((e) => e.isFile() && /\.(pdf|jpe?g|png|heic)$/i.test(e.name))
    .map((e) => e.name)
    .sort();
  const key = answersFile === null ? null : parseAnswers(readFileSync(answersFile, 'utf8'));
  const byFile = new Map<string, Answer[]>();
  for (const a of key ?? []) byFile.set(a.file.toLowerCase(), [...(byFile.get(a.file.toLowerCase()) ?? []), a]);

  const vendors = new Map<string, KnownVendor>();
  for (const a of key ?? []) {
    if (a.vendors.length > 0)
      vendors.set(normalizeVendorName(a.vendors[0]!), {
        id: normalizeVendorName(a.vendors[0]!),
        name: a.vendors[0]!,
        spellings: a.vendors.slice(1),
      });
  }
  const context: FindContext = {
    vendors: [...vendors.values()],
    markers: new Map(),
    hints: [],
    orgName: opts.orgName ?? 'Example Company',
    today: todayString(),
  };

  const report: Report = {
    files: names.length,
    documents: 0,
    fromPicture: 0,
    unreadable: 0,
    missingFiles: 0,
    split: { offered: 0, expected: 0, right: 0, unexpected: 0 },
    medianMs: 0,
    slowestMs: 0,
    first: null,
    second: null,
  };
  const units: Unit[] = [];
  const unreadable = new Set<string>();
  const times: number[] = [];
  let seen = 0;
  for (const [index, name] of names.entries()) {
    const position = String(index + 1);
    const rows = byFile.get(name.toLowerCase()) ?? [];
    if (rows.length > 0) seen += 1;
    const started = Date.now();
    let pages: PageWords[] | null = null;
    let allowSplit = false;
    try {
      const buf = readFileSync(join(folder, name));
      const mime = sniffMime(buf);
      const taken = mime ? await take(buf, mime, 'upload') : null;
      if (taken) {
        pages = taken.pages;
        allowSplit = taken.splitAllowed;
        if (taken.fromPicture) report.fromPicture += 1;
      }
    } catch (error) {
      // Only the failures a hostile or damaged file is expected to cause count as "could not be read"; a bug must show.
      if (!(error instanceof PdfWorkerFailed) && !(error instanceof AppError)) throw error;
    }
    if (pages === null) {
      report.unreadable += 1;
      pages = [];
      unreadable.add(position);
    }
    const ranges = allowSplit ? findParts(pages) : [];
    times.push(Date.now() - started);
    if (ranges.length > 1) {
      report.split.offered += 1;
      if (key !== null && rows.length <= 1) report.split.unexpected += 1;
    }
    if (rows.length > 1) report.split.expected += 1;
    const offeredRight =
      ranges.length > 1 &&
      ranges.length === rows.length &&
      rows.every((r, i) => r.first === ranges[i]!.first && r.last === ranges[i]!.last);
    if (offeredRight) report.split.right += 1;
    if (offeredRight) {
      ranges.forEach((range, i) =>
        units.push({
          position: `${position}.${i + 1}`,
          answer: rows[i]!,
          pages: pages!.filter((p) => p.page >= range.first && p.page <= range.last),
        }),
      );
    } else if (rows.length > 1) {
      // The offer was missed or wrong, so each answer is judged against what a person would see: the whole file.
      rows.forEach((row, i) => units.push({ position: `${position}.${i + 1}`, answer: row, pages: pages! }));
    } else units.push({ position, answer: rows[0] ?? null, pages });
  }
  report.documents = units.length;
  report.missingFiles = (key ? new Set(key.map((a) => a.file.toLowerCase())).size : 0) - seen;
  report.medianMs = median(times);
  report.slowestMs = Math.max(0, ...times);
  if (key === null) return report;

  const firstRun = tally(units, context, unreadable);
  report.first = firstRun.pass;
  if (!opts.learn) return report;

  // One correction per vendor, detail and type: the first document of that vendor whose detail was missed teaches, as the
  // person's confirm would (hints.ts). An address seen for two vendors is unusable.
  const hints = new Map<string, Hint>();
  const markers = new Map<string, string | null>();
  units.forEach((u, i) => {
    const a = u.answer;
    const found = firstRun.founds[i]!;
    if (!a || a.vendors.length === 0 || (a.type !== 'invoice' && a.type !== 'credit_memo' && a.type !== 'receipt')) return;
    const vendorId = normalizeVendorName(a.vendors[0]!);
    const learning = learnHints(
      { pages: u.pages, type: a.type, vendorId, fields: found.fields },
      {
        type: a.type,
        vendorId,
        number: a.type === 'receipt' ? null : a.number || null,
        date: a.date || null,
        poNumber: a.po || null,
        totalCents: a.totalCents,
      },
    );
    for (const h of learning.hints) {
      const k = `${vendorId}|${h.docType}|${h.field}`;
      if (!hints.has(k)) hints.set(k, { vendorId, docType: h.docType, field: h.field, anchor: h.anchor, relation: h.relation });
    }
    for (const domain of learning.markers) markers.set(domain, markers.has(domain) && markers.get(domain) !== vendorId ? null : vendorId);
  });
  const learned: FindContext = {
    ...context,
    hints: [...hints.values()],
    markers: new Map([...markers].filter((e): e is [string, string] => e[1] !== null)),
  };
  report.second = tally(units, learned, unreadable).pass;
  return report;
}

const label: Record<Detail, string> = {
  type: 'Type',
  vendor: 'Vendor',
  number: 'Number (receipts: invoices paid)',
  date: 'Date',
  po: 'PO',
  total: 'Total or amount',
};
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

function passLines(title: string, pass: Pass): string[] {
  return [
    title,
    ...DETAILS.map((d) => `  ${label[d]}: right ${pass.details[d].right}, blank ${pass.details[d].blank}, wrong ${pass.details[d].wrong}`),
    ...(pass.misses.length === 0
      ? ['  No document missed a detail.']
      : pass.misses.map((m) => `  document ${m.position}: ${m.details.join(', ')}`)),
  ];
}

/** The report as plain lines. Counts, detail names and positions only. */
export function formatReport(r: Report): string {
  const lines = [
    'Reading check (counts only; no file name, word or amount is ever shown)',
    `Documents read: ${r.documents} (in ${r.files} files); read from pictures: ${r.fromPicture}; files that could not be read: ${r.unreadable}`,
    `Split offers: ${r.split.offered}; files holding more than one document: ${r.split.expected}, offered correctly: ${r.split.right}; offers that were not expected: ${r.split.unexpected}`,
    `Time per file: median ${seconds(r.medianMs)}, slowest ${seconds(r.slowestMs)}`,
  ];
  if (r.missingFiles > 0) lines.push(`Files named in the answers but not found in the folder: ${r.missingFiles}`);
  if (r.first) lines.push('', ...passLines('First reading:', r.first));
  if (r.second) lines.push('', ...passLines('After one correction per vendor:', r.second));
  return lines.join('\n');
}

const USAGE = 'Usage: pnpm read-check <folder> [--answers <file.tsv>] [--learn] [--org "<company name>"]';

export async function main(argv: string[]): Promise<void> {
  try {
    const args = [...argv];
    const take1 = (flag: string): string | null => {
      const i = args.indexOf(flag);
      if (i < 0) return null;
      const [, value] = args.splice(i, 2);
      if (value === undefined || value.startsWith('--')) throw new Error(`${flag} needs a value. ${USAGE}`);
      return value;
    };
    const answers = take1('--answers');
    const org = take1('--org');
    const learn = args.includes('--learn');
    const folder = args.find((a) => !a.startsWith('--'));
    if (!folder) throw new Error(`No folder was given. ${USAGE}`);
    console.log(formatReport(await checkFolder(folder, answers, { learn, ...(org ? { orgName: org } : {}) })));
  } catch (error) {
    // Only this tool's own plain sentences are shown; anything else could carry a path or a name.
    const own = error instanceof Error && (error.message.startsWith('The answers file') || error.message.endsWith(USAGE));
    console.log(own ? (error as Error).message : 'The check could not run. Check the folder and the answers file, then try again.');
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2));
