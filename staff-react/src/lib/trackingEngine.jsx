/**
 * Staff PWA Foreground Tracking & On-Demand Ping Responder
 *
 * Security & Privacy Invariants (Phase 1 Remediation):
 * - F-01: Strictly bound to an active attendance duty session (checked in today, NOT checked out).
 * - F-02: Atomic per-clientEventId removal after batch sync — never clears concurrently appended points.
 * - F-03: Durable IndexedDB queue (up to 1,000 points via offlineStore) with one-time legacy localStorage migration.
 * - F-06: Honest about browser foreground limits (background duty tracking arrives with Capacitor Android Phase 4).
 * - F-10: Exposes i18n-friendly backgroundNoteKey alongside readable fallback.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getOrCreateDeviceId, getTodayIst, restStaffRequest } from './apiClient';
import { captureFreshGps, getClientTelemetryMeta } from './geolocation';
import {
  countLocationQueue,
  enqueueLocationPoint,
  getLocationQueue,
  removeLocationPointsByIds,
} from './offlineStore';
import { useStaffAuth } from './staffAuthContext';
import { useSync } from './syncEngine';

const TrackingContext = createContext(null);
const LEGACY_QUEUE_KEY_PREFIX = 'cwp_loc_queue_';
const BATCH_CHUNK_SIZE = 50;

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
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

async function migrateLegacyLocalStorageQueue(staffId) {
  if (!staffId || typeof localStorage === 'undefined') return;
  const legacyKey = `${LEGACY_QUEUE_KEY_PREFIX}${staffId}`;
  try {
    const raw = localStorage.getItem(legacyKey);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      for (const item of parsed) {
        if (item && typeof item === 'object') {
          await enqueueLocationPoint(staffId, {
            ...item,
            clientEventId: item.clientEventId || makeClientEventId('hb_mig'),
          });
        }
      }
    }
    localStorage.removeItem(legacyKey);
  } catch {
    // non-fatal migration error
  }
}

export function TrackingProvider({ children }) {
  const { staff, isAuthenticated } = useStaffAuth();
  const { queue: syncQueue } = useSync();
  const staffId = staff?.staffId || null;

  // Track active IST operational date so midnight rollover terminates duty tracking immediately.
  const [activeIstDate, setActiveIstDate] = useState(() => getTodayIst());
  useEffect(() => {
    const tick = () => {
      const nowIst = getTodayIst();
      setActiveIstDate((prev) => (prev === nowIst ? prev : nowIst));
    };
    const t = setInterval(tick, 60_000);
    const onVis = () => { if (document.visibilityState === 'visible') tick(); };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  // Shares the exact React Query key with TodayPage & AttendancePage (zero extra API requests).
  const attQuery = useQuery({
    queryKey: ['staff-attendance', staffId],
    enabled: Boolean(isAuthenticated && staffId),
    queryFn: () => restStaffRequest('/api/v1/workforce/me/attendance'),
    staleTime: 30_000,
    retry: 1,
  });

  const attRecord = attQuery.data?.record || null;
  const attDate = attQuery.data?.todayDate || null;
  const isTodayAtt = !attDate || attDate === activeIstDate;
  const hasPendingOfflineCheckout = Array.isArray(syncQueue) && syncQueue.some(
    (q) => q && q.kind === 'attendance_checkout' && q.syncStatus !== 'sync_failed'
  );
  const isOnDuty = Boolean(
    isAuthenticated &&
    staffId &&
    isTodayAtt &&
    attRecord?.checkin_at &&
    !attRecord?.checkout_at &&
    !hasPendingOfflineCheckout
  );
  const isOnDutyRef = useRef(isOnDuty);
  isOnDutyRef.current = isOnDuty;

  // Generation token incremented on every duty/session/date transition so in-flight GPS requests cannot bypass termination.
  const dutyGenerationRef = useRef(0);
  useEffect(() => {
    dutyGenerationRef.current += 1;
  }, [isOnDuty, staffId, isAuthenticated, activeIstDate]);

  const [config, setConfig] = useState({
    workHourStartIst: 6,
    workHourEndIst: 21,
    heartbeatIntervalSec: 60,
  });
  const [status, setStatus] = useState('idle'); // idle | off_duty | tracking | outside_hours | permission_denied | offline | unavailable
  const [lastSentAt, setLastSentAt] = useState(null);
  const [lastAccuracy, setLastAccuracy] = useState(null);
  const [queuedCount, setQueuedCount] = useState(0);
  const [droppedCount, setDroppedCount] = useState(0);
  const busyRef = useRef(false);
  const flushingRef = useRef(false);
  const respondingPingRef = useRef(new Set());

  const refreshQueueCount = useCallback(async () => {
    if (!staffId) {
      setQueuedCount(0);
      return 0;
    }
    const count = await countLocationQueue(staffId);
    setQueuedCount(count);
    return count;
  }, [staffId]);

  const flushLocationQueue = useCallback(async () => {
    if (!staffId || !isAuthenticated || flushingRef.current) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    flushingRef.current = true;
    try {
      const queued = await getLocationQueue(staffId);
      if (queued.length === 0) {
        setQueuedCount(0);
        return;
      }
      const chunk = queued.slice(0, BATCH_CHUNK_SIZE);
      const sentIds = chunk.map((p) => String(p.clientEventId)).filter(Boolean);
      const res = await restStaffRequest('/api/v1/tracking/me/locations/batch', {
        method: 'POST',
        body: { locations: chunk },
      });

      // Atomic per-event removal: only remove items confirmed by server (recorded/duplicate)
      // or rejected as permanently invalid coordinates. Never clear concurrently added items!
      let ackedIds = [];
      if (Array.isArray(res?.results) && res.results.length > 0) {
        ackedIds = res.results
          .filter((r) => r && (r.status === 'recorded' || r.status === 'duplicate' || r.status === 'rejected'))
          .map((r) => String(r.clientEventId || ''))
          .filter(Boolean);
      } else {
        ackedIds = sentIds;
      }
      if (ackedIds.length > 0) {
        await removeLocationPointsByIds(staffId, ackedIds);
      }
      await refreshQueueCount();
    } catch {
      await refreshQueueCount();
    } finally {
      flushingRef.current = false;
    }
  }, [staffId, isAuthenticated, refreshQueueCount]);

  const handlePendingPings = useCallback(async (hintPingId = null) => {
    if (!staffId || !isAuthenticated || !isOnDutyRef.current) return;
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
        const gen = dutyGenerationRef.current;
        if (!isOnDutyRef.current) break;
        const pid = String(ping?.id || '');
        if (!pid || respondingPingRef.current.has(pid)) continue;
        respondingPingRef.current.add(pid);
        try {
          const fresh = await captureFreshGps({ timeoutMs: 10_000 });
          const meta = getClientTelemetryMeta();
          if (gen !== dutyGenerationRef.current || !isOnDutyRef.current) break;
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
    if (!isOnDutyRef.current && !force) {
      setStatus('off_duty');
      return;
    }
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden' && !force) return;

    const hr = getIstHourNow();
    if (!force && (hr < config.workHourStartIst || hr > config.workHourEndIst)) {
      setStatus('outside_hours');
      return;
    }

    const gen = dutyGenerationRef.current;
    busyRef.current = true;
    try {
      const gps = await captureFreshGps({ timeoutMs: 8000 });
      const meta = getClientTelemetryMeta();
      const deviceId = getOrCreateDeviceId();

      // Abort immediately if duty ended, session revoked, or date rolled over while GPS was resolving
      if (!force && (gen !== dutyGenerationRef.current || !isOnDutyRef.current)) {
        setStatus('off_duty');
        return;
      }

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

      // Guard against checkout occurring while waiting for GPS fix
      if (!isOnDutyRef.current && !force) {
        setStatus('off_duty');
        return;
      }

      const payload = {
        latitude: gps.latitude,
        longitude: gps.longitude,
        accuracyMeters: gps.accuracyMeters,
        speed: gps.speed,
        heading: gps.heading,
        capturedAt: gps.capturedAt,
        triggerType: force ? 'manual_share' : 'heartbeat',
        clientEventId: makeClientEventId('hb'),
        deviceId,
        permissionStatus: gps.permissionStatus,
        ...meta,
      };

      if (meta.connectivityStatus === 'offline') {
        const enq = await enqueueLocationPoint(staffId, payload);
        if (enq?.droppedCount > 0) setDroppedCount((c) => c + enq.droppedCount);
        await refreshQueueCount();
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
        if (gen === dutyGenerationRef.current && isOnDutyRef.current && res?.hasPendingPing && res?.pendingPingId) {
          await handlePendingPings(res.pendingPingId);
        }
      } catch {
        const enq = await enqueueLocationPoint(staffId, payload);
        if (enq?.droppedCount > 0) setDroppedCount((c) => c + enq.droppedCount);
        await refreshQueueCount();
        setStatus('offline');
      }
    } finally {
      busyRef.current = false;
    }
  }, [staffId, isAuthenticated, config.workHourStartIst, config.workHourEndIst, flushLocationQueue, handlePendingPings, refreshQueueCount]);

  // Load tracking config and migrate any legacy localStorage queue points on login
  useEffect(() => {
    if (!isAuthenticated || !staffId) {
      setQueuedCount(0);
      return;
    }
    let cancelled = false;
    migrateLegacyLocalStorageQueue(staffId).then(() => {
      if (!cancelled) refreshQueueCount();
    });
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
  }, [isAuthenticated, staffId, refreshQueueCount]);

  // Always allow flushing previously queued duty telemetry when connectivity returns
  useEffect(() => {
    if (!isAuthenticated || !staffId) return;
    const onOnline = () => {
      flushLocationQueue();
      if (isOnDutyRef.current) handlePendingPings();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        flushLocationQueue();
        if (isOnDutyRef.current) handlePendingPings();
      }
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [isAuthenticated, staffId, flushLocationQueue, handlePendingPings]);

  // Duty-bounded foreground heartbeat & ping loop (stops immediately on checkout / logout)
  useEffect(() => {
    if (!isAuthenticated || !staffId) {
      setStatus('idle');
      return;
    }
    if (!isOnDuty) {
      setStatus('off_duty');
      return;
    }

    const intervalMs = Math.max(30_000, (config.heartbeatIntervalSec || 60) * 1000);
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

    return () => {
      clearTimeout(bootTimer);
      clearInterval(hbTimer);
      clearInterval(pingTimer);
    };
  }, [isAuthenticated, staffId, isOnDuty, config.heartbeatIntervalSec, sendHeartbeat, handlePendingPings]);

  const value = useMemo(
    () => ({
      status,
      statusLabelKey: `track.status.${status}`,
      isOnDuty,
      lastSentAt,
      lastAccuracy,
      queuedCount,
      droppedCount,
      overflowWarning: droppedCount > 0,
      backgroundNoteKey: 'prof.locationHelpText',
      backgroundNote: 'Duty location updates run while you are checked in and this app is open in the foreground.',
      sendHeartbeatNow: () => sendHeartbeat({ force: true }),
      checkPingsNow: () => handlePendingPings(),
    }),
    [status, isOnDuty, lastSentAt, lastAccuracy, queuedCount, droppedCount, sendHeartbeat, handlePendingPings]
  );

  return <TrackingContext.Provider value={value}>{children}</TrackingContext.Provider>;
}

export function useTracking() {
  const ctx = useContext(TrackingContext);
  return ctx || {
    status: 'idle',
    statusLabelKey: 'track.status.idle',
    isOnDuty: false,
    lastSentAt: null,
    lastAccuracy: null,
    queuedCount: 0,
    droppedCount: 0,
    overflowWarning: false,
    backgroundNoteKey: 'prof.locationHelpText',
    backgroundNote: 'Duty location updates run while you are checked in and this app is open in the foreground.',
    sendHeartbeatNow: async () => {},
    checkPingsNow: async () => {},
  };
}
