// Runs inside the PDF worker (pdf-guard.ts): it imports only pdf-lib, so Node can load it without a TypeScript loader.
import { PDFArray, PDFDict, PDFName, type PDFDocument, type PDFObject } from 'pdf-lib';

export type TreeCount = { pages: number } | { refused: 'unreadable' };

const PAGES = PDFName.of('Pages');
const PAGE = PDFName.of('Page');
const KIDS = PDFName.of('Kids');
const TYPE = PDFName.of('Type');

/**
 * Counts the pages really in a PDF's page tree, ignoring the /Count it declares, and stops just past `maxPages`
 * (answering `maxPages + 1`). A tree that names any node twice (a loop, or one branch listed again and again, which
 * can make a tiny file claim millions of pages) is refused. At most 4 entries per allowed page (plus 64) are walked;
 * a tree that lists more than that holds too many pages anyway.
 */
export function countTreePages(doc: PDFDocument, maxPages: number): TreeCount {
  const budget = 4 * maxPages + 64;
  let walked = 0;
  let pages = 0;
  const seen = new Set<PDFDict>();
  const stack: (PDFObject | undefined)[] = [doc.catalog.get(PAGES)];
  while (stack.length > 0) {
    const raw = stack.pop();
    const node = raw === undefined ? undefined : doc.context.lookup(raw);
    if (!(node instanceof PDFDict) || seen.has(node)) return { refused: 'unreadable' };
    seen.add(node);
    const kids = node.get(KIDS);
    if (kids !== undefined) {
      const list = doc.context.lookup(kids);
      if (!(list instanceof PDFArray)) return { refused: 'unreadable' };
      walked += list.size();
      if (walked > budget) return { pages: maxPages + 1 };
      // Pushed last to first, so pages are counted in order.
      for (let i = list.size() - 1; i >= 0; i--) stack.push(list.get(i));
    } else if (node.get(TYPE) === PAGE) {
      pages++;
      if (pages > maxPages) return { pages: maxPages + 1 };
    } else {
      return { refused: 'unreadable' };
    }
  }
  return { pages };
}
