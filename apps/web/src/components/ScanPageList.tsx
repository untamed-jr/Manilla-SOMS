import { MAX_SCAN_PAGES } from '@manila/shared';
import type { ScanPage } from '../scan/makePdf.ts';
import { jpegDataUrl, resultLine } from './ScanPageCheck.tsx';

type Props = {
  pages: ScanPage[];
  /** The page being looked at larger, or null. */
  viewing: string | null;
  busy: boolean;
  onView: (id: string | null) => void;
  onTurn: (id: string) => void;
  onRetake: (id: string) => void;
  onMoveUp: (id: string) => void;
  onRemove: (id: string) => void;
  /** Redo the page from its photo, as the found page or as the whole photo. */
  onSwitch: (id: string, use: 'page' | 'whole') => void;
};

const turned = (page: ScanPage) => ({ transform: `rotate(${page.turn}deg)` });

/** The Pages list: each page with its picture, its result line and what can be done to it. Part headings appear above 50 pages. */
export function ScanPageList({ pages, viewing, busy, onView, onTurn, onRetake, onMoveUp, onRemove, onSwitch }: Props) {
  const total = pages.length;
  const shown = pages.find((p) => p.id === viewing);
  if (shown) {
    const n = pages.indexOf(shown) + 1;
    return (
      <section aria-label={`Page ${n}`}>
        <div className="scan-view">
          <img src={jpegDataUrl(shown.jpeg)} alt={`Page ${n}, larger`} style={turned(shown)} />
        </div>
        <div className="dialog__actions">
          <button type="button" className="button" onClick={() => onView(null)}>
            Close
          </button>
        </div>
      </section>
    );
  }
  const parts = total > MAX_SCAN_PAGES ? [pages.slice(0, MAX_SCAN_PAGES), pages.slice(MAX_SCAN_PAGES)] : [pages];
  return (
    <section aria-labelledby="scan-pages-title">
      <h3 id="scan-pages-title">Pages</h3>
      {parts.map((part, p) => (
        <div key={p} className="scan-part">
          {parts.length > 1 && <h4>Part {p + 1}</h4>}
          <ul className="scan-pages">
            {part.map((page, i) => {
              const n = p * MAX_SCAN_PAGES + i + 1;
              const line = resultLine(page);
              return (
                <li key={page.id} className="scan-page">
                  <button type="button" className="scan-thumb" onClick={() => onView(page.id)}>
                    <img src={page.thumbnail} alt={`Page ${n}`} style={turned(page)} />
                  </button>
                  <div className="scan-page__body">
                    <p className="scan-page__name">
                      Page {n} of {total}
                    </p>
                    {page.use === 'whole' && <p className="tag">Whole photo</p>}
                    {line && <p className="muted">{line}</p>}
                    <div className="scan-page__actions">
                      <button type="button" className="button button--light" aria-label={`Turn page ${n}`} onClick={() => onTurn(page.id)}>
                        Turn
                      </button>
                      <button
                        type="button"
                        className="button button--light"
                        aria-label={`Retake page ${n}`}
                        disabled={busy}
                        onClick={() => onRetake(page.id)}
                      >
                        Retake
                      </button>
                      {n > 1 && (
                        <button
                          type="button"
                          className="button button--light"
                          aria-label={`Move page ${n} up`}
                          onClick={() => onMoveUp(page.id)}
                        >
                          Move up
                        </button>
                      )}
                      <button
                        type="button"
                        className="button button--light"
                        aria-label={`Remove page ${n}`}
                        onClick={() => onRemove(page.id)}
                      >
                        Remove
                      </button>
                      {page.use === 'page' && (
                        <button
                          type="button"
                          className="button button--light"
                          aria-label={`Use the whole photo for page ${n}`}
                          disabled={busy}
                          onClick={() => onSwitch(page.id, 'whole')}
                        >
                          Use the whole photo
                        </button>
                      )}
                      {page.use === 'whole' && page.corners && (
                        <button
                          type="button"
                          className="button button--light"
                          aria-label={`Use the found page for page ${n}`}
                          disabled={busy}
                          onClick={() => onSwitch(page.id, 'page')}
                        >
                          Use the found page
                        </button>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}
