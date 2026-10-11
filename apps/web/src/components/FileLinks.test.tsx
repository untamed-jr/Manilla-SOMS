import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { ROUTER_FUTURE } from '../config.ts';
import { setStandalone } from '../standalone.ts';
import { bundleItem, makeDocument } from '../test/cabinet.ts';
import { BillRow } from './BillRow.tsx';
import { BundleRow } from './BundleRow.tsx';
import { DocumentRow } from './DocumentRow.tsx';
import { ReceiptsWaiting } from './ReceiptsWaiting.tsx';

afterEach(() => setStandalone(null));

function show(ui: ReactElement) {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter future={ROUTER_FUTURE}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

const noop = () => {};
const bill = makeDocument({ type: 'invoice', vendorName: 'Permobil', invoiceNumber: 'A1' });
const receipt = makeDocument({ type: 'receipt', vendorName: 'Permobil' });
const bundle = bundleItem();

/** Every place a stored file or bundle PDF is linked from, each with the link that opens it. */
const PLACES: { name: string; ui: () => ReactElement; link: () => HTMLElement; open?: () => Promise<void> }[] = [
  { name: 'a document', ui: () => <DocumentRow document={makeDocument()} canFile={false} />, link: () => screen.getByRole('link', { name: /document\.pdf|Other|Document/i }) },
  { name: 'an open bill (Open original)', ui: () => <BillRow bill={bill} canFile={false} ticked={false} onTick={noop} onFiled={noop} onSaved={noop} />, link: () => screen.getByRole('link', { name: /Open original/ }) },
  { name: 'a receipt waiting (Open original)', ui: () => <ReceiptsWaiting receipts={[receipt]} onAttach={noop} onSaved={noop} />, link: () => screen.getByRole('link', { name: /Open original/ }) },
  { name: 'a bundle PDF (Print or open)', ui: () => <BundleRow bundle={bundle.kind === 'bundle' ? bundle.bundle : (undefined as never)} canFile={false} canEdit={false} onSaved={noop} />, link: () => screen.getByRole('link', { name: /Print or open/ }) },
  {
    name: 'a document inside a bundle',
    ui: () => <BundleRow bundle={bundle.kind === 'bundle' ? bundle.bundle : (undefined as never)} canFile={false} canEdit={false} onSaved={noop} />,
    link: () => screen.getAllByRole('link').find((a) => a.getAttribute('href')?.includes('/api/documents/'))!,
    open: async () => void (await userEvent.setup().click(screen.getByRole('button', { name: /Permobil/ }))),
  },
];

describe.each(PLACES)('the link to $name', ({ ui, link, open }) => {
  it('opens in a new tab in a normal browser, without handing over the window', async () => {
    setStandalone(false);
    show(ui());
    await open?.();
    expect(link()).toHaveAttribute('target', '_blank');
    expect(link()).toHaveAttribute('rel', 'noopener noreferrer');
    expect(link()).toHaveTextContent(/opens in a new tab/);
  });

  it('opens in the same window in the iPhone app, so the person stays signed in', async () => {
    setStandalone(true);
    show(ui());
    await open?.();
    expect(link()).not.toHaveAttribute('target');
    expect(link()).toHaveAttribute('rel', 'noopener noreferrer');
    expect(link()).toHaveTextContent(/opens in this window/);
  });
});
