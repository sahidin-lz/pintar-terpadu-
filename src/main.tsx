import { createRoot } from 'react-dom/client';
import { installVercelSyncFetch } from './utils/vercelSyncFetch';
import './firebase';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary';
import './index.css';

installVercelSyncFetch();

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);

