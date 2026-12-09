import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { Role } from '@manila/shared';
import { bundleItem, documentItem, type FakeFolder } from '../test/cabinet.ts';
import { renderApp } from '../test/render.tsx';
import { errorBody, makeUser, server, useFakeApi, type TestYear } from '../test/server.ts';

const FOLDER_ID = '00000000-0000-4000-8000-0000000a0001';
const BUNDLE_ID = '00000000-0000-4000-8000-0000000b0001';

/** A folder with a bundle (receipt dated Apr 20, two invoices), a permanent W-9, an unpaid direct invoice and a plain note. */
function palmwood(): FakeFolder {
  return {
    id: FOLDER_ID,
    year: 2026,
    title: 'Palmwood',
    vendorId: 'vendor-1',
    items: [
      bundleItem({
        id: BUNDLE_ID,
        folderId: FOLDER_ID,
        receiptDate: '2026-04-20',
        totalCents: 123456,
        receipts: [{ id: 'receipt-1', originalName: 'wire-receipt.pdf', docDate: '2026-04-20', totalCents: 123456 }],
        invoices: [
          { id: 'invoice-1', originalName: 'inv-100.pdf', invoiceNumber: 'INV-100', docDate: '2026-02-01', totalCents: 23456 },
          {
            id: 'invoice-2',
            originalName: 'inv-200.pdf',
            invoiceNumber: 'INV-200',
            docDate: '2026-03-02',
            poNumber: 'PO-9',
            totalCents: 100000,
          },
        ],
      }),
      documentItem(
        {
          id: 'direct-invoice',
          type: 'invoice',
          vendorName: 'Palmwood',
          invoiceNumber: 'INV-300',
          docDate: '2026-03-15',
          poNumber: 'PO-77',
          totalCents: 5,
          noPayment: true,
          originalName: 'inv-300.pdf',
          folderId: FOLDER_ID,
        },
        '2026-03-15',
      ),
      documentItem({ id: 'w9', permanent: true, originalName: 'w9.pdf', docDate: '2026-01-10', folderId: FOLDER_ID }, '2026-01-10'),
      documentItem({ id: 'note', originalName: 'meeting-notes.pdf', docDate: '2026-01-05', folderId: FOLDER_ID }, '2026-01-05'),
    ],
  };
}

async function openFolder(role: Role, folder: FakeFolder = palmwood(), extra: Parameters<typeof useFakeApi>[0] = {}) {
  const sent = useFakeApi({ user: makeUser(role), folders: [folder], openBills: 0, ...extra });
  const user = userEvent.setup();
  renderApp(`/folders/${folder.id}`);
  await screen.findByRole('heading', { name: new RegExp(folder.title) });
  await waitFor(() => expect(screen.queryByText('Loading the folder…')).not.toBeInTheDocument());
  return { sent, user, folder };
}
const items = () => Array.from(screen.getByRole('list', { name: 'Items in this folder' }).children) as HTMLElement[];
const row = (name: RegExp | string) => {
  const found = items().find((li) => (typeof name === 'string' ? li.textContent?.includes(name) : name.test(li.textContent ?? '')));
  if (!found) throw new Error(`No row for ${String(name)}`);
  return within(found);
};
const file = (name = 'scan.pdf') => new File(['%PDF-1.4 test'], name, { type: 'application/pdf' });

describe('Folder page', () => {
  it('shows the folder name and a link back to its drawer', async () => {
    await openFolder('filer');
    expect(screen.getByRole('heading', { level: 1, name: 'Palmwood' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Back to the 2026 drawer/ })).toHaveAttribute('href', '/years/2026');
    expect(document.title).toBe('Palmwood - Manila');
  });

  it('lists items newest first with their tags in words', async () => {
    await openFolder('viewer');
    const rows = items();
    expect(rows).toHaveLength(4);
    // The server sends them newest first; the screen keeps that order.
    expect(rows[0]).toHaveTextContent('Paid');
    expect(rows[0]).toHaveTextContent('Palmwood');
    expect(rows[1]).toHaveTextContent('inv-300.pdf');
    expect(rows[1]).toHaveTextContent('No payment');
    expect(rows[2]).toHaveTextContent('w9.pdf');
    expect(rows[2]).toHaveTextContent('Permanent');
    expect(rows[3]).toHaveTextContent('meeting-notes.pdf');
    expect(rows[3]).not.toHaveTextContent(/Paid|No payment|Permanent/);
  });

  it("shows a document's type, vendor, invoice number, date, PO and amount, with money in dollars", async () => {
    await openFolder('filer');
    const r = row('inv-300.pdf');
    expect(r.getByText('Invoice')).toBeInTheDocument();
    expect(r.getByText('Palmwood')).toBeInTheDocument();
    const number = r.getByText('INV-300');
    expect(number.className).toContain('mono');
    expect(r.getByText('Mar 15, 2026')).toBeInTheDocument();
    expect(r.getByText('PO-77').className).toContain('mono');
    expect(r.getByText('$0.05').className).toContain('mono');
  });

  it("opens a document's original in a new tab", async () => {
    await openFolder('viewer');
    const link = row('meeting-notes.pdf').getByRole('link', { name: /meeting-notes\.pdf/ });
    expect(link).toHaveAttribute('href', '/api/documents/note/file');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
  });

  it('shows a bundle closed, with its total, until it is opened', async () => {
    await openFolder('filer');
    const r = row('Paid');
    const toggle = r.getByRole('button', { name: /Palmwood/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(r.getByText('$1,234.56')).toBeInTheDocument();
    expect(r.getByText(/2 invoices/)).toBeInTheDocument();
    expect(r.queryByRole('link', { name: /wire-receipt/ })).not.toBeInTheDocument();
  });

  it('expands a bundle to the receipt first, then the invoices, each opening its own file', async () => {
    const { user } = await openFolder('viewer');
    const r = row('Paid');
    await user.click(r.getByRole('button', { name: /Palmwood/ }));
    expect(r.getByRole('button', { name: /Palmwood/ })).toHaveAttribute('aria-expanded', 'true');
    const links = r.getAllByRole('link').filter((a) => a.getAttribute('href')?.endsWith('/file'));
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/api/documents/receipt-1/file',
      '/api/documents/invoice-1/file',
      '/api/documents/invoice-2/file',
    ]);
    for (const a of links) {
      expect(a).toHaveAttribute('target', '_blank');
      expect(a.getAttribute('rel')).toContain('noopener');
    }
    expect(r.getByText('Receipt')).toBeInTheDocument();
    expect(r.getAllByText('Invoice')).toHaveLength(2);
    await user.click(r.getByRole('button', { name: /Palmwood/ }));
    expect(r.queryByRole('link', { name: /wire-receipt/ })).not.toBeInTheDocument();
  });

  it('opens a bundle with a credit memo as receipts, then credit memos, then invoices, and counts both on its line', async () => {
    const folder: FakeFolder = {
      id: FOLDER_ID,
      year: 2027,
      title: 'Palmwood',
      vendorId: 'vendor-1',
      items: [
        bundleItem({
          id: BUNDLE_ID,
          folderId: FOLDER_ID,
          year: 2027,
          receiptDate: '2027-01-14',
          totalCents: 400050,
          receipts: [{ id: 'receipt-1', originalName: 'wire.pdf', docDate: '2027-01-14', totalCents: 400050 }],
          creditMemos: [{ id: 'credit-1', originalName: 'cm-7.pdf', invoiceNumber: 'CM-7', docDate: '2026-12-20', totalCents: -50000 }],
          invoices: [
            { id: 'invoice-1', originalName: 'inv-100.pdf', invoiceNumber: 'INV-100', docDate: '2026-12-01', totalCents: 250050 },
            { id: 'invoice-2', originalName: 'inv-200.pdf', invoiceNumber: 'INV-200', docDate: '2026-12-02', totalCents: 200000 },
          ],
        }),
      ],
    };
    const { user } = await openFolder('viewer', folder);
    const r = row('Paid');
    expect(r.getByText('2 invoices, 1 credit memo')).toBeInTheDocument();
    await user.click(r.getByRole('button', { name: /Palmwood/ }));
    const list = within(r.getByRole('list', { name: 'Receipts, credit memos and invoices in this bundle' }));
    const links = list.getAllByRole('link').map((a) => a.getAttribute('href'));
    expect(links).toEqual([
      '/api/documents/receipt-1/file',
      '/api/documents/credit-1/file',
      '/api/documents/invoice-1/file',
      '/api/documents/invoice-2/file',
    ]);
    expect(list.getByText('Credit memo')).toBeInTheDocument();
    expect(list.getByText('-$500.00')).toHaveAttribute('aria-hidden', 'true');
    expect(list.getByText('credit of $500.00')).toHaveClass('sr-only');
  });

  it('offers the combined PDF to download and to print or open, to every role', async () => {
    await openFolder('viewer');
    const r = row('Paid');
    expect(r.getByRole('link', { name: 'Download bundle' })).toHaveAttribute('href', `/api/bundles/${BUNDLE_ID}/pdf?download=1`);
    const open = r.getByRole('link', { name: /Print or open/ });
    expect(open).toHaveAttribute('href', `/api/bundles/${BUNDLE_ID}/pdf`);
    expect(open).toHaveAttribute('target', '_blank');
    expect(open.getAttribute('rel')).toContain('noopener');
  });

  it('says so plainly when the folder is empty', async () => {
    await openFolder('filer', { id: FOLDER_ID, year: 2026, title: 'Empty one', items: [] });
    expect(screen.getByText('Nothing is filed in this folder yet.')).toBeInTheDocument();
  });

  it('shows the server message when the folder does not exist', async () => {
    useFakeApi({ user: makeUser('filer'), folders: [] });
    renderApp('/folders/00000000-0000-4000-8000-00000000dead');
    expect(await screen.findByRole('alert')).toHaveTextContent('That folder does not exist.');
  });

  describe('a viewer', () => {
    it('sees no upload, unfile, trash or Permanent toggle, but does see the Permanent tag', async () => {
      await openFolder('viewer');
      expect(screen.queryByRole('button', { name: 'Add document' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Unfile' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Move to Trash' })).not.toBeInTheDocument();
      expect(screen.queryByRole('checkbox', { name: 'Permanent' })).not.toBeInTheDocument();
      expect(row('w9.pdf').getByText('Permanent')).toBeInTheDocument();
    });

    it('cannot start an upload by dropping a file on the page', async () => {
      await openFolder('viewer');
      fireEvent.drop(screen.getByRole('heading', { level: 1 }), { dataTransfer: { files: [file()] } });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('shows a note instead of breaking when an amount from the server is not a valid number of cents', async () => {
    const f = palmwood();
    f.items!.push(documentItem({ id: 'bad', originalName: 'bad-amount.pdf', totalCents: 1.5, folderId: FOLDER_ID }, '2026-01-01'));
    await openFolder('viewer', f);
    expect(row('bad-amount.pdf').getByText('Amount unavailable')).toBeInTheDocument();
    expect(row('inv-300.pdf').getByText('$0.05')).toBeInTheDocument();
  });

  describe('Add document from a folder', () => {
    it('adds a chosen file into this folder as an other document', async () => {
      const { sent, user } = await openFolder('filer');
      await user.click(screen.getByRole('button', { name: 'Add document' }));
      const box = within(await screen.findByRole('dialog', { name: 'Add document' }));
      const input = box.getByLabelText('Choose a file');
      expect(input).toHaveAttribute('accept', expect.stringMatching(/pdf/));
      expect(input).toHaveAttribute('accept', expect.stringMatching(/heic/i));
      await user.upload(input, file('contract.pdf'));
      expect(box.getByText('contract.pdf')).toBeInTheDocument();
      await user.type(box.getByLabelText('What is it?'), '  Lease 2026 ');
      await user.click(box.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(sent.cabinet.uploads).toEqual([{ name: 'contract.pdf', meta: { kind: 'misc', folderId: FOLDER_ID, label: 'Lease 2026' } }]);
      // The list names it by what it is, not by the file name.
      expect(await screen.findByRole('link', { name: /Lease 2026/ })).toBeInTheDocument();
      expect(items()).toHaveLength(5);
    });

    it('shows the server message when a file is refused, and leaves the dialog open', async () => {
      const { sent, user } = await openFolder('filer');
      await user.click(screen.getByRole('button', { name: 'Add document' }));
      const box = within(await screen.findByRole('dialog'));
      // The accept hint only guides the picker; the server decides, so a person can still send anything.
      fireEvent.change(box.getByLabelText('Choose a file'), { target: { files: [new File(['hello'], 'notes.docx')] } });
      await user.type(box.getByLabelText('What is it?'), 'Notes');
      await user.click(box.getByRole('button', { name: 'Save' }));
      expect(await box.findByRole('alert')).toHaveTextContent('Only PDF, JPG, PNG and HEIC files can be stored.');
      expect(sent.cabinet.uploads).toHaveLength(1);
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(items()).toHaveLength(4);
    });

    it('does not upload until a file is chosen', async () => {
      const { sent, user } = await openFolder('filer');
      await user.click(screen.getByRole('button', { name: 'Add document' }));
      expect(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save' })).toBeDisabled();
      expect(sent.cabinet.uploads).toEqual([]);
    });

    it('asks "What is it?", with suggestions, and will not upload without an answer', async () => {
      const { sent, user } = await openFolder('filer');
      await user.click(screen.getByRole('button', { name: 'Add document' }));
      const box = within(await screen.findByRole('dialog'));
      const what = box.getByLabelText('What is it?');
      expect(what).toBeRequired();
      expect(what).toHaveAttribute('maxlength', '80');
      const options = Array.from(document.querySelectorAll('datalist option')).map((o) => o.getAttribute('value'));
      expect(options).toEqual(['W-9', 'Contract', 'Statement', 'Misc']);
      expect(what).toHaveAttribute('list', document.querySelector('datalist')!.id);
      await user.upload(box.getByLabelText('Choose a file'), file('w9.pdf'));
      expect(box.getByRole('button', { name: 'Save' })).toBeDisabled();
      await user.type(what, '   ');
      expect(box.getByRole('button', { name: 'Save' })).toBeDisabled();
      await user.type(what, 'W-9');
      expect(box.getByRole('button', { name: 'Save' })).toBeEnabled();
      expect(sent.cabinet.uploads).toEqual([]);
    });

    it('shows the server message when the year is closed', async () => {
      const years: TestYear[] = [{ year: 2026, status: 'closed', folderCount: 1 }];
      const { user } = await openFolder('filer', palmwood(), { years });
      await user.click(screen.getByRole('button', { name: 'Add document' }));
      const box = within(await screen.findByRole('dialog'));
      await user.upload(box.getByLabelText('Choose a file'), file());
      await user.type(box.getByLabelText('What is it?'), 'Lease');
      await user.click(box.getByRole('button', { name: 'Save' }));
      expect(await box.findByRole('alert')).toHaveTextContent('2026 is closed.');
    });

    it('opens the dialog with the file already chosen when one is dropped on the page', async () => {
      const { sent, user } = await openFolder('admin');
      fireEvent.drop(screen.getByRole('heading', { level: 1 }), { dataTransfer: { files: [file('dropped.pdf')] } });
      const box = within(await screen.findByRole('dialog', { name: 'Add document' }));
      expect(box.getByText('dropped.pdf')).toBeInTheDocument();
      expect(sent.cabinet.uploads).toEqual([]); // nothing is sent until the person says Save
      await user.type(box.getByLabelText('What is it?'), 'Dropped');
      await user.click(box.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(sent.cabinet.uploads).toHaveLength(1));
    });

    it('ignores a drop that carries no file', async () => {
      await openFolder('filer');
      fireEvent.drop(screen.getByRole('heading', { level: 1 }), { dataTransfer: { files: [] } });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('does not open a second dialog for a drop inside the one that is open; the open one takes the file', async () => {
      const { user } = await openFolder('filer');
      await user.click(screen.getByRole('button', { name: 'Add document' }));
      const box = await screen.findByRole('dialog');
      fireEvent.drop(within(box).getByRole('heading', { name: 'Add document' }), { dataTransfer: { files: [file('stray.pdf')] } });
      expect(screen.getAllByRole('dialog')).toHaveLength(1);
      expect(within(box).getByText('stray.pdf')).toBeInTheDocument();
    });

    it("takes a file dropped on the dialog's drop area", async () => {
      const { user } = await openFolder('filer');
      await user.click(screen.getByRole('button', { name: 'Add document' }));
      const box = within(await screen.findByRole('dialog'));
      fireEvent.drop(box.getByText(/Drop a file here/), { dataTransfer: { files: [file('from-drop.pdf')] } });
      expect(box.getByText('from-drop.pdf')).toBeInTheDocument();
      await user.type(box.getByLabelText('What is it?'), 'Dropped');
      expect(box.getByRole('button', { name: 'Save' })).toBeEnabled();
    });
  });

  describe('names and tags', () => {
    function mixed(): FakeFolder {
      const f = palmwood();
      f.items!.unshift(
        documentItem(
          {
            id: 'cm',
            type: 'credit_memo',
            vendorName: 'Palmwood',
            invoiceNumber: 'CM-7',
            docDate: '2026-05-02',
            totalCents: -25000,
            noPayment: true,
            noPaymentReason: { code: 'card_refund' },
            originalName: 'cm-7.pdf',
            folderId: FOLDER_ID,
          },
          '2026-05-02',
        ),
        documentItem({ id: 'lease', label: 'Lease 2026', originalName: 'scan0042.pdf', folderId: FOLDER_ID }, '2026-04-01'),
        documentItem({ id: 'old', originalName: 'old-scan.pdf', folderId: FOLDER_ID }, '2026-04-01'),
        documentItem(
          {
            id: 'zero',
            type: 'invoice',
            vendorName: 'Palmwood',
            invoiceNumber: 'INV-400',
            docDate: '2026-04-02',
            totalCents: 12000,
            noPayment: true,
            noPaymentReason: { code: 'other', text: 'Vendor error' },
            originalName: 'inv-400.pdf',
            folderId: FOLDER_ID,
          },
          '2026-04-02',
        ),
      );
      return f;
    }

    it('names an other document by its label and an older one by its file name', async () => {
      await openFolder('viewer', mixed());
      const lease = row('Lease 2026');
      expect(lease.getByRole('link', { name: /Lease 2026/ })).toHaveAttribute('href', '/api/documents/lease/file');
      expect(lease.getByText('Other document')).toBeInTheDocument();
      expect(lease.queryByText('scan0042.pdf')).not.toBeInTheDocument();
      expect(row('old-scan.pdf').getByRole('link', { name: /old-scan\.pdf/ })).toBeInTheDocument();
    });

    it('shows a credit memo with its number, date, amount below zero and the reason it was filed away', async () => {
      await openFolder('viewer', mixed());
      const cm = row('cm-7.pdf');
      expect(cm.getByText('Credit memo')).toBeInTheDocument();
      expect(cm.getByText('Credit memo number')).toBeInTheDocument();
      expect(cm.getByText('CM-7')).toHaveClass('mono');
      expect(cm.getByText('Credit memo date')).toBeInTheDocument();
      expect(cm.getByText('May 2, 2026')).toBeInTheDocument();
      expect(cm.getByText('-$250.00')).toBeInTheDocument();
      expect(cm.getByText('No payment: refunded to our credit card', { selector: '.tag' })).toBeInTheDocument();
    });

    it('shows the typed reason beside the tag, and a plain "No payment" when there is none', async () => {
      await openFolder('viewer', mixed());
      expect(row('inv-400.pdf').getByText('No payment: Vendor error', { selector: '.tag' })).toBeInTheDocument();
      expect(row('inv-300.pdf').getByText('No payment', { selector: '.tag' })).toBeInTheDocument();
    });

    it('moves a credit memo to the Trash by name', async () => {
      const { user } = await openFolder('filer', mixed());
      await user.click(row('cm-7.pdf').getByRole('button', { name: 'Move to Trash' }));
      expect(await screen.findByText('Move "cm-7.pdf" to the Trash? You can restore it from the Trash.')).toBeInTheDocument();
    });

    it('names an other document by its label when asking to move it to the Trash', async () => {
      const { user } = await openFolder('filer', mixed());
      await user.click(row('Lease 2026').getByRole('button', { name: 'Move to Trash' }));
      expect(await screen.findByText('Move "Lease 2026" to the Trash? You can restore it from the Trash.')).toBeInTheDocument();
    });
  });

  describe('unfile', () => {
    it('asks first, and Cancel does nothing', async () => {
      const { sent, user } = await openFolder('filer');
      await user.click(row('Paid').getByRole('button', { name: 'Unfile' }));
      const box = within(await screen.findByRole('dialog'));
      expect(
        box.getByText('Unfile this bundle? Its invoices go back to Open Bills and its receipt goes to Receipts waiting.'),
      ).toBeInTheDocument();
      await user.click(box.getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(sent.cabinet.unfiled).toEqual([]);
      expect(items()).toHaveLength(4);
    });

    it('says where credit memos and several receipts go', async () => {
      const folder = palmwood();
      folder.items![0] = bundleItem({
        id: BUNDLE_ID,
        folderId: FOLDER_ID,
        receipts: [
          { docDate: '2026-04-20', totalCents: 1000 },
          { docDate: '2026-04-21', totalCents: 500 },
        ],
        creditMemos: [{ invoiceNumber: 'CM-1', docDate: '2026-04-01', totalCents: -500 }],
        invoices: [{ invoiceNumber: 'INV-1', docDate: '2026-04-01', totalCents: 2000 }],
      });
      const { user } = await openFolder('filer', folder);
      await user.click(row('Paid').getByRole('button', { name: 'Unfile' }));
      const box = within(await screen.findByRole('dialog'));
      expect(
        box.getByText('Unfile this bundle? Its invoices and credit memos go back to Open Bills and its receipts go to Receipts waiting.'),
      ).toBeInTheDocument();
    });

    it('unfiles the bundle on confirm and takes it off the page', async () => {
      const { sent, user } = await openFolder('admin');
      await user.click(row('Paid').getByRole('button', { name: 'Unfile' }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Unfile bundle' }));
      await waitFor(() => expect(items()).toHaveLength(3));
      expect(sent.cabinet.unfiled).toEqual([BUNDLE_ID]);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('shows the server message when it refuses', async () => {
      const years: TestYear[] = [{ year: 2026, status: 'closed', folderCount: 1 }];
      const { user } = await openFolder('filer', palmwood(), { years });
      await user.click(row('Paid').getByRole('button', { name: 'Unfile' }));
      const box = within(await screen.findByRole('dialog'));
      await user.click(box.getByRole('button', { name: 'Unfile bundle' }));
      expect(await box.findByRole('alert')).toHaveTextContent('2026 is closed.');
      expect(items()).toHaveLength(4);
    });
  });

  describe('Move to Trash', () => {
    it('asks first, and Cancel does nothing', async () => {
      const { sent, user } = await openFolder('filer');
      await user.click(row('meeting-notes.pdf').getByRole('button', { name: 'Move to Trash' }));
      const box = within(await screen.findByRole('dialog'));
      expect(box.getByText(/Move "meeting-notes\.pdf" to the Trash\?/)).toBeInTheDocument();
      await user.click(box.getByRole('button', { name: 'Cancel' }));
      expect(sent.cabinet.trashed).toEqual([]);
      expect(items()).toHaveLength(4);
    });

    it('moves the document to the Trash on confirm', async () => {
      const { sent, user } = await openFolder('filer');
      await user.click(row('meeting-notes.pdf').getByRole('button', { name: 'Move to Trash' }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Move to Trash' }));
      await waitFor(() => expect(items()).toHaveLength(3));
      expect(sent.cabinet.trashed).toEqual(['note']);
    });

    it('is not offered on the documents inside a bundle', async () => {
      const { user } = await openFolder('admin');
      await user.click(row('Paid').getByRole('button', { name: /Palmwood/ }));
      expect(row('Paid').queryByRole('button', { name: 'Move to Trash' })).not.toBeInTheDocument();
      expect(row('Paid').queryByRole('checkbox', { name: 'Permanent' })).not.toBeInTheDocument();
    });
  });

  describe('Permanent toggle', () => {
    it('is offered to a filer on a misc document only', async () => {
      await openFolder('filer');
      expect(row('meeting-notes.pdf').getByRole('checkbox', { name: 'Permanent' })).not.toBeChecked();
      expect(row('w9.pdf').getByRole('checkbox', { name: 'Permanent' })).toBeChecked();
      expect(within(items()[1]!).queryByRole('checkbox', { name: 'Permanent' })).not.toBeInTheDocument();
    });

    it('tags a document Permanent at once, with no question and no flag', async () => {
      const { sent, user } = await openFolder('filer');
      await user.click(row('meeting-notes.pdf').getByRole('checkbox', { name: 'Permanent' }));
      await waitFor(() => expect(row('meeting-notes.pdf').getByText('Permanent', { selector: '.tag' })).toBeInTheDocument());
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(sent.cabinet.permanentPosted).toEqual([{ id: 'note', body: { permanent: true } }]);
      expect(sent.cabinet.documentsPatched).toEqual([]);
    });

    it('asks twice before removing the tag and sends only after the second yes', async () => {
      const { sent, user } = await openFolder('admin');
      await user.click(row('w9.pdf').getByRole('checkbox', { name: 'Permanent' }));
      const first = within(await screen.findByRole('dialog', { name: 'Remove the Permanent tag?' }));
      expect(first.getByText('This document will stop appearing in later years.')).toBeInTheDocument();
      expect(sent.cabinet.permanentPosted).toEqual([]);
      await user.click(first.getByRole('button', { name: 'Continue' }));
      const second = within(await screen.findByRole('dialog', { name: 'Are you sure?' }));
      expect(second.getByText('Remove the Permanent tag from "w9.pdf"?')).toBeInTheDocument();
      expect(sent.cabinet.permanentPosted).toEqual([]);
      expect(row('w9.pdf').getByRole('checkbox', { name: 'Permanent' })).toBeChecked();
      await user.click(second.getByRole('button', { name: 'Remove the tag' }));
      await waitFor(() => expect(row('w9.pdf').queryByText('Permanent', { selector: '.tag' })).not.toBeInTheDocument());
      expect(sent.cabinet.permanentPosted).toEqual([{ id: 'w9', body: { permanent: false, confirmRemovePermanent: true } }]);
      expect(sent.cabinet.documentsPatched).toEqual([]);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('Cancel at the first question sends nothing and the tag stays', async () => {
      const { sent, user } = await openFolder('admin');
      await user.click(row('w9.pdf').getByRole('checkbox', { name: 'Permanent' }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(sent.cabinet.permanentPosted).toEqual([]);
      expect(row('w9.pdf').getByRole('checkbox', { name: 'Permanent' })).toBeChecked();
    });

    it('Cancel at the second question sends nothing, the tag stays, and asking again starts from the first question', async () => {
      const { sent, user } = await openFolder('admin');
      await user.click(row('w9.pdf').getByRole('checkbox', { name: 'Permanent' }));
      await user.click(
        within(await screen.findByRole('dialog', { name: 'Remove the Permanent tag?' })).getByRole('button', { name: 'Continue' }),
      );
      await user.click(within(await screen.findByRole('dialog', { name: 'Are you sure?' })).getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(sent.cabinet.permanentPosted).toEqual([]);
      expect(row('w9.pdf').getByRole('checkbox', { name: 'Permanent' })).toBeChecked();
      await user.click(row('w9.pdf').getByRole('checkbox', { name: 'Permanent' }));
      expect(await screen.findByRole('dialog', { name: 'Remove the Permanent tag?' })).toBeInTheDocument();
    });

    it('is offered in a closed year, where it adds and removes the tag', async () => {
      const years: TestYear[] = [{ year: 2026, status: 'closed', folderCount: 1 }];
      const { sent, user } = await openFolder('filer', palmwood(), { years });
      await user.click(row('meeting-notes.pdf').getByRole('checkbox', { name: 'Permanent' }));
      await waitFor(() => expect(row('meeting-notes.pdf').getByText('Permanent', { selector: '.tag' })).toBeInTheDocument());
      await user.click(row('w9.pdf').getByRole('checkbox', { name: 'Permanent' }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Continue' }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove the tag' }));
      await waitFor(() => expect(row('w9.pdf').queryByText('Permanent', { selector: '.tag' })).not.toBeInTheDocument());
      expect(sent.cabinet.permanentPosted.map((p) => p.body)).toEqual([
        { permanent: true },
        { permanent: false, confirmRemovePermanent: true },
      ]);
    });

    it('shows the server message when it refuses and keeps the second question open', async () => {
      const { user } = await openFolder('admin');
      server.use(http.post('/api/documents/:id/permanent', () => errorBody('FORBIDDEN', 'You do not have permission to do that.', 403)));
      await user.click(row('w9.pdf').getByRole('checkbox', { name: 'Permanent' }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Continue' }));
      const second = within(await screen.findByRole('dialog', { name: 'Are you sure?' }));
      await user.click(second.getByRole('button', { name: 'Remove the tag' }));
      expect(await second.findByRole('alert')).toHaveTextContent('You do not have permission to do that.');
      expect(row('w9.pdf').getByRole('checkbox', { name: 'Permanent' })).toBeChecked();
      // The refusal is told once, inside the question, not again under the row.
      expect(document.querySelectorAll('[role="alert"]')).toHaveLength(1);
      expect(row('w9.pdf').queryByRole('alert', { hidden: true })).not.toBeInTheDocument();
    });

    it('shows a refused removal nowhere once the question is cancelled', async () => {
      const { user } = await openFolder('admin');
      server.use(http.post('/api/documents/:id/permanent', () => errorBody('FORBIDDEN', 'You do not have permission to do that.', 403)));
      await user.click(row('w9.pdf').getByRole('checkbox', { name: 'Permanent' }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Continue' }));
      const second = within(await screen.findByRole('dialog', { name: 'Are you sure?' }));
      await user.click(second.getByRole('button', { name: 'Remove the tag' }));
      await second.findByRole('alert');
      await user.click(second.getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(document.querySelectorAll('[role="alert"]')).toHaveLength(0);
      expect(row('w9.pdf').getByRole('checkbox', { name: 'Permanent' })).toBeChecked();
    });

    it('shows the server message when tagging is refused, and the tag stays off', async () => {
      const { user } = await openFolder('filer');
      server.use(http.post('/api/documents/:id/permanent', () => errorBody('FORBIDDEN', 'You do not have permission to do that.', 403)));
      await user.click(row('meeting-notes.pdf').getByRole('checkbox', { name: 'Permanent' }));
      expect(await row('meeting-notes.pdf').findByRole('alert')).toHaveTextContent('You do not have permission to do that.');
      expect(row('meeting-notes.pdf').getByRole('checkbox', { name: 'Permanent' })).not.toBeChecked();
    });
  });

  describe('Edit details and the list of years', () => {
    const editButtons = () => screen.queryAllByRole('button', { name: /Edit details/ });

    it('is offered when the year is open', async () => {
      await openFolder('filer');
      expect(editButtons().length).toBeGreaterThan(0);
    });

    it('is not offered while the list of years is still loading, and appears once it says the year is open', async () => {
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      const f = palmwood();
      useFakeApi({ user: makeUser('filer'), folders: [f], openBills: 0 });
      server.use(
        http.get('/api/years', async () => {
          await held;
          return HttpResponse.json([{ year: 2026, status: 'open', folderCount: 1 }]);
        }),
      );
      renderApp(`/folders/${f.id}`);
      await screen.findByRole('heading', { name: /Palmwood/ });
      await waitFor(() => expect(screen.queryByText('Loading the folder…')).not.toBeInTheDocument());
      expect(editButtons()).toHaveLength(0);
      release();
      await waitFor(() => expect(editButtons().length).toBeGreaterThan(0));
    });

    it('is not offered when the list of years could not be loaded, though the folder still shows', async () => {
      await openFolder('admin', palmwood(), { years: 'error' });
      expect(screen.getByRole('list', { name: 'Items in this folder' })).toBeInTheDocument();
      await waitFor(() => expect(editButtons()).toHaveLength(0));
      expect(editButtons()).toHaveLength(0);
    });

    it('is not offered when the year is not in the list at all', async () => {
      await openFolder('filer', palmwood(), { years: [{ year: 2025, status: 'open', folderCount: 1 }] });
      expect(editButtons()).toHaveLength(0);
    });
  });
});
