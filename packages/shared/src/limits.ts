// Limits the phone and the server share, so the screen can stop early with the same numbers.
// The server refuses anything over them whatever the screen did. Plain constants, nothing runs on import.

/** The largest file one upload may carry (50 MB). */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

/** The most pages one scanned document may have. */
export const MAX_SCAN_PAGES = 50;

/** The most parts a long scan may be saved in (Part 1 and Part 2). */
export const MAX_SCAN_PARTS = 2;

/** A picture with more pixels than this is never decoded, on the phone or on the server. */
export const MAX_PHOTO_PIXELS = 100_000_000;
