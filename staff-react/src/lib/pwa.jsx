import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { restStaffRequest } from './apiClient';
import { getPlatformCapabilities } from './platform';
import { useStaffAuth } from './staffAuthContext';

const PwaContext = createContext(null);

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function PwaProvider({ children }) {
  const { status } = useStaffAuth();
  const [installPromptEvent, setInstallPromptEvent] = useState(null);
  const [isStandalone, setIsStandalone] = useState(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.matchMedia?.('(display-mode: standalone)').matches ||
      Boolean(/** @type {any} */ (window.navigator).standalone)
    );
  });
  const [swRegistration, setSwRegistration] = useState(null);
  const [swUpdateWaiting, setSwUpdateWaiting] = useState(null);
  const [notificationPermission, setNotificationPermission] = useState(() =>
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushError, setPushError] = useState('');
  const userRequestedUpdateRef = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onBeforeInstall = (e) => {
      e.preventDefault();
      setInstallPromptEvent(e);
    };
    const onAppInstalled = () => {
      setInstallPromptEvent(null);
      setIsStandalone(true);
    };
    const mq = window.matchMedia?.('(display-mode: standalone)');
    const onDisplayChange = (e) => setIsStandalone(Boolean(e.matches));

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);
    mq?.addEventListener?.('change', onDisplayChange);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
      mq?.removeEventListener?.('change', onDisplayChange);
    };
  }, []);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return undefined;
    // Never register PWA service worker inside native Capacitor Android/iOS container
    if (!getPlatformCapabilities().allowServiceWorker) {
      return undefined;
    }
    let active = true;

    navigator.serviceWorker
      .register('/staff/sw.js', { scope: '/staff' })
      .then((reg) => {
        if (!active) return;
        setSwRegistration(reg);
        if (reg.waiting) setSwUpdateWaiting(reg.waiting);
        reg.addEventListener('updatefound', () => {
          const nw = reg.installing;
          if (!nw) return;
          nw.addEventListener('statechange', () => {
            if (nw.state === 'installed' && navigator.serviceWorker.controller) {
              setSwUpdateWaiting(nw);
            }
          });
        });
        reg.pushManager?.getSubscription?.().then((sub) => {
          if (active && sub) setPushSubscribed(true);
        }).catch(() => {});
      })
      .catch((err) => {
        console.warn('[Staff React PWA] SW registration skipped:', err && err.message);
      });

    const onControllerChange = () => {
      // Only reload when the user explicitly accepted an update — never interrupt
      // active camera capture, forms, or pending uploads mid-session (DEF-P2-03).
      if (userRequestedUpdateRef.current) {
        userRequestedUpdateRef.current = false;
        window.location.reload();
      }
    };
    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
    return () => {
      active = false;
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
    };
  }, []);

  const syncPushSubscription = useCallback(async () => {
    if (status !== 'authenticated') return false;
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return false;
    if (!swRegistration?.pushManager) return false;
    try {
      setPushError('');
      let sub = await swRegistration.pushManager.getSubscription();
      if (!sub) {
        const keyRes = await restStaffRequest('/api/v1/workforce/me/push/vapid-key', { skipAuthRevokedHandler: true });
        if (!keyRes?.publicKey) return false;
        sub = await swRegistration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(keyRes.publicKey),
        });
      }
      await restStaffRequest('/api/v1/workforce/me/push/subscribe', {
        method: 'POST',
        body: { subscription: sub.toJSON ? sub.toJSON() : sub },
        skipAuthRevokedHandler: true,
      });
      setPushSubscribed(true);
      return true;
    } catch (err) {
      setPushError(err?.message || 'Push subscription failed.');
      return false;
    }
  }, [status, swRegistration]);

  useEffect(() => {
    if (status === 'authenticated' && notificationPermission === 'granted' && swRegistration) {
      syncPushSubscription();
    }
  }, [status, notificationPermission, swRegistration, syncPushSubscription]);

  const promptInstall = useCallback(async () => {
    if (!installPromptEvent) return false;
    installPromptEvent.prompt();
    const choice = await installPromptEvent.userChoice.catch(() => ({ outcome: 'dismissed' }));
    setInstallPromptEvent(null);
    return choice?.outcome === 'accepted';
  }, [installPromptEvent]);

  const requestNotificationPermission = useCallback(async () => {
    if (typeof Notification === 'undefined') {
      setNotificationPermission('unsupported');
      return 'unsupported';
    }
    const perm = await Notification.requestPermission();
    setNotificationPermission(perm);
    if (perm === 'granted') {
      await syncPushSubscription();
    }
    return perm;
  }, [syncPushSubscription]);

  const applySwUpdate = useCallback(() => {
    if (swUpdateWaiting) {
      userRequestedUpdateRef.current = true;
      swUpdateWaiting.postMessage({ type: 'SKIP_WAITING' });
    }
  }, [swUpdateWaiting]);

  return (
    <PwaContext.Provider
      value={{
        canInstall: Boolean(installPromptEvent) && !isStandalone,
        isStandalone,
        promptInstall,
        swReady: Boolean(swRegistration),
        swUpdateAvailable: Boolean(swUpdateWaiting),
        applySwUpdate,
        notificationPermission,
        pushSubscribed,
        pushError,
        requestNotificationPermission,
        syncPushSubscription,
      }}
    >
      {children}
    </PwaContext.Provider>
  );
}

export function usePwa() {
  const ctx = useContext(PwaContext);
  if (!ctx) throw new Error('usePwa must be used within PwaProvider');
  return ctx;
}
