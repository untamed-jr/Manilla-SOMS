import { describe, expect, it } from 'vitest';
import {
  amountMismatchMessage,
  duplicateMessage,
  fileWithAmountMessage,
  FOLDER_ARCHIVED_MESSAGE,
  folderNotFoundMessage,
  multipleReceiptsMessage,
  noTotalMessage,
  plural,
  vendorNotFoundMessage,
} from './messages.ts';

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
    expect(duplicateMessage('invoice')).toBe('This vendor already has an invoice with that number. Continue only if it is really a different invoice.');
    expect(duplicateMessage('credit_memo')).toBe(
      'This vendor already has a credit memo with that number. Continue only if it is really a different credit memo.',
    );
  });
});

describe('noTotalMessage', () => {
  it('names the document that has no total, and how to fix it', () => {
    expect(noTotalMessage({ type: 'invoice', invoiceNumber: '123', vendorName: 'Permobil', docDate: '2026-12-18' })).toBe(
      'Invoice 123 from Permobil has no total. Add it with Edit details, then try again.',
    );
    expect(noTotalMessage({ type: 'credit_memo', invoiceNumber: 'CM-7', vendorName: 'Permobil', docDate: '2026-12-18' })).toBe(
      'Credit memo CM-7 from Permobil has no total. Add it with Edit details, then try again.',
    );
    expect(noTotalMessage({ type: 'receipt', invoiceNumber: null, vendorName: 'Permobil', docDate: '2027-01-14' })).toBe(
      'The receipt from Permobil paid on 2027-01-14 has no amount. Add it with Edit details, then try again.',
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
    expect(vendorNotFoundMessage('Permoibl')).toBe('I don\'t know a vendor called "Permoibl".');
  });

  it('says the vendor has no folder in that year yet', () => {
    expect(folderNotFoundMessage('Permobil', 2027)).toBe('Permobil has no folder in 2027 yet.');
  });

  it('asks to bring back an archived folder', () => {
    expect(FOLDER_ARCHIVED_MESSAGE).toBe('That folder is archived. Bring it back?');
  });

  it('asks before filing away an invoice or a credit memo with a dollar amount', () => {
    expect(fileWithAmountMessage('invoice')).toBe('Are you sure you want to file away an invoice with a dollar amount?');
    expect(fileWithAmountMessage('credit_memo')).toBe('Are you sure you want to file away a credit memo with a dollar amount?');
  });
});
