import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Question } from './components/FlowQuestions.tsx';
import { dialog, openAddDocument, pdf } from './test/addDocument.ts';
import type { FakeFolder } from './test/cabinet.ts';
import { renderApp } from './test/render.tsx';
import { makeUser, useFakeApi } from './test/server.ts';

/**
 * Which keyboard a phone offers for each box (spec: nothing about what is accepted changes; these are hints to the
 * phone only). A box is described by the attributes a phone reads.
 */
type Hints = {
  inputmode?: string;
  autocapitalize?: string;
  autocorrect?: string;
  spellcheck?: string;
  enterkeyhint?: string;
  type?: string;
};
const hintsOf = (box: HTMLElement): Hints => ({
  inputmode: box.getAttribute('inputmode') ?? undefined,
  autocapitalize: box.getAttribute('autocapitalize') ?? undefined,
  autocorrect: box.getAttribute('autocorrect') ?? undefined,
  spellcheck: box.getAttribute('spellcheck') ?? undefined,
  enterkeyhint: box.getAttribute('enterkeyhint') ?? undefined,
  type: box.getAttribute('type') ?? undefined,
});
const expectHints = (box: HTMLElement, want: Hints) => expect(hintsOf(box)).toMatchObject(want);

const BILLS = [{ vendorName: 'Palmwood', invoiceNumber: 'INV-100', docDate: '2026-12-18', totalCents: 421000, poNumber: 'PO-1' }];
const FOLDERS = (): FakeFolder[] => [{ id: 'pm-2026', year: 2026, title: 'Palmwood', vendorId: 'v-pm', items: [] }];

async function openAddDocumentOn(type: string) {
  useFakeApi({ user: makeUser('filer'), openBills: BILLS, folders: FOLDERS() });
  const user = userEvent.setup();
  renderApp('/open-bills');
  await screen.findByText(/Showing \d+ of \d+ open bills/);
  await openAddDocument(user);
  await user.upload(dialog().getByLabelText('Choose a file'), pdf());
  await user.click(dialog().getByRole('radio', { name: type }));
  return user;
}

const VENDOR: Hints = { autocapitalize: 'words', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'next' };
const NUMBER: Hints = { inputmode: 'text', autocapitalize: 'characters', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'next' };
const SEARCH: Hints = { enterkeyhint: 'search', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false' };

describe('Add document', () => {
  it('asks for words in the vendor box and never autocorrects it', async () => {
    await openAddDocumentOn('Invoice');
    expectHints(dialog().getByLabelText('Vendor'), VENDOR);
  });

  it.each([
    ['Invoice', 'Invoice number'],
    ['Invoice', 'PO number (optional)'],
    ['Credit memo', 'Credit memo number'],
    ['Credit memo', 'PO number (optional)'],
  ])('turns off autocorrect and asks for capitals in the %s box "%s"', async (type, label) => {
    await openAddDocumentOn(type);
    expectHints(dialog().getByLabelText(label), NUMBER);
  });

  it("keeps dates as the phone's own date picker", async () => {
    await openAddDocumentOn('Invoice');
    expect(dialog().getByLabelText('Invoice date')).toHaveAttribute('type', 'date');
  });

  it.each([
    ['Invoice', 'Total', 'decimal'],
    ['Receipt', 'Amount', 'decimal'],
    ['Credit memo', 'Amount', 'text'],
  ])('keeps the %s amount box "%s" on the %s keyboard', async (type, label, mode) => {
    await openAddDocumentOn(type);
    expectHints(dialog().getByLabelText(label, { exact: true }), { inputmode: mode });
  });

  it('keeps tidying an amount when the box is left', async () => {
    const user = await openAddDocumentOn('Invoice');
    const total = dialog().getByLabelText('Total', { exact: true });
    await user.type(total, '11');
    await user.tab();
    expect(total).toHaveValue('11.00');
  });

  it('asks for words in What is it? and never autocorrects it', async () => {
    await openAddDocumentOn('Other document');
    expectHints(dialog().getByLabelText('What is it?'), { autocapitalize: 'words', autocorrect: 'off' });
  });

  it('does not save when Enter is pressed in a box', async () => {
    useFakeApi({ user: makeUser('filer'), openBills: BILLS, folders: FOLDERS() });
    const user = userEvent.setup();
    const sent = useFakeApi({ user: makeUser('filer'), openBills: BILLS, folders: FOLDERS() });
    renderApp('/open-bills');
    await screen.findByText(/Showing \d+ of \d+ open bills/);
    await openAddDocument(user);
    await user.upload(dialog().getByLabelText('Choose a file'), pdf());
    await user.click(dialog().getByRole('radio', { name: 'Invoice' }));
    await user.type(dialog().getByLabelText('Vendor'), 'Palmwood');
    await user.type(dialog().getByLabelText('Invoice number'), 'INV-9');
    fireEvent.change(dialog().getByLabelText('Invoice date'), { target: { value: '2026-12-31' } });
    await user.type(dialog().getByLabelText('Total', { exact: true }), '5.00{Enter}');
    await user.type(dialog().getByLabelText('PO number (optional)'), 'PO-9{Enter}');
    expect(sent.cabinet.uploads).toEqual([]);
    expect(screen.getByRole('dialog', { name: 'Add document' })).toBeInTheDocument();
    // Save is still a plain button that does the saving.
    expect(dialog().getByRole('button', { name: 'Save' })).toHaveAttribute('type', 'button');
  });
});

describe('Edit details', () => {
  async function openEdit() {
    useFakeApi({ user: makeUser('filer'), openBills: BILLS, folders: FOLDERS() });
    const user = userEvent.setup();
    renderApp('/open-bills');
    await screen.findByText(/Showing \d+ of \d+ open bills/);
    await user.click(screen.getByRole('button', { name: /^Edit details/ }));
    return user;
  }

  it('gives the vendor, number and PO boxes the same keyboards as Add document', async () => {
    await openEdit();
    expectHints(dialog().getByLabelText('Vendor'), VENDOR);
    expectHints(dialog().getByLabelText('Invoice number'), NUMBER);
    expectHints(dialog().getByLabelText('PO number (optional)'), NUMBER);
    expectHints(dialog().getByLabelText('Total'), { inputmode: 'decimal' });
    expect(dialog().getByLabelText('Invoice date')).toHaveAttribute('type', 'date');
  });

  it('does not save when Enter is pressed in a box', async () => {
    const user = await openEdit();
    await user.type(dialog().getByLabelText('Invoice number'), 'X{Enter}');
    await user.type(dialog().getByLabelText('PO number (optional)'), 'Y{Enter}');
    expect(screen.getByRole('dialog', { name: 'Edit details' })).toBeInTheDocument();
    expect(dialog().getByRole('button', { name: 'Save' })).toHaveAttribute('type', 'button');
  });
});

describe('the Why? reason box', () => {
  it('asks for sentences', async () => {
    const user = userEvent.setup();
    render(
      <Question
        asked={{ code: 'FILE_WITH_AMOUNT', message: 'Are you sure?', details: {} }}
        pending={false}
        error={null}
        answer={() => {}}
        back={() => {}}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Yes, file it' }));
    await user.click(screen.getByRole('radio', { name: 'Other' }));
    expectHints(within(screen.getByRole('dialog')).getByLabelText('Reason'), { autocapitalize: 'sentences' });
  });
});

describe('search boxes', () => {
  it('offers Search on the keyboard in Find an open bill', async () => {
    useFakeApi({ user: makeUser('filer'), openBills: BILLS });
    renderApp('/open-bills');
    expectHints(await screen.findByRole('searchbox', { name: 'Find an open bill' }), SEARCH);
  });

  it('offers Search on the keyboard in Find a vendor folder', async () => {
    useFakeApi({ user: makeUser('filer'), openBills: 0, folders: FOLDERS() });
    renderApp('/years/2026');
    expectHints(await screen.findByRole('searchbox', { name: 'Find a vendor folder' }), SEARCH);
  });
});

describe('names of people and folders', () => {
  it('keeps the username box lower case and uncorrected on Sign in', async () => {
    useFakeApi({});
    renderApp('/login');
    expectHints(await screen.findByLabelText('Username'), { autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false' });
  });

  it('keeps the username box lower case and uncorrected when adding a user', async () => {
    useFakeApi({ user: makeUser('admin'), openBills: 0, admin: { users: [], addressesPaused: false } });
    const user = userEvent.setup();
    renderApp('/users');
    await user.click(await screen.findByRole('button', { name: 'Add user' }));
    expectHints(within(screen.getByRole('dialog')).getByLabelText('Username'), {
      autocapitalize: 'none',
      autocorrect: 'off',
      spellcheck: 'false',
    });
  });

  it('asks for words in the folder name box of New folder', async () => {
    useFakeApi({ user: makeUser('filer'), openBills: 0, folders: FOLDERS() });
    const user = userEvent.setup();
    renderApp('/years/2026');
    await user.click(await screen.findByRole('button', { name: '+ New folder' }));
    expectHints(within(screen.getByRole('dialog')).getByLabelText('Folder name'), { autocapitalize: 'words' });
  });

  it('asks for words in the folder name box of Rename', async () => {
    useFakeApi({ user: makeUser('filer'), openBills: 0, folders: FOLDERS() });
    const user = userEvent.setup();
    renderApp('/years/2026');
    await user.click(await screen.findByRole('button', { name: 'Options for Palmwood' }));
    await user.click(screen.getByRole('button', { name: 'Rename' }));
    expectHints(within(screen.getByRole('dialog')).getByLabelText('Folder name'), { autocapitalize: 'words' });
  });
});
