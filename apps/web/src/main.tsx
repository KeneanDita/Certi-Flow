import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError } from './app/api.js';
import { AppRouter } from './app/router.js';
import './styles.css';

const client = new QueryClient({
  defaultOptions: {
    queries: {
      // Client errors will not succeed on retry.
      retry: (count, error) => count < 2 && !(error instanceof ApiError && error.status < 500),
    },
  },
});

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');
createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <AppRouter />
    </QueryClientProvider>
  </StrictMode>,
);
