/**
 * CWP Staff App 2.0 — Shared Web / Android Platform Capability Abstraction
 *
 * Keeps the single React codebase clean across:
 *   - Web / Installed PWA (`platform: 'web'`)
 *   - Capacitor Android container (`platform: 'android'`, Phase 3+)
 *
 * Native modules (Phase 4–8) plug into the Capacitor bridge under explicit,
 * scoped plugin names — never exposing arbitrary WebView JS interfaces.
 */

function getCapacitor() {
  if (typeof window === 'undefined') return null;
  const cap = /** @type {any} */ (window).Capacitor;
  return cap && typeof cap === 'object' ? cap : null;
}

export function isNativeContainer() {
  const cap = getCapacitor();
  if (!cap) return false;
  if (typeof cap.isNativePlatform === 'function') {
    return Boolean(cap.isNativePlatform());
  }
  const p = typeof cap.getPlatform === 'function' ? cap.getPlatform() : 'web';
  return p === 'android' || p === 'ios';
}

export function getPlatformName() {
  const cap = getCapacitor();
  if (cap && typeof cap.getPlatform === 'function') {
    const p = cap.getPlatform();
    if (p === 'android' || p === 'ios' || p === 'web') return p;
  }
  return 'web';
}

export function getPlatformCapabilities() {
  const native = isNativeContainer();
  const platform = getPlatformName();
  const cap = getCapacitor();
  const plugins = cap?.Plugins || {};
  return {
    platform,
    isNative: native,
    isAndroid: platform === 'android',
    // PWA SW MUST NOT register inside native container to avoid conflicting caches/sync.
    allowServiceWorker: !native,
    supportsBackgroundLocation: Boolean(native && plugins.CwpDutyTracking),
    supportsCameraX: Boolean(native && plugins.CwpCameraEvidence),
    supportsBiometrics: Boolean(native && plugins.CwpDeviceSecurity),
    supportsSecureStorage: Boolean(native && plugins.CwpSecureStore),
    supportsFcmPush: Boolean(native && plugins.PushNotifications),
  };
}

/**
 * Registers Android hardware back-button handler when inside Capacitor container.
 * Returns a cleanup function.
 */
export function registerBackButtonHandler(handler) {
  const cap = getCapacitor();
  const appPlugin = cap?.Plugins?.App;
  if (!isNativeContainer() || !appPlugin || typeof appPlugin.addListener !== 'function') {
    return () => {};
  }
  let listenerHandle = null;
  Promise.resolve(appPlugin.addListener('backButton', (info) => handler(info)))
    .then((handle) => { listenerHandle = handle; })
    .catch(() => {});
  return () => {
    try { listenerHandle?.remove?.(); } catch { /* ignore */ }
  };
}

/**
 * Registers app foreground/background lifecycle listener when inside Capacitor container.
 */
export function registerAppStateListener(handler) {
  const cap = getCapacitor();
  const appPlugin = cap?.Plugins?.App;
  if (!isNativeContainer() || !appPlugin || typeof appPlugin.addListener !== 'function') {
    return () => {};
  }
  let listenerHandle = null;
  Promise.resolve(appPlugin.addListener('appStateChange', (state) => handler(state)))
    .then((handle) => { listenerHandle = handle; })
    .catch(() => {});
  return () => {
    try { listenerHandle?.remove?.(); } catch { /* ignore */ }
  };
}

/**
 * Typed accessors for scoped native Capacitor plugins (Phases 4–7).
 * Returns null on Web/PWA so callers gracefully use web implementations.
 */
export function getNativePlugins() {
  const cap = getCapacitor();
  if (!isNativeContainer() || !cap?.Plugins) return null;
  return {
    deviceSecurity: cap.Plugins.CwpDeviceSecurity || null,
    dutyTracking: cap.Plugins.CwpDutyTracking || null,
    secureCamera: cap.Plugins.CwpSecureCamera || null,
    offlineStore: cap.Plugins.CwpOfflineStore || null,
    secureStore: cap.Plugins.CwpSecureStore || null,
  };
}
