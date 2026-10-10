import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { DocumentDto } from '@manila/shared';
import { api } from './api.ts';

/** The two numbers Home shows. `receiptsWaiting` is null for a viewer, who is never told about waiting receipts. */
export type OpenBillsCount = { openBills: number; receiptsWaiting: number | null };

/** The open bills count. The top bar and Home share this one query; the server refuses it (403) when the person may not see Open Bills. */
export function useOpenBillsCount(enabled = true) {
  return useQuery({
    queryKey: ['open-bills', 'count'],
    queryFn: () => api.get<OpenBillsCount>('/api/open-bills/count'),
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

/** Receipts saved but not attached to any bills. Only admins and filers may ask; the server answers a viewer with 403. */
export function useReceiptsWaiting(enabled: boolean) {
  return useQuery({
    queryKey: ['open-bills', 'waiting'],
    queryFn: () => api.get<{ receipts: DocumentDto[] }>('/api/receipts-waiting'),
    enabled,
  });
}
