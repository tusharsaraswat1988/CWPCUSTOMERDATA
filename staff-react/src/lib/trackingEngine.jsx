/**
 * Staff PWA Foreground Tracking & On-Demand Ping Responder
 *
 * - Runs ONLY while the PWA is authenticated and in the foreground (honest about browser background limits)
 * - Uses configurable work hours & heartbeat interval from /api/v1/tracking/me/config
 * - Buffers failed/offline location points in localStorage (idempotent clientEventId) and flushes in batch
 * - Polls for pending admin pings (/api/v1/tracking/me/pings/pending) and responds with a fresh GPS fix (maximumAge: 0)
 * - Never substitutes a cached/customer coordinate for a fresh ping
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { getOrCreateDeviceId, restStaffRequest } from './apiClient';
import { captureFreshGps, getClientTelemetryMeta } from './geolocation';
import { useStaffAuth } from './staffAuthContext';

const TrackingContext = createContext(null);
const QUEUE_KEY_PREFIX = 'cwp_loc_queue_';
const MAX_QUEUED_POINTS = 100;

function getIstHourNow() {
  try {
    const hr = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata',
      hour: 'numeric',
      hour12: false,
    }).format(new Date());
    return parseInt(hr, 10);
  } catch {
    return new Date().getHours();
  }
}

function makeClientEventId(prefix = 'hb') {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function readLocationQueue(staffId) {
  if (!staffId) return [];
  try {
    const raw = localStorage.getItem(`${QUEUE_KEY_PREFIX}${staffId}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocationQueue(staffId, items) {
  if (!staffId) return;
  try {
    localStorage.setItem(`${QUEUE_KEY_PREFIX}${staffId}`, JSON.stringify(items.slice(-MAX_QUEUED_POINTS)));
  } catch {
    // ignore storage quota errors
  }
}

export function TrackingProvider({ children }) {
  const { staff, isAuthenticated } = useStaffAuth();
  const staffId = staff?.staffId || null;

  const [config, setConfig] = useState({
    workHourStartIst: 6,
    workHourEndIst: 21,
    heartbeatIntervalSec: 60,
  });
  const [status, setStatus] = useState('idle'); // idle | tracking | outside_hours | permission_denied | offline | unavailable
  const [lastSentAt, setLastSentAt] = useState(null);
  const [lastAccuracy, setLastAccuracy] = useState(null);
  const [queuedCount, setQueuedCount] = useState(0);
  const busyRef = useRef(false);
  const respondingPingRef = useRef(new Set());

  const flushLocationQueue = useCallback(async () => {
    if (!staffId || !isAuthenticated) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const queued = readLocationQueue(staffId);
    if (queued.length === 0) {
      setQueuedCount(0);
      return;
    }
    try {
      await restStaffRequest('/api/v1/tracking/me/locations/batch', {
        method: 'POST',
        body: { locations: queued },
      });
      writeLocationQueue(staffId, []);
      setQueuedCount(0);
    } catch {
      setQueuedCount(queued.length);
    }
  }, [staffId, isAuthenticated]);

  const handlePendingPings = useCallback(async (hintPingId = null) => {
    if (!staffId || !isAuthenticated) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    try {
      let pings = [];
      if (hintPingId) {
        pings = [{ id: hintPingId }];
      } else {
        const res = await restStaffRequest('/api/v1/tracking/me/pings/pending');
        pings = Array.isArray(res?.pings) ? res.pings : [];
      }
      for (const ping of pings) {
        const pid = String(ping?.id || '');
        if (!pid || respondingPingRef.current.has(pid)) continue;
        respondingPingRef.current.add(pid);
        try {
          const fresh = await captureFreshGps({ timeoutMs: 10_000 });
          const meta = getClientTelemetryMeta();
          if (fresh.ok) {
            await restStaffRequest(`/api/v1/tracking/me/pings/${encodeURIComponent(pid)}/respond`, {
              method: 'POST',
              body: {
                latitude: fresh.latitude,
                longitude: fresh.longitude,
                accuracyMeters: fresh.accuracyMeters,
                speed: fresh.speed,
                heading: fresh.heading,
                capturedAt: fresh.capturedAt,
                permissionStatus: fresh.permissionStatus,
                deviceId: getOrCreateDeviceId(),
                ...meta,
              },
            });
            setLastSentAt(fresh.capturedAt);
            setLastAccuracy(fresh.accuracyMeters);
            setStatus('tracking');
          } else {
            await restStaffRequest(`/api/v1/tracking/me/pings/${encodeURIComponent(pid)}/respond`, {
              method: 'POST',
              body: {
                status: 'failed',
                permissionStatus: fresh.permissionStatus,
                reason: fresh.errorMessage || fresh.permissionStatus,
              },
            }).catch(() => {});
            if (fresh.permissionStatus === 'denied') setStatus('permission_denied');
          }
        } finally {
          respondingPingRef.current.delete(pid);
        }
      }
    } catch {
      // non-fatal background poll failure
    }
  }, [staffId, isAuthenticated]);

  const sendHeartbeat = useCallback(async ({ force = false } = {}) => {
    if (!staffId || !isAuthenticated || busyRef.current) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden' && !force) return;

    const hr = getIstHourNow();
    if (!force && (hr < config.workHourStartIst || hr > config.workHourEndIst)) {
      setStatus('outside_hours');
      return;
    }

    busyRef.current = true;
    try {
      const gps = await captureFreshGps({ timeoutMs: 8000 });
      const meta = getClientTelemetryMeta();
      const deviceId = getOrCreateDeviceId();

      if (!gps.ok) {
        if (gps.permissionStatus === 'denied') {
          setStatus('permission_denied');
          if (meta.connectivityStatus === 'online') {
            await restStaffRequest('/api/v1/tracking/me/location', {
              method: 'POST',
              body: {
                permissionStatus: 'denied',
                capturedAt: gps.capturedAt,
                deviceId,
                ...meta,
              },
            }).catch(() => {});
          }
        } else {
          setStatus('unavailable');
        }
        return;
      }

      const payload = {
        latitude: gps.latitude,
        longitude: gps.longitude,
        accuracyMeters: gps.accuracyMeters,
        speed: gps.speed,
        heading: gps.heading,
        capturedAt: gps.capturedAt,
        triggerType: 'heartbeat',
        clientEventId: makeClientEventId('hb'),
        deviceId,
        permissionStatus: gps.permissionStatus,
        ...meta,
      };

      if (meta.connectivityStatus === 'offline') {
        const nextQ = [...readLocationQueue(staffId), payload];
        writeLocationQueue(staffId, nextQ);
        setQueuedCount(nextQ.length);
        setStatus('offline');
        return;
      }

      try {
        const res = await restStaffRequest('/api/v1/tracking/me/location', {
          method: 'POST',
          body: payload,
        });
        setLastSentAt(gps.capturedAt);
        setLastAccuracy(gps.accuracyMeters);
        setStatus('tracking');
        await flushLocationQueue();
        if (res?.hasPendingPing && res?.pendingPingId) {
          await handlePendingPings(res.pendingPingId);
        }
      } catch {
        const nextQ = [...readLocationQueue(staffId), payload];
        writeLocationQueue(staffId, nextQ);
        setQueuedCount(nextQ.length);
        setStatus('offline');
      }
    } finally {
      busyRef.current = false;
    }
  }, [staffId, isAuthenticated, config.workHourStartIst, config.workHourEndIst, flushLocationQueue, handlePendingPings]);

  // Load tracking config from backend when authenticated
  useEffect(() => {
    if (!isAuthenticated || !staffId) return;
    setQueuedCount(readLocationQueue(staffId).length);
    let cancelled = false;
    restStaffRequest('/api/v1/tracking/me/config')
      .then((res) => {
        if (cancelled || !res?.config) return;
        setConfig((prev) => ({
          ...prev,
          workHourStartIst: Number(res.config.workHourStartIst ?? prev.workHourStartIst),
          workHourEndIst: Number(res.config.workHourEndIst ?? prev.workHourEndIst),
          heartbeatIntervalSec: Math.max(30, Number(res.config.heartbeatIntervalSec ?? prev.heartbeatIntervalSec)),
        }));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [isAuthenticated, staffId]);

  // Foreground heartbeat loop & online flush listener
  useEffect(() => {
    if (!isAuthenticated || !staffId) {
      setStatus('idle');
      return;
    }

    const intervalMs = Math.max(30_000, (config.heartbeatIntervalSec || 60) * 1000);
    // Initial beat shortly after mount
    const bootTimer = setTimeout(() => {
      sendHeartbeat({ force: false });
      handlePendingPings();
    }, 3000);

    const hbTimer = setInterval(() => {
      sendHeartbeat({ force: false });
    }, intervalMs);

    const pingTimer = setInterval(() => {
      handlePendingPings();
    }, 20_000);

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        flushLocationQueue();
        handlePendingPings();
      }
    };
    const onOnline = () => {
      flushLocationQueue();
      handlePendingPings();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);

    return () => {
      clearTimeout(bootTimer);
      clearInterval(hbTimer);
      clearInterval(pingTimer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
    };
  }, [isAuthenticated, staffId, config.heartbeatIntervalSec, sendHeartbeat, handlePendingPings, flushLocationQueue]);

  const value = useMemo(
    () => ({
      status,
      lastSentAt,
      lastAccuracy,
      queuedCount,
      backgroundNote: 'Location updates run while this app is open in the foreground.',
      sendHeartbeatNow: () => sendHeartbeat({ force: true }),
      checkPingsNow: () => handlePendingPings(),
    }),
    [status, lastSentAt, lastAccuracy, queuedCount, sendHeartbeat, handlePendingPings]
  );

  return <TrackingContext.Provider value={value}>{children}</TrackingContext.Provider>;
}

export function useTracking() {
  const ctx = useContext(TrackingContext);
  return ctx || {
    status: 'idle',
    lastSentAt: null,
    lastAccuracy: null,
    queuedCount: 0,
    backgroundNote: 'Location updates run while this app is open in the foreground.',
    sendHeartbeatNow: async () => {},
    checkPingsNow: async () => {},
  };
}
