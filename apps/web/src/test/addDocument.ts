import { fireEvent, screen, within } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';

type User = ReturnType<typeof userEvent.setup>;

export const pdf = (name = 'document.pdf') => new File(['%PDF-1.4 test'], name, { type: 'application/pdf' });
export const dialog = () => within(screen.getByRole('dialog'));

/** Fills the details the Add document window asks for, the way a person would. The file and the type come first. */
async function fill(
  user: User,
  type: 'Invoice' | 'Credit memo',
  v: { vendor: string; number: string; date: string; po?: string; total?: string; direct?: boolean; file?: File | null },
) {
  const d = dialog();
  // `file: null` keeps the file the test already gave (a scan, for one).
  if (v.file !== null)
    await user.upload(d.getByLabelText('Choose a file'), v.file ?? pdf(`${type === 'Invoice' ? 'invoice' : 'credit-memo'}.pdf`));
  await user.click(d.getByRole('radio', { name: type }));
  await user.type(d.getByLabelText('Vendor'), v.vendor);
  await user.type(d.getByLabelText(`${type} number`), v.number);
  fireEvent.change(d.getByLabelText(`${type} date`), { target: { value: v.date } });
  if (v.po) await user.type(d.getByLabelText('PO number (optional)'), v.po);
  // The total is required; most tests do not care what it is.
  const total = v.total ?? '10.00';
  if (total) await user.type(d.getByLabelText(type === 'Invoice' ? 'Total' : 'Amount'), total);
  if (v.direct) await user.click(d.getByRole('radio', { name: 'File directly' }));
}

export const fillInvoice = (user: User, v: Parameters<typeof fill>[2]) => fill(user, 'Invoice', v);
export const fillCreditMemo = (user: User, v: Parameters<typeof fill>[2]) => fill(user, 'Credit memo', v);
export const saveDocument = (user: User) => user.click(dialog().getByRole('button', { name: 'Save' }));
export const openAddDocument = (user: User) => user.click(screen.getByRole('button', { name: 'Add document' }));

/** A scanned page as the stand-in scanner makes it (the real scanner draws on a canvas, which these tests do not have). */
export function standInPage(source: File) {
  return {
    id: `page-${source.name}-${Math.random().toString(36).slice(2)}`,
    source,
    jpeg: new Uint8Array([1, 2, 3]),
    width: 1500,
    height: 2000,
    turn: 0 as const,
    thumbnail: 'data:image/jpeg;base64,AA==',
    corners: { tl: { x: 0.1, y: 0.1 }, tr: { x: 0.9, y: 0.1 }, br: { x: 0.9, y: 0.9 }, bl: { x: 0.1, y: 0.9 } },
    use: 'page' as const,
    hint: null,
  };
}

export const photo = (name = 'page.jpg') => new File([name], name, { type: 'image/jpeg' });

/** Opens Scan pages, adds `count` photos, and chooses Use these pages. Needs the stand-in scanner (vi.mock) in the test file. */
export async function scanPages(user: User, count = 1) {
  await user.click(dialog().getByRole('button', { name: 'Scan with camera' }));
  const box = await dialog().findByLabelText('Add photos already taken');
  await user.upload(
    box,
    Array.from({ length: count }, (_, i) => photo(`page-${i + 1}.jpg`)),
  );
  await dialog().findByText(`Page ${count} of ${count}`);
  await user.click(dialog().getByRole('button', { name: 'Use these pages' }));
  await dialog().findByRole('button', { name: 'Change pages' });
}
