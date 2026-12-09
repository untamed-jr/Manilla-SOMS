import { useEffect, useRef, useState } from 'react';
import { scanDemo } from '../config.ts';
import { MAX_SCAN_PAGES, MAX_SCAN_PARTS, MAX_UPLOAD_BYTES } from '@manila/shared';
import { makeScanPdf as realMakeScanPdf, scanFileName, scanTakenAt, type ScanPage } from '../scan/makePdf.ts';
import { splitIntoParts } from '../scan/parts.ts';
import type { PhotoChoice } from '../scan/prepare.ts';
import { newUploadKey } from '../uploadKey.ts';
import { ScanPageCheck } from './ScanPageCheck.tsx';
import { ScanPageList } from './ScanPageList.tsx';
import type { UploadPart } from './sendScanParts.ts';

/** The part of the scanner this screen uses. The real one is loaded only when the screen opens. */
export type Scanner = { preparePhoto: (file: File, choice?: PhotoChoice) => Promise<ScanPage> };
/** One PDF made from the pages: a whole scan, or one part of a long one. */
export type ScanUpload = UploadPart & { pages: number };

type Props = {
  /** Pages kept from an earlier visit to this step. */
  pages: ScanPage[];
  loadScanner?: () => Promise<Scanner>;
  makeScanPdf?: (pages: ScanPage[], takenAt: string) => Promise<Uint8Array>;
  now?: () => Date;
  /** Back to the details, keeping the pages for later. */
  onBack: (pages: ScanPage[]) => void;
  /** The pages made into PDFs, one per part, each with its own upload key. */
  onUse: (pages: ScanPage[], uploads: ScanUpload[]) => void;
};

const MAX_PAGES = MAX_SCAN_PAGES * MAX_SCAN_PARTS;
// The same sentence as the scanner's own (scan/prepare.ts); not imported, so this file never pulls the scanner in.
const CANNOT_OPEN = 'This photo could not be opened here. Take it again with the camera, or add it with Choose a file instead.';
const defaultLoad = (): Promise<Scanner> => import('../scan/scanner.ts');
const megabytes = (bytes: number) => Math.ceil(bytes / (1024 * 1024));

/** A plain sentence for a photo that failed: the scanner's own wording when it gave one. */
const sentenceFor = (e: unknown): string => (e instanceof Error && e.name === 'PhotoError' ? e.message : CANNOT_OPEN);

/**
 * The Scan pages step of Add document (plan 2, Task 9): photos are prepared one at a time, checked, listed, and made
 * into one PDF per part. Rules about pages and size are the server's; the limits here only stop a scan before it is
 * sent, and the pages live only in this window's memory.
 */
export function ScanPages({
  pages: initial,
  loadScanner = defaultLoad,
  makeScanPdf = realMakeScanPdf,
  now = () => new Date(),
  onBack,
  onUse,
}: Props) {
  const [pages, setPagesState] = useState(initial);
  // The list as of right now, for the photo queue, which outlives a render.
  const pagesRef = useRef(initial);
  const setPages = (next: ScanPage[]) => {
    pagesRef.current = next;
    setPagesState(next);
  };
  const [scanner, setScanner] = useState<Scanner | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const [checking, setChecking] = useState<{ page: ScanPage; replaceId: string | null } | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [building, setBuilding] = useState(false);
  const queued = useRef(0);
  const chain = useRef<Promise<void>>(Promise.resolve());
  const retaking = useRef<string | null>(null);
  const cameraBox = useRef<HTMLInputElement>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    loadScanner().then(
      (s) => alive.current && setScanner(s),
      () => alive.current && setProblem('Manila could not load the scanner. Check your connection and try again.'),
    );
    return () => {
      alive.current = false;
    };
    // The scanner is loaded once, when the step opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Photos are prepared one after another, so the phone's memory holds one at a time. */
  function enqueue(label: () => string, job: () => Promise<void>) {
    queued.current += 1;
    chain.current = chain.current.then(async () => {
      if (alive.current) {
        setWorking(label());
        try {
          await job();
        } catch (e) {
          if (alive.current) setProblem(sentenceFor(e));
        }
      }
      queued.current -= 1;
      if (queued.current === 0 && alive.current) setWorking(null);
    });
  }
  const numberFor = (id: string | null) => (id === null ? pagesRef.current.length + 1 : pagesRef.current.findIndex((p) => p.id === id) + 1);
  const prepare = (file: File, choice?: PhotoChoice) => scanner!.preparePhoto(file, choice);

  const put = (page: ScanPage, replaceId: string | null) => {
    const at = pagesRef.current.findIndex((p) => p.id === replaceId);
    setPages(at >= 0 ? pagesRef.current.map((p, i) => (i === at ? page : p)) : [...pagesRef.current, page]);
  };

  function takePhoto(file: File | undefined) {
    if (!file) return;
    setProblem(null);
    const target = retaking.current;
    retaking.current = null;
    enqueue(
      () => `Finding and straightening page ${numberFor(target)}…`,
      async () => {
        const page = await prepare(file);
        setChecking({ page, replaceId: target });
      },
    );
  }

  function addPhotos(files: File[]) {
    setProblem(null);
    for (const file of files) {
      enqueue(
        () => `Finding and straightening page ${numberFor(null)}…`,
        async () => {
          if (pagesRef.current.length >= MAX_PAGES) return;
          put(await prepare(file), null);
        },
      );
    }
  }

  /** The demo's drawn pages, handed in as if they had been photographed. */
  const sample = scanDemo().samplePage;
  async function useSample(count: number) {
    if (!sample) return;
    setProblem(null);
    try {
      if (count === 1) takePhoto(await sample());
      else addPhotos(await Promise.all(Array.from({ length: Math.min(count, MAX_PAGES - pagesRef.current.length) }, () => sample())));
    } catch {
      setProblem(CANNOT_OPEN);
    }
  }

  function retake(id: string | null) {
    retaking.current = id;
    setChecking(null);
    cameraBox.current?.click();
  }

  function useWhole() {
    const shown = checking;
    if (!shown) return;
    if (shown.page.use === 'whole') {
      put(shown.page, shown.replaceId);
      setChecking(null);
      return;
    }
    enqueue(
      () => `Finding and straightening page ${numberFor(shown.replaceId)}…`,
      async () => {
        put(await prepare(shown.page.source, { use: 'whole', corners: shown.page.corners }), shown.replaceId);
        setChecking(null);
      },
    );
  }

  function switchTo(id: string, use: 'page' | 'whole') {
    const old = pagesRef.current.find((p) => p.id === id);
    if (!old) return;
    setProblem(null);
    enqueue(
      () => `Finding and straightening page ${numberFor(id)}…`,
      async () => {
        const fresh = await prepare(old.source, { use, corners: old.corners });
        setPages(pagesRef.current.map((p) => (p.id === id ? { ...fresh, turn: p.turn } : p)));
      },
    );
  }

  const turn = (id: string) =>
    setPages(pagesRef.current.map((p) => (p.id === id ? { ...p, turn: ((p.turn + 90) % 360) as ScanPage['turn'] } : p)));
  const remove = (id: string) => {
    if (viewing === id) setViewing(null);
    setPages(pagesRef.current.filter((p) => p.id !== id));
  };
  const moveUp = (id: string) => {
    const at = pagesRef.current.findIndex((p) => p.id === id);
    if (at < 1) return;
    const next = [...pagesRef.current];
    [next[at - 1], next[at]] = [next[at]!, next[at - 1]!];
    setPages(next);
  };

  async function usePages() {
    const all = pagesRef.current;
    setBuilding(true);
    setProblem(null);
    try {
      const taken = now();
      const parts = splitIntoParts(all);
      const uploads: ScanUpload[] = [];
      for (const part of parts) {
        const bytes = await makeScanPdf(part.pages, scanTakenAt(taken));
        if (bytes.length > MAX_UPLOAD_BYTES) {
          const size = `${megabytes(bytes.length)} MB, over the ${megabytes(MAX_UPLOAD_BYTES)} MB limit`;
          setProblem(
            parts.length === 1
              ? `These pages come to ${size}. Remove some pages, or save them as two documents.`
              : `Part ${part.index} comes to ${size}. Remove some pages.`,
          );
          return;
        }
        const scanPart = part.of > 1 ? { index: part.index, of: part.of } : undefined;
        uploads.push({
          file: new File([bytes as BlobPart], scanFileName(taken, scanPart), { type: 'application/pdf' }),
          uploadKey: newUploadKey(),
          ...(scanPart ? { scanPart } : {}),
          pages: part.pages.length,
        });
      }
      onUse(all, uploads);
    } catch {
      setProblem('Manila could not put these pages together. Please try again.');
    } finally {
      setBuilding(false);
    }
  }

  const full = pages.length >= MAX_PAGES;
  const busy = working !== null || building;
  return (
    <div className="scan">
      {problem && (
        <p role="alert" className="message message--error">
          {problem}
        </p>
      )}
      {working && <p role="status">{working}</p>}
      {!scanner ? (
        !problem && <p role="status">Getting the scanner ready…</p>
      ) : (
        <>
          <input
            ref={cameraBox}
            id="scan-camera"
            type="file"
            className="sr-only"
            accept="image/*"
            capture="environment"
            onChange={(e) => {
              takePhoto(e.target.files?.[0]);
              // Emptied after each photo, so choosing the same photo again still registers.
              e.target.value = '';
            }}
          />
          <input
            id="scan-picker"
            type="file"
            className="sr-only"
            accept="image/*"
            multiple
            onChange={(e) => {
              addPhotos(Array.from(e.target.files ?? []));
              e.target.value = '';
            }}
          />
          {checking ? (
            <ScanPageCheck
              page={checking.page}
              number={numberFor(checking.replaceId)}
              busy={busy}
              onUse={() => {
                put(checking.page, checking.replaceId);
                setChecking(null);
              }}
              onWhole={useWhole}
              onRetake={() => retake(checking.replaceId)}
            />
          ) : (
            <>
              {viewing === null && (
                <>
                  <p>
                    Take a photo of each page, in order. Lay the page flat on a dark, plain surface in good light, and keep the whole page
                    in the photo.
                  </p>
                  {full ? (
                    <p>
                      A scan can have at most 100 pages, saved as Part 1 and Part 2. Use these pages, then scan the rest as a new document.
                    </p>
                  ) : (
                    <div className="scan__add">
                      <label className="button" htmlFor="scan-camera">
                        {pages.length === 0 ? 'Take a photo' : 'Take another page'}
                      </label>
                      <label className="button button--light" htmlFor="scan-picker">
                        Add photos already taken
                      </label>
                    </div>
                  )}
                  {sample && !full && (
                    <div className="scan__add">
                      <button type="button" className="button button--light" disabled={busy} onClick={() => void useSample(1)}>
                        Use a sample page (demo)
                      </button>
                      <button type="button" className="button button--light" disabled={busy} onClick={() => void useSample(10)}>
                        Use 10 sample pages (demo)
                      </button>
                    </div>
                  )}
                  <p className="muted">
                    If the camera does not open, allow this browser to use the camera in the phone's settings, or use Add photos already
                    taken.
                  </p>
                  {pages.length > MAX_SCAN_PAGES && (
                    <p role="status">This scan will be saved as Part 1 and Part 2. Only an Other document can be saved in parts.</p>
                  )}
                </>
              )}
              {pages.length > 0 && (
                <ScanPageList
                  pages={pages}
                  viewing={viewing}
                  busy={busy}
                  onView={setViewing}
                  onTurn={turn}
                  onRetake={retake}
                  onMoveUp={moveUp}
                  onRemove={remove}
                  onSwitch={switchTo}
                />
              )}
            </>
          )}
        </>
      )}
      {!checking && viewing === null && (
        <div className="dialog__actions">
          <button type="button" className="button button--light" disabled={building} onClick={() => onBack(pagesRef.current)}>
            Back
          </button>
          <button type="button" className="button" disabled={!scanner || pages.length === 0 || busy} onClick={() => void usePages()}>
            {building ? 'Preparing…' : 'Use these pages'}
          </button>
        </div>
      )}
    </div>
  );
}
