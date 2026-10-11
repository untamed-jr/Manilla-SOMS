// The scanner's entry: the Scan pages screen loads this file with import() only when it opens, so the main script never
// carries the page finder or the straightener.
export { preparePhoto, PhotoError } from './prepare.ts';
export { browserTurnsPhotos } from './orientation.ts';
/** A plain string the build test looks for to tell which built file is the scanner. */
export const SCANNER_MARK = 'manila-scanner-1';
