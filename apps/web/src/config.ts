import { isTouchFirst } from './touch.ts';

/** "Manila" is a working name. Changing this one line renames the screens. */
export const PRODUCT_NAME = 'Manila';

/** Opts in to React Router 7 behaviour now, so upgrading later changes nothing. */
export const ROUTER_FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true } as const;

let fileLink = (path: string): string => path;

/** The address of a stored file or bundle PDF. The clickable demo has no files, so it swaps this for a page saying so. */
export function fileHref(path: string): string {
  return fileLink(path);
}

/** Only the clickable demo calls this. */
export function setFileHref(link: (path: string) => string): void {
  fileLink = link;
}

export type ScanDemo = { offered: boolean; samplePage: (() => Promise<File>) | null };

let demo: ScanDemo = { offered: false, samplePage: null };

/** What the scan demo offers. In the real app nothing is set and nothing extra is shown. */
export function scanDemo(): ScanDemo {
  return demo;
}

/** Only the clickable demo calls this: it offers Scan with camera on a computer too, and a drawn sample page to scan. */
export function setScanDemo(next: ScanDemo): void {
  demo = next;
}

/** Whether Add document offers Scan with camera: on a touch-first device (a phone or tablet), or in the demo. */
export function canScanWithCamera(): boolean {
  return demo.offered || isTouchFirst();
}
