import { z } from 'zod';
import { uploadSource } from './schemas.ts';

/** What Manila thinks a document is, when it can tell. A reading never says "Other". */
export type ReadType = 'invoice' | 'credit_memo' | 'receipt';

/**
 * The details read from a document. A detail that could not be read for certain is null (or empty), never guessed.
 * `totalCents` is below zero for a credit memo. For a receipt, `date` is the payment date and `totalCents` the amount paid.
 */
export type ReadFields = {
  vendorName: string | null;
  number: string | null;
  date: string | null;
  poNumber: string | null;
  totalCents: number | null;
  paidInvoiceNumbers: string[];
};

/** One document inside a PDF that seems to hold several: pages `first` to `last` (1-based), with their own details. */
export type ReadPart = { first: number; last: number; type: ReadType | null; fields: ReadFields };

/**
 * The answer to a read request. `nothing`: no details could be read (a damaged or locked file, a page with nothing on
 * it). `busy`: Manila was reading other documents for too long. Neither is an error; the person types the details.
 */
export type Reading =
  | { status: 'read'; type: ReadType | null; fields: ReadFields; fromPicture: boolean; parts: ReadPart[] | null }
  | { status: 'nothing' }
  | { status: 'busy' };

/** The details sent with the file to the read request. `scan` goes straight to reading the pictures. */
export const readRequest = z.strictObject({ source: uploadSource.optional() });
export type ReadRequest = z.infer<typeof readRequest>;
