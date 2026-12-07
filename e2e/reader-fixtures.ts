import { drawPages, type Placed } from '../apps/server/src/modules/reader/test/fixtures.ts';

/** An invented one-page invoice. Its PO is printed under "Site Tag", a label Manila does not know until it is taught. */
export function invoicePage(vendor: string, number: string, po: string, total: string): Placed[] {
  return [
    { text: vendor, x: 72, top: 72, size: 18, bold: true },
    { text: 'INVOICE', x: 72, top: 110, size: 14, bold: true },
    { text: 'Invoice Number:', x: 72, top: 150 },
    { text: number, x: 230, top: 150 },
    { text: 'Invoice Date:', x: 72, top: 170 },
    { text: '3/9/2027', x: 230, top: 170 },
    { text: 'Site Tag:', x: 72, top: 190 },
    { text: po, x: 230, top: 190 },
    { text: 'Total Invoice', x: 72, top: 400, bold: true },
    { text: total, x: 400, top: 400, bold: true },
  ];
}

/** A PDF as Playwright's file chooser wants it. Each call differs, so each is its own stored file. */
export async function invoicePdf(pages: Placed[][], name: string) {
  return { name, mimeType: 'application/pdf', buffer: await drawPages(pages) };
}
