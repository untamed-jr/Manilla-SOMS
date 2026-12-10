import { describe, expect, it } from 'vitest';
import { classify, type ClassifyInput } from './rules.ts';

const PDF = { filename: 'scan.pdf', mime: 'application/pdf' };
const mail = (o: Partial<ClassifyInput>): ClassifyInput => ({
  sender: 'billing@cedar-ridge.example',
  subject: 'Hello',
  text: 'Hi there.',
  attachments: [],
  bulk: false,
  ...o,
});

describe('classify', () => {
  it('invoice words and a PDF give Invoice', () => {
    expect(classify(mail({ subject: 'Invoice 2044', attachments: [PDF] }))).toBe('invoice');
  });

  it('finds invoice words in the text and in the attachment name, whatever the case', () => {
    expect(classify(mail({ text: 'Your CREDIT MEMO is attached.', attachments: [PDF] }))).toBe('invoice');
    expect(classify(mail({ attachments: [{ filename: 'Invoice_2044.pdf', mime: 'application/pdf' }] }))).toBe('invoice');
    expect(classify(mail({ subject: 'Inv #2044', attachments: [PDF] }))).toBe('invoice');
    expect(classify(mail({ text: 'a credit note and a bill for March', attachments: [PDF] }))).toBe('invoice');
  });

  it('JPEG, PNG and HEIC pictures count as documents; other files do not', () => {
    for (const mime of ['image/jpeg', 'image/png', 'image/heic'])
      expect(classify(mail({ subject: 'Invoice', attachments: [{ filename: 'photo', mime }] }))).toBe('invoice');
    expect(classify(mail({ subject: 'Invoice', attachments: [{ filename: 'a.docx', mime: 'application/zip' }] }))).toBe('ask');
  });

  it('a document recognised by its file extension counts when the mail program sent a vague type', () => {
    expect(classify(mail({ subject: 'Invoice', attachments: [{ filename: 'A.PDF', mime: 'application/octet-stream' }] }))).toBe('invoice');
  });

  it('invoice words and no attachment give Ask the Accountant', () => {
    expect(classify(mail({ subject: 'Invoice 2044' }))).toBe('ask');
  });

  it('receipt words with no attachment give Receipt', () => {
    expect(classify(mail({ subject: 'Payment receipt', text: 'Thank you for your payment.' }))).toBe('receipt');
    for (const words of ['payment confirmation', 'payment received', 'thank you for your payment', 'amount paid', 'receipt'])
      expect(classify(mail({ text: `Here is your ${words}.` })), words).toBe('receipt');
  });

  it('a receipt with a PDF is still a Receipt', () => {
    expect(classify(mail({ subject: 'Receipt', attachments: [PDF] }))).toBe('receipt');
  });

  it('invoice and receipt words together give Ask the Accountant', () => {
    expect(classify(mail({ subject: 'Invoice 2044 and receipt', attachments: [PDF] }))).toBe('ask');
  });

  it('statement, W-9, contract, quote and order confirmation give Other', () => {
    for (const w of ['statement', 'W-9', 'contract', 'quote', 'order confirmation'])
      expect(classify(mail({ subject: `Your ${w}` })), w).toBe('other');
  });

  it('matches whole words only', () => {
    expect(classify(mail({ subject: 'Invoices and receipts', attachments: [PDF] }))).toBe('ask');
    expect(classify(mail({ subject: 'Reinvoice quoted' }))).toBe('ask');
    expect(classify(mail({ subject: 'Invoicex', attachments: [PDF] }))).toBe('ask');
  });

  it('a newsletter with a bulk header, no attachment and no invoice words gives Likely junk', () => {
    expect(classify(mail({ subject: 'Big sale', bulk: true }))).toBe('junk');
  });

  it('the word unsubscribe in the text is enough for Likely junk', () => {
    expect(classify(mail({ subject: 'Big sale', text: 'Click to Unsubscribe.' }))).toBe('junk');
  });

  it('the same newsletter with a PDF invoice attached gives Invoice, not junk', () => {
    expect(classify(mail({ subject: 'Invoice 2044', bulk: true, attachments: [PDF] }))).toBe('invoice');
  });

  it('a newsletter with a PDF but no invoice words is not junk', () => {
    expect(classify(mail({ subject: 'Big sale', bulk: true, attachments: [PDF] }))).toBe('ask');
  });

  it('bulk mail with receipt words is not junk', () => {
    expect(classify(mail({ subject: 'Payment receipt', bulk: true }))).toBe('receipt');
  });

  it('two categories at once give Ask the Accountant', () => {
    expect(classify(mail({ subject: 'Statement', bulk: true }))).toBe('ask');
  });

  it('plain mail with no known words gives Ask the Accountant', () => {
    expect(classify(mail({}))).toBe('ask');
  });

  it('20,000 characters of repeated symbols, long runs of words and many attachments classify fast', () => {
    const hostile = [
      '!@#$%^&*()_+-=[]{};:,.<>/?'.repeat(800),
      'invoice '.repeat(2500),
      'a'.repeat(20_000),
      'credit '.repeat(3000),
      'inv '.repeat(5000) + '#',
    ];
    // One ordinary call first, so loading and warming up the code is not counted. The limit is far under what a runaway
    // pattern would take (seconds), and leaves room for the slower code mutation testing runs.
    classify(mail({ subject: 'Invoice 1', attachments: [PDF] }));
    for (const s of hostile) {
      const started = performance.now();
      classify(mail({ subject: s, text: s, attachments: Array.from({ length: 500 }, () => ({ filename: s, mime: 'application/pdf' })) }));
      expect(performance.now() - started).toBeLessThan(250);
    }
  });
});
