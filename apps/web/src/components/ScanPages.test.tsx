import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { MAX_UPLOAD_BYTES } from '@manila/shared';
import type { ScanPage } from '../scan/makePdf.ts';
import { ScanPages } from './ScanPages.tsx';

/**
 * The Scan pages step with stand-ins for the scanner and the PDF maker (the real ones draw on a canvas and are checked in
 * the browser journeys). A photo's file name says what the stand-in finds: edge.jpg is cut off, flat.jpg has no page,
 * broken.jpg cannot be opened, anything else is found.
 */

const photo = (name: string) => new File([name], name, { type: 'image/jpeg' });
const CORNERS = { tl: { x: 0.1, y: 0.1 }, tr: { x: 0.9, y: 0.1 }, br: { x: 0.9, y: 0.9 }, bl: { x: 0.1, y: 0.9 } };

let counter = 0;
function pageFrom(source: File, choice?: { use: 'page' | 'whole'; corners?: unknown }): ScanPage {
  const whole = choice?.use === 'whole' || source.name === 'flat.jpg' || source.name === 'edge.jpg';
  return {
    id: `page-${++counter}`,
    source,
    jpeg: new Uint8Array([counter]),
    width: 1500,
    height: 2000,
    turn: 0,
    thumbnail: 'data:image/jpeg;base64,AA==',
    corners: source.name === 'flat.jpg' || source.name === 'edge.jpg' ? null : (CORNERS as ScanPage['corners']),
    use: whole ? 'whole' : 'page',
    hint: source.name === 'flat.jpg' ? 'not-found' : source.name === 'edge.jpg' ? 'cut-off' : null,
  };
}

function setup(
  over: {
    pages?: ScanPage[];
    make?: (pages: ScanPage[]) => Promise<Uint8Array>;
    prepare?: (file: File, choice?: never) => Promise<ScanPage>;
  } = {},
) {
  const prepared: string[] = [];
  const preparePhoto = vi.fn(async (file: File, choice?: { use: 'page' | 'whole'; corners?: unknown }) => {
    prepared.push(file.name);
    if (file.name === 'broken.jpg') {
      throw Object.assign(
        new Error('This photo could not be opened here. Take it again with the camera, or add it with Choose a file instead.'),
        { name: 'PhotoError' },
      );
    }
    return pageFrom(file, choice);
  });
  const makeScanPdf = vi.fn(over.make ?? (async (pages: ScanPage[]) => new Uint8Array(pages.length)));
  const onBack = vi.fn();
  const onUse = vi.fn();
  const user = userEvent.setup();
  render(
    <ScanPages
      pages={over.pages ?? []}
      loadScanner={async () => ({ preparePhoto: (over.prepare ?? preparePhoto) as never })}
      makeScanPdf={makeScanPdf as never}
      now={() => new Date(2027, 0, 14, 10, 32)}
      onBack={onBack}
      onUse={onUse}
    />,
  );
  return { user, prepared, preparePhoto, makeScanPdf, onBack, onUse };
}
const camera = () => document.querySelector<HTMLInputElement>('input[capture]')!;
const picker = () => screen.getByLabelText('Add photos already taken') as HTMLInputElement;
const ready = () => screen.findByLabelText(/Take a photo|Take another page/);
const takePhoto = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  await ready();
  await user.upload(camera(), photo(name));
};
const addAll = async (user: ReturnType<typeof userEvent.setup>, names: string[]) => {
  await ready();
  await user.upload(picker(), names.map(photo));
};
const names = (n: number) => Array.from({ length: n }, (_, i) => `p${i + 1}.jpg`);

describe('Scan pages', () => {
  it('shows "Getting the scanner ready…" until the scanner has loaded', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    render(
      <ScanPages pages={[]} loadScanner={async () => (await gate, { preparePhoto: vi.fn() as never })} onBack={vi.fn()} onUse={vi.fn()} />,
    );
    expect(screen.getByText('Getting the scanner ready…')).toBeInTheDocument();
    expect(screen.queryByLabelText('Take a photo')).not.toBeInTheDocument();
    release();
    expect(await screen.findByLabelText('Take a photo')).toBeInTheDocument();
  });

  it('always shows the camera hint and Add photos already taken, and the boxes accept exactly image/*', async () => {
    setup();
    await ready();
    expect(screen.getByText(/Lay the page flat on a dark, plain surface in good light/)).toBeInTheDocument();
    expect(
      screen.getByText(
        "If the camera does not open, allow this browser to use the camera in the phone's settings, or use Add photos already taken.",
      ),
    ).toBeInTheDocument();
    expect(camera()).toHaveAttribute('accept', 'image/*');
    expect(camera()).toHaveAttribute('capture', 'environment');
    expect(camera()).not.toHaveAttribute('multiple');
    expect(picker()).toHaveAttribute('accept', 'image/*');
    expect(picker()).toHaveAttribute('multiple');
    expect(picker()).not.toHaveAttribute('capture');
  });

  it('adds pages in the order chosen and numbers them', async () => {
    const { user, prepared } = setup();
    await addAll(user, ['c.jpg', 'a.jpg', 'b.jpg']);
    expect(await screen.findByText('Page 3 of 3')).toBeInTheDocument();
    expect(prepared).toEqual(['c.jpg', 'a.jpg', 'b.jpg']);
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument();
    expect(screen.getAllByRole('img', { name: /^Page \d$/ }).map((i) => i.getAttribute('alt'))).toEqual(['Page 1', 'Page 2', 'Page 3']);
  });

  it('prepares one photo at a time, and says which page it is working on', async () => {
    const gates: (() => void)[] = [];
    let running = 0;
    let mostAtOnce = 0;
    const { user } = setup({
      prepare: async (file) => {
        running += 1;
        mostAtOnce = Math.max(mostAtOnce, running);
        await new Promise<void>((r) => gates.push(r));
        running -= 1;
        return pageFrom(file);
      },
    });
    await addAll(user, ['a.jpg', 'b.jpg']);
    expect(await screen.findByRole('status')).toHaveTextContent('Finding and straightening page 1…');
    expect(gates).toHaveLength(1); // the second photo waits for the first
    gates[0]!();
    await waitFor(() => expect(gates).toHaveLength(2));
    expect(screen.getByRole('status')).toHaveTextContent('Finding and straightening page 2…');
    gates[1]!();
    await screen.findByText('Page 2 of 2');
    expect(mostAtOnce).toBe(1);
    expect(screen.queryByText(/Finding and straightening/)).not.toBeInTheDocument();
  });

  it('empties the camera box after each photo, so the same photo can be taken again', async () => {
    const { user } = setup();
    await takePhoto(user, 'a.jpg');
    await screen.findByRole('heading', { name: 'Check page 1' });
    expect(camera().files).toHaveLength(0);
  });

  it('shows Check page with Use this page, Use the whole photo and Retake when the page was found', async () => {
    const { user } = setup();
    await takePhoto(user, 'a.jpg');
    expect(await screen.findByRole('heading', { name: 'Check page 1' })).toBeInTheDocument();
    expect(
      screen.getByText('Manila found the page and straightened it. Make sure the whole page is there and readable.'),
    ).toBeInTheDocument();
    for (const name of ['Use this page', 'Use the whole photo', 'Retake']) expect(screen.getByRole('button', { name })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Use this page' }));
    expect(await screen.findByText('Page 1 of 1')).toBeInTheDocument();
    expect(screen.queryByText('Whole photo')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Take another page')).toBeInTheDocument();
  });

  it('keeps the whole photo when the person asks for it on Check page', async () => {
    const { user, preparePhoto } = setup();
    await takePhoto(user, 'a.jpg');
    await user.click(await screen.findByRole('button', { name: 'Use the whole photo' }));
    expect(await screen.findByText('Whole photo')).toBeInTheDocument();
    expect(preparePhoto).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'a.jpg' }), { use: 'whole', corners: CORNERS });
  });

  it('explains not found and cut off, and offers Use the whole photo and Retake only', async () => {
    const { user } = setup();
    await takePhoto(user, 'flat.jpg');
    expect(
      await screen.findByText(
        'Manila could not find the edges of this page. Retake it on a darker, plain surface, or use the whole photo.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use this page' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Use the whole photo' }));
    expect(await screen.findByText('Page 1 of 1')).toBeInTheDocument();

    await takePhoto(user, 'edge.jpg');
    expect(
      await screen.findByText(
        'Part of the page seems to be outside the photo. Retake it with the whole page in view, or use the whole photo.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Check page 2' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use this page' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retake' })).toBeInTheDocument();
  });

  it('has no crop handles or corners to drag', async () => {
    const { user } = setup();
    await takePhoto(user, 'a.jpg');
    await screen.findByRole('heading', { name: 'Check page 1' });
    expect(screen.queryByRole('slider')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /crop|corner|handle|adjust/i })).not.toBeInTheDocument();
    expect(document.querySelector('[draggable="true"]')).toBeNull();
  });

  it('replaces the photo when Retake is chosen on Check page and a new one is taken', async () => {
    const { user } = setup();
    await takePhoto(user, 'a.jpg');
    await user.click(await screen.findByRole('button', { name: 'Retake' }));
    await user.upload(camera(), photo('b.jpg'));
    await user.click(await screen.findByRole('button', { name: 'Use this page' }));
    expect(await screen.findByText('Page 1 of 1')).toBeInTheDocument();
  });

  it('shows the same result line for photos added already taken, with no Check page', async () => {
    const { user } = setup();
    await addAll(user, ['a.jpg', 'flat.jpg', 'edge.jpg']);
    await screen.findByText('Page 3 of 3');
    expect(screen.queryByRole('heading', { name: /Check page/ })).not.toBeInTheDocument();
    expect(screen.getByText('Manila found the page and straightened it.')).toBeInTheDocument();
    expect(screen.getByText(/could not find the edges of this page/)).toBeInTheDocument();
    expect(screen.getByText(/seems to be outside the photo/)).toBeInTheDocument();
    expect(screen.getAllByText('Whole photo')).toHaveLength(2);
  });

  it('turns, moves up, removes, retakes, and switches a page between found and whole photo', async () => {
    const { user, makeScanPdf, onUse } = setup();
    await addAll(user, ['a.jpg', 'b.jpg', 'c.jpg']);
    await screen.findByText('Page 3 of 3');
    expect(screen.queryByRole('button', { name: 'Move page 1 up' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Move page 2 up' }));
    await user.click(screen.getByRole('button', { name: 'Turn page 1' }));
    await user.click(screen.getByRole('button', { name: 'Remove page 3' }));
    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Use the whole photo for page 2' }));
    expect(await screen.findByText('Whole photo')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Use the found page for page 2' }));
    await waitFor(() => expect(screen.queryByText('Whole photo')).not.toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'Use these pages' }));
    await waitFor(() => expect(onUse).toHaveBeenCalled());
    const made = makeScanPdf.mock.calls[0]![0] as ScanPage[];
    expect(made.map((p) => p.source.name)).toEqual(['b.jpg', 'a.jpg']);
    expect(made.map((p) => p.turn)).toEqual([90, 0]);
  });

  it('turns a page a quarter turn each time, and back to upright after four', async () => {
    const { user, makeScanPdf } = setup();
    await addAll(user, ['a.jpg']);
    await screen.findByText('Page 1 of 1');
    for (let i = 0; i < 5; i++) await user.click(screen.getByRole('button', { name: 'Turn page 1' }));
    await user.click(screen.getByRole('button', { name: 'Use these pages' }));
    await waitFor(() => expect(makeScanPdf).toHaveBeenCalled());
    expect((makeScanPdf.mock.calls[0]![0] as ScanPage[])[0]!.turn).toBe(90);
  });

  it('retakes a page from the list, checks it, and puts it in the same place', async () => {
    const { user, prepared } = setup();
    await addAll(user, ['a.jpg', 'b.jpg']);
    await screen.findByText('Page 2 of 2');
    await user.click(screen.getByRole('button', { name: 'Retake page 1' }));
    await user.upload(camera(), photo('new.jpg'));
    expect(await screen.findByRole('heading', { name: 'Check page 1' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Use this page' }));
    await screen.findByText('Page 2 of 2');
    expect(prepared.at(-1)).toBe('new.jpg');
    expect(screen.getAllByRole('img', { name: /^Page \d$/ })).toHaveLength(2);
  });

  it('shows a page larger when its picture is tapped, and closes it again', async () => {
    const { user } = setup();
    await addAll(user, ['a.jpg']);
    await user.click(await screen.findByRole('button', { name: 'Page 1' }));
    expect(screen.getByRole('img', { name: 'Page 1, larger' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('img', { name: 'Page 1, larger' })).not.toBeInTheDocument();
  });

  it('says plainly when a photo cannot be used, and keeps the other pages', async () => {
    const { user } = setup();
    await addAll(user, ['a.jpg', 'broken.jpg', 'b.jpg']);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This photo could not be opened here. Take it again with the camera, or add it with Choose a file instead.',
    );
    expect(await screen.findByText('Page 2 of 2')).toBeInTheDocument();
  });

  it('says the scan will be saved as Part 1 and Part 2 when page 51 is added, with a heading for each part', async () => {
    const { user } = setup();
    await addAll(user, names(50));
    await screen.findByText('Page 50 of 50');
    expect(screen.queryByText(/This scan will be saved as Part 1 and Part 2/)).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Part 1' })).not.toBeInTheDocument();
    await user.upload(picker(), photo('extra.jpg'));
    await screen.findByText('Page 51 of 51');
    expect(
      screen
        .getByText('This scan will be saved as Part 1 and Part 2. Only an Other document can be saved in parts.')
        .closest('[role="status"]'),
    ).not.toBeNull();
    expect(screen.getByRole('heading', { name: 'Part 1' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Part 2' })).toBeInTheDocument();
    const part2 = screen.getByRole('heading', { name: 'Part 2' }).parentElement!;
    expect(within(part2).getByText('Page 51 of 51')).toBeInTheDocument();
    expect(within(part2).queryByText('Page 50 of 51')).not.toBeInTheDocument();
  }, 30_000);

  it('stops at 100 pages and says to scan the rest as a new document', async () => {
    const { user, prepared } = setup();
    await addAll(user, names(103));
    await screen.findByText('Page 100 of 100');
    expect(prepared).toHaveLength(100);
    expect(
      screen.getByText(
        'A scan can have at most 100 pages, saved as Part 1 and Part 2. Use these pages, then scan the rest as a new document.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Take another page')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Add photos already taken')).not.toBeInTheDocument();
  }, 30_000);

  it('hands back one PDF with its own key and file name for a short scan', async () => {
    const { user, onUse, makeScanPdf } = setup();
    await addAll(user, ['a.jpg', 'b.jpg']);
    await screen.findByText('Page 2 of 2');
    await user.click(screen.getByRole('button', { name: 'Use these pages' }));
    await waitFor(() => expect(onUse).toHaveBeenCalledTimes(1));
    expect(makeScanPdf).toHaveBeenCalledTimes(1);
    const [, uploads] = onUse.mock.calls[0]!;
    expect(uploads).toHaveLength(1);
    expect(uploads[0].file.name).toBe('Scan 2027-01-14 10.32.pdf');
    expect(uploads[0].file.type).toBe('application/pdf');
    expect(uploads[0].scanPart).toBeUndefined();
    expect(uploads[0].pages).toBe(2);
    expect(uploads[0].uploadKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('hands back one PDF per part, each with its own upload key, part number and file name', async () => {
    const { user, onUse, makeScanPdf } = setup();
    await addAll(user, names(51));
    await screen.findByText('Page 51 of 51');
    await user.click(screen.getByRole('button', { name: 'Use these pages' }));
    await waitFor(() => expect(onUse).toHaveBeenCalledTimes(1));
    expect((makeScanPdf.mock.calls as unknown as [ScanPage[]][]).map((c) => c[0].length)).toEqual([50, 1]);
    const [, uploads] = onUse.mock.calls[0]!;
    expect(uploads.map((u: { file: File }) => u.file.name)).toEqual([
      'Scan 2027-01-14 10.32, part 1 of 2.pdf',
      'Scan 2027-01-14 10.32, part 2 of 2.pdf',
    ]);
    expect(uploads.map((u: { scanPart: unknown }) => u.scanPart)).toEqual([
      { index: 1, of: 2 },
      { index: 2, of: 2 },
    ]);
    expect(uploads.map((u: { pages: number }) => u.pages)).toEqual([50, 1]);
    expect(new Set(uploads.map((u: { uploadKey: string }) => u.uploadKey)).size).toBe(2);
  }, 30_000);

  it('makes new PDFs with new keys each time the pages are used', async () => {
    const { user, onUse } = setup();
    await addAll(user, ['a.jpg']);
    await screen.findByText('Page 1 of 1');
    await user.click(screen.getByRole('button', { name: 'Use these pages' }));
    await user.click(screen.getByRole('button', { name: 'Use these pages' }));
    await waitFor(() => expect(onUse).toHaveBeenCalledTimes(2));
    expect(onUse.mock.calls[0]![1][0].uploadKey).not.toBe(onUse.mock.calls[1]![1][0].uploadKey);
  });

  it('stops before sending when a part comes to more than 50 MB', async () => {
    const { user, onUse } = setup({ make: async () => new Uint8Array(MAX_UPLOAD_BYTES + 1) });
    await addAll(user, ['a.jpg']);
    await screen.findByText('Page 1 of 1');
    await user.click(screen.getByRole('button', { name: 'Use these pages' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'These pages come to 51 MB, over the 50 MB limit. Remove some pages, or save them as two documents.',
    );
    expect(onUse).not.toHaveBeenCalled();
  });

  it('names the part that is over 50 MB when the scan is in two parts', async () => {
    let n = 0;
    const { user, onUse } = setup({ make: async () => new Uint8Array(++n === 2 ? MAX_UPLOAD_BYTES + 1 : 10) });
    await addAll(user, names(51));
    await screen.findByText('Page 51 of 51');
    await user.click(screen.getByRole('button', { name: 'Use these pages' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Part 2 comes to 51 MB, over the 50 MB limit. Remove some pages.');
    expect(onUse).not.toHaveBeenCalled();
  }, 30_000);

  it('needs at least one page before Use these pages', async () => {
    setup();
    await ready();
    expect(screen.getByRole('button', { name: 'Use these pages' })).toBeDisabled();
  });

  it('keeps the pages when Back is chosen, and starts with the pages it was given', async () => {
    const first = setup();
    await addAll(first.user, ['a.jpg']);
    await screen.findByText('Page 1 of 1');
    await first.user.click(screen.getByRole('button', { name: 'Back' }));
    const kept = first.onBack.mock.calls[0]![0] as ScanPage[];
    expect(kept).toHaveLength(1);
    document.body.innerHTML = '';
    setup({ pages: kept });
    expect(await screen.findByText('Page 1 of 1')).toBeInTheDocument();
  });
});
