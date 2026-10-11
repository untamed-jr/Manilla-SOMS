import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../App.tsx';
import { ROUTER_FUTURE } from '../config.ts';

/**
 * Opens the whole app at a route, the way a browser would, with a fresh cache. `earlier` lists pages already visited
 * before the route, oldest first, so the history has somewhere to go back to.
 */
export function renderApp(route = '/', options: { staleTime?: number; earlier?: string[] } = {}) {
  // `staleTime` is how long an answer is trusted before a screen asks again. The real app uses 30 seconds (main.tsx).
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: options.staleTime ?? 0 } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[...(options.earlier ?? []), route]} future={ROUTER_FUTURE}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
