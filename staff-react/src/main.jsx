import React from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import App from './App';

if ('serviceWorker' in navigator) {
  window.addEventListener('load', async () => {
    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      for (const reg of regs) {
        const scriptUrl = reg?.active?.scriptURL || reg?.waiting?.scriptURL || reg?.installing?.scriptURL || '';
        if (scriptUrl.endsWith('/staff/react/sw.js') || scriptUrl.endsWith('/sw.js')) {
          await reg.unregister().catch(() => {});
        }
      }
    } catch {
      // ignore
    }
  });
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
