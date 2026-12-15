import React from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import App from './App';

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/staff/react/sw.js', { scope: '/staff/react' })
      .catch((err) => {
        console.warn('[Staff React PWA] SW registration skipped:', err && err.message);
      });
  });
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
