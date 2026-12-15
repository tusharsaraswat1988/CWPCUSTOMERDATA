/**
 * CWP React Staff PWA — Scoped Service Worker
 * Scope: /staff/react (isolated from Vanilla /sw.js and /admin/*)
 * Cache Versioning: cwp-staff-react-v1.0.0
 *
 * Security & Offline Invariants:
 * - Never caches /api or /api/v1/* responses, auth secrets, PINs, or KYC data.
 * - Never clears IndexedDB (cwp_staff_react_offline_v1) on activate/update.
 * - Provides offline app-shell launch for /staff/react and /staff/react/*.
 */

const CACHE_NAME = 'cwp-staff-react-v1.0.0';

const SHELL_PRECACHE = [
  '/staff/react',
  '/staff/react/manifest.json',
  '/fonts/material-symbols-outlined.woff2',
  '/cwp-logo.png',
  '/icons/icon-192x192.png',
  '/icons/favicon-32x32.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(
        SHELL_PRECACHE.map((url) =>
          cache.add(url).catch((err) => {
            console.warn('[Staff React SW] Precache skipped:', url, err && err.message);
          })
        )
      )
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => name.startsWith('cwp-staff-react-') && name !== CACHE_NAME)
            .map((name) => caches.delete(name))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // NEVER cache API requests, auth endpoints, or Admin/Vanilla routes
  if (
    url.pathname.startsWith('/api') ||
    url.pathname.startsWith('/admin') ||
    url.pathname === '/staff' ||
    url.pathname === '/sw.js'
  ) {
    return;
  }

  // Navigation requests under /staff/react -> Network-first with cached shell fallback
  if (req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html')) {
    if (!url.pathname.startsWith('/staff/react')) return;
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/staff/react', copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_NAME);
          return (await cache.match(req)) || (await cache.match('/staff/react')) || Response.error();
        })
    );
    return;
  }

  // Static built assets (/staff-react/assets/*, fonts, icons) -> Stale-while-revalidate / Cache-first
  if (
    url.pathname.startsWith('/staff-react/') ||
    url.pathname.startsWith('/fonts/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname === '/cwp-logo.png'
  ) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) {
          // Background refresh for non-hashed assets
          if (!url.pathname.includes('/assets/')) {
            fetch(req).then((res) => {
              if (res && res.status === 200) cache.put(req, res.clone());
            }).catch(() => {});
          }
          return cached;
        }
        const netRes = await fetch(req);
        if (netRes && netRes.status === 200) {
          cache.put(req, netRes.clone());
        }
        return netRes;
      })
    );
  }
});
