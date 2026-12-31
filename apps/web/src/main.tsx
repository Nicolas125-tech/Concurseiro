import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { queryClient } from './lib/storage-client';
import { router } from './router';
import { useAppearanceStore } from './stores/appearance.store';
import './styles.css';

useAppearanceStore.getState().hydrateFromBoot();

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Elemento raiz "#root" não encontrado no documento.');
}

createRoot(rootElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
