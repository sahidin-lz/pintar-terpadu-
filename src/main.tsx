import { createRoot } from 'react-dom/client';
import { installVercelSyncFetch } from './utils/vercelSyncFetch';
import { preloadKopAssets } from './utils/pdfKopHelper';
import './firebase';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary';
import './index.css';

installVercelSyncFetch();
preloadKopAssets();

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);

