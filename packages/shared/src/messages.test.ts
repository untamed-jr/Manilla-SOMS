import { describe, expect, it } from 'vitest';
import {
  NO_DELETED_ITEMS_MESSAGE,
  DELETE_ALREADY_THERE_MESSAGE,
  DELETE_FOREVER_CONFIRM,
  DELETE_FOREVER_REFUSED_MESSAGE,
  deleteConfirm,
  FORWARD_FAILED_MESSAGE,
  FORWARD_TOO_LARGE_MESSAGE,
  MOVE_FOLDER_UNKNOWN_MESSAGE,
  MOVE_SAME_FOLDER_MESSAGE,
  REHAB_ADDRESS_NOT_SET_MESSAGE,
  REHAB_NOT_AN_INVOICE_MESSAGE,
  rehabPrompt,
  amountMismatchMessage,
  duplicateMessage,
  fileWithAmountMessage,
  FOLDER_ARCHIVED_MESSAGE,
  folderNotFoundMessage,
  multipleReceiptsMessage,
  noTotalMessage,
  pagesText,
  plural,
  splitOfferMessage,
  splitStoppedMessage,
  madeFromText,
  SCAN_NOT_PDF_MESSAGE,
  SCAN_PART_LABEL_TOO_LONG_MESSAGE,
  SCAN_PART_NOT_SCAN_MESSAGE,
  SCAN_PARTS_OTHER_ONLY_MESSAGE,
  SCAN_TOO_MANY_PAGES_MESSAGE,
  SCAN_UNREADABLE_MESSAGE,
  UPLOAD_KEY_REUSED_MESSAGE,
  vendorNotFoundMessage,
} from './messages.ts';
import { MAX_PART_LABEL_LENGTH } from './scan-parts.ts';

describe('amountMismatchMessage', () => {
  const sums = { receiptCents: 421050, invoicesCents: 450050, creditsCents: 50000 };

  it('names one receipt, and the invoices minus the credits when there are credits', () => {
    expect(amountMismatchMessage({ receiptCount: 1, ...sums }, 'ticked')).toBe(
      'The receipt says $4,210.50, but the bills you ticked come to $4,000.50 (invoices $4,500.50 minus credits $500.00). Attach anyway?',
    );
  });

  it('gives only the invoices when there are no credits', () => {
    expect(amountMismatchMessage({ receiptCount: 1, ...sums, creditsCents: 0 }, 'ticked')).toBe(
      'The receipt says $4,210.50, but the bills you ticked come to $4,500.50. Attach anyway?',
    );
  });

  it('adds several receipts up', () => {
    expect(amountMismatchMessage({ receiptCount: 2, ...sums }, 'ticked')).toBe(
      'The receipts add up to $4,210.50, but the bills you ticked come to $4,000.50 (invoices $4,500.50 minus credits $500.00). Attach anyway?',
    );
  });

  it('speaks of the bills in this bundle when a receipt is added or replaced', () => {
    expect(amountMismatchMessage({ receiptCount: 1, ...sums, creditsCents: 0 }, 'bundle')).toBe(
      'The receipt says $4,210.50, but the bills in this bundle come to $4,500.50. Attach anyway?',
    );
    expect(amountMismatchMessage({ receiptCount: 3, ...sums }, 'bundle')).toBe(
      'The receipts add up to $4,210.50, but the bills in this bundle come to $4,000.50 (invoices $4,500.50 minus credits $500.00). Attach anyway?',
    );
  });

  it('shows credits that are larger than the invoices as an amount below zero', () => {
    expect(amountMismatchMessage({ receiptCount: 1, receiptCents: 0, invoicesCents: 10000, creditsCents: 25000 }, 'ticked')).toBe(
      'The receipt says $0.00, but the bills you ticked come to -$150.00 (invoices $100.00 minus credits $250.00). Attach anyway?',
    );
  });
});

describe('multipleReceiptsMessage', () => {
  it('keeps the Plan 1 wording while bundling', () => {
    expect(multipleReceiptsMessage(2, 'bundling')).toBe("You've selected two receipts for this bundle. Did you mean to include both?");
    expect(multipleReceiptsMessage(3, 'bundling')).toBe("You've selected 3 receipts for this bundle. Did you mean to include all of them?");
  });

  it('keeps the Plan 1 wording when adding to a bundle that has receipts already', () => {
    expect(multipleReceiptsMessage(1, 'adding')).toBe('This bundle already has a receipt. Did you mean to include two?');
    expect(multipleReceiptsMessage(2, 'adding')).toBe('This bundle already has 2 receipts. Did you mean to add another?');
  });
});

describe('duplicateMessage', () => {
  it('says invoice or credit memo', () => {
    expect(duplicateMessage('invoice')).toBe(
      'This vendor already has an invoice with that number. Continue only if it is really a different invoice.',
    );
    expect(duplicateMessage('credit_memo')).toBe(
      'This vendor already has a credit memo with that number. Continue only if it is really a different credit memo.',
    );
  });
});

describe('noTotalMessage', () => {
  it('names the document that has no total, and how to fix it', () => {
    expect(noTotalMessage({ type: 'invoice', invoiceNumber: '123', vendorName: 'Palmwood', docDate: '2026-12-18' })).toBe(
      'Invoice 123 from Palmwood has no total. Add it with Edit details, then try again.',
    );
    expect(noTotalMessage({ type: 'credit_memo', invoiceNumber: 'CM-7', vendorName: 'Palmwood', docDate: '2026-12-18' })).toBe(
      'Credit memo CM-7 from Palmwood has no total. Add it with Edit details, then try again.',
    );
    expect(noTotalMessage({ type: 'receipt', invoiceNumber: null, vendorName: 'Palmwood', docDate: '2027-01-14' })).toBe(
      'The receipt from Palmwood paid on 2027-01-14 has no amount. Add it with Edit details, then try again.',
    );
  });
});

describe('plural', () => {
  it('counts a thing in words', () => {
    expect(plural(1, 'invoice')).toBe('1 invoice');
    expect(plural(2, 'credit memo')).toBe('2 credit memos');
    expect(plural(0, 'bill')).toBe('0 bills');
  });
});

describe('the ask-first questions', () => {
  it('says which vendor it does not know, as typed', () => {
    expect(vendorNotFoundMessage('Palmwodo')).toBe('I don\'t know a vendor called "Palmwodo".');
  });

  it('says the vendor has no folder in that year yet', () => {
    expect(folderNotFoundMessage('Palmwood', 2027)).toBe('Palmwood has no folder in 2027 yet.');
  });

  it('asks to bring back an archived folder', () => {
    expect(FOLDER_ARCHIVED_MESSAGE).toBe('That folder is archived. Bring it back?');
  });

  it('asks before filing away an invoice or a credit memo with a dollar amount', () => {
    expect(fileWithAmountMessage('invoice')).toBe('Are you sure you want to file away an invoice with a dollar amount?');
    expect(fileWithAmountMessage('credit_memo')).toBe('Are you sure you want to file away a credit memo with a dollar amount?');
  });
});

describe('scan and upload sentences', () => {
  it('says what is wrong with a scan, a part or an upload key in plain words', () => {
    const m = {
      SCAN_TOO_MANY_PAGES_MESSAGE,
      SCAN_UNREADABLE_MESSAGE,
      SCAN_NOT_PDF_MESSAGE,
      SCAN_PART_NOT_SCAN_MESSAGE,
      SCAN_PART_LABEL_TOO_LONG_MESSAGE,
      SCAN_PARTS_OTHER_ONLY_MESSAGE,
      UPLOAD_KEY_REUSED_MESSAGE,
    };
    expect(m.SCAN_TOO_MANY_PAGES_MESSAGE).toBe('A scan can have at most 50 pages.');
    expect(m.SCAN_UNREADABLE_MESSAGE).toBe('This scan could not be read. Please scan the pages again.');
    expect(m.SCAN_NOT_PDF_MESSAGE).toBe('A scan must be sent as a PDF.');
    expect(m.SCAN_PART_NOT_SCAN_MESSAGE).toBe('Only a scan can be saved in parts.');
    expect(m.SCAN_PART_LABEL_TOO_LONG_MESSAGE).toBe('Keep it to 67 characters or fewer, so the part number fits.');
    expect(m.SCAN_PART_LABEL_TOO_LONG_MESSAGE).toContain(String(MAX_PART_LABEL_LENGTH));
    expect(m.SCAN_PARTS_OTHER_ONLY_MESSAGE).toBe(
      'An invoice, credit memo or receipt can have at most 50 pages. Remove pages with Change pages, or choose Other document to save this scan as Part 1 and Part 2.',
    );
    expect(m.UPLOAD_KEY_REUSED_MESSAGE).toBe(
      'This upload was already used for a different file. Close the window and add the document again.',
    );
  });
});

describe('split sentences', () => {
  it('names pages as the screens and the audit trail say them', () => {
    expect(pagesText(3, 4)).toBe('pages 3 to 4');
    expect(pagesText(2, 2)).toBe('page 2');
    expect(madeFromText(3, 4, 'bills.pdf')).toBe('Made from pages 3 to 4 of bills.pdf');
  });

  it('offers the parts with their type and number, as the plan words it', () => {
    expect(
      splitOfferMessage([
        { first: 1, last: 2, type: 'credit_memo', number: 'CM-7' },
        { first: 3, last: 4, type: 'invoice', number: '100' },
      ]),
    ).toBe('This PDF seems to hold 2 documents: pages 1 to 2 (credit memo CM-7) and pages 3 to 4 (invoice 100).');
    expect(
      splitOfferMessage([
        { first: 1, last: 1, type: 'receipt', number: null },
        { first: 2, last: 3, type: null, number: 'A-1' },
        { first: 4, last: 4, type: null, number: null },
      ]),
    ).toBe('This PDF seems to hold 3 documents: page 1 (receipt), pages 2 to 3 (A-1) and page 4.');
  });

  it('says what was left unsaved when the window closes part way', () => {
    expect(
      splitStoppedMessage(1, [
        { first: 1, last: 2 },
        { first: 3, last: 4 },
      ]),
    ).toBe(
      'Document 1 of 2 was saved. Pages 3 to 4 were not saved as a document; they stay in the original, which you can open from document 1.',
    );
    expect(
      splitStoppedMessage(2, [
        { first: 1, last: 1 },
        { first: 2, last: 2 },
        { first: 3, last: 3 },
      ]),
    ).toBe(
      'Documents 1 to 2 of 3 were saved. Page 3 was not saved as a document; it stays in the original, which you can open from document 1.',
    );
  });
});

describe('move, delete and forward wording (plan 4 task 5)', () => {
  it('asks the rehab question with the address (spec 6.4)', () => {
    expect(rehabPrompt('rehab@example.com')).toBe('Forward to rehab@example.com?');
  });
  it('asks before deleting one or many emails', () => {
    expect(deleteConfirm(1)).toBe(
      "Delete this email? It goes to the mailbox's deleted items, where the mail provider's portal can bring it back.",
    );
    expect(deleteConfirm(2)).toBe(
      "Delete 2 emails? They go to the mailbox's deleted items, where the mail provider's portal can bring them back.",
    );
    expect(deleteConfirm(12)).toBe(
      "Delete 12 emails? They go to the mailbox's deleted items, where the mail provider's portal can bring them back.",
    );
  });
  it('words the refusals and the failed send', () => {
    expect(DELETE_FOREVER_CONFIRM).toBe('Delete forever? This cannot be undone.');
    expect(DELETE_FOREVER_REFUSED_MESSAGE).toBe('Only emails already in the deleted items can be deleted forever.');
    expect(DELETE_ALREADY_THERE_MESSAGE).toBe('That email is already in the deleted items. Delete it forever from there.');
    expect(NO_DELETED_ITEMS_MESSAGE).toBe('This mailbox has no deleted items folder, so an email can only be deleted forever.');
    expect(MOVE_FOLDER_UNKNOWN_MESSAGE).toBe('That mail folder does not exist. Refresh the tray.');
    expect(MOVE_SAME_FOLDER_MESSAGE).toBe('That email is already in that folder.');
    expect(FORWARD_FAILED_MESSAGE).toBe('The email was not sent: the mail server did not confirm it. Try again.');
    expect(FORWARD_TOO_LARGE_MESSAGE).toBe("These attachments are too large to forward. Forward it from the mail provider's portal.");
    expect(REHAB_ADDRESS_NOT_SET_MESSAGE).toBe('The rehab forwarding address is not set. An Admin sets it in Inbox settings.');
    expect(REHAB_NOT_AN_INVOICE_MESSAGE).toBe('That invoice could not be found.');
  });
});
