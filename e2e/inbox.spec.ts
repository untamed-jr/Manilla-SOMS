import { expect, test, type Page } from '@playwright/test';
import { signIn, signOut } from './helpers.ts';

/**
 * The Inbox tray (plan 4, Task 8). The mailbox is the in-memory test one in e2e/server.ts, with invented emails; the
 * reading and the filing are the real ones. The journeys share one server and one mailbox and run in order.
 */
test.describe.configure({ mode: 'serial' });

const REHAB = 'rehab@example.com';
const emailRow = (page: Page, subject: string | RegExp) => page.getByRole('button', { name: subject, exact: false });
const folderButton = (page: Page, name: string) => page.getByRole('navigation', { name: 'Mail folders' }).getByRole('button', { name });
const openEmailView = (page: Page) => page.getByRole('region', { name: 'Open email' });

async function goToInbox(page: Page) {
  await page.getByRole('link', { name: 'Inbox' }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Inbox' })).toBeVisible();
}

/** Test-only switches of the throwaway server's mailbox (see e2e/server.ts). */
async function mailbox(page: Page, body: { unreachable?: boolean; failNextMove?: boolean; runMoves?: boolean }) {
  expect((await page.request.post('/api/__e2e/mail', { data: body })).ok()).toBe(true);
}

/** Opens the email with this subject from the list and waits for it to show. */
async function openFromList(page: Page, subject: string) {
  await emailRow(page, subject).first().click();
  await expect(openEmailView(page).getByRole('heading', { name: subject })).toBeVisible();
}

async function createVendor(page: Page) {
  await page.getByRole('dialog', { name: 'Which vendor?' }).getByRole('button', { name: 'Create new vendor' }).click();
}

test('1. an invoice email is labelled Invoice, File this fills the boxes, the bill is in Open Bills, the email moved, and the rehab forward is sent', async ({
  page,
}) => {
  await signIn(page, 'admin');
  await goToInbox(page);

  // An Admin sets the rehab forwarding address in the tray's own settings. The address is invented.
  await page.getByRole('button', { name: 'Inbox settings' }).click();
  const settings = page.getByRole('dialog');
  await settings.getByLabel('Rehab forwarding address').fill(REHAB);
  await settings.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();

  const row = page.getByRole('listitem').filter({ hasText: 'Invoice PC-4410 from Pinecrest Supply' });
  await expect(row.getByRole('button', { name: /^Label: Invoice/ })).toBeVisible();
  await openFromList(page, 'Invoice PC-4410 from Pinecrest Supply');
  await openEmailView(page).getByRole('button', { name: 'File this invoice-pc-4410.pdf' }).click();

  const dialog = page.getByRole('dialog', { name: 'Add document' });
  await expect(dialog.getByText('invoice-pc-4410.pdf')).toBeVisible();
  await expect(dialog.getByText('Manila filled in what it could read. Check each detail before you save.')).toBeVisible();
  await expect(dialog.getByRole('radio', { name: 'Invoice' })).toBeChecked();
  await expect(dialog.getByLabel('Invoice number')).toHaveValue('PC-4410');
  await expect(dialog.getByLabel('Total', { exact: true })).toHaveValue('812.00');
  // Manila never fills in a vendor it does not know yet, and this PO sits under a label it has not met.
  await dialog.getByLabel('Vendor').fill('Pinecrest Supply');
  await dialog.getByLabel('PO number (optional)').fill('12345-PM');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await createVendor(page);

  // The PO is a rehab PO, so the forward is offered with its box ticked and the subject without the PO.
  const forward = page.getByRole('dialog', { name: 'Forward to rehab' });
  await expect(forward.getByRole('checkbox', { name: `Forward to ${REHAB}?` })).toBeChecked();
  await expect(forward.getByText('PINECREST SUPPLY INVOICE # PC-4410')).toBeVisible();
  await forward.getByRole('button', { name: 'Done' }).click();
  await expect(forward.getByText('Sent.')).toBeVisible();
  await forward.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: 'Saved. The email moved to RECEIVED.' })).toBeVisible();

  // The test mailbox was given the forward, with the invoice attached.
  const sent = (await (await page.request.get('/api/__e2e/mail')).json()) as {
    sent: { to: string; subject: string; attachments: string[] }[];
  };
  expect(sent.sent).toEqual([{ to: REHAB, subject: 'PINECREST SUPPLY INVOICE # PC-4410', attachments: ['invoice-pc-4410.pdf'] }]);

  // The bill is in Open Bills, and the email is in RECEIVED and no longer in the Inbox.
  await page.getByRole('link', { name: 'Open Bills' }).first().click();
  await expect(page.getByText('PC-4410', { exact: true })).toBeVisible();
  await goToInbox(page);
  await expect(emailRow(page, 'Invoice PC-4410 from Pinecrest Supply')).toHaveCount(0);
  await folderButton(page, 'RECEIVED').click();
  await expect(emailRow(page, 'Invoice PC-4410 from Pinecrest Supply')).toHaveCount(1);

  // The audit trail shows the filing, the move and the forward.
  await page.getByRole('link', { name: 'Audit' }).first().click();
  const summary = (text: string | RegExp) => page.locator('.audit__summary', { hasText: text });
  await expect(summary('PC-4410').first()).toBeVisible();
  await expect(summary(/Invoice PC-4410 from Pinecrest Supply.*RECEIVED/)).toHaveCount(1);
  await expect(summary(`forwarded invoice PC-4410 from Pinecrest Supply to ${REHAB}`)).toHaveCount(1);
});

test('2. the same email cannot be filed again', async ({ page }) => {
  await signIn(page, 'filer');
  await goToInbox(page);
  await folderButton(page, 'RECEIVED').click();
  await openFromList(page, 'Invoice PC-4410 from Pinecrest Supply');
  const view = openEmailView(page);
  await expect(view.getByText('Filed', { exact: true }).first()).toBeVisible();
  await expect(view.getByRole('button', { name: /File this/ })).toHaveCount(0);
  // The server refuses it as well: asking for the same attachment again is turned away.
  const ref = await page.evaluate(async () => {
    const folders = await (await fetch('/api/inbox/emails?folder=RECEIVED&page=1')).json();
    return (folders.emails as { ref: unknown; subject: string }[]).find((e) => e.subject.startsWith('Invoice PC-4410'))!.ref;
  });
  const again = await page.request.post('/api/inbox/file', {
    data: {
      ref,
      part: '2',
      meta: {
        kind: 'invoice',
        vendorName: 'Pinecrest Supply',
        invoiceNumber: 'PC-4410',
        invoiceDate: '2027-03-09',
        totalCents: 81200,
        destination: 'open_bills',
      },
    },
  });
  expect(again.status()).toBe(409);
  expect(await again.text()).toContain('This email was already filed.');
});

test('3. a move that fails once shows "Already filed, waiting to move" until the retrier finishes it', async ({ page }) => {
  await signIn(page, 'filer');
  await goToInbox(page);
  await openFromList(page, 'Invoice MR-300 from Marlowe Supply');
  await mailbox(page, { failNextMove: true });
  await openEmailView(page).getByRole('button', { name: 'File this invoice-mr-300.pdf' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add document' });
  await expect(dialog.getByLabel('Invoice number')).toHaveValue('MR-300');
  await dialog.getByLabel('Vendor').fill('Marlowe Supply');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await createVendor(page);
  // This invoice has no PO, so the rehab box is not ticked; Done sends nothing.
  const forward = page.getByRole('dialog', { name: 'Forward to rehab' });
  await expect(forward.getByRole('checkbox', { name: `Forward to ${REHAB}?` })).not.toBeChecked();
  await forward.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(
    page.getByRole('status').filter({ hasText: 'Saved. The email will move to RECEIVED when the mailbox answers.' }),
  ).toBeVisible();

  // Still in the Inbox, tagged. File this is no longer offered for the attachment.
  await openFromList(page, 'Invoice MR-300 from Marlowe Supply');
  await expect(openEmailView(page).getByText('Already filed, waiting to move')).toBeVisible();
  await expect(openEmailView(page).getByRole('button', { name: /File this/ })).toHaveCount(0);

  await mailbox(page, { runMoves: true });
  await page.reload();
  await expect(emailRow(page, 'Invoice MR-300 from Marlowe Supply')).toHaveCount(0);
  await folderButton(page, 'RECEIVED').click();
  await expect(emailRow(page, 'Invoice MR-300 from Marlowe Supply')).toHaveCount(1);
});

test('4. a receipt email: Attach to bills suggests the bill, Accept suggestions ticks it, and the email moves', async ({ page }) => {
  await signIn(page, 'filer');
  await goToInbox(page);
  const row = page.getByRole('listitem').filter({ hasText: 'Payment receipt from Pinecrest Supply' });
  await expect(row.getByRole('button', { name: /^Label: Receipt/ })).toBeVisible();
  await openFromList(page, 'Payment receipt from Pinecrest Supply');
  await openEmailView(page).getByRole('button', { name: 'Attach to bills receipt-pc.pdf' }).click();
  const add = page.getByRole('dialog', { name: 'Add document' });
  await expect(add.getByRole('radio', { name: 'Receipt' })).toBeChecked();
  await add.getByLabel('Vendor').fill('Pinecrest Supply');
  await add.getByLabel('Payment date').fill('2027-03-12');
  await add.getByLabel('Amount', { exact: true }).fill('812.00');
  await add.getByRole('button', { name: 'Save' }).click();

  const toBills = page.getByRole('dialog', { name: 'Attach to bills' });
  await expect(toBills.getByText('Suggested')).toHaveCount(1);
  await toBills.getByRole('button', { name: 'Accept suggestions' }).click();
  await expect(toBills.getByRole('checkbox', { checked: true })).toHaveCount(1);
  await toBills.getByRole('button', { name: 'Attach and file' }).click();
  await page.getByRole('dialog', { name: 'No folder yet' }).getByRole('button', { name: 'Create the folder' }).click();
  await expect(page.getByText('Filed in the Pinecrest Supply folder for 2027.')).toBeVisible();

  // The email moved once its receipt was attached.
  await expect(emailRow(page, 'Payment receipt from Pinecrest Supply')).toHaveCount(0);
  await folderButton(page, 'RECEIVED').click();
  await expect(emailRow(page, 'Payment receipt from Pinecrest Supply')).toHaveCount(1);
});

test("4b. a receipt that is only the email's text is saved as a PDF, and a cancelled attach leaves it waiting", async ({ page }) => {
  await signIn(page, 'admin');
  await goToInbox(page);
  await openFromList(page, 'Payment confirmation from Harbor Lane Linens');
  await openEmailView(page).getByRole('button', { name: 'Attach to bills' }).click();
  const add = page.getByRole('dialog', { name: 'Add document' });
  await expect(add.getByText('The email itself, saved as a PDF')).toBeVisible();
  await expect(add.getByRole('radio', { name: 'Receipt' })).toBeChecked();
  await add.getByLabel('Vendor').fill('Harbor Lane Linens');
  await add.getByLabel('Payment date').fill('2027-03-11');
  await add.getByLabel('Amount', { exact: true }).fill('64.00');
  await add.getByRole('button', { name: 'Save' }).click();
  await createVendor(page);
  const toBills = page.getByRole('dialog', { name: 'Attach to bills' });
  await expect(toBills).toBeVisible();
  await toBills.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  // The receipt waits, and the email stays where it is, tagged.
  await expect(
    page.getByRole('region', { name: 'Receipts waiting to be attached' }).getByText('Harbor Lane Linens', { exact: true }),
  ).toBeVisible();
  await openFromList(page, 'Payment confirmation from Harbor Lane Linens');
  await expect(openEmailView(page).getByText('Receipt saved, waiting to be attached')).toBeVisible();

  // Tidy up for the journeys of the other files, which share this database: the waiting receipt goes to the Trash and is
  // deleted for good (an Admin can), so the Trash is empty again.
  await page
    .getByRole('region', { name: 'Receipts waiting to be attached' })
    .getByRole('button', { name: /^Move to Trash/ })
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Move to Trash/ })
    .click();
  await expect(page.getByRole('region', { name: 'Receipts waiting to be attached' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Trash' }).first().click();
  await page.getByRole('button', { name: /^Delete permanently/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete permanently' }).click();
  await expect(page.getByText('The Trash is empty.')).toBeVisible();
});

test('5. the newsletter: change a label, Select all Likely junk, Delete', async ({ page }) => {
  await signIn(page, 'filer');
  await goToInbox(page);
  const newsletter = page.getByRole('listitem').filter({ hasText: 'Weekly deals on seat cushions' });
  const unclear = page.getByRole('listitem').filter({ hasText: 'Quick question about Thursday' });
  await expect(newsletter.getByRole('button', { name: /^Label: Likely junk/ })).toBeVisible();
  await expect(unclear.getByRole('button', { name: /^Label: Ask the Accountant/ })).toBeVisible();

  // One click on the label, then the new label.
  await unclear.getByRole('button', { name: /^Label:/ }).click();
  await unclear.getByRole('group', { name: 'Choose a label' }).getByRole('button', { name: 'Likely junk' }).click();
  await expect(unclear.getByRole('button', { name: /^Label: Likely junk/ })).toBeVisible();

  await page.getByRole('button', { name: 'Select all Likely junk' }).click();
  await expect(page.getByText('2 emails ticked')).toBeVisible();
  await page.getByRole('group', { name: 'Ticked emails' }).getByRole('button', { name: 'Delete' }).click();
  const confirm = page.getByRole('dialog');
  await expect(confirm).toContainText('Delete 2 emails?');
  await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('2 emails deleted.')).toBeVisible();
  await expect(emailRow(page, 'Weekly deals on seat cushions')).toHaveCount(0);
  await expect(emailRow(page, 'Quick question about Thursday')).toHaveCount(0);
  // They went to the mailbox's deleted items, not away for good.
  await folderButton(page, 'Trash').click();
  await expect(emailRow(page, 'Weekly deals on seat cushions')).toHaveCount(1);
});

test('6. an email with its own layout shows its formatting in the frame, and nothing in it runs', async ({ page }) => {
  const dialogs: string[] = [];
  page.on('dialog', (d) => {
    dialogs.push(d.message());
    void d.dismiss();
  });
  await signIn(page, 'filer');
  await goToInbox(page);
  await openFromList(page, 'Spring price list');
  const frame = page.frameLocator('iframe[title="The email as the sender laid it out"]');
  const heading = frame.getByRole('heading', { name: 'Spring price list' });
  await expect(heading).toBeVisible();
  // The sender's colours and table are there.
  await expect(heading).toHaveCSS('color', 'rgb(200, 16, 46)');
  await expect(frame.locator('table')).toHaveCSS('border-top-color', 'rgb(0, 0, 128)');
  await expect(frame.getByRole('cell', { name: 'Seat cushion' })).toBeVisible();
  // The picture from the internet stays hidden for good: it is said so, and there is no button to show it.
  await expect(openEmailView(page).getByText('1 picture from the internet is hidden.')).toBeVisible();
  await expect(openEmailView(page).getByRole('button', { name: 'Show pictures' })).toHaveCount(0);
  await expect(frame.locator('img[src^="http"]')).toHaveCount(0);
  // No script ran, whether in a script tag, an event handler or a link, and nothing reached Manila's own page.
  await expect(page.locator('iframe[title="The email as the sender laid it out"]')).toHaveAttribute(
    'sandbox',
    'allow-popups allow-popups-to-escape-sandbox',
  );
  await frame.getByText('Run something').click();
  await expect(frame.locator('body')).not.toHaveAttribute('data-ran', /./);
  expect(await page.evaluate(() => (window as unknown as { __emailScriptRan?: boolean }).__emailScriptRan)).toBeUndefined();
  expect(dialogs).toEqual([]);
  // The email's own words are not part of Manila's page: only the frame holds them.
  await expect(page.locator('table')).toHaveCount(0);
});

test('7. when the mailbox cannot be reached the tray says so with Retry, Open Bills still opens, and Retry brings it back', async ({
  page,
}) => {
  await signIn(page, 'filer');
  await goToInbox(page);
  await expect(emailRow(page, 'Spring price list')).toBeVisible();
  await mailbox(page, { unreachable: true });
  try {
    await page.reload();
    await expect(page.getByText('The mailbox cannot be reached right now.', { exact: false })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
    // The rest of Manila keeps working.
    await page.getByRole('link', { name: 'Open Bills' }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: 'Open Bills' })).toBeVisible();
    await goToInbox(page);
    await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
  } finally {
    await mailbox(page, { unreachable: false });
  }
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(emailRow(page, 'Spring price list')).toBeVisible();
  await signOut(page);
});
