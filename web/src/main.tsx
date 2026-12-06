import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router-dom';
import { router } from './router';
import { installSentinel } from './lib/sentinel';
import { Tips } from './components/Tips';
import './styles/global.css';
import './styles/pod.css';

installSentinel();

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('Missing #root');

createRoot(rootEl).render(
  <StrictMode>
    <RouterProvider router={router} />
    <Tips />
  </StrictMode>,
);
