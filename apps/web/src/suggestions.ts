import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { api } from './api.ts';

/**
 * The open bills the server thinks a saved receipt pays (spec 5.4): their ids, invoices and credit memos together. Advice
 * only. A failed request or no receipt gives an empty set, and the list simply shows as it always did.
 */
export function useSuggestions(receiptId: string | null): ReadonlySet<string> {
  const answer = useQuery({
    queryKey: ['suggestions', receiptId],
    queryFn: () => api.get<{ invoiceIds: string[]; creditMemoIds: string[] }>(`/api/receipts/${receiptId}/suggestions`),
    enabled: receiptId !== null,
    retry: false,
    staleTime: Infinity,
  });
  return useMemo(() => new Set([...(answer.data?.invoiceIds ?? []), ...(answer.data?.creditMemoIds ?? [])]), [answer.data]);
}

/** The bills with the suggested ones first; every other order is kept. */
export function suggestedFirst<T extends { id: string }>(bills: T[], suggested: ReadonlySet<string>): T[] {
  return [...bills.filter((b) => suggested.has(b.id)), ...bills.filter((b) => !suggested.has(b.id))];
}
