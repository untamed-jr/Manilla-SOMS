import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

/** Query keys for the cabinet screens. Everything about folders sits under 'folders', so one call refreshes it all. */
export const folderKeys = {
  list: (year: number, params: { archived: boolean; q: string; letter: string | null }) => ['folders', 'list', year, params] as const,
  one: (id: string) => ['folders', 'one', id] as const,
  items: (id: string) => ['folders', 'items', id] as const,
};

/**
 * After any change, read the folders, their items, the drawer counts and the Open Bills count again from the server
 * (unfiling puts invoices back in Open Bills). Resolves when that is done. A Trash key will join this list in a later task.
 */
export function useRefreshCabinet(): () => Promise<void> {
  const client = useQueryClient();
  return useCallback(async () => {
    await Promise.all(
      ['folders', 'years', 'open-bills'].map((key) => client.invalidateQueries({ queryKey: [key] })),
    );
  }, [client]);
}
