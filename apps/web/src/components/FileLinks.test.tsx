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
const bill = makeDocument({ type: 'invoice', vendorName: 'Palmwood', invoiceNumber: 'A1' });
const receipt = makeDocument({ type: 'receipt', vendorName: 'Palmwood' });
const bundle = bundleItem();
const part = makeDocument({
  type: 'invoice',
  vendorName: 'Palmwood',
  invoiceNumber: 'A2',
  originalName: 'bills, pages 3 to 4.pdf',
  splitFrom: { first: 3, last: 4, originalName: 'bills.pdf' },
});

/** Every place a stored file or bundle PDF is linked from, each with the link that opens it. */
const PLACES: { name: string; ui: () => ReactElement; link: () => HTMLElement; open?: () => Promise<void> }[] = [
  {
    name: 'a document',
    ui: () => <DocumentRow document={makeDocument()} canFile={false} />,
    link: () => screen.getByRole('link', { name: /document\.pdf|Other|Document/i }),
  },
  {
    name: 'the original of a split document',
    ui: () => <DocumentRow document={part} canFile />,
    link: () => screen.getByRole('link', { name: /Open the original/ }),
  },
  {
    name: 'an open bill (Open original)',
    ui: () => <BillRow bill={bill} canFile={false} ticked={false} onTick={noop} onFiled={noop} onSaved={noop} />,
    link: () => screen.getByRole('link', { name: /Open original/ }),
  },
  {
    name: 'a receipt waiting (Open original)',
    ui: () => <ReceiptsWaiting receipts={[receipt]} onAttach={noop} onSaved={noop} />,
    link: () => screen.getByRole('link', { name: /Open original/ }),
  },
  {
    name: 'a bundle PDF (Print or open)',
    ui: () => (
      <BundleRow bundle={bundle.kind === 'bundle' ? bundle.bundle : (undefined as never)} canFile={false} canEdit={false} onSaved={noop} />
    ),
    link: () => screen.getByRole('link', { name: /Print or open/ }),
  },
  {
    name: 'a document inside a bundle',
    ui: () => (
      <BundleRow bundle={bundle.kind === 'bundle' ? bundle.bundle : (undefined as never)} canFile={false} canEdit={false} onSaved={noop} />
    ),
    link: () => screen.getAllByRole('link').find((a) => a.getAttribute('href')?.includes('/api/documents/'))!,
    open: async () => void (await userEvent.setup().click(screen.getByRole('button', { name: /Palmwood/ }))),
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

describe('a document split from a PDF', () => {
  it('says which pages of which file it was made from, and opens the original', () => {
    show(<DocumentRow document={part} canFile />);
    expect(screen.getByText('Made from pages 3 to 4 of bills.pdf')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Open the original/ })).toHaveAttribute('href', `/api/documents/${part.id}/original`);
  });

  it('tells a person who cannot file (a Viewer) where it was made from, but gives no link to the original', () => {
    show(<DocumentRow document={part} canFile={false} />);
    expect(screen.getByText('Made from pages 3 to 4 of bills.pdf')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Open the original/ })).not.toBeInTheDocument();
  });

  it('says nothing of the kind for a document that was not split', () => {
    show(<DocumentRow document={makeDocument()} canFile={false} />);
    expect(screen.queryByText(/Made from/)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Open the original/ })).not.toBeInTheDocument();
  });
});
