/**
 * CWP Admin V2 — Background Push & PWA Service Worker
 * Scope: /admin
 * Handles Web Push notifications & announcements even when the browser/app is closed.
 * Does NOT cache /admin HTML or /api/* responses so live operations data is never stale.
 * Security: notification click NEVER directly approves or executes any action.
 */

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

function sanitizeAdminUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return '/admin';
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith('/admin') || trimmed.startsWith('//') || trimmed.includes('\\')) {
    return '/admin';
  }
  return trimmed;
}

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

  const eventType = String(data.eventType || '');
  const isOwnerTest = eventType === 'OWNER_APPROVAL_TEST';
  const isOwnerApproval = eventType === 'OWNER_APPROVAL_REQUIRED' || eventType === 'OWNER_BATCH_APPROVAL_REQUIRED';
  const title = data.title || 'CWP Admin Update';

  // Only allow safe non-mutating notification actions (never approve/execute).
  const safeActions = Array.isArray(data.actions)
    ? data.actions
        .filter((a) => a && typeof a.action === 'string' && typeof a.title === 'string' && ['review', 'open'].includes(a.action))
        .slice(0, 1)
        .map((a) => ({ action: a.action, title: a.title.slice(0, 32) }))
    : isOwnerApproval
      ? [{ action: 'review', title: eventType === 'OWNER_BATCH_APPROVAL_REQUIRED' ? 'Review Batch' : 'Review Request' }]
      : isOwnerTest
        ? [{ action: 'review', title: 'Open Verification' }]
        : [];

  const options = {
    body: data.body || 'New activity in CWP Admin.',
    icon: data.icon || '/icons/cwp-notification-icon-v1.png',
    badge: data.badge || '/icons/cwp-notification-badge-v1.png',
    tag: data.tag || 'cwp-admin-alert',
    renotify: true,
    requireInteraction: Boolean(data.urgent || data.requireInteraction),
    vibrate: data.urgent ? [200, 100, 200, 100, 200] : [180, 80, 180],
    timestamp: data.timestamp ? Date.parse(data.timestamp) || Date.now() : Date.now(),
    ...(safeActions.length > 0 ? { actions: safeActions } : {}),
    data: {
      url: sanitizeAdminUrl(data.url),
      tab: data.tab || '',
      recordId: data.recordId || '',
      eventType,
      testId: data.testId || '',
      deviceId: data.deviceId || '',
      isReminder: Boolean(data.isReminder)
    }
  };

  const tasks = [self.registration.showNotification(title, options)];

  // Notify open Admin tabs when a security notification test arrives (non-sensitive ping)
  if (isOwnerTest && data.testId) {
    tasks.push(
      self.clients
        .matchAll({ type: 'window', includeUncontrolled: true })
        .then((clientList) => {
          for (const client of clientList) {
            if (client.url.includes('/admin')) {
              client.postMessage({
                type: 'ADMIN_PUSH_TEST_RECEIVED',
                testId: String(data.testId),
                deviceId: String(data.deviceId || '')
              });
            }
          }
        })
        .catch(() => {})
    );
  }

  event.waitUntil(Promise.all(tasks));
});

// Open or focus /admin (or dedicated /admin/approve/:id or Owner Security test ack view)
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const payloadData = (event.notification && event.notification.data) || {};
  const targetUrl = sanitizeAdminUrl(payloadData.url);
  const targetTab = payloadData.tab || '';
  const eventType = String(payloadData.eventType || '');
  const isOwnerApproval =
    (eventType === 'OWNER_APPROVAL_REQUIRED' && targetUrl.startsWith('/admin/approve/')) ||
    (eventType === 'OWNER_BATCH_APPROVAL_REQUIRED' && targetUrl.startsWith('/admin/approve-batch/'));
  const isOwnerTest = eventType === 'OWNER_APPROVAL_TEST';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      if (isOwnerTest) {
        for (const client of clientList) {
          if (client.url.includes('/admin') && 'navigate' in client && 'focus' in client) {
            client.postMessage({
              type: 'ADMIN_PUSH_TEST_CLICKED',
              testId: payloadData.testId || '',
              deviceId: payloadData.deviceId || '',
              url: targetUrl
            });
            return client.navigate(targetUrl).then((navClient) => (navClient || client).focus()).catch(() => client.focus());
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      }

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
      return undefined;
    })
  );
});

// Dismissing a notification NEVER rejects, cancels, approves, executes, or auto-resends.
// The permanent Approval Inbox remains the reliable recovery mechanism.
self.addEventListener('notificationclose', (event) => {
  const payloadData = (event.notification && event.notification.data) || {};
  const eventType = String(payloadData.eventType || '');
  if (!eventType.startsWith('OWNER_')) return;
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if (client.url.includes('/admin')) {
            client.postMessage({
              type: 'ADMIN_PUSH_NOTIFICATION_DISMISSED',
              eventType,
              recordId: payloadData.recordId || ''
            });
          }
        }
      })
      .catch(() => {})
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
