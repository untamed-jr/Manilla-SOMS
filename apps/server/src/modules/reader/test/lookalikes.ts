// Invented lookalike invoices, credit memos and receipts for the reader's tests: one per layout pattern the reader must
// handle. Every vendor, name, number, date and amount here is made up. `fixtures.ts` draws them into PDFs with pdf-lib.
import { drawPages, INVOICE_PAGES, type Placed } from './fixtures.ts';

/** `[text, x, top]` or `[text, x, top, size]`: `top` is the baseline, measured down from the top of a 612 by 792 page. */
type T = [string, number, number, number?];
const page = (...items: T[]): Placed[] => items.map(([text, x, top, size]) => ({ text, x, top, size }));
/** The same text drawn twice a fraction of a point apart, as some programs fake bold type. */
const bold = (text: string, x: number, top: number, size = 9): T[] => [[text, x, top, size], [text, x + 0.3, top + 0.2, size]];

const BILL_TO: T[] = [['Bill To', 40, 230], ['Maple Street Clinic', 40, 244], ['77 Elm Court, Suite 2', 40, 258], ['Riverton, CA 90001', 40, 272]];
const FINE_PRINT = page(
  ['Terms and conditions of sale. Goods remain the property of the seller until paid in full.', 60, 80, 9],
  ['Claims for damage must be made to the carrier within five days of delivery.', 60, 95, 9],
  ['Returns need an authorization and may carry a restocking fee.', 60, 110, 9],
);

export const LOOKALIKES = {
  /** 1. Label then value on one line (the Task 1 invoice). */
  cedarRidge: INVOICE_PAGES,

  /** 1, 9. Labels in a header row over a value row, drawn values first (out of order); a name in the PO cell. */
  harborHeaderRow: [
    page(
      ['HM-0290', 72, 156], ['02/26/2027', 200, 156], ['Lindqvist', 310, 156], ['Net 30', 420, 156],
      ['Harbor Mobility', 72, 60, 16], ['INVOICE', 430, 60, 16],
      ['Invoice Number', 72, 140], ['Invoice Date', 200, 140], ['Customer PO', 310, 140], ['Terms', 420, 140],
      ...BILL_TO,
      ['Wheel lock kit', 72, 330], ['$1,050.00', 480, 330],
      ['Total', 400, 400], ['$1,050.00', 480, 400],
    ),
  ],

  /** 2, 4, 9. The number under the title with no label; a paid invoice whose balance due is $0.00; "PO# 4417-3". */
  harborTitleNumber: [
    page(
      ['INVOICE', 470, 60, 16], ['# HM-0315', 480, 90], ['Balance Due', 470, 112], ['$0.00', 500, 126],
      ['Harbor Mobility', 46, 140, 12], ['12 Pier Road', 46, 155], ['Bayport, FL 30001', 46, 167],
      ...BILL_TO,
      ['Invoice Date :', 380, 320], ['03/02/2027', 480, 320],
      ['Terms :', 380, 340], ['Due on Receipt', 480, 340],
      ['Due Date :', 380, 360], ['03/02/2027', 480, 360],
      ['P.O.# :', 380, 383], ['PO# 4417-3', 480, 383],
      ['Wheel lock', 86, 446], ['412.00', 520, 446],
      ['Sub Total', 413, 549], ['412.00', 520, 549],
      ['Total', 429, 576], ['$412.00', 520, 576],
      ['Payment Made', 389, 603], ['(-) 412.00', 514, 603],
      ['Balance Due', 396, 632], ['$0.00', 530, 632],
      ['We received your payment, with thanks.', 46, 709],
    ),
  ],

  /** 2. "Document Number" with its value in the same cell, beside other numbers that are not it. */
  northwindDocNumber: [
    page(
      ['Northwind Medical', 160, 40, 14], ['One Northwind Way', 160, 55],
      ['TAX INVOICE', 450, 106, 12],
      ['Bill To #', 31, 130], ['778812', 133, 130],
      ['Maple Street Clinic', 31, 145],
      ['Document Number 4410029', 334, 145],
      ['Document Date', 334, 160], ['03/05/2027', 430, 160],
      ['Order Number', 334, 175], ['55120', 430, 175],
      ['Order Date', 334, 190], ['03/01/2027', 430, 190],
      ['Customer PO No.', 334, 205], ['4405-1', 430, 205],
      ['Payment Term', 334, 220], ['NET 45', 430, 220],
      ['Gel cushion', 132, 330], ['$318.00', 500, 330],
      ['Subtotal', 399, 380], ['$318.00', 500, 380],
      ['Handling Fee', 399, 394], ['$27.50', 505, 394],
      ['Total Tax', 399, 408], ['$0.00', 509, 408],
      ['Total', 399, 422], ['$345.50', 500, 422],
    ),
  ],

  /** 2, 9. "Reference No." as the number of an invoice; two PO labels; a sales order number that is not a PO. */
  juniperReference: [
    page(
      ['Invoice', 370, 40, 14],
      ['Reference No.:', 370, 70], ['JH20311', 515, 70],
      ['Date:', 370, 84], ['11-Feb-2027', 515, 84],
      ['Due Date:', 370, 98], ['13-Mar-2027', 515, 98],
      ['Customer ID:', 370, 112], ['CU-9902', 515, 112],
      ['Juniper Health', 40, 117, 12], ['9 Harbor Lane', 40, 131],
      ...BILL_TO,
      ['CUSTOMER REF. NUMBER', 40, 320, 9], ['TERMS', 200, 320, 9],
      ['4613-7', 40, 332, 9], ['30 Days Net', 200, 332, 9],
      ['SO TYPE', 40, 350, 9], ['SO NUMBER', 115, 350, 9], ['CUSTOMER P.O. NO.', 420, 350, 9],
      ['RT', 40, 362, 9], ['SO-66120', 115, 362, 9], ['4613-7', 420, 362, 9],
      ['Grab bar', 67, 400], ['88.40', 530, 400],
      ['Sales Total:', 420, 700], ['88.40', 530, 700],
      ['Tax Total:', 420, 712], ['0.00', 534, 712],
      ['Total (USD):', 420, 724], ['88.40', 530, 724],
    ),
  ],

  /** 3, 9. Online billing: "Invoice number", "Date of issue", "Date due", a headline "$275.00 USD due"; no PO. */
  bluebirdInvoice: [
    page(
      ['Invoice', 30, 30, 16], ['Bluebird Hosting', 430, 30],
      ['Invoice number 7C2D11AA-0007', 30, 69],
      ['Date of issue', 30, 82], ['February 14, 2027', 103, 82],
      ['Date due', 30, 96], ['February 28, 2027', 103, 96],
      ['Bluebird Hosting', 30, 124], ['Bill to', 251, 124],
      ['Maple Street Clinic', 251, 141],
      ['$275.00 USD due February 28, 2027', 30, 271, 14],
      ['Description', 30, 338], ['Qty', 414, 338], ['Unit price', 448, 338], ['Amount', 540, 338],
      ['Web hosting', 30, 358], ['1', 423, 358], ['$275.00', 455, 358], ['$275.00', 540, 358],
      ['Subtotal', 306, 448], ['$275.00', 540, 448],
      ['Total', 306, 462], ['$275.00', 540, 462],
      ['Amount due', 306, 476], ['$275.00 USD', 523, 476],
    ),
  ],

  /** 3. Its receipt: "Receipt number" (the receipt's own), "Date paid", "Amount paid", "Invoice number" (the invoice it pays). */
  bluebirdReceipt: [
    page(
      ['Receipt', 30, 30, 16], ['Bluebird Hosting', 430, 30],
      ['Invoice number 7C2D11AA-0007', 30, 69],
      ['Receipt number 3301-4410', 30, 82],
      ['Date paid', 30, 96], ['February 15, 2027', 104, 96],
      ['Bluebird Hosting', 30, 124], ['Bill to', 251, 124],
      ['Maple Street Clinic', 251, 141],
      ['$275.00 paid on February 15, 2027', 30, 190, 14],
      ['Web hosting', 30, 253], ['1', 439, 253], ['$275.00', 470, 253], ['$275.00', 540, 253],
      ['Subtotal', 306, 481], ['$275.00', 540, 481],
      ['Total', 306, 496], ['$275.00', 540, 496],
      ['Amount paid', 306, 510], ['$275.00', 540, 510],
      ['Payment history', 30, 545],
      ['Payment method', 30, 587], ['Date', 220, 587], ['Amount paid', 360, 587], ['Receipt number', 470, 587],
      ['Visa - 4242', 30, 607], ['February 15, 2027', 220, 607], ['$275.00', 368, 607], ['3301-4410', 480, 607],
    ),
  ],

  /** 4. Autopay: the headline "Total Due This Invoice" is $0.00, and "Total Charges This Invoice" is the total. */
  northwindAutopay: [
    page(
      ['Invoice Date: 03/01/2027', 416, 57],
      ['PO Box 3001', 36, 78], ['Account Number: 6630', 422, 78],
      ['Riverton, CA 90002', 36, 90], ['Invoice Number: NM-55210', 400, 90],
      ['Due Date: 03/10/2027', 430, 114],
      ['INVOICE', 247, 130, 14],
      ['Maple Street Clinic', 36, 151],
      ['77 Elm Court, Suite 2', 36, 164], ['Total Due This Invoice', 410, 164],
      ['Riverton, CA 90001', 36, 175], ['$0.00', 448, 175],
      ['Description', 36, 269], ['Charges', 349, 269],
      ['Answering service', 38, 286], ['$142.50', 351, 286],
      ['After-hours line', 38, 302], ['$31.75', 356, 302],
      ['Discount after-hours line', 38, 317], ['($31.75)', 350, 317],
      ['Overflow minutes', 38, 338], ['$151.40', 351, 338],
      ['Patch time', 38, 359], ['$24.50', 356, 359],
      ['Total Charges This Invoice:', 36, 376], ['$318.40', 351, 376],
      ['Payments applied:', 36, 405],
      ['Date', 36, 420], ['Payment', 199, 420], ['Credit', 264, 420],
      ['03/01/2027', 36, 436], ['Auto-Pay', 93, 436], ['$318.40', 205, 436], ['$0.00', 276, 436],
      ['Please Remit To:', 36, 699],
      ['Northwind Medical', 36, 712], ['Total Due This Invoice', 401, 712],
      ['PO Box 3001', 36, 722], ['$0.00', 439, 722],
    ),
  ],

  /** 5. Several totals: "Sub Total", "Freight", "Total Invoice"; a "Total" column in the items; a print stamp. */
  cedarSeveralTotals: [
    page(
      ['Sales Invoice', 450, 26, 14],
      ['Invoice No: CR-6290', 367, 77],
      ['Cedar Ridge Supply', 42, 84, 12], ['Customer No: 418820', 354, 95],
      ['Bill TO:', 42, 154], ['Maple Street Clinic', 87, 154],
      ['Cust. PO', 68, 321, 9], ['SalesOrder', 143, 321, 9], ['Order Date', 212, 321, 9], ['Terms', 290, 321, 9],
      ['Inv.Date', 439, 321, 9], ['Due Date', 499, 321, 9],
      ['031527-ANNA', 58, 351, 9], ['SO5521003', 139, 351, 9], ['03/10/2027', 214, 351, 9], ['Net 30', 290, 351, 9],
      ['03/15/2027', 434, 351, 9], ['04/14/2027', 497, 351, 9],
      ['Ln', 50, 378, 9], ['Item', 71, 378, 9], ['QTY', 300, 378, 9], ['Price', 417, 378, 9], ['Total', 486, 378, 9],
      ['1', 62, 396, 9], ['Caster wheel', 140, 396, 9], ['2', 329, 396, 9], ['$410.00', 450, 396, 9], ['$820.00', 519, 396, 9],
      ['Sub Total:', 406, 509], ['$820.00', 519, 509],
      ['Freight:', 406, 527], ['$35.50', 529, 527],
      ['Total Invoice:', 406, 560], ['$855.50', 519, 560],
      ['03/16/2027', 35, 767, 8], ['09:02:17 AM', 31, 776, 8],
    ),
  ],

  /** 5. A "Total 2.00" inside a Charges block on page 1, and "Total USD 948.15" on page 2. */
  harborCharges: [
    page(
      ['INVOICE', 521, 33, 14],
      ['Harbor Mobility | 12 Pier Road | Bayport', 34, 54, 9], ['Invoice Number: HM-0402', 465, 54, 9],
      ['Account ID:', 43, 83, 9], ['4471', 139, 83, 9], ['Invoice Date:', 374, 83, 9], ['3/12/2027', 465, 83, 9],
      ['PO #:', 43, 94, 9], ['37422-HM', 139, 94, 9], ['Due date:', 374, 94, 9], ['2027-06-10#12:00:00', 465, 94, 9],
      ['Order #:', 43, 105, 9], ['ORD-88213', 139, 105, 9], ['Payment terms:', 374, 105, 9], ['90 days net', 465, 105, 9],
      ['Bill to:', 43, 176, 9], ['Maple Street Clinic', 43, 188, 9],
      ['Caster fork', 108, 281, 9], ['946.15', 545, 281, 9],
      ['Charges', 108, 473, 9], ['Amount', 438, 473, 9],
      ['Freight Surcharge', 108, 489, 9], ['2.00', 452, 489, 9],
      ['Total', 108, 506, 9], ['2.00', 452, 506, 9],
    ),
    page(
      ['INVOICE', 521, 33, 14],
      ['Harbor Mobility | 12 Pier Road | Bayport', 34, 54, 9], ['Invoice Number: HM-0402', 465, 54, 9],
      ['Net Price', 312, 655, 9], ['946.15', 545, 655, 9],
      ['Total charges', 312, 678, 9], ['2.00', 560, 678, 9],
      ['Total USD', 312, 689, 9], ['948.15', 528, 689, 9],
      ['Page 2 of 2', 531, 766, 8],
    ),
  ],

  /** 5. "Total due less ... if paid by ..." and "Total Shipping Charges" are not the total; "Total Invoice" is. */
  alderTotalDueLess: [
    page(
      ['Alder Pest Control', 84, 31, 12], ['INVOICE', 269, 107, 12],
      ['Provider PO #', 45, 145, 8], ['Dealer Account', 120, 145, 8], ['Order #', 222, 145, 8], ['Invoice #', 301, 145, 8],
      ['Invoice Date', 363, 145, 8], ['Invoice Due', 433, 145, 8], ['Payment Terms', 509, 145, 8],
      ['37530-AP', 47, 156, 8], ['7700342', 130, 156, 8], ['8800123', 224, 156, 8], ['640271', 306, 156, 8],
      ['03/08/27', 372, 156, 8], ['06/06/27', 441, 156, 8], ['NET 90', 528, 156, 8],
      ...BILL_TO,
      ['Quarterly service', 156, 426, 9], ['1,500.00', 545, 426, 9],
      ['Subtotal:', 419, 545, 9], ['1,500.00', 554, 545, 9],
      ['Total due less $45.00 if paid by 06/06/27:', 45, 561, 9], ['1455.00', 400, 561, 9],
      ['Total Shipping Charges:', 370, 577, 9], ['83.20', 568, 577, 9],
      ['Total Invoice:', 386, 600, 9], ['1,583.20', 541, 600, 9],
    ),
  ],

  /** 6, 9, 14. A credit memo whose labels say "INVOICE NUMBER" and "INVOICE TOTAL"; a PO cell "INV:12345678 PO:"; fine print on page 2. */
  juniperCreditMemo: [
    page(
      ['CREDIT MEMO', 426, 23, 14],
      ['Juniper Health', 67, 50, 12],
      ['CUSTOMER NUMBER', 380, 55, 8], ['INVOICE NUMBER', 495, 55, 8],
      ['9 Harbor Lane', 67, 74], ['58210', 400, 74, 9], ['51200044', 505, 74, 9],
      ['INVOICE DATE', 395, 95, 8], ['INVOICE TOTAL', 495, 95, 8],
      ['05-MAR-27', 400, 115, 9], ['-$187.45', 505, 115, 9],
      ['Maple Street Clinic', 68, 194, 9],
      ...bold('ORDER', 33, 259, 7), ...bold('ENTRY DATE', 24, 267, 7), ...bold('CUSTOMER PO', 434, 263, 7),
      ...bold('31-JAN-27', 28, 281, 7), ...bold('INV:12345678 PO:', 434, 281, 7),
      ['Armrest pad', 21, 316, 8], ['-1', 277, 316, 8], ['187.45', 525, 316, 8], ['-187.45', 567, 316, 8],
      ['Invoice Subtotal:', 293, 430, 8], ['USD -187.45', 436, 430, 8],
      ['Invoice Total :', 304, 466, 8], ['USD', 436, 466, 8], ['-187.45', 459, 466, 8],
    ),
    FINE_PRINT,
  ],

  /** 14. The invoice that follows the credit memo in the same file (pages 3 and 4). */
  juniperInvoiceAfterMemo: [
    page(
      ['INVOICE', 453, 23, 14],
      ['Juniper Health', 67, 50, 12],
      ['CUSTOMER NUMBER', 380, 55, 8], ['INVOICE NUMBER', 495, 55, 8],
      ['9 Harbor Lane', 67, 74], ['58210', 400, 74, 9], ['51200061', 505, 74, 9],
      ['INVOICE DATE', 395, 95, 8], ['INVOICE TOTAL', 495, 95, 8],
      ['04-MAR-27', 400, 115, 9], ['$1,456.00', 505, 115, 9],
      ['Maple Street Clinic', 68, 194, 9],
      ...bold('CUSTOMER PO', 434, 263, 7), ...bold('PO#030427WREN', 434, 281, 7),
      ['Power chair', 21, 316, 8], ['1,456.00', 525, 316, 8], ['1,456.00', 564, 316, 8],
      ['Invoice Total :', 304, 466, 8], ['USD', 436, 466, 8], ['1,456.00', 459, 466, 8],
    ),
    FINE_PRINT,
  ],

  /** 6. A "Credit Note" with "USD TOTAL: $-615.00" and an "Original Invoice No:" that is not its number. */
  cedarCreditNote: [
    page(
      ['Credit Note', 500, 30, 14], ['CRN-5512', 500, 61],
      ['Cedar Ridge Supply', 58, 40, 12],
      ['Customer No:', 407, 78], ['418820', 514, 78],
      ['Original Invoice No:', 384, 92], ['INV-5501', 502, 92],
      ['TO: Maple Street Clinic', 71, 162],
      ['Cust. PO', 57, 287, 9], ['Sales Order', 123, 287, 9], ['Terms', 394, 287, 9], ['Credit Date', 464, 287, 9],
      ['SPRING-07', 56, 307, 9], ['ORD-5530', 125, 307, 9], ['Net 90', 394, 307, 9], ['03/07/2027', 470, 307, 9],
      ['Returned walker', 176, 347, 9], ['-1.00', 434, 347, 9], ['-615.00', 550, 347, 9],
      ['Sub Total:', 393, 657], ['$-615.00', 540, 657],
      ['USD TOTAL:', 397, 711], ['$-615.00', 540, 711],
      ['Printed on:', 34, 730, 8], ['03/08/27', 34, 737, 8],
    ),
  ],

  /** 6. "Credit Memos" with its number beside the title, the amount printed positive, and an empty PO column. */
  northwindCreditMemos: [
    page(
      ['Credit Memos', 382, 23], ['CR00412', 473, 23],
      ['Northwind Medical', 24, 35], ['Date', 382, 35], ['2/26/2027', 473, 35],
      ['Customer:', 42, 124], ['Maple Street Clinic', 42, 142],
      ['Purchase Order', 28, 242, 9], ['Customer ID', 145, 242, 9], ['Salesperson ID', 250, 242, 9],
      ['645120', 145, 254, 9],
      ['Description:', 26, 276, 9], ['Amount', 555, 276, 9],
      ['Credit Amount', 26, 286, 9], ['$ 512.90', 540, 286, 9],
      ['Subtotal', 382, 649, 9], ['$ 512.90', 540, 649, 9],
      ['Total', 382, 721, 9], ['$ 512.90', 540, 721, 9],
    ),
  ],

  /** 7, 12. "PAYMENT RECEIPT" with "Amount Received" and a "Payment for" table paying two invoices; the vendor by a spelling. */
  harborPaymentReceipt: [
    page(
      ['HARBOUR MOBILITY GROUP, INC.', 244, 65, 14], ['12 Pier Road', 244, 97],
      ['PAYMENT RECEIPT', 247, 209, 14],
      ['Payment Date', 40, 272], ['03/05/2027', 169, 272],
      ['Amount Received', 452, 289],
      ['Reference Number', 40, 303], ['REF-55102', 169, 303], ['$1,240.00', 467, 303],
      ['Payment Mode', 40, 336], ['Online', 169, 336],
      ['Received From', 40, 411], ['Maple Street Clinic', 40, 438],
      ['Payment for', 40, 641],
      ['Invoice Number', 47, 683], ['Invoice Date', 175, 683], ['Invoice Amount', 347, 683], ['Payment Amount', 470, 683],
      ['HM-0315', 47, 712], ['02/20/2027', 179, 712], ['$620.00', 387, 712], ['$620.00', 519, 712],
      ['HM-0322', 47, 730], ['02/27/2027', 179, 730], ['$620.00', 387, 730], ['$620.00', 519, 730],
    ),
  ],

  /** 7. A browser-printed "Transaction receipt", a PO field holding a date, and a masked card line. */
  cedarTransactionReceipt: [
    page(
      ['3/1/27, 10:15 AM', 24, 15, 8], ['about:blank', 333, 15, 8],
      ['Transaction receipt', 41, 42, 14], ['01-Mar-2027 10:15:02 EST', 440, 42, 9],
      ['Cedar Ridge Supply', 54, 68], ['https://cedar-ridge.example/', 54, 109],
      ['Order Information', 41, 138],
      ['Invoice Number :', 41, 153], ['CR-2101', 147, 153], ['P.O. Number :', 306, 153], ['03/01/27', 413, 153],
      ['Order number :', 41, 166], ['Customer ID :', 306, 166], ['418820', 413, 166],
      ['Billing Information', 41, 204], ['Maple Street Clinic', 41, 219],
      ['Total:', 51, 317], ['$8,150.00', 500, 317],
      ['Date/Time :', 41, 366], ['01-Mar-2027 10:15:01 EST', 147, 366],
      ['Transaction ID :', 41, 379], ['TX-90311', 147, 379],
      ['Payment Method :', 41, 405], ['Visa ending in 9876', 147, 405],
      ['Card: XXXX-XXXX-XXXX-9876', 41, 418],
      ['about:blank', 24, 768, 8], ['1/1', 577, 768, 8],
    ),
  ],

  /** 7. A cash receipts journal paying two invoices and a credit memo printed "61.20-"; a masked card number. */
  alderCashJournal: [
    page(
      ['Cash Receipts Journal', 36, 17, 12],
      ['Register Number: RG-7731', 36, 32, 9],
      ['Alder Pest Control', 390, 57, 9],
      ['Card Deposits Batch', 36, 71, 9],
      ['Amount', 192, 93, 8], ['Invoice', 362, 93, 8],
      ['Invoice Number', 36, 103, 8], ['Applied', 194, 103, 8], ['Balance', 361, 103, 8],
      ['Bank: B', 36, 117, 8],
      ['Batch Number: 5120', 118, 129, 8], ['Deposit Date: 3/2/2027', 236, 129, 8], ['Deposit Amt:', 462, 129, 8], ['1,198.80', 535, 129, 8],
      ['MAPLE-01 MAPLE STREET CLINIC', 36, 140, 8],
      ['Card Number: XXXX-XXXX-XXXX-9876', 124, 150, 8],
      ['AP-1001-IN', 47, 162, 8], ['712.40', 202, 162, 8], ['0.00', 387, 162, 8], ['712.40', 484, 162, 8],
      ['AP-1004-CM', 47, 173, 8], ['61.20-', 213, 173, 8], ['0.00', 387, 173, 8], ['61.20-', 495, 173, 8],
      ['AP-1009-IN', 47, 184, 8], ['547.60', 209, 184, 8], ['0.00', 387, 184, 8], ['547.60', 491, 184, 8],
      ['Posting Total:', 121, 198, 8], ['1,198.80', 202, 198, 8],
      ['Report Total:', 125, 294, 8], ['1,198.80', 202, 294, 8],
      ['Run Date: 3/2/2027 09:14:33AM', 36, 722, 8], ['Page: 1', 546, 722, 8],
    ),
  ],

  /** 8, 9, 14. A "Service Receipt" that is a bill (balance due above zero); an empty PO cell; report pages with no number. */
  alderServiceBill: [
    page(
      ['Service Receipt', 348, 52, 14],
      ['Location:', 53, 96, 9], ['Alder Pest Control', 119, 96, 9],
      ['Receipt No:', 316, 107, 9], ['AP-7745', 464, 107, 9],
      ['Receipt Date:', 316, 118, 9], ['03/04/2027', 464, 118, 9],
      ['Payment Term:', 316, 129, 9], ['NET 10 DAYS', 464, 129, 9],
      ['Customer No:', 316, 140, 9], ['27740', 464, 140, 9],
      ['PO Number:', 316, 162, 9],
      ['Service Visit No:', 316, 173, 9], ['SV-3301', 464, 173, 9],
      ['Bill To:', 316, 196, 9], ['Maple Street Clinic', 316, 207, 9],
      ['Pest service visit', 177, 348, 9], ['96.10', 445, 348, 9],
      ['Sub Total: 96.10', 399, 401, 9],
      ['Tax: 0.30', 419, 412, 9],
      ['Total: 96.40', 415, 423, 9],
      ['Amount 0.00', 407, 436, 9], ['Received:', 399, 442, 9],
      ['Remit now', 273, 453, 9], ['Balance Due: 96.40', 387, 453, 9],
    ),
    page(
      ['Service Receipt', 348, 52, 14],
      ['Receipt No:', 316, 107, 9], ['AP-7745', 464, 107, 9],
      ['Receipt Date:', 316, 118, 9], ['03/04/2027', 464, 118, 9],
      ['Call us to pay by phone.', 214, 383, 9],
    ),
    page(['Service Report', 198, 63, 14], ['Devices inspected: 12', 60, 120], ['Next visit: June', 60, 140]),
    page(['Site Survey', 198, 63, 14], ['All exits clear.', 60, 120]),
    FINE_PRINT,
  ],

  /** 8, 9. A "Cash Sale" is an invoice; its number under the title with a "#"; "PO#" in a header row. */
  juniperCashSale: [
    page(
      ['Juniper Health', 167, 33, 12], ['Cash', 451, 33, 16], ['Sale', 520, 33, 16],
      ['9 Harbor Lane', 167, 44], ['United States', 167, 73], ['#JS-40917', 474, 73],
      ['Bill To', 41, 118], ['Ship To', 166, 118], ['TOTAL', 325, 118],
      ['Maple Street Clinic', 41, 141], ['$310.75', 468, 148, 14],
      ['Payment Method', 41, 210, 9], ['Date', 149, 210, 9], ['PO#', 257, 210, 9], ['Sales Rep', 365, 210, 9],
      ['VISA', 41, 222, 9], ['3/6/2027', 149, 222, 9], ['4407', 257, 222, 9], ['Dana Reyes', 365, 222, 9],
      ['Shower chair', 130, 271, 9], ['$310.75', 538, 271, 9],
      ['Subtotal', 443, 348, 9], ['$310.75', 538, 348, 9],
      ['Total', 458, 414, 9], ['$310.75', 538, 414, 9],
      ['JS-40917', 79, 754, 8],
    ),
  ],

  /** 8. A "Retail Sales Order" is neither an invoice nor a receipt; its order number and order date are not read. */
  northwindSalesOrder: [
    page(
      ['Retail Sales Order', 367, 37, 14],
      ['Order No.:', 367, 68], ['SO77120', 515, 68],
      ['Order Date:', 367, 80], ['3/6/2027', 515, 80],
      ['Customer ID:', 367, 92], ['CU-4471', 515, 92],
      ['Northwind Medical', 37, 115], ['www.northwind-medical.example', 37, 157],
      ['BILL TO:', 37, 182], ['Maple Street Clinic', 37, 193],
      ['Bath bench', 67, 308], ['1,375.00', 530, 308],
      ['Sales Total:', 445, 675], ['1,375.00', 529, 675],
      ['Total (USD):', 445, 723], ['1,375.00', 529, 723],
      ['Amount Paid:', 445, 735], ['0.00', 543, 735],
      ['Balance Remaining:', 427, 747], ['1,375.00', 529, 747],
    ),
  ],

  /** 9. "Your Order" is the PO; "Our Order" beside it is not. */
  cedarYourOrder: [
    page(
      ['Invoice #:', 402, 29], ['771204', 531, 29],
      ['Invoice Date:', 427, 54], ['2027-03-11', 520, 54],
      ['Cedar Ridge Supply', 34, 68, 12], ['Due Date:', 438, 68], ['2027-04-10', 520, 68],
      ...BILL_TO,
      ['Terms', 80, 300, 9], ['Ship Via:', 208, 300, 9], ['Our Order', 389, 300, 9], ['Shipment', 451, 300, 9], ['Your Order', 524, 300, 9],
      ['NET 30', 78, 312, 9], ['FREIGHT', 188, 312, 9], ['310045', 393, 312, 9], ['310046', 454, 312, 9], ['37420-AL', 525, 312, 9],
      ['Caster wheel', 149, 360, 9], ['2,460.00', 540, 360, 9],
      ['Total MSRP:', 444, 600], ['$4,100.00', 530, 600],
      ['Total Discount:', 434, 613], ['$1,640.00', 530, 613],
      ['Subtotal Net:', 442, 629], ['USD $2,460.00', 505, 629],
      ['Total Net:', 444, 658], ['USD $2,460.00', 505, 658],
    ),
  ],

  /** 9, 14. Two invoices in one file, one per page; "Customer P . O ." printed with broken spaces. */
  harborTwoInvoices: [
    twoInvoicesPage('HM-5120-IN', '3/1/2027', '4512-2', '2,047.30'),
    twoInvoicesPage('HM-5126-IN', '3/4/2027', '4519-3', '615.25'),
  ],

  /** 9. A PO in the rehab pattern printed alone, with no label. */
  northwindRehab: [
    page(
      ['INVOICE', 450, 40, 14], ['Northwind Medical', 40, 40, 12],
      ['Invoice No: NW-88120', 400, 70], ['Date: 03/09/2027', 400, 84],
      ...BILL_TO,
      ['Patient', 400, 300, 9], ['37522-NW', 400, 312, 9],
      ['Cushion', 60, 360], ['$84.00', 500, 360],
      ['Total', 420, 420], ['$84.00', 500, 420],
    ),
  ],

  /** 10. Order, ship and due dates beside the invoice date in one row, and a print date and run date stamp. */
  cedarDates: [
    page(
      ['INVOICE', 450, 40, 14], ['Cedar Ridge Supply', 40, 40, 12], ['Invoice No: CR-2318', 400, 70],
      ...BILL_TO,
      ['Order Date', 40, 300, 9], ['Ship Date', 140, 300, 9], ['Inv. Date', 240, 300, 9], ['Due Date', 340, 300, 9],
      ['02-MAR-27', 40, 312, 9], ['08-MAR-27', 140, 312, 9], ['09-MAR-27', 240, 312, 9], ['08-APR-27', 340, 312, 9],
      ['Total', 420, 420], ['$84.00', 500, 420],
      ['Printed on: 03/12/27', 40, 760, 8], ['Run Date: 3/12/2027 09:14:33AM', 300, 760, 8],
    ),
  ],

  /** 10. An impossible day is refused, so the date is blank. */
  cedarBadDate: [
    page(
      ['INVOICE', 450, 40, 14], ['Cedar Ridge Supply', 40, 40, 12],
      ['Invoice No: CR-2311', 400, 70], ['Invoice Date: 2/30/2027', 400, 84], ['Due Date: 3/30/2027', 400, 98],
      ...BILL_TO,
      ['Total', 420, 420], ['$84.00', 500, 420],
    ),
  ],

  /** 11. No total label: one amount alone, on the "Comments" line. */
  juniperComments: [
    page(
      ['Juniper Health', 52, 35, 12], ['INVOICE', 481, 35, 14],
      ['DATE:', 450, 66], ['3/3/2027', 520, 66],
      ['Invoice #', 449, 80], ['27031', 530, 80],
      ...BILL_TO,
      ['Description', 256, 330], ['Amount', 540, 330],
      ['Network upkeep', 44, 344],
      ['Comments', 37, 647], ['$180.00', 540, 647],
    ),
  ],

  /** 11. No total label: three amounts, one the sum of the other two. */
  juniperNoLabels: [
    page(
      ['Juniper Health', 61, 62, 12], ['INVOICE', 444, 62, 14],
      ['DATE:', 412, 91], ['1/20/2027', 487, 91],
      ['INVOICE #', 412, 105], ['31907', 499, 105],
      ...BILL_TO,
      ['DESCRIPTION', 234, 330], ['AMOUNT', 492, 330],
      ['Printer repair', 59, 350], ['$', 480, 350], ['250', 529, 350],
      ['Cable install', 59, 378], ['$', 480, 378], ['390', 529, 378],
      ['$', 480, 528], ['640', 529, 528],
    ),
  ],

  /** 11. No total label and two unrelated amounts: blank. */
  juniperTwoAmounts: [
    page(
      ['Juniper Health', 61, 62, 12], ['INVOICE', 444, 62, 14],
      ['DATE:', 412, 91], ['1/27/2027', 487, 91], ['INVOICE #', 412, 105], ['31908', 499, 105],
      ...BILL_TO,
      ['Consulting', 59, 350], ['$135.00', 520, 350],
      ['Travel', 59, 378], ['$62.00', 520, 378],
    ),
  ],

  /** 14. An eight-page invoice with its header and number on every page, then a page of fine print: one document. */
  cedarLongInvoice: [...Array.from({ length: 8 }, (_, i) => longInvoicePage(i + 1)), FINE_PRINT],

  /** 13. A credit memo numbered by "Reference No.", which the general rules read only on an invoice. */
  northwindRefCreditMemo: [
    page(
      ['CREDIT MEMO', 400, 40, 14], ['Northwind Medical', 40, 40, 12],
      ['Reference No.:', 370, 68], ['NW-CM-0042', 500, 68],
      ['Date:', 370, 82], ['03/04/2027', 500, 82],
      ...BILL_TO,
      ['Returned cushion', 60, 360], ['$84.00', 500, 360],
      ['Total', 420, 420], ['$84.00', 500, 420],
    ),
  ],

  /** 12. The vendor's name only in a logo (a picture), with its web address printed. */
  bluebirdLogo: [
    page(
      ['[logo]', 30, 20],
      ['Invoice', 400, 30, 16],
      ['Invoice number 7C2D11AA-0009', 400, 69],
      ['Date of issue', 400, 82], ['March 14, 2027', 480, 82],
      ['billing@bbhost.example', 30, 124], ['Bill to', 251, 124],
      ['Maple Street Clinic', 251, 141], ['www.maple-street.example', 251, 155],
      ['Total', 306, 462], ['$275.00', 540, 462],
    ),
  ],

  /** 12. Two known vendors named equally prominently: blank. */
  twoVendors: [
    page(
      ['INVOICE', 450, 40, 14],
      ['Cedar Ridge Supply', 40, 40, 12], ['Harbor Mobility', 40, 60, 12],
      ['Invoice No: CR-2400', 400, 70],
      ...BILL_TO,
      ['Total', 420, 420], ['$84.00', 500, 420],
    ),
  ],
} satisfies Record<string, Placed[][]>;

export type LookalikeName = keyof typeof LOOKALIKES;

function twoInvoicesPage(number: string, date: string, po: string, total: string): Placed[] {
  return page(
    ['Page: 1', 536, 17, 8], ['Invoice', 284, 29, 14],
    ['Harbor Mobility', 33, 40, 12],
    ['Invoice Number:', 420, 65, 9], [number, 498, 65, 9],
    ['Invoice Date:', 432, 77, 9], [date, 498, 77, 9],
    ['Order Number:', 425, 101, 9], ['ORD-2201', 498, 101, 9],
    ['Order Date', 439, 113, 9], ['2/28/2027', 498, 113, 9],
    ['Customer Number:', 410, 137, 9], ['CN-7781', 498, 137, 9],
    ['Sold To:', 33, 143, 9], ['Maple Street Clinic', 33, 154, 9],
    ['Customer P . O .', 18, 245, 9], ['Ship VIA', 132, 245, 9], ['F . O . B .', 246, 245, 9], ['Terms', 360, 245, 9],
    [po, 18, 257, 9], ['OUR TRUCK', 132, 257, 9], ['Net-30', 360, 257, 9],
    ['Bed pads', 18, 291, 9], [total, 540, 291, 9],
    ['Net Invoice:', 452, 655, 9], [total, 540, 655, 9],
    ['Freight:', 467, 679, 9], ['0.00', 556, 679, 9],
    ['Invoice Total:', 445, 703, 9], [total, 540, 703, 9],
  );
}

function longInvoicePage(n: number): Placed[] {
  return page(
    ['INVOICE', 453, 23, 14], ['Cedar Ridge Supply', 67, 50, 12],
    ['CUSTOMER NUMBER', 380, 55, 8], ['INVOICE NUMBER', 495, 55, 8],
    ['58210', 400, 74, 9], ['42100007', 505, 74, 9],
    ['INVOICE DATE', 395, 95, 8], ['INVOICE TOTAL', 495, 95, 8],
    ['29-JAN-27', 400, 115, 9], ['$8,412.60', 505, 115, 9],
    ['Maple Street Clinic', 68, 194, 9],
    [`Option line ${n}`, 21, 316, 8], ['0.00', 564, 316, 8],
    [`Page ${n} of 8`, 520, 766, 8],
  );
}

/** One lookalike as its own PDF. */
export function lookalikePdf(name: LookalikeName): Promise<Buffer> {
  return drawPages(LOOKALIKES[name]);
}

/** Every lookalike in one PDF (read once, which is quicker in tests), with the pages each one occupies. */
export async function lookalikeBook(): Promise<{ pdf: Buffer; ranges: Record<LookalikeName, { first: number; last: number }> }> {
  const all: Placed[][] = [];
  const ranges = {} as Record<LookalikeName, { first: number; last: number }>;
  for (const name of Object.keys(LOOKALIKES) as LookalikeName[]) {
    ranges[name] = { first: all.length + 1, last: all.length + LOOKALIKES[name].length };
    all.push(...LOOKALIKES[name]);
  }
  return { pdf: await drawPages(all), ranges };
}
