/**
 * CWP Owner Approval Push Registration & Subscription Lifecycle Helper
 *
 * Enforces the complete 15-step browser registration sequence:
 *   1. Secure context validation
 *   2. Notification, Service Worker, and Push API support checks
 *   3. Current Notification.permission inspection
 *   4. Request permission only when 'default'
 *   5. Resolve & wait for the active /admin-sw.js service worker (scope /admin)
 *   6. Fetch canonical server VAPID public key from /api/v1/ai/devices/vapid-config
 *   7. Inspect existing pushManager.getSubscription()
 *   8. Validate applicationServerKey byte equality & expirationTime
 *   9. Unsubscribe invalid/expired/mismatched subscription (or forceFresh for Repair)
 *  10. Obtain/create valid subscription with userVisibleOnly: true
 *  11. Bind exact subscription to fresh owner passkey challenge (/enroll/start)
 *  12. Complete WebAuthn assertion
 *  13. Persist verified device (/enroll/finish)
 *  14. Trigger owner-only test notification (/devices/:id/test)
 *  15. Return explicit authorization + delivery status separately
 */

import { restRequest } from '../../lib/apiClient';

export function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function uint8ArraysEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function getBrowserPushCapabilities() {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      isSecureContext: false,
      hasServiceWorker: false,
      hasPushManager: false,
      hasNotification: false,
      permission: 'unsupported',
      supported: false,
    };
  }
  const hasServiceWorker = 'serviceWorker' in navigator;
  const hasPushManager = 'PushManager' in window;
  const hasNotification = 'Notification' in window;
  const permission = hasNotification ? Notification.permission : 'unsupported';
  const isSecureContext = Boolean(window.isSecureContext);
  return {
    isSecureContext,
    hasServiceWorker,
    hasPushManager,
    hasNotification,
    permission,
    supported: isSecureContext && hasServiceWorker && hasPushManager && hasNotification,
  };
}

export async function waitForActiveWorker(registration, timeoutMs = 10_000) {
  if (!registration) throw new Error('Service worker registration unavailable.');
  if (registration.active && registration.active.state === 'activated') {
    return registration;
  }
  const candidate = registration.installing || registration.waiting || registration.active;
  if (!candidate) {
    const readyReg = await navigator.serviceWorker.ready;
    return readyReg;
  }
  if (candidate.state === 'activated') return registration;

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('Service worker did not become active in time. Please refresh and try again.'));
    }, timeoutMs);

    const onStateChange = () => {
      if (candidate.state === 'activated') {
        clearTimeout(timer);
        candidate.removeEventListener('statechange', onStateChange);
        resolve(registration);
      } else if (candidate.state === 'redundant') {
        clearTimeout(timer);
        candidate.removeEventListener('statechange', onStateChange);
        reject(new Error('Service worker installation was interrupted. Please refresh and try again.'));
      }
    };
    candidate.addEventListener('statechange', onStateChange);
  });
}

export async function resolveAdminServiceWorker() {
  const existing = await navigator.serviceWorker.getRegistration('/admin');
  const scriptOk = existing?.active?.scriptURL?.includes('admin-sw.js') ||
    existing?.waiting?.scriptURL?.includes('admin-sw.js') ||
    existing?.installing?.scriptURL?.includes('admin-sw.js');

  let reg = existing;
  if (!reg || !scriptOk) {
    reg = await navigator.serviceWorker.register('/admin-sw.js', { scope: '/admin' });
  } else {
    // Check for updates non-blockingly so the newest SW is available
    reg.update().catch(() => {});
  }

  const activeReg = await waitForActiveWorker(reg);
  // Ensure the scope really matches /admin
  const scopePath = new URL(activeReg.scope).pathname;
  if (!scopePath.startsWith('/admin')) {
    throw new Error('Unexpected service worker scope detected. Expected /admin.');
  }
  return activeReg;
}

export function isSubscriptionKeyMatching(subscription, expectedKeyBytes) {
  const existingKeyBuffer = subscription?.options?.applicationServerKey;
  if (!existingKeyBuffer) return false;
  const existingBytes = new Uint8Array(existingKeyBuffer);
  return uint8ArraysEqual(existingBytes, expectedKeyBytes);
}

export function isSubscriptionExpired(subscription, nowMs = Date.now()) {
  const exp = subscription?.expirationTime;
  if (exp === null || exp === undefined) return false;
  const num = Number(exp);
  if (!Number.isFinite(num)) return false;
  // Treat expiring within the next 60s as expired
  return num <= nowMs + 60_000;
}

/**
 * Performs validated owner push device enrollment or repair.
 */
export async function enrollOrRepairOwnerDevice({
  deviceLabel = 'Owner Phone',
  replaceDeviceId = null,
  forceFresh = false,
  sendInitialTest = true,
  onStep = () => {},
} = {}) {
  // 1-2. Validate secure context & API support
  onStep('Checking browser push support...');
  const caps = getBrowserPushCapabilities();
  if (!caps.isSecureContext) {
    throw new Error('Secure HTTPS connection is required for passkeys and push notifications.');
  }
  if (!caps.hasServiceWorker || !caps.hasPushManager || !caps.hasNotification) {
    throw new Error('This browser does not support Web Push notifications.');
  }

  // 3-4. Check notification permission; request only when 'default'
  let permission = Notification.permission;
  if (permission === 'default') {
    onStep('Requesting notification permission...');
    permission = await Notification.requestPermission();
  }
  if (permission === 'denied') {
    const err = new Error('Notifications are blocked in your browser settings for this site. Allow notifications in Chrome site settings and try again.');
    err.code = 'NOTIFICATIONS_BLOCKED';
    throw err;
  }
  if (permission !== 'granted') {
    throw new Error('Notification permission was not granted.');
  }

  // 5. Resolve active /admin-sw.js registration
  onStep('Preparing Admin push service worker...');
  const reg = await resolveAdminServiceWorker();

  // 6. Fetch canonical server VAPID public key
  onStep('Loading server push key...');
  const vapidCfg = await restRequest('/api/v1/ai/devices/vapid-config');
  if (!vapidCfg?.publicKey) {
    throw new Error('Server VAPID public key is unavailable. Contact system administrator.');
  }
  const expectedKeyBytes = urlBase64ToUint8Array(vapidCfg.publicKey);

  // 7-9. Inspect existing subscription & validate key/expiry
  onStep('Validating browser notification subscription...');
  let existingSub = await reg.pushManager.getSubscription();
  let reusedExistingSubscription = false;
  let replacedOldSubscription = false;

  if (existingSub) {
    const keyMatches = isSubscriptionKeyMatching(existingSub, expectedKeyBytes);
    const expired = isSubscriptionExpired(existingSub);
    if (forceFresh || !keyMatches || expired) {
      onStep('Refreshing stale notification subscription...');
      await existingSub.unsubscribe().catch(() => {});
      existingSub = null;
      replacedOldSubscription = true;
    } else {
      reusedExistingSubscription = true;
    }
  }

  // 10. Obtain valid current subscription
  const subscription = existingSub || (await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: expectedKeyBytes,
  }));

  const subscriptionJson = subscription.toJSON();
  const safeLabel = String(deviceLabel || '').trim() || 'Owner Phone';
  const enrollPayload = {
    subscription: subscriptionJson,
    deviceLabel: safeLabel,
    subscriptionExpiresAt: subscription.expirationTime ?? null,
    ...(replaceDeviceId ? { replaceDeviceId } : {}),
  };

  // 11-12. Bind exact subscription to fresh owner passkey challenge
  onStep('Waiting for owner fingerprint / passkey verification...');
  const { startAuthentication } = await import('@simplewebauthn/browser');
  const start = await restRequest('/api/v1/ai/devices/enroll/start', {
    method: 'POST',
    body: enrollPayload,
  });
  const response = await startAuthentication({ optionsJSON: start.options });

  // 13. Persist verified device
  onStep('Saving verified device registration...');
  const enrolled = await restRequest('/api/v1/ai/devices/enroll/finish', {
    method: 'POST',
    body: {
      ...enrollPayload,
      challenge: start.challenge,
      response,
    },
  });

  // 14. Send owner-only test notification (never blocks enrollment if push fails!)
  let testResult = null;
  let testError = null;
  if (sendInitialTest && enrolled?.device?.id) {
    onStep('Sending verification test notification...');
    try {
      testResult = await restRequest(`/api/v1/ai/devices/${encodeURIComponent(enrolled.device.id)}/test`, {
        method: 'POST',
        body: { confirm: true },
      });
    } catch (err) {
      testError = err?.message || 'Unable to send initial test notification.';
    }
  }

  // 15. Return explicit separated passkey + delivery status
  return {
    passkeyVerified: true,
    subscriptionRegistered: true,
    reusedExistingSubscription,
    replacedOldSubscription,
    device: enrolled?.device || null,
    replaced: Boolean(enrolled?.replaced),
    redispatchedPendingApprovals: Number(enrolled?.redispatchedPendingApprovals || 0),
    test: testResult?.test || null,
    testError,
    vapidFingerprint: vapidCfg.publicKeyFingerprint || null,
  };
}
