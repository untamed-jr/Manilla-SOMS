import type { ScanPage } from '../scan/makePdf.ts';

export const PAGE_FOUND_TEXT = 'Manila found the page and straightened it.';
export const NOT_FOUND_TEXT = 'Manila could not find the edges of this page. Retake it on a darker, plain surface, or use the whole photo.';
export const CUT_OFF_TEXT =
  'Part of the page seems to be outside the photo. Retake it with the whole page in view, or use the whole photo.';

/** What Manila says about a page: it was found, or why it was not. Null for a page the person chose to keep whole. */
export function resultLine(page: ScanPage): string | null {
  if (page.hint === 'not-found') return NOT_FOUND_TEXT;
  if (page.hint === 'cut-off') return CUT_OFF_TEXT;
  return page.use === 'page' ? PAGE_FOUND_TEXT : null;
}

/** The page's JPEG as a data: address, which the Content-Security-Policy allows (no blob: addresses are used). */
export function jpegDataUrl(jpeg: Uint8Array): string {
  let text = '';
  for (let i = 0; i < jpeg.length; i += 0x8000) text += String.fromCharCode(...jpeg.subarray(i, i + 0x8000));
  return `data:image/jpeg;base64,${btoa(text)}`;
}

type Props = {
  page: ScanPage;
  number: number;
  busy: boolean;
  onUse: () => void;
  onWhole: () => void;
  onRetake: () => void;
};

/**
 * Check page: what Manila made of a photo just taken. A found page is shown straightened, with Use this page; when the
 * page was not found, or was cut off, the whole photo is shown and only Use the whole photo or Retake are offered.
 * There are no handles or corners to drag (owner decision 2).
 */
export function ScanPageCheck({ page, number, busy, onUse, onWhole, onRetake }: Props) {
  const found = page.use === 'page';
  return (
    <section aria-labelledby="scan-check-title">
      <h3 id="scan-check-title">Check page {number}</h3>
      <div className="scan-view">
        <img src={jpegDataUrl(page.jpeg)} alt={`Page ${number}`} />
      </div>
      <p>{found ? `${PAGE_FOUND_TEXT} Make sure the whole page is there and readable.` : resultLine(page)}</p>
      <div className="dialog__actions">
        <button type="button" className="button button--light" disabled={busy} onClick={onRetake}>
          Retake
        </button>
        <button type="button" className="button button--light" disabled={busy} onClick={onWhole}>
          Use the whole photo
        </button>
        {found && (
          <button type="button" className="button" disabled={busy} onClick={onUse}>
            Use this page
          </button>
        )}
      </div>
    </section>
  );
}
