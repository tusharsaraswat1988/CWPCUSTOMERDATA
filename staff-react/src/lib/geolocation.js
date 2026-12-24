/**
 * CWP Staff PWA — Non-blocking Soft Geolocation Helper
 * Pre-warms and caches recent coordinates when a proof modal opens so
 * submission is instant, with graceful fallback if GPS is denied or unavailable.
 */

/**
 * @typedef {Object} SoftGpsResult
 * @property {number | null} latitude
 * @property {number | null} longitude
 * @property {number | null} accuracyMeters
 * @property {number | null} punchLatitude
 * @property {number | null} punchLongitude
 * @property {number | null} punchAccuracyMeters
 * @property {string} punchLocationStatus
 * @property {string} message
 */

/** @type {(SoftGpsResult & { capturedAt: number }) | null} */
let cachedGps = null;
/** @type {Promise<SoftGpsResult> | null} */
let inflightProbe = null;

/**
 * @param {{ timeoutMs?: number, maxAgeMs?: number }} [opts]
 * @returns {Promise<SoftGpsResult>}
 */
export async function captureSoftGps({ timeoutMs = 3500, maxAgeMs = 60_000 } = {}) {
  if (cachedGps && Date.now() - cachedGps.capturedAt < maxAgeMs) {
    return cachedGps;
  }

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return {
      latitude: null,
      longitude: null,
      accuracyMeters: null,
      punchLatitude: null,
      punchLongitude: null,
      punchAccuracyMeters: null,
      punchLocationStatus: 'gps_unsupported',
      message: 'GPS unavailable on this browser — recorded without coordinates.',
    };
  }

  if (!inflightProbe) {
    inflightProbe = new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        resolve({
          latitude: null,
          longitude: null,
          accuracyMeters: null,
          punchLatitude: null,
          punchLongitude: null,
          punchAccuracyMeters: null,
          punchLocationStatus: 'gps_timeout',
          message: 'GPS signal timed out — recorded without coordinates.',
        });
      }, timeoutMs + 250);

      try {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            const lat = pos?.coords?.latitude;
            const lng = pos?.coords?.longitude;
            const acc = Math.round(pos?.coords?.accuracy || 0);
            const valid = Number.isFinite(lat) && Number.isFinite(lng);
            const res = {
              latitude: valid ? lat : null,
              longitude: valid ? lng : null,
              accuracyMeters: valid ? acc : null,
              punchLatitude: valid ? lat : null,
              punchLongitude: valid ? lng : null,
              punchAccuracyMeters: valid ? acc : null,
              punchLocationStatus: valid ? 'captured' : 'gps_unavailable',
              message: valid
                ? (acc > 0 ? `GPS captured (±${acc}m)` : 'GPS captured')
                : 'GPS coordinates unavailable — recorded without coordinates.',
            };
            if (valid) cachedGps = { ...res, capturedAt: Date.now() };
            resolve(res);
          },
          (err) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            const denied = Boolean(err && err.code === 1);
            resolve({
              latitude: null,
              longitude: null,
              accuracyMeters: null,
              punchLatitude: null,
              punchLongitude: null,
              punchAccuracyMeters: null,
              punchLocationStatus: denied ? 'gps_denied' : 'gps_unavailable',
              message: denied
                ? 'Location permission denied — recorded without GPS coordinates.'
                : 'GPS signal unavailable — recorded without coordinates.',
            });
          },
          { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: maxAgeMs }
        );
      } catch {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({
          latitude: null,
          longitude: null,
          accuracyMeters: null,
          punchLatitude: null,
          punchLongitude: null,
          punchAccuracyMeters: null,
          punchLocationStatus: 'gps_unavailable',
          message: 'GPS unavailable — recorded without coordinates.',
        });
      }
    }).finally(() => {
      inflightProbe = null;
    });
  }

  return inflightProbe;
}

export function prewarmSoftGps() {
  captureSoftGps({ timeoutMs: 2500, maxAgeMs: 90_000 }).catch(() => {});
}

/**
 * Returns cached GPS immediately or waits up to waitMs without blocking form submit.
 * @param {number} [waitMs]
 * @returns {Promise<SoftGpsResult>}
 */
export async function getFastSoftGps(waitMs = 350) {
  if (cachedGps && Date.now() - cachedGps.capturedAt < 120_000) {
    return cachedGps;
  }
  const timeout = new Promise((resolve) => {
    setTimeout(() => {
      resolve({
        latitude: null,
        longitude: null,
        accuracyMeters: null,
        punchLatitude: null,
        punchLongitude: null,
        punchAccuracyMeters: null,
        punchLocationStatus: 'gps_pending_timeout',
        message: 'GPS not ready — recorded without coordinates.',
      });
    }, waitMs);
  });
  return Promise.race([captureSoftGps({ timeoutMs: waitMs, maxAgeMs: 120_000 }), timeout]);
}

/**
 * Forces a fresh GPS fix (maximumAge: 0) for on-demand Admin ping responses.
 * Never returns a cached position.
 * @param {{ timeoutMs?: number }} [opts]
 * @returns {Promise<{ ok: boolean, latitude: number | null, longitude: number | null, accuracyMeters: number | null, speed: number | null, heading: number | null, permissionStatus: string, capturedAt: string, errorMessage?: string }>}
 */
export async function captureFreshGps({ timeoutMs = 10_000 } = {}) {
  const capturedAt = new Date().toISOString();
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return {
      ok: false,
      latitude: null,
      longitude: null,
      accuracyMeters: null,
      speed: null,
      heading: null,
      permissionStatus: 'unsupported',
      capturedAt,
      errorMessage: 'Geolocation not supported by browser',
    };
  }
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve({
        ok: false,
        latitude: null,
        longitude: null,
        accuracyMeters: null,
        speed: null,
        heading: null,
        permissionStatus: 'unavailable',
        capturedAt: new Date().toISOString(),
        errorMessage: 'GPS fix timed out',
      });
    }, timeoutMs + 500);
    try {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          const lat = pos?.coords?.latitude;
          const lng = pos?.coords?.longitude;
          const valid = Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0);
          if (!valid) {
            resolve({
              ok: false,
              latitude: null,
              longitude: null,
              accuracyMeters: null,
              speed: null,
              heading: null,
              permissionStatus: 'unavailable',
              capturedAt: new Date().toISOString(),
              errorMessage: 'Invalid coordinates returned',
            });
            return;
          }
          resolve({
            ok: true,
            latitude: lat,
            longitude: lng,
            accuracyMeters: pos?.coords?.accuracy != null ? Math.round(pos.coords.accuracy * 100) / 100 : null,
            speed: pos?.coords?.speed != null ? Math.round(pos.coords.speed * 100) / 100 : null,
            heading: pos?.coords?.heading != null ? Math.round(pos.coords.heading * 100) / 100 : null,
            permissionStatus: 'granted',
            capturedAt: pos?.timestamp ? new Date(pos.timestamp).toISOString() : new Date().toISOString(),
          });
        },
        (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          const denied = Boolean(err && err.code === 1);
          resolve({
            ok: false,
            latitude: null,
            longitude: null,
            accuracyMeters: null,
            speed: null,
            heading: null,
            permissionStatus: denied ? 'denied' : 'unavailable',
            capturedAt: new Date().toISOString(),
            errorMessage: denied ? 'Location permission denied' : 'GPS unavailable',
          });
        },
        { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 0 }
      );
    } catch {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        ok: false,
        latitude: null,
        longitude: null,
        accuracyMeters: null,
        speed: null,
        heading: null,
        permissionStatus: 'unavailable',
        capturedAt: new Date().toISOString(),
        errorMessage: 'Geolocation threw an error',
      });
    }
  });
}

/**
 * Reads best-effort network & device metadata for unified tracking telemetry.
 */
export function getClientTelemetryMeta() {
  let networkType = 'unknown';
  let connectivityStatus = 'online';
  if (typeof navigator !== 'undefined') {
    connectivityStatus = navigator.onLine === false ? 'offline' : 'online';
    const conn = /** @type {any} */ (navigator).connection;
    if (conn && (conn.effectiveType || conn.type)) {
      networkType = String(conn.effectiveType || conn.type);
    }
  }
  return {
    sourcePlatform: 'pwa',
    appVersion: '3.2.1',
    networkType,
    connectivityStatus,
  };
}
