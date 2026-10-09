import '@fontsource/public-sans/latin-400.css';
import '@fontsource/public-sans/latin-600.css';
import '@fontsource/public-sans/latin-700.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-600.css';
import '../theme.css';
import './demo.css';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { shouldRetry } from '../api.ts';
import { ROUTER_FUTURE } from '../config.ts';
import { DemoApp, installDemoApi } from './DemoApp.tsx';

installDemoApi();

const client = new QueryClient({
  defaultOptions: { queries: { retry: shouldRetry, staleTime: 30_000 } },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <HashRouter future={ROUTER_FUTURE}>
        <DemoApp />
      </HashRouter>
    </QueryClientProvider>
  </StrictMode>,
);
