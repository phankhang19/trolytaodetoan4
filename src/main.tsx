import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { StartupErrorBoundary } from './startup-error-boundary';
import './index.css';

function MarkApplicationReady() {
  useEffect(() => {
    (window as Window & { __TOAN4_APP_READY__?: () => void }).__TOAN4_APP_READY__?.();
  }, []);
  return null;
}

const root = document.getElementById('root');
if (!root) throw new Error('Missing application root');
createRoot(root).render(
  <StrictMode>
    <StartupErrorBoundary>
      <App />
      <MarkApplicationReady />
    </StartupErrorBoundary>
  </StrictMode>
);
