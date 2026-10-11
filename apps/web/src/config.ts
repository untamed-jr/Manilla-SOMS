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

let scanOnAnyDevice = false;

/** Only the clickable demo calls this: it offers Scan with camera on a computer too, so the scan can be tried without a phone. */
export function setScanOnAnyDevice(on: boolean) {
  scanOnAnyDevice = on;
}

/** Whether Add document offers Scan with camera: on a touch-first device (a phone or tablet), or in the demo. */
export function canScanWithCamera(): boolean {
  return scanOnAnyDevice || isTouchFirst();
}
