import { useQuery } from '@tanstack/react-query';
import { api } from '../api.ts';

/** The version, from the server. If the check fails the footer is simply empty. */
export function Footer() {
  const { data } = useQuery({
    queryKey: ['health'],
    queryFn: () => api.get<{ ok: boolean; version: string }>('/api/health'),
    staleTime: Infinity,
    retry: false,
  });
  return <footer className="footer">{data?.version}</footer>;
}
