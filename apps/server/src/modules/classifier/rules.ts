import type { MailLabel } from '@manila/shared';

/** What the classifier looks at: only what a `MailSummary` carries (the preview, never the whole text), so listing and opening agree. */
export type ClassifyInput = {
  sender: string;
  subject: string;
  text: string;
  attachments: { filename: string; mime: string }[];
  bulk: boolean;
};

// Hostile mail must not slow the tray: every string is cut, and matching is one pass over word tokens (no backtracking patterns).
const MAX_CHARS = 5000;
const MAX_ATTACHMENTS = 50;

const DOCUMENT_MIMES = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/heic']);
const DOCUMENT_EXTENSIONS = new Set(['pdf', 'jpg', 'jpeg', 'png', 'heic']);

const RECEIPT_WORDS = [
  'receipt',
  'payment receipt',
  'payment confirmation',
  'payment received',
  'thank you for your payment',
  'amount paid',
];
const INVOICE_WORDS = ['invoice', 'inv #', 'credit memo', 'credit note', 'bill for'];
const OTHER_WORDS = ['statement', 'w-9', 'contract', 'quote', 'order confirmation'];

/** Lower-case words and numbers, and "#" on its own, so "Inv #2044", "inv#" and "INV  #" read the same. */
function tokens(s: string): string[] {
  return (
    s
      .slice(0, MAX_CHARS)
      .toLowerCase()
      .match(/[a-z0-9]+|#/g) ?? []
  );
}

type Phrases = Map<string, string[][]>;
function phrases(list: string[]): Phrases {
  const out: Phrases = new Map();
  for (const p of list) {
    const t = tokens(p);
    out.set(t[0]!, [...(out.get(t[0]!) ?? []), t]);
  }
  return out;
}
const RECEIPT = phrases(RECEIPT_WORDS);
const INVOICE = phrases(INVOICE_WORDS);
const OTHER = phrases(OTHER_WORDS);

function hasPhrase(words: string[], p: Phrases): boolean {
  for (let i = 0; i < words.length; i++) {
    for (const phrase of p.get(words[i]!) ?? []) {
      if (phrase.every((w, k) => words[i + k] === w)) return true;
    }
  }
  return false;
}

function isDocument(a: { filename: string; mime: string }): boolean {
  if (DOCUMENT_MIMES.has(a.mime.trim().toLowerCase())) return true;
  const name = a.filename.slice(-20);
  return DOCUMENT_EXTENSIONS.has(name.slice(name.lastIndexOf('.') + 1).toLowerCase()) && name.includes('.');
}

/** One label, only when exactly one category qualifies; otherwise Ask the Accountant (spec 6.1, plan D7). */
export function classify(e: ClassifyInput): MailLabel {
  const attachments = e.attachments.slice(0, MAX_ATTACHMENTS);
  const fields = [tokens(e.subject), tokens(e.text), ...attachments.map((a) => tokens(a.filename))];
  const any = (p: Phrases) => fields.some((f) => hasPhrase(f, p));

  const invoiceWords = any(INVOICE);
  const receiptWords = any(RECEIPT);
  const hasDocument = attachments.some(isDocument);
  const unsubscribe = fields[1]!.includes('unsubscribe');

  const qualifies: MailLabel[] = [];
  if (invoiceWords && hasDocument) qualifies.push('invoice');
  if (receiptWords) qualifies.push('receipt');
  if (any(OTHER)) qualifies.push('other');
  if ((e.bulk || unsubscribe) && !hasDocument && !invoiceWords && !receiptWords) qualifies.push('junk');
  return qualifies.length === 1 ? qualifies[0]! : 'ask';
}
