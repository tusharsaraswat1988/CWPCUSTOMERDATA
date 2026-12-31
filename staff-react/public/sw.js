/**
 * CWP React Staff PWA — Scoped Service Worker
 * Scope: /staff (isolated from /admin/*)
 * Cache Versioning: cwp-staff-react-v1.5.0
 *
 * Security & Offline Invariants:
 * - Never caches /api or /api/v1/* responses, auth secrets, PINs, or KYC data.
 * - Never clears IndexedDB (cwp_staff_react_offline_v1) on activate/update.
 * - Provides offline app-shell launch for /staff and /staff/*.
 */

const CACHE_NAME = 'cwp-staff-react-v1.5.0';

const SHELL_PRECACHE = [
  '/staff',
  '/staff/manifest.json',
  '/offline.html',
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

  // NEVER cache API requests, auth endpoints, or Admin routes
  if (
    url.pathname.startsWith('/api/v1/') ||
    url.pathname.startsWith('/api') ||
    url.pathname.startsWith('/admin') ||
    url.pathname === '/sw.js'
  ) {
    return;
  }

  // Navigation requests under /staff -> Network-first with cached shell fallback
  if (req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html')) {
    if (url.pathname !== '/staff' && !url.pathname.startsWith('/staff/')) return;
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/staff', copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_NAME);
          return (
            (await cache.match(req)) ||
            (await cache.match('/staff')) ||
            (await cache.match('/offline.html')) ||
            Response.error()
          );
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

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { title: 'CWP Staff', body: event.data ? event.data.text() : 'New update' };
  }
  if (!payload || typeof payload !== 'object') {
    payload = { title: 'CWP Staff', body: 'New update' };
  }

  const isAttendanceReminder = payload.category === 'attendance_reminder';
  const rawUrl = typeof payload.url === 'string' ? payload.url : '';
  const safeUrl = rawUrl.startsWith('/staff')
    ? rawUrl
    : isAttendanceReminder
    ? '/staff/attendance'
    : '/staff/jobs?tab=special';

  const title = payload.title || (isAttendanceReminder ? 'CWP हाज़िरी अनुस्मारक' : 'New Service Booking');
  const defaultTag = isAttendanceReminder
    ? `cwp-att-${payload.operationalDate || 'today'}-${payload.reminderType || 'reminder'}-${payload.slotKey || 'slot'}`
    : payload.jobId
    ? `staff-booking-${payload.jobId}`
    : 'cwp-staff-notif';

  const options = {
    body: payload.body || (isAttendanceReminder ? 'कृपया अपनी हाज़िरी पूरी कर लें।' : 'You have a new assigned service booking.'),
    icon: '/icons/icon-192x192.png',
    badge: '/icons/favicon-32x32.png',
    tag: typeof payload.tag === 'string' && payload.tag ? payload.tag : defaultTag,
    renotify: isAttendanceReminder,
    vibrate: [180, 90, 180, 90, 260],
    data: {
      url: safeUrl,
      jobId: payload.jobId || null,
      eventId: payload.eventId || null,
      category: payload.category || null,
      reminderId: payload.reminderId || null,
      reminderType: payload.reminderType || null,
      body: payload.body || null,
    },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = (event.notification && event.notification.data) || {};
  const rawUrl = typeof data.url === 'string' ? data.url : '';
  const targetUrl = rawUrl.startsWith('/staff')
    ? rawUrl
    : data.category === 'attendance_reminder'
    ? '/staff/attendance'
    : '/staff/jobs?tab=special';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url.includes('/staff') && 'focus' in client) {
          return client.focus().then(() => {
            if ('postMessage' in client) {
              try {
                if (data.category === 'attendance_reminder' && data.reminderId) {
                  client.postMessage({
                    type: 'ATTENDANCE_REMINDER_OPENED',
                    reminderId: data.reminderId,
                    reminderType: data.reminderType || null,
                    body: data.body || null,
                  });
                }
                // Let the SPA route safely without hard-reloading or killing an active camera capture.
                client.postMessage({
                  type: 'CWP_NOTIFICATION_NAVIGATE',
                  url: targetUrl,
                  category: data.category || null,
                });
              } catch (_) {}
            }
          });
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
