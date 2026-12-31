import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useStaffAuth } from './staffAuthContext';
import { resolveApiUrl, restStaffRequest } from './apiClient';
import { useSync } from './syncEngine';
import { vibrateNotification } from './haptics';
import { formatStaffSchedule } from './staffPresentation';
import { stopNativeBookingAlert, triggerNativeBookingAlert } from './staffAlerts';

const StaffNotificationContext = createContext(null);

function isDccCategory(cat) {
  const c = String(cat || '').toLowerCase().trim();
  return c === 'dcc' || c === 'daily_car_cleaning';
}

export function StaffNotificationProvider({ children }) {
  const { status, staff } = useStaffAuth();
  const { isOnline } = useSync();
  const queryClient = useQueryClient();

  const [latestBookingAlert, setLatestBookingAlert] = useState(null);
  const [pendingBookingQueue, setPendingBookingQueue] = useState([]);
  const [silencedUntil, setSilencedUntil] = useState(0);
  const [liveConnected, setLiveConnected] = useState(false);
  const [audioUnlocked, setAudioUnlocked] = useState(false);

  const seenEventIdsRef = useRef(new Set());
  const pendingKey = 'cwp_staff_pending_bookings_' + (staff?.staffId || '');
  const [bookingSound, setBookingSoundState] = useState(true);
  const bookingSoundRef = useRef(bookingSound);
  bookingSoundRef.current = bookingSound;
  const staffKey = staff?.staffId || '';
  const preferenceKey = 'cwp_staff_booking_sound_' + staffKey;
  const eventsKey = 'cwp_staff_seen_booking_events_' + staffKey;
  useEffect(() => {
    setLatestBookingAlert(null);
    setPendingBookingQueue([]);
    setSilencedUntil(0);
    seenEventIdsRef.current = new Set();
    setBookingSoundState(true);
    if (!staffKey) return;
    try {
      setBookingSoundState(localStorage.getItem(preferenceKey) !== 'off');
      const items = JSON.parse(localStorage.getItem(eventsKey) || '[]');
      if (Array.isArray(items)) seenEventIdsRef.current = new Set(items.filter(x => typeof x === 'string').slice(-200));
      const savedPending = JSON.parse(localStorage.getItem(pendingKey) || '[]');
      if (Array.isArray(savedPending) && savedPending.length > 0) {
        setPendingBookingQueue(savedPending.slice(0, 10));
      }
    } catch {}
  }, [staffKey, preferenceKey, eventsKey, pendingKey]);
  useEffect(() => {
    if (!staffKey) return;
    try {
      localStorage.setItem(pendingKey, JSON.stringify(pendingBookingQueue));
    } catch {}
  }, [pendingBookingQueue, staffKey, pendingKey]);
  const setBookingSound = useCallback((enabled) => {
    setBookingSoundState(Boolean(enabled));
    if (staffKey) {
      try { localStorage.setItem(preferenceKey, enabled ? 'on' : 'off'); } catch {}
    }
  }, [staffKey, preferenceKey]);
  const audioCtxRef = useRef(null);

  const unlockAudio = useCallback(() => {
    if (typeof window === 'undefined') return false;
    const AudioCtx = window.AudioContext || /** @type {any} */ (window).webkitAudioContext;
    if (!AudioCtx) return false;
    try {
      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioCtx();
      }
      if (audioCtxRef.current.state === 'suspended') {
        audioCtxRef.current.resume().catch(() => {});
      }
      setAudioUnlocked(audioCtxRef.current.state === 'running');
      return true;
    } catch {
      return false;
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onGesture = () => {
      unlockAudio();
    };
    window.addEventListener('pointerdown', onGesture, { once: true, passive: true });
    window.addEventListener('keydown', onGesture, { once: true, passive: true });
    return () => {
      window.removeEventListener('pointerdown', onGesture);
      window.removeEventListener('keydown', onGesture);
    };
  }, [unlockAudio]);

  const playChime = useCallback(() => {
    try {
      const AudioCtx = window.AudioContext || /** @type {any} */ (window).webkitAudioContext;
      if (!AudioCtx) return false;
      if (!audioCtxRef.current) audioCtxRef.current = new AudioCtx();
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') {
        // Respect browser autoplay policy; do not bypass or claim audio played
        return false;
      }
      const now = ctx.currentTime;
      const playTone = (freq, startOffset, duration) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + startOffset);
        gain.gain.setValueAtTime(0.001, now + startOffset);
        gain.gain.exponentialRampToValueAtTime(0.18, now + startOffset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + duration);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + startOffset);
        osc.stop(now + startOffset + duration);
      };
      playTone(880, 0, 0.18);
      playTone(1174.66, 0.18, 0.25);
      return true;
    } catch {
      return false;
    }
  }, []);

  useEffect(() => {
    if (status !== 'authenticated' || !staff?.staffId || !isOnline || typeof EventSource === 'undefined') {
      return undefined;
    }

    let disposed = false;
    let lastRefresh = 0;
    const refresh = (force = false) => {
      if (disposed || (!force && Date.now() - lastRefresh < 5000)) return;
      lastRefresh = Date.now();
      for (const key of ['staff-data','staff-today-v1','staff-attendance','staff-attendance-month','staff-leave-requests','staffSolarVisits','staffSolarSiteSurveys','staff-history','staff-pending-handovers','staff-fuel-claims']) {
        queryClient.invalidateQueries({queryKey:[key,staffKey]});
      }
    };
    const es = new EventSource(resolveApiUrl('/api/v1/workforce/me/events'), { withCredentials: true });
    es.onopen = () => {setLiveConnected(true);refresh(true);};
    es.onerror = () => setLiveConnected(false);
    const onVisible = () => { if(document.visibilityState === "visible") refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    const recoveryTimer = setInterval(() => { if(document.visibilityState === "visible") refresh(); }, 60000);
    es.onmessage = (ev) => {
      if (disposed) return;
      if (!ev?.data) return;
      let parsed = null;
      try {
        parsed = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (!parsed || !parsed.type) return;
      if (parsed.type === 'ATTENDANCE_REMINDER' && parsed.data) {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('cwp:attendance-reminder', { detail: parsed.data }));
        }
        return;
      }
      if (parsed.type === 'ATTENDANCE_REMINDER_CANCELLED') {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('cwp:attendance-reminder-cancelled', { detail: parsed.data || {} }));
        }
        return;
      }
      if (['STAFF_JOB_REMOVED','STAFF_JOB_CANCELLED','STAFF_JOB_RESCHEDULED','STAFF_SHIFT_CHANGED','STAFF_LEAVE_REVIEWED','STAFF_ROUTE_CHANGED'].includes(parsed.type)) {
        refresh(true);
        if (parsed.type === 'STAFF_JOB_REMOVED' || parsed.type === 'STAFF_JOB_CANCELLED') {
          const targetJobId = String(parsed.data?.jobId || '');
          setLatestBookingAlert(old => old?.jobId === targetJobId ? null : old);
          setPendingBookingQueue(prev => prev.filter(item => String(item.jobId || item.id || '') !== targetJobId));
          stopNativeBookingAlert(targetJobId);
        }
        setLatestBookingAlert({ ...parsed.data, updateType: parsed.type });
        return;
      }
      if (parsed.type !== 'STAFF_NEW_BOOKING' || !parsed.data) return;
      const d = parsed.data;
      if (isDccCategory(d.serviceCategory)) { refresh(); return; }

      const dedupeKey = String(d.eventId || (d.jobId ? `job_${d.jobId}` : ''));
      queryClient.invalidateQueries({ queryKey: ['staff-data'] });
      queryClient.invalidateQueries({ queryKey: ['staff-today-v1'] });
      queryClient.invalidateQueries({ queryKey: ['staffSolarVisits'] });
      queryClient.invalidateQueries({ queryKey: ['staff-history'] });
      if (dedupeKey && seenEventIdsRef.current.has(dedupeKey)) {
        return;
      }
      if (dedupeKey) {
        seenEventIdsRef.current.add(dedupeKey);
        if (seenEventIdsRef.current.size > 200) {
          const first = seenEventIdsRef.current.values().next().value;
          seenEventIdsRef.current.delete(first);
        }
        try { localStorage.setItem(eventsKey, JSON.stringify([...seenEventIdsRef.current])); } catch {}
      }

      const alertItem = { ...d, eventId: dedupeKey || `evt_${Date.now()}` };
      setPendingBookingQueue((prev) => {
        const exists = prev.some((x) => String(x.jobId || x.eventId) === String(alertItem.jobId || alertItem.eventId));
        return exists ? prev : [...prev, alertItem];
      });
      setLatestBookingAlert(alertItem);

      const soundOn = Boolean(bookingSoundRef.current);
      const schedText = formatStaffSchedule(d.scheduledDate, d.scheduledTime, 'hinglish');
      triggerNativeBookingAlert({
        title: `Naya kaam aaya hai: ${d.serviceType || d.serviceCategory || 'Service'}`,
        body: [d.customerName, d.vehicle || (d.panelCount ? `${d.panelCount} Solar Panels` : ''), schedText].filter(Boolean).join(' · '),
        jobId: String(d.jobId || ''),
        soundEnabled: soundOn,
        postSystemNotification: document.visibilityState !== 'visible',
      });
      if (document.visibilityState === 'visible') {
        if (soundOn) playChime();
        vibrateNotification();
      }
    };

    return () => {
      disposed = true;
      setLiveConnected(false);
      clearInterval(recoveryTimer);
      document.removeEventListener("visibilitychange", onVisible);
      es.close();
    };
  }, [status, staff?.staffId, isOnline, playChime, queryClient, staffKey, eventsKey]);

  // Reconcile locally persisted booking queue against authoritative backend assignment state
  // on startup and reconnect so stale/accepted/cancelled/reassigned jobs never re-alert.
  useEffect(() => {
    if (status !== 'authenticated' || !staffKey || !isOnline) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const res = await restStaffRequest('/api/v1/workforce/me/today', { skipAuthRevokedHandler: true });
        if (cancelled || !res) return;
        const activeIds = new Set();
        const pendingAssignments = Array.isArray(res.assignments) ? res.assignments : [];
        for (const a of pendingAssignments) {
          const accSt = String(a?.acceptance_status || a?.acceptanceStatus || '').toLowerCase();
          if (accSt === 'pending' && (a?.job_id || a?.jobId || a?.id)) {
            activeIds.add(String(a.job_id || a.jobId || a.id));
          }
        }
        const otherJobs = Array.isArray(res.otherJobs) ? res.otherJobs : [];
        for (const j of otherJobs) {
          const st = String(j?.status || '').toLowerCase();
          if ((st === 'assigned' || st === 'pending') && (j?.jobId || j?.id)) {
            activeIds.add(String(j.jobId || j.id));
          }
        }
        setPendingBookingQueue((prev) => {
          if (prev.length === 0) return prev;
          const next = prev.filter((item) => {
            const jid = String(item.jobId || item.id || '');
            return jid && activeIds.has(jid);
          });
          if (next.length < prev.length) {
            stopNativeBookingAlert('');
          }
          return next;
        });
      } catch {
        // Keep current queue safely if offline/transient error
      }
    })();
    return () => { cancelled = true; };
  }, [status, staffKey, isOnline]);

  const dismissBookingAlert = useCallback(() => {
    setLatestBookingAlert(null);
  }, []);

  const acknowledgeBookingAlert = useCallback((idOrEvent) => {
    const key = String(idOrEvent || '');
    stopNativeBookingAlert(key);
    setPendingBookingQueue((prev) => prev.filter((item) => String(item.eventId || item.jobId || item.id || '') !== key && String(item.jobId || '') !== key));
    setLatestBookingAlert((old) => (old && (String(old.eventId || '') === key || String(old.jobId || '') === key) ? null : old));
    setSilencedUntil(0);
  }, []);

  const silenceBookingAlert = useCallback((seconds = 30) => {
    stopNativeBookingAlert('');
    setSilencedUntil(Date.now() + Math.max(5, Number(seconds || 30)) * 1000);
  }, []);

  // Controlled repeat reminder while an unaccepted booking popup remains pending
  const isSilenced = silencedUntil > Date.now();
  const activeBookingPopup = pendingBookingQueue[0] || null;
  useEffect(() => {
    if (!activeBookingPopup) return undefined;
    const timer = setInterval(() => {
      if (Date.now() < silencedUntil) return;
      if (document.visibilityState !== 'visible') return;
      if (bookingSoundRef.current) playChime();
      vibrateNotification();
    }, 30000);
    return () => clearInterval(timer);
  }, [activeBookingPopup, silencedUntil, playChime]);

  return (
    <StaffNotificationContext.Provider
      value={{
        liveConnected,
        latestBookingAlert,
        dismissBookingAlert,
        activeBookingPopup,
        pendingBookingQueue,
        acknowledgeBookingAlert,
        silenceBookingAlert,
        isSilenced,
        audioUnlocked,
        bookingSound,
        setBookingSound,
        unlockAudio,
      }}
    >
      {children}
    </StaffNotificationContext.Provider>
  );
}

export function useStaffNotifications() {
  const ctx = useContext(StaffNotificationContext);
  if (!ctx) throw new Error('useStaffNotifications must be used within StaffNotificationProvider');
  return ctx;
}
