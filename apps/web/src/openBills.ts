import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { DocumentDto } from '@manila/shared';
import { api } from './api.ts';

/** The open bills count. The top bar and Home share this one query; the server refuses it (403) when the person may not see Open Bills. */
export function useOpenBillsCount(enabled = true) {
  return useQuery({
    queryKey: ['open-bills', 'count'],
    queryFn: () => api.get<{ total: number }>('/api/open-bills'),
    retry: false,
    enabled,
  });
}

/** What the server answers for Open Bills: every vendor's count, and the bills that match the search, grouped by vendor. */
export type OpenBillsAnswer = {
  total: number;
  shown: number;
  vendors: { vendorId: string; vendorName: string; count: number }[];
  groups: { vendorId: string; vendorName: string; bills: DocumentDto[] }[];
};

export function openBillsPath(params: { q?: string; vendorId?: string | null }): string {
  const query = new URLSearchParams();
  if (params.q) query.set('q', params.q);
  if (params.vendorId) query.set('vendorId', params.vendorId);
  const text = query.toString();
  return text ? `/api/open-bills?${text}` : '/api/open-bills';
}

/** Everything about Open Bills sits under 'open-bills', so useRefreshCabinet refreshes it all with one call. */
export function useOpenBills(params: { q: string; vendorId: string | null }, enabled = true) {
  return useQuery({
    queryKey: ['open-bills', 'list', params.q, params.vendorId],
    queryFn: () => api.get<OpenBillsAnswer>(openBillsPath(params)),
    placeholderData: keepPreviousData,
    enabled,
  });
}
