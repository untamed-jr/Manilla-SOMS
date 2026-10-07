import { useQuery } from '@tanstack/react-query';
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
