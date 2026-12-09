import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { useRefreshCabinet } from './folders.ts';

describe('useRefreshCabinet', () => {
  it('marks folders, drawer counts, the Open Bills count and the Trash as out of date', async () => {
    const client = new QueryClient();
    for (const key of [['folders', 'items', 'x'], ['years'], ['open-bills', 'count'], ['trash'], ['health']]) client.setQueryData(key, 1);
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const { result } = renderHook(() => useRefreshCabinet(), { wrapper });
    await act(() => result.current());
    const stale = (key: string[]) => client.getQueryState(key)?.isInvalidated;
    expect([stale(['folders', 'items', 'x']), stale(['years']), stale(['open-bills', 'count']), stale(['trash'])]).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(stale(['health'])).toBe(false);
  });
});
