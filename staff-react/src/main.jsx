import React from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import App from './App';
import { ErrorBoundary } from './components/ui';
import { getPlatformCapabilities } from './lib/platform';

if (getPlatformCapabilities().allowServiceWorker && 'serviceWorker' in navigator) {
  window.addEventListener('load', async () => {
    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      for (const reg of regs) {
        const scriptUrl = reg?.active?.scriptURL || reg?.waiting?.scriptURL || reg?.installing?.scriptURL || '';
        if (scriptUrl) {
          try {
            const p = new URL(scriptUrl).pathname;
            if (p === '/staff/react/sw.js' || p === '/sw.js') {
              await reg.unregister().catch(() => {});
            }
          } catch {
            // ignore malformed scriptURL
          }
        }
      }
    } catch {
      // ignore
    }
  });
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary language="en">
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
