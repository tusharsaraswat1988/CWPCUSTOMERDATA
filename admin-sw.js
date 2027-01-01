/**
 * CWP Admin V2 — Background Push & PWA Service Worker
 * Scope: /admin
 * Handles Web Push notifications & announcements even when the browser/app is closed.
 * Does NOT cache /admin HTML or /api/* responses so live operations data is never stale.
 */

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// Handle incoming Web Push messages from server
self.addEventListener('push', (event) => {
  let data = {};
  try {
    if (event.data) {
      data = event.data.json();
    }
  } catch (e) {
    data = {
      title: 'CWP Admin Update',
      body: event.data ? event.data.text() : 'New operational update received.'
    };
  }

  const title = data.title || 'CWP Admin Update';
  const options = {
    body: data.body || 'New activity in CWP Admin.',
    icon: data.icon || '/icons/icon-192x192.png',
    badge: data.badge || '/icons/icon-96x96.png',
    tag: data.tag || 'cwp-admin-alert',
    renotify: true,
    requireInteraction: Boolean(data.urgent),
    vibrate: data.urgent ? [200, 100, 200, 100, 200] : [180, 80, 180],
    timestamp: data.timestamp ? Date.parse(data.timestamp) || Date.now() : Date.now(),
    data: {
      url: data.url || '/admin',
      tab: data.tab || '',
      recordId: data.recordId || '',
      eventType: data.eventType || ''
    }
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

// Open or focus /admin (or dedicated /admin/approve/:id) when the user taps the notification
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const payloadData = (event.notification && event.notification.data) || {};
  const rawUrl = typeof payloadData.url === 'string' ? payloadData.url : '/admin';
  // Same-origin safety guard: never navigate externally from a push notification
  const targetUrl = rawUrl.startsWith('/admin') && !rawUrl.startsWith('//') ? rawUrl : '/admin';
  const targetTab = payloadData.tab || '';
  const isOwnerApproval = payloadData.eventType === 'OWNER_APPROVAL_REQUIRED' && targetUrl.startsWith('/admin/approve/');

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      if (!isOwnerApproval) {
        for (const client of clientList) {
          if (client.url.includes('/admin') && 'focus' in client) {
            client.postMessage({
              type: 'ADMIN_PUSH_NAVIGATE',
              tab: targetTab,
              url: targetUrl,
              recordId: payloadData.recordId || ''
            });
            return client.focus();
          }
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
