import React from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import './styles/tokens.css';
import App from './App';

// Ensure only legacy root-scoped Service Workers cannot serve stale Admin HTML/assets.
// Preserve both /admin (Admin Push SW) and /staff (Staff PWA SW) registrations!
if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker
    .getRegistrations()
    .then((registrations) => {
      for (const reg of registrations) {
        const scopePath = new URL(reg.scope).pathname;
        const isAdminScope = scopePath === '/admin' || scopePath === '/admin/' || scopePath.startsWith('/admin/');
        const isStaffScope = scopePath === '/staff' || scopePath === '/staff/' || scopePath.startsWith('/staff/');
        if (!isAdminScope && !isStaffScope) {
          reg.unregister().catch(() => {});
        }
      }
    })
    .catch(() => {});
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
