import { normalizeLabel } from './parse.ts';

// The labels printed next to each detail, the labels that are never a detail, and the words that say what a document
// is. Labels are compared after normalizeLabel (case, spaces, dots and colons ignored). General words only: what one
// vendor prints differently is learned from the person's corrections (hints), never written here.

/**
 * What a label can stand for, with a strength (a stronger label wins):
 * - `number`: the document's own number; `refNumber` ("Reference No.") only on an invoice; `billNumber` ("Receipt No")
 *   only on a bill that is not a receipt.
 * - `date`: the date of an invoice or credit memo; `payDate`: the payment date of a receipt.
 * - `po`; `total`; `due`: a balance or amount due, used only when no total is printed; `paid`: a receipt's amount;
 *   `subtotal`: a receipt's amount when nothing else is printed.
 * - `paidInvoice`: the invoices a receipt pays.
 * - `priorBalance`: a balance carried over from before (a statement); then only the new charges are the total.
 * - `other`: a label that is never one of the details (it stops a value, and is never read as one).
 */
export type Role =
  | 'number'
  | 'refNumber'
  | 'billNumber'
  | 'date'
  | 'payDate'
  | 'po'
  | 'total'
  | 'due'
  | 'paid'
  | 'subtotal'
  | 'paidInvoice'
  | 'priorBalance'
  | 'other';
export type Roles = Partial<Record<Role, number>>;

/** The longest label, in words ("Customer P . O . No" is six). */
export const MAX_LABEL_WORDS = 6;

export const LABELS = new Map<string, Roles>();

function add(role: Role, strength: number, labels: string[]) {
  for (const label of labels) {
    const key = normalizeLabel(label);
    LABELS.set(key, { ...LABELS.get(key), [role]: strength });
  }
}

const INVOICE_NUMBER = ['Invoice Number', 'Invoice No', 'Invoice #', 'Invoice No #', 'Invoice Num', 'Inv No', 'Inv #', 'Inv Number'];
add('number', 2, [
  ...INVOICE_NUMBER,
  'Document Number',
  'Document No',
  'Document #',
  'Credit Memo Number',
  'Credit Memo No',
  'Credit Memo #',
  'Credit Note Number',
  'Credit Note No',
  'Credit Note #',
]);
add('refNumber', 1, ['Reference No', 'Reference #']);
add('billNumber', 1, ['Receipt No', 'Receipt Number', 'Receipt #']);
add('paidInvoice', 1, [...INVOICE_NUMBER, 'Invoices', 'Payment For', 'Invoice(s)']);

add('date', 2, [
  'Invoice Date',
  'Inv Date',
  'Invoice Dt',
  'Document Date',
  'Date of Issue',
  'Issue Date',
  'Date Issued',
  'Billing Date',
  'Credit Date',
  'Credit Memo Date',
  'Credit Note Date',
]);
add('date', 1, ['Date', 'Receipt Date']);
add('payDate', 2, ['Payment Date', 'Date Paid', 'Paid On', 'Deposit Date', 'Date/Time', 'Transaction Date', 'Receipt Date']);
add('payDate', 1, ['Date']);

add('po', 2, [
  'PO',
  'PO #',
  'PO Number',
  'PO No',
  'PO No #',
  'Purchase Order',
  'Purchase Order No',
  'Purchase Order Number',
  'Purchase Order #',
  'Customer PO',
  'Customer PO #',
  'Customer PO No',
  'Customer PO Number',
  'Cust PO',
  'Cust PO #',
  'Cust PO No',
  'Provider PO',
  'Provider PO #',
  'Your PO',
  'Your PO #',
  'Client PO',
]);
add('po', 1, [
  'Your Order',
  'Your Order No',
  'Your Order #',
  'Customer Ref Number',
  'Customer Ref No',
  'Customer Reference',
  'Your Ref',
  'Your Reference',
]);

const TOTALS = [
  'Invoice Total',
  'Total Invoice',
  'Invoice Total (USD)',
  'Total Invoice Amount',
  'Total Charges This Invoice',
  'Total Amount',
  'Total USD',
  'USD Total',
  'Total (USD)',
  'Total Net',
  'Grand Total',
  'New Charges',
  'Current Charges',
  'Total New Charges',
  'Total Current Charges',
];
add('total', 3, TOTALS);
add('total', 2, ['Total']);
add('paid', 2, [...TOTALS, 'Total']);
add('due', 1, [
  'Amount Due',
  'Amount Due (USD)',
  'Balance Due',
  'Balance Due (USD)',
  'Total Due',
  'Total Due This Invoice',
  'Total Amount Due',
  'Total Balance Due',
  'Please Pay This Amount',
  'Balance Remaining',
  'Pay This Amount',
]);
add('paid', 4, ['Amount Paid', 'Amount Received', 'Deposit Amt', 'Deposit Amount', 'Total Paid', 'Paid Amount']);
add('paid', 3, ['Payment Amount']);
add('subtotal', 1, ['Subtotal', 'Sub Total']);
add('priorBalance', 1, ['Previous Balance', 'Prior Balance', 'Balance Forward', 'Previous Statement Balance', 'Last Statement Balance']);

add('other', 1, [
  // Numbers that are not the document's own.
  'Customer No',
  'Customer Number',
  'Customer #',
  'Customer ID',
  'Cust No',
  'Customer',
  'Account',
  'Account No',
  'Account Number',
  'Account #',
  'Account ID',
  'Acct #',
  'Acct',
  'Order',
  'Order No',
  'Order Number',
  'Order #',
  'Sales Order',
  'Sales Order No',
  'SalesOrder',
  'SO Number',
  'Our Order',
  'Our Ref',
  'Original Invoice No',
  'Original Invoice Number',
  'Original Invoice',
  'Tracking',
  'Tracking #',
  'Tracking No',
  'Tracking Number',
  'Tracking Numbers',
  'Page',
  'Reference',
  'Reference Number',
  'Register Number',
  'Batch Number',
  'Batch No',
  'Deposit No',
  'Entry Number',
  'Transaction ID',
  'Authorization Code',
  'Authorization #',
  'Approval',
  'RMA #',
  'Shipment',
  'Shipment Number',
  'Bill To #',
  'Sold To #',
  'Ship To #',
  'Federal ID',
  'EIN',
  'Tax ID',
  'Customer Tax ID',
  'Tax Reg Number',
  'Item',
  'Item No',
  'Item Number',
  'Part Number',
  // Dates that are not the document's date.
  'Due Date',
  'Date Due',
  'Due',
  'Invoice Due',
  'Payment Due',
  'Order Date',
  'Order Entry Date',
  'Entry Date',
  'Ship Date',
  'Shipped Date',
  'Date Shipped',
  'Shipment Date',
  'Req Ship Date',
  'Print Date',
  'Printed',
  'Printed On',
  'Run Date',
  'A/R Date',
  'Discount Date',
  'Delivery Date',
  'Date Completed',
  'Period',
  'Billing Period',
  // Not a PO.
  'PO Box',
  'P O Box',
  // Amounts that are not the total.
  'Sub-Total',
  'Sub Totals',
  'Sub-Totals',
  'Subtotal Net',
  'Invoice Subtotal',
  'Total MSRP',
  'Total Discount',
  'Total Discounts',
  'Total due less',
  'Total Shipping',
  'Total Shipping Charges',
  'Total Freight',
  'Total Tax',
  'Tax Total',
  'Total Tax Amount',
  'Total Weight',
  'Total Volume',
  'Total Misc',
  'Total Charges',
  'Total Qty',
  'Total Quantity',
  'Total Units',
  'Total Items',
  'Item Total',
  'Line Total',
  'Extended Total',
  'Ext Total',
  'Extended Price',
  'Ext Price',
  'Posting Total',
  'Report Total',
  'Payment Made',
  'Payment',
  'Payments',
  'Total Balance',
  'Invoice Amount',
  'Credit Amount',
  'Amount',
  'Price',
  'Unit Price',
  'Rate',
  'Discount',
  'Tax',
  'Sales Tax',
  'Freight',
  'Handling Fee',
  'Net Price',
  // Other common labels.
  'Terms',
  'Payment Terms',
  'Payment Term',
  'Terms Code',
  'Ship Via',
  'Ship Method',
  'Shipping Method',
  'Shipping Condition',
  'FOB',
  'Memo',
  'Subsidiary',
  'Phone',
  'Fax',
  'Email',
  'Tel',
  'Location',
  'Route',
  'Description',
  'Qty',
  'Quantity',
  'UOM',
  'Status',
  'Currency',
  'Payment Method',
  'Payment Mode',
  'Payment Type',
  'Bill To',
  'Ship To',
  'Sold To',
  'Remit To',
  'Contact',
  'Customer Contact',
  'Salesperson',
  'Salesperson ID',
  'Sales Rep',
  'Sales Rep ID',
  'Rep',
  'Notes',
  'Comment',
  'Comments',
]);

/** A cell that only says the currency, skipped when a value is looked for beside its label. */
export const CURRENCY_ONLY = /^(?:\$|USD|US\$|\(USD\))$/i;

/** What a document calls itself, as whole words in its title. */
export const TITLE_WORDS: { kind: 'credit' | 'receipt' | 'invoice'; words: RegExp }[] = [
  { kind: 'credit', words: /\bcredit (?:memos?|notes?)\b/ },
  { kind: 'receipt', words: /\breceipts?\b/ },
  { kind: 'invoice', words: /\b(?:invoices?|cash sale)\b/ },
];
/** Words that make a cell a sentence ("Due on Receipt", "Pay upon receipt"), not a title. */
export const NOT_TITLE_WORDS = new Set([
  'due',
  'on',
  'upon',
  'per',
  'of',
  'for',
  'with',
  'the',
  'this',
  'your',
  'our',
  'to',
  'from',
  'by',
  'in',
  'at',
  'and',
  'or',
  'a',
  'an',
  'is',
  'be',
  'please',
  'thank',
  'all',
  'any',
  'if',
  'not',
  'no',
  'number',
  'date',
  'total',
  'amount',
]);
