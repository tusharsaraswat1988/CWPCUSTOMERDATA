/**
 * CWP Staff PWA — Haptic Feedback Utility
 * Safely wraps navigator.vibrate so unsupported devices/browsers never throw.
 */

export function canVibrate() {
  return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
}

export function vibrateNotification() {
  if (!canVibrate()) return false;
  try {
    return Boolean(navigator.vibrate([180, 90, 180, 90, 260]));
  } catch {
    return false;
  }
}

export function vibrateSuccess() {
  if (!canVibrate()) return false;
  try {
    return Boolean(navigator.vibrate(80));
  } catch {
    return false;
  }
}
