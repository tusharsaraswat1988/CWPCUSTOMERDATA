/**
 * CWP Staff Alerts Bridge
 * Uses native Android CwpStaffAlerts plugin when running inside the Capacitor APK
 * for reliable notification channels, bundled alert sound, vibration, and
 * one-tap permission recovery. Falls back cleanly to Web APIs on PWA.
 *
 * Uses lazy window.Capacitor.Plugins lookup (matching lib/platform/index.js)
 * so importing this module never mutates or depends on @capacitor/core globals.
 */

function getPlugin() {
  if (typeof window === 'undefined') return null;
  const cap = /** @type {any} */ (window).Capacitor;
  if (!cap || typeof cap !== 'object') return null;
  const isNative = typeof cap.isNativePlatform === 'function' ? Boolean(cap.isNativePlatform()) : false;
  if (!isNative) return null;
  return cap.Plugins?.CwpStaffAlerts || null;
}

export function isNativeAlertsAvailable() {
  return Boolean(getPlugin());
}

export async function getAlertPermissionStatus() {
  const plugin = getPlugin();
  if (plugin && typeof plugin.getAlertStatus === 'function') {
    try {
      return await plugin.getAlertStatus();
    } catch {
      // fall through to web check
    }
  }
  const notifPerm = typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
  let locationGranted = null;
  if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
    try {
      const status = await navigator.permissions.query({ name: 'geolocation' });
      locationGranted = status.state === 'granted';
    } catch {
      locationGranted = null;
    }
  }
  return {
    notificationsEnabled: notifPerm === 'granted',
    postNotificationsGranted: notifPerm === 'granted',
    bookingChannelReady: notifPerm === 'granted',
    locationGranted,
    fineLocationGranted: locationGranted,
    gpsEnabled: null,
    isWeb: true,
    permissionState: notifPerm,
  };
}

export async function triggerNativeBookingAlert({
  title = 'Naya kaam aaya hai!',
  body = 'App kholkar kaam accept karein.',
  jobId = '',
  soundEnabled = true,
  postSystemNotification = true,
} = {}) {
  const plugin = getPlugin();
  if (plugin && typeof plugin.triggerBookingAlert === 'function') {
    try {
      return await plugin.triggerBookingAlert({
        title: String(title),
        body: String(body),
        jobId: String(jobId || ''),
        soundEnabled: Boolean(soundEnabled),
        postSystemNotification: Boolean(postSystemNotification),
      });
    } catch {
      // fall through
    }
  }
  return { triggered: false };
}

export async function stopNativeBookingAlert(jobId = '') {
  const plugin = getPlugin();
  if (plugin && typeof plugin.stopBookingAlert === 'function') {
    try {
      await plugin.stopBookingAlert({ jobId: String(jobId || '') });
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export async function playNativeTestAlert() {
  const plugin = getPlugin();
  if (plugin && typeof plugin.testAlert === 'function') {
    try {
      return await plugin.testAlert();
    } catch {
      return { played: false };
    }
  }
  return { played: false };
}

export async function openDeviceAppSettings() {
  const plugin = getPlugin();
  if (plugin && typeof plugin.openAppSettings === 'function') {
    try {
      await plugin.openAppSettings();
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export async function openDeviceLocationSettings() {
  const plugin = getPlugin();
  if (plugin && typeof plugin.openLocationSettings === 'function') {
    try {
      await plugin.openLocationSettings();
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export async function requestNativeLocationPermission() {
  const plugin = getPlugin();
  if (plugin && typeof plugin.requestLocationPermission === 'function') {
    try {
      await plugin.requestLocationPermission();
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export async function requestNativeNotificationPermission() {
  const plugin = getPlugin();
  if (plugin && typeof plugin.requestNotificationPermission === 'function') {
    try {
      await plugin.requestNotificationPermission();
      return true;
    } catch {
      return false;
    }
  }
  return false;
}
