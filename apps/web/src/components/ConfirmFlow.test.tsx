import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { api } from '../api.ts';
import { errorBody, server } from '../test/server.ts';
import { useConfirmFlow, type ConfirmFlags } from './ConfirmFlow.tsx';

type Sent = { ids: string[]; flags: ConfirmFlags };

/** One button that sends a fixed list of ids, with whatever answers the flow has collected, to a scripted route. */
function Harness({ done }: { done: (r: string) => void }) {
  const flow = useConfirmFlow<string, string[]>(
    async (flags, ids) => (await api.post<{ ok: string }>('/api/test', { ids, ...flags })).ok,
    done,
  );
  return (
    <>
      <button type="button" onClick={() => flow.start(['a', 'b'])}>
        Go
      </button>
      {flow.error && <p role="alert">{flow.error.message}</p>}
      {flow.busy && <p role="status">busy</p>}
      {flow.dialog}
    </>
  );
}

/** The server fake: asks `questions` in order, each until a request carries one of its answering flags. */
function script(questions: { code: string; message: string; details?: unknown; answeredBy: string[] }[], folders: unknown[] = []) {
  const requests: Sent[] = [];
  server.use(
    http.post('/api/test', async ({ request }) => {
      const { ids, ...flags } = (await request.json()) as Sent & ConfirmFlags;
      requests.push({ ids, flags });
      const ask = questions.find((q) => !q.answeredBy.some((k) => (flags as Record<string, unknown>)[k]));
      return ask ? errorBody(ask.code, ask.message, 409, ask.details ?? null) : HttpResponse.json({ ok: 'filed' });
    }),
    http.get('/api/years/:year/folders', ({ request }) => {
      const archived = new URL(request.url).searchParams.get('archived') === 'true';
      return HttpResponse.json(folders.filter((f) => ((f as { archived: boolean }).archived ?? false) === archived));
    }),
  );
  return requests;
}

function renderHarness() {
  const done: string[] = [];
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Harness done={(r) => done.push(r)} />
    </QueryClientProvider>,
  );
  return { done, user: userEvent.setup() };
}
const dialog = () => within(screen.getByRole('dialog'));

const VENDOR = {
  code: 'VENDOR_NOT_FOUND',
  message: 'I don\'t know a vendor called "Palmwodo".',
  answeredBy: ['confirmNewVendor', 'vendorName'],
};
const folderMissing = (extra: Record<string, unknown> = {}) => ({
  code: 'FOLDER_NOT_FOUND',
  message: 'Palmwood has no folder in 2027 yet.',
  details: { vendorId: 'v1', vendorName: 'Palmwood', year: 2027, handMadeCandidates: [], ...extra },
  answeredBy: ['confirmCreateFolder', 'useFolderId'],
});
const ARCHIVED = {
  code: 'FOLDER_ARCHIVED',
  message: 'That folder is archived. Bring it back?',
  details: { folderId: 'f1', title: 'Palmwood', year: 2027 },
  answeredBy: ['confirmUnarchive'],
};
const MISMATCH = {
  code: 'AMOUNT_MISMATCH',
  message: 'The receipt says $10.00, but the bills you ticked come to $20.00. Attach anyway?',
  answeredBy: ['confirmAmountMismatch'],
};
const WITH_AMOUNT = {
  code: 'FILE_WITH_AMOUNT',
  message: 'Are you sure you want to file away an invoice with a dollar amount?',
  details: { type: 'invoice', totalCents: 1000 },
  answeredBy: ['confirmFileWithAmount'],
};

describe('useConfirmFlow', () => {
  it('sends the first request with no answer and finishes when the server asks nothing', async () => {
    const requests = script([]);
    const { done, user } = renderHarness();
    await user.click(screen.getByRole('button', { name: 'Go' }));
    await waitFor(() => expect(done).toEqual(['filed']));
    expect(requests).toEqual([{ ids: ['a', 'b'], flags: {} }]);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows another refusal as the server worded it, with no question', async () => {
    server.use(http.post('/api/test', () => errorBody('YEAR_CLOSED', '2026 is closed.', 409)));
    const { done, user } = renderHarness();
    await user.click(screen.getByRole('button', { name: 'Go' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('2026 is closed.');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(done).toEqual([]);
  });

  it('asks which vendor, with a button per suggestion, and resends the same ids with the chosen name only', async () => {
    const requests = script([
      {
        ...VENDOR,
        details: {
          typed: 'Palmwodo',
          suggestions: [
            { id: 'v1', name: 'Palmwood' },
            { id: 'v2', name: 'Palmwoode' },
          ],
        },
      },
    ]);
    const { done, user } = renderHarness();
    await user.click(screen.getByRole('button', { name: 'Go' }));
    expect(await screen.findByRole('heading', { name: 'Which vendor?' })).toBeInTheDocument();
    expect(dialog().getByText('I don\'t know a vendor called "Palmwodo".')).toBeInTheDocument();
    expect(dialog().getByText('Did you mean Palmwood or Palmwoode? Or create it as a new vendor?')).toBeInTheDocument();
    await user.click(dialog().getByRole('button', { name: 'Use Palmwood' }));
    await waitFor(() => expect(done).toEqual(['filed']));
    expect(requests).toEqual([
      { ids: ['a', 'b'], flags: {} },
      { ids: ['a', 'b'], flags: { vendorName: 'Palmwood' } },
    ]);
  });

  it('words the vendor question for one match and for none', async () => {
    script([{ ...VENDOR, details: { typed: 'Palmwodo', suggestions: [{ id: 'v1', name: 'Palmwood' }] } }]);
    const first = renderHarness();
    await first.user.click(screen.getByRole('button', { name: 'Go' }));
    expect(await screen.findByText('Did you mean Palmwood? Or create it as a new vendor?')).toBeInTheDocument();
  });

  it('says only "Create it as a new vendor?" when there is no close match, and creates it on Create new vendor', async () => {
    const requests = script([{ ...VENDOR, details: { typed: 'Zzz', suggestions: [] } }]);
    const { done, user } = renderHarness();
    await user.click(screen.getByRole('button', { name: 'Go' }));
    expect(await screen.findByText('Create it as a new vendor?')).toBeInTheDocument();
    expect(dialog().queryByRole('button', { name: /^Use / })).not.toBeInTheDocument();
    await user.click(dialog().getByRole('button', { name: 'Create new vendor' }));
    await waitFor(() => expect(done).toEqual(['filed']));
    expect(requests[1]!.flags).toEqual({ confirmNewVendor: true });
  });

  it('Go back on the vendor question sends nothing more and closes the question', async () => {
    const requests = script([{ ...VENDOR, details: { typed: 'Zzz', suggestions: [] } }]);
    const { done, user } = renderHarness();
    await user.click(screen.getByRole('button', { name: 'Go' }));
    await screen.findByRole('heading', { name: 'Which vendor?' });
    await user.click(dialog().getByRole('button', { name: 'Go back' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(requests).toHaveLength(1);
    expect(done).toEqual([]);
  });

  it('keeps earlier answers: vendor, then amounts, then folder each add only their own flag', async () => {
    const requests = script([{ ...VENDOR, details: { typed: 'Zzz', suggestions: [] } }, MISMATCH, folderMissing()]);
    const { done, user } = renderHarness();
    await user.click(screen.getByRole('button', { name: 'Go' }));
    await user.click(await dialog().findByRole('button', { name: 'Create new vendor' }));
    expect(await screen.findByRole('heading', { name: 'Amounts do not match' })).toBeInTheDocument();
    expect(dialog().getByText(MISMATCH.message)).toBeInTheDocument();
    await user.click(dialog().getByRole('button', { name: 'Attach anyway' }));
    expect(await screen.findByRole('heading', { name: 'No folder yet' })).toBeInTheDocument();
    await user.click(dialog().getByRole('button', { name: 'Create the folder' }));
    await waitFor(() => expect(done).toEqual(['filed']));
    expect(requests.map((r) => r.flags)).toEqual([
      {},
      { confirmNewVendor: true },
      { confirmNewVendor: true, confirmAmountMismatch: true },
      { confirmNewVendor: true, confirmAmountMismatch: true, confirmCreateFolder: true },
    ]);
    // Every request is about exactly the ids of the first one.
    expect(new Set(requests.map((r) => r.ids.join()))).toEqual(new Set(['a,b']));
  });

  it('Go back after an earlier yes sends nothing more, and a new start begins with no answers', async () => {
    const requests = script([MISMATCH, folderMissing()]);
    const { user } = renderHarness();
    await user.click(screen.getByRole('button', { name: 'Go' }));
    await user.click(await dialog().findByRole('button', { name: 'Attach anyway' }));
    await screen.findByRole('heading', { name: 'No folder yet' });
    await user.click(dialog().getByRole('button', { name: 'Cancel and go back' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(requests).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Go' }));
    await screen.findByRole('heading', { name: 'Amounts do not match' });
    expect(requests[2]!.flags).toEqual({});
  });

  it('asks the duplicate and second-receipt questions with their own words', async () => {
    const requests = script([
      {
        code: 'DUPLICATE_INVOICE',
        message: 'This vendor already has an invoice with that number.',
        details: { existingId: 'x' },
        answeredBy: ['confirmDuplicate'],
      },
      {
        code: 'MULTIPLE_RECEIPTS',
        message: "You've selected two receipts for this bundle. Did you mean to include both?",
        answeredBy: ['confirmMultipleReceipts'],
      },
    ]);
    const { done, user } = renderHarness();
    await user.click(screen.getByRole('button', { name: 'Go' }));
    expect(await screen.findByRole('heading', { name: 'Possible duplicate' })).toBeInTheDocument();
    await user.click(dialog().getByRole('button', { name: 'File it anyway' }));
    expect(await screen.findByRole('heading', { name: 'More than one receipt' })).toBeInTheDocument();
    expect(dialog().getByText("You've selected two receipts for this bundle. Did you mean to include both?")).toBeInTheDocument();
    await user.click(dialog().getByRole('button', { name: 'Yes, include them' }));
    await waitFor(() => expect(done).toEqual(['filed']));
    expect(requests.at(-1)!.flags).toEqual({ confirmDuplicate: true, confirmMultipleReceipts: true });
  });

  it('asks about an archived folder and brings it back only on Bring it back', async () => {
    const requests = script([ARCHIVED]);
    const { done, user } = renderHarness();
    await user.click(screen.getByRole('button', { name: 'Go' }));
    expect(await screen.findByRole('heading', { name: 'Archived folder' })).toBeInTheDocument();
    expect(dialog().getByText('Palmwood (2027)')).toBeInTheDocument();
    expect(dialog().getByText('That folder is archived. Bring it back?')).toBeInTheDocument();
    expect(requests).toHaveLength(1);
    await user.click(dialog().getByRole('button', { name: 'Bring it back' }));
    await waitFor(() => expect(done).toEqual(['filed']));
    expect(requests[1]!.flags).toEqual({ confirmUnarchive: true });
  });

  it('Go back on the archived question sends nothing more', async () => {
    const requests = script([ARCHIVED]);
    const { done, user } = renderHarness();
    await user.click(screen.getByRole('button', { name: 'Go' }));
    await screen.findByRole('heading', { name: 'Archived folder' });
    await user.click(dialog().getByRole('button', { name: 'Go back' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(requests).toHaveLength(1);
    expect(done).toEqual([]);
  });

  describe('the folder question', () => {
    const folders = [
      { id: 'f-a', title: 'Alpha Supply', vendorId: null, archived: false },
      { id: 'f-m', title: 'Marlowe', vendorId: null, archived: false },
      { id: 'f-old', title: 'Marlowe Old', vendorId: null, archived: true },
      { id: 'f-taken', title: 'Zeta', vendorId: 'other', archived: false },
      { id: 'f-z', title: 'Zebra Co', vendorId: null, archived: false },
    ];
    const ask = folderMissing({
      vendorName: 'Marlowe',
      handMadeCandidates: [{ id: 'f-m', title: 'Marlowe', archived: false }],
    });

    it("lists the matching hand-made folders first, then the rest A to Z, marking archived ones, and never another vendor's", async () => {
      script([ask], folders);
      const { user } = renderHarness();
      await user.click(screen.getByRole('button', { name: 'Go' }));
      expect(await screen.findByRole('heading', { name: 'No folder yet' })).toBeInTheDocument();
      expect(dialog().getByText('Palmwood has no folder in 2027 yet.')).toBeInTheDocument();
      await user.click(dialog().getByRole('button', { name: 'Use an existing folder' }));
      await screen.findByText("Matches the vendor's name");
      const buttons = dialog()
        .getAllByRole('button')
        .map((b) => b.textContent);
      expect(buttons).toEqual(['Marlowe', 'Alpha Supply', 'Marlowe Old (archived)', 'Zebra Co', 'Back']);
    });

    it('sends useFolderId for the chosen folder, with the earlier answers, and nothing else about folders', async () => {
      const requests = script([MISMATCH, ask], folders);
      const { done, user } = renderHarness();
      await user.click(screen.getByRole('button', { name: 'Go' }));
      await user.click(await dialog().findByRole('button', { name: 'Attach anyway' }));
      await user.click(await dialog().findByRole('button', { name: 'Use an existing folder' }));
      await user.click(await dialog().findByRole('button', { name: 'Marlowe' }));
      await waitFor(() => expect(done).toEqual(['filed']));
      expect(requests.at(-1)!.flags).toEqual({ confirmAmountMismatch: true, useFolderId: 'f-m' });
    });

    it('goes Back from the list to the question without sending anything', async () => {
      const requests = script([ask], folders);
      const { user } = renderHarness();
      await user.click(screen.getByRole('button', { name: 'Go' }));
      await user.click(await dialog().findByRole('button', { name: 'Use an existing folder' }));
      await user.click(await dialog().findByRole('button', { name: 'Back' }));
      expect(await screen.findByRole('heading', { name: 'No folder yet' })).toBeInTheDocument();
      expect(requests).toHaveLength(1);
    });

    it('asks again about an archived folder chosen from the list, keeping useFolderId', async () => {
      const requests = script([ask, ARCHIVED], folders);
      const { done, user } = renderHarness();
      await user.click(screen.getByRole('button', { name: 'Go' }));
      await user.click(await dialog().findByRole('button', { name: 'Use an existing folder' }));
      await user.click(await dialog().findByRole('button', { name: 'Marlowe Old (archived)' }));
      await screen.findByRole('heading', { name: 'Archived folder' });
      await user.click(dialog().getByRole('button', { name: 'Bring it back' }));
      await waitFor(() => expect(done).toEqual(['filed']));
      expect(requests.at(-1)!.flags).toEqual({ useFolderId: 'f-old', confirmUnarchive: true });
    });
  });

  describe('filing away a dollar amount', () => {
    it('asks "Are you sure", then "Why?", and sends both answers together only at File it', async () => {
      const requests = script([WITH_AMOUNT]);
      const { done, user } = renderHarness();
      await user.click(screen.getByRole('button', { name: 'Go' }));
      expect(await screen.findByRole('heading', { name: 'File directly?' })).toBeInTheDocument();
      expect(dialog().getByText('Are you sure you want to file away an invoice with a dollar amount?')).toBeInTheDocument();
      await user.click(dialog().getByRole('button', { name: 'Yes, file it' }));
      expect(await screen.findByRole('heading', { name: 'Why?' })).toBeInTheDocument();
      // Saying yes to the first question sends nothing.
      expect(requests).toHaveLength(1);
      await user.click(dialog().getByRole('radio', { name: 'A refund was issued to our credit card' }));
      await user.click(dialog().getByRole('button', { name: 'File it' }));
      await waitFor(() => expect(done).toEqual(['filed']));
      expect(requests).toHaveLength(2);
      expect(requests[1]!.flags).toEqual({ confirmFileWithAmount: true, noPaymentReason: { code: 'card_refund' } });
    });

    it('needs a choice, and for Other needs the reason in words (up to 120 characters)', async () => {
      const requests = script([WITH_AMOUNT]);
      const { done, user } = renderHarness();
      await user.click(screen.getByRole('button', { name: 'Go' }));
      await user.click(await dialog().findByRole('button', { name: 'Yes, file it' }));
      expect(dialog().getByRole('button', { name: 'File it' })).toBeDisabled();
      await user.click(dialog().getByRole('radio', { name: 'Other' }));
      expect(dialog().getByRole('button', { name: 'File it' })).toBeDisabled();
      const box = dialog().getByLabelText('Reason');
      expect(box).toHaveAttribute('maxlength', '120');
      await user.type(box, '   ');
      expect(dialog().getByRole('button', { name: 'File it' })).toBeDisabled();
      await user.clear(box);
      await user.type(box, 'Vendor error');
      await user.click(dialog().getByRole('button', { name: 'File it' }));
      await waitFor(() => expect(done).toEqual(['filed']));
      expect(requests[1]!.flags).toEqual({ confirmFileWithAmount: true, noPaymentReason: { code: 'other', text: 'Vendor error' } });
    });

    it('Go back at either step sends nothing more', async () => {
      const requests = script([WITH_AMOUNT]);
      const { user } = renderHarness();
      await user.click(screen.getByRole('button', { name: 'Go' }));
      await user.click(await dialog().findByRole('button', { name: 'Go back' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      await user.click(screen.getByRole('button', { name: 'Go' }));
      await user.click(await dialog().findByRole('button', { name: 'Yes, file it' }));
      await user.click(await dialog().findByRole('button', { name: 'Go back' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(requests.map((r) => r.flags)).toEqual([{}, {}]);
    });

    it('uses the credit memo wording the server sent', async () => {
      script([
        {
          ...WITH_AMOUNT,
          message: 'Are you sure you want to file away a credit memo with a dollar amount?',
          details: { type: 'credit_memo', totalCents: -500 },
        },
      ]);
      const { user } = renderHarness();
      await user.click(screen.getByRole('button', { name: 'Go' }));
      expect(await screen.findByText('Are you sure you want to file away a credit memo with a dollar amount?')).toBeInTheDocument();
    });
  });

  it('keeps keyboard focus inside the dialog when a step changes and while an answer is being sent', async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    script([WITH_AMOUNT]);
    const { user } = renderHarness();
    await user.click(screen.getByRole('button', { name: 'Go' }));
    await user.click(await dialog().findByRole('button', { name: 'Yes, file it' }));
    await screen.findByRole('heading', { name: 'Why?' });
    // The button that was clicked is gone; focus is still in the dialog, not lost to the page.
    expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement);
    await user.click(dialog().getByRole('radio', { name: 'A refund was issued to our credit card' }));
    server.use(
      http.post('/api/test', async () => {
        await held;
        return HttpResponse.json({ ok: 'filed' });
      }),
    );
    await user.click(dialog().getByRole('button', { name: 'File it' }));
    await screen.findByRole('button', { name: 'Working…' });
    expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement);
    release();
  });

  it('sends one request when Go is clicked twice in the same instant', async () => {
    const requests = script([]);
    const { done } = renderHarness();
    const go = screen.getByRole('button', { name: 'Go' });
    act(() => {
      go.click();
      go.click();
    });
    await waitFor(() => expect(done).toEqual(['filed']));
    expect(requests).toHaveLength(1);
  });

  it('sends one request when an answer is clicked twice in the same instant', async () => {
    const requests = script([ARCHIVED]);
    const { done, user } = renderHarness();
    await user.click(screen.getByRole('button', { name: 'Go' }));
    const yes = await dialog().findByRole('button', { name: 'Bring it back' });
    act(() => {
      yes.click();
      yes.click();
    });
    await waitFor(() => expect(done).toEqual(['filed']));
    expect(requests).toHaveLength(2);
  });

  it('shows a refusal of an answer inside the question and keeps the question open', async () => {
    let n = 0;
    server.use(
      http.post('/api/test', () => {
        n += 1;
        if (n === 1) return errorBody('FOLDER_ARCHIVED', ARCHIVED.message, 409, ARCHIVED.details);
        return errorBody('YEAR_CLOSED', '2027 is closed.', 409);
      }),
    );
    const { done, user } = renderHarness();
    await user.click(screen.getByRole('button', { name: 'Go' }));
    await user.click(await dialog().findByRole('button', { name: 'Bring it back' }));
    expect(await dialog().findByRole('alert')).toHaveTextContent('2027 is closed.');
    expect(screen.getByRole('heading', { name: 'Archived folder' })).toBeInTheDocument();
    expect(done).toEqual([]);
  });
});
