import { useSyncExternalStore } from 'react';

/**
 * Shared modal/camera overlay coordinator for Staff PWA & Android WebView.
 *
 * Ensures:
 * - Active LiveCameraCaptureDialog instances are tracked in a LIFO stack so
 *   Escape and Android hardware back close the topmost camera FIRST.
 * - Parent Dialog outside-click handlers never dismiss forms while a camera
 *   overlay is active.
 * - Bottom navigation and background reminder voice announcements are isolated
 *   while a camera capture is in progress.
 */

/** @type {Array<{ id: number, close: () => void }>} */
let cameraStack = [];
let nextId = 1;
const listeners = new Set();
let snapshot = { cameraOpen: false, count: 0 };

function emit() {
  const cameraOpen = cameraStack.length > 0;
  const count = cameraStack.length;
  if (snapshot.cameraOpen !== cameraOpen || snapshot.count !== count) {
    snapshot = { cameraOpen, count };
    for (const fn of listeners) {
      try {
        fn();
      } catch {
        // ignore listener errors
      }
    }
    if (!cameraOpen && typeof window !== 'undefined') {
      try {
        window.dispatchEvent(new CustomEvent('cwp:camera-overlay-closed'));
      } catch {
        // ignore
      }
    }
  }
}

export function registerCameraOverlay(closeFn) {
  const id = nextId++;
  cameraStack.push({ id, close: typeof closeFn === 'function' ? closeFn : () => {} });
  emit();
  return () => {
    const idx = cameraStack.findIndex((item) => item.id === id);
    if (idx !== -1) {
      cameraStack.splice(idx, 1);
      emit();
    }
  };
}

export function isCameraOverlayOpen() {
  return cameraStack.length > 0;
}

export function closeTopCameraOverlay() {
  if (cameraStack.length === 0) return false;
  const top = cameraStack[cameraStack.length - 1];
  try {
    top.close();
  } catch {
    // ignore
  }
  return true;
}

function subscribe(cb) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function useIsCameraOverlayOpen() {
  const snap = useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => snapshot
  );
  return snap.cameraOpen;
}
