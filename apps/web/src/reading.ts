import { useEffect, useState } from 'react';
import { formatCents, type ReadFields, type Reading, type ReadType } from '@manila/shared';
import { api } from './api.ts';
import type { Fields } from './components/DocumentFields.tsx';

/** The boxes of the Add document window that a reading can fill. */
export type BoxName = 'vendor' | 'number' | 'date' | 'po' | 'amount';
export const BOXES: BoxName[] = ['vendor', 'number', 'date', 'po', 'amount'];

export type ReadUpload = { file: File; source: 'upload' | 'scan' };
export type ReadingState = { state: 'reading' | 'done' | 'off'; reading: Reading | null };

/** Asks the server to read one file. It saves nothing. Any failure answers null: the person simply types the details. */
export async function readFile(upload: ReadUpload, signal?: AbortSignal): Promise<Reading | null> {
  const form = new FormData();
  form.append('file', upload.file);
  form.append('meta', JSON.stringify({ source: upload.source }));
  try {
    return await api.postForm<Reading>('/api/reader/read', form, signal);
  } catch {
    return null;
  }
}

/**
 * Reads the chosen file once, and starts again only when the file or its source changes. Closing the window or choosing
 * another file cancels the request that is running. `null` (or a failed read) leaves state "off".
 */
export function useReading(upload: ReadUpload | null): ReadingState {
  const [result, setResult] = useState<ReadingState>({ state: 'off', reading: null });
  const file = upload?.file ?? null;
  const source = upload?.source ?? 'upload';
  useEffect(() => {
    if (file === null) {
      setResult({ state: 'off', reading: null });
      return;
    }
    const stop = new AbortController();
    setResult({ state: 'reading', reading: null });
    void readFile({ file, source }, stop.signal).then((reading) => {
      if (!stop.signal.aborted) setResult(reading ? { state: 'done', reading } : { state: 'off', reading: null });
    });
    return () => stop.abort();
  }, [file, source]);
  return result;
}

/** An amount read in cents, as the dollars text the money box shows: -25000 is "-250.00". */
export const amountText = (cents: number): string => formatCents(cents).replace('$', '');

/**
 * What a reading puts into the boxes: only a box the person has not touched, and only a detail that was read. A receipt
 * has no number or PO box; an Other document is not read at all. Returns the new boxes and which of them were filled.
 */
export function fillFrom(
  fields: Fields,
  type: ReadType | 'misc' | null,
  read: ReadFields,
  touched: ReadonlySet<BoxName>,
): { fields: Fields; filled: BoxName[] } {
  if (type === 'misc') return { fields, filled: [] };
  const next: Fields = { ...fields };
  const filled: BoxName[] = [];
  const put = (box: BoxName, key: 'vendor' | 'number' | 'date' | 'po' | 'amount', value: string | null) => {
    if (value === null || value === '' || touched.has(box)) return;
    next[key] = value;
    filled.push(box);
  };
  put('vendor', 'vendor', read.vendorName);
  if (type !== 'receipt') put('number', 'number', read.number);
  put('date', 'date', read.date);
  if (type !== 'receipt') put('po', 'po', read.poNumber);
  put('amount', 'amount', read.totalCents === null ? null : amountText(read.totalCents));
  return { fields: next, filled };
}
