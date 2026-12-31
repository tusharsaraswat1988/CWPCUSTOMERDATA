import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { restStaffRequest } from './apiClient';
import { useStaffAuth } from './staffAuthContext';
import { useSync } from './syncEngine';
import { isCameraOverlayOpen } from './modalGuard';
import {
  buildCheckoutAnnouncementText,
  buildMorningAnnouncementText,
  createAttendanceVoiceAssistant,
  readVoiceMutedPreference,
  saveVoiceMutedPreference,
} from './attendanceVoiceAssistant';

const AttendanceReminderContext = createContext(null);

export function AttendanceReminderProvider({ children }) {
  const { status, staff } = useStaffAuth();
  const { isOnline } = useSync();
  const queryClient = useQueryClient();

  // Company attendance reminders remain enabled; device permission and volume remain user-controlled.
  const muted = false;
  useEffect(() => { saveVoiceMutedPreference(false); }, []);

  const assistantRef = useRef(null);
  if (!assistantRef.current) {
    assistantRef.current = createAttendanceVoiceAssistant({
      getMuted: () => false,
    });
  }

  const [voiceCaps, setVoiceCaps] = useState(() => assistantRef.current.detectCapabilities());
  const [assistantStatus, setAssistantStatus] = useState(null);
  const [activeReminder, setActiveReminder] = useState(null);
  const [lastVoiceResult, setLastVoiceResult] = useState(null);

  const morningCheckedForRef = useRef('');
  const acknowledgedIdsRef = useRef(new Set());
  const deferredVoiceRef = useRef(null);

  // Re-detect browser SpeechSynthesis voices dynamically (Android loads them asynchronously)
  useEffect(() => {
    if (typeof window === 'undefined' || !window.speechSynthesis) return undefined;
    const refreshVoices = () => {
      setVoiceCaps(assistantRef.current.detectCapabilities());
    };
    refreshVoices();
    const synth = window.speechSynthesis;
    if (typeof synth.addEventListener === 'function') {
      synth.addEventListener('voiceschanged', refreshVoices);
      return () => synth.removeEventListener('voiceschanged', refreshVoices);
    }
    const prev = synth.onvoiceschanged;
    synth.onvoiceschanged = refreshVoices;
    return () => {
      synth.onvoiceschanged = prev;
    };
  }, []);

  const refreshAssistantStatus = useCallback(async () => {
    if (status !== 'authenticated' || !staff?.staffId || !isOnline) return null;
    try {
      const data = await restStaffRequest('/api/v1/workforce/me/attendance-reminders/status', {
        skipAuthRevokedHandler: true,
      });
      setAssistantStatus(data);
      return data;
    } catch {
      return null;
    }
  }, [status, staff?.staffId, isOnline]);

  const acknowledgeOnServer = useCallback(async (reminderId, meta = {}) => {
    if (!reminderId || !isOnline) return;
    try {
      await restStaffRequest('/api/v1/workforce/me/attendance-reminders/acknowledge', {
        method: 'POST',
        body: {
          reminderId,
          displayed: Boolean(meta.displayed),
          voicePlayed: Boolean(meta.voicePlayed),
          voiceError: meta.voiceError || null,
        },
        skipAuthRevokedHandler: true,
      });
    } catch {
      // Non-fatal
    }
  }, [isOnline]);

  const announceReminder = useCallback(async ({ reminderId, reminderType, message, staffName }) => {
    if (!reminderId) return null;
    if (acknowledgedIdsRef.current.has(reminderId)) return null;

    // Build message strictly using authenticated staff name if not supplied by server
    const effectiveText =
      message ||
      (reminderType === 'morning_checkin'
        ? buildMorningAnnouncementText(staffName || staff?.staffName)
        : buildCheckoutAnnouncementText(staffName || staff?.staffName, reminderType));

    setActiveReminder({
      reminderId,
      reminderType,
      message: effectiveText,
      receivedAt: new Date().toISOString(),
    });

    // Defer voice synthesis while live camera capture is open so camera/audio focus is never interrupted.
    if (isCameraOverlayOpen()) {
      deferredVoiceRef.current = { reminderId, reminderType, effectiveText };
      await acknowledgeOnServer(reminderId, {
        displayed: true,
        voicePlayed: false,
        voiceError: 'deferred_camera_open',
      });
      refreshAssistantStatus();
      return { played: false, deferred: true, reason: 'camera_open' };
    }

    const outcome = await assistantRef.current.speak({
      text: effectiveText,
      dedupeKey: reminderId,
    });
    setLastVoiceResult(outcome);

    if (outcome.played || outcome.duplicate) {
      acknowledgedIdsRef.current.add(reminderId);
    }

    await acknowledgeOnServer(reminderId, {
      displayed: true,
      voicePlayed: Boolean(outcome.played),
      voiceError: outcome.played ? null : outcome.reason,
    });

    refreshAssistantStatus();
    return outcome;
  }, [staff?.staffName, acknowledgeOnServer, refreshAssistantStatus]);

  // Reset per-staff reminder state on logout or account switch
  useEffect(() => {
    if (status !== 'authenticated' || !staff?.staffId) {
      morningCheckedForRef.current = '';
      acknowledgedIdsRef.current.clear();
      setAssistantStatus(null);
      setActiveReminder(null);
    }
  }, [status, staff?.staffId]);

  // Trigger server-authoritative morning check once per authenticated staff session open
  useEffect(() => {
    if (status !== 'authenticated' || !staff?.staffId || !isOnline) return;
    const key = String(staff.staffId).toUpperCase();
    if (morningCheckedForRef.current === key) return;
    morningCheckedForRef.current = key;

    let cancelled = false;
    (async () => {
      await refreshAssistantStatus();
      if (cancelled) return;
      try {
        const res = await restStaffRequest('/api/v1/workforce/me/attendance-reminders/morning-check', {
          method: 'POST',
          body: {},
          skipAuthRevokedHandler: true,
        });
        if (cancelled) return;
        if (res && res.shouldAnnounce && res.reminderId) {
          await announceReminder({
            reminderId: res.reminderId,
            reminderType: res.reminderType || 'morning_checkin',
            message: res.message,
            staffName: res.staffName || staff.staffName,
          });
        }
      } catch {
        // Never disrupt app launch if reminder check fails
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [status, staff?.staffId, staff?.staffName, isOnline, refreshAssistantStatus, announceReminder]);

  // Listen to SSE reminder & cancellation events forwarded from StaffNotificationProvider
  useEffect(() => {
    if (typeof window === 'undefined' || status !== 'authenticated') return undefined;

    const onReminderEvent = async (ev) => {
      const data = ev?.detail;
      if (!data || !data.reminderId) return;
      // Reconcile authoritative attendance before playing voice
      try {
        const att = await restStaffRequest('/api/v1/workforce/me/attendance', { skipAuthRevokedHandler: true });
        if (data.reminderType && String(data.reminderType).startsWith('checkout_') && att?.record?.checkout_at) {
          assistantRef.current.stop();
          setActiveReminder(null);
          return;
        }
        if (data.reminderType === 'morning_checkin' && att?.record?.checkin_at) {
          return;
        }
      } catch {
        // Continue cautiously if attendance refresh fails transiently
      }
      await announceReminder({
        reminderId: data.reminderId,
        reminderType: data.reminderType,
        message: data.body || data.message,
        staffName: staff?.staffName,
      });
      queryClient.invalidateQueries({ queryKey: ['staff-attendance'] });
    };

    const onCancelledEvent = () => {
      assistantRef.current.stop();
      setActiveReminder(null);
      refreshAssistantStatus();
      queryClient.invalidateQueries({ queryKey: ['staff-attendance'] });
    };

    const onSwMessage = (ev) => {
      if (ev?.data?.type === 'ATTENDANCE_REMINDER_OPENED' && ev.data.reminderId) {
        onReminderEvent({ detail: ev.data });
      }
    };

    window.addEventListener('cwp:attendance-reminder', onReminderEvent);
    window.addEventListener('cwp:attendance-reminder-cancelled', onCancelledEvent);
    navigator.serviceWorker?.addEventListener?.('message', onSwMessage);
    const onCameraClosed = () => {
      const pending = deferredVoiceRef.current;
      if (!pending) return;
      deferredVoiceRef.current = null;
      if (acknowledgedIdsRef.current.has(pending.reminderId)) return;
      assistantRef.current.speak({
        text: pending.effectiveText,
        dedupeKey: pending.reminderId,
      }).then((outcome) => {
        setLastVoiceResult(outcome);
        if (outcome.played || outcome.duplicate) acknowledgedIdsRef.current.add(pending.reminderId);
        acknowledgeOnServer(pending.reminderId, {
          displayed: true,
          voicePlayed: Boolean(outcome.played),
          voiceError: outcome.played ? null : outcome.reason,
        });
      }).catch(() => {});
    };
    window.addEventListener('cwp:camera-overlay-closed', onCameraClosed);

    return () => {
      window.removeEventListener('cwp:attendance-reminder', onReminderEvent);
      window.removeEventListener('cwp:attendance-reminder-cancelled', onCancelledEvent);
      window.removeEventListener('cwp:camera-overlay-closed', onCameraClosed);
      navigator.serviceWorker?.removeEventListener?.('message', onSwMessage);
    };
  }, [status, staff?.staffName, announceReminder, refreshAssistantStatus, queryClient]);

  // Handle opening /staff/attendance?reminderId=... from a background Web Push notification click
  useEffect(() => {
    if (typeof window === 'undefined' || status !== 'authenticated' || !isOnline) return;
    const params = new URLSearchParams(window.location.search);
    const reminderId = params.get('reminderId');
    const reminderType = params.get('reminderType');
    if (!reminderId || !reminderType) return;

    (async () => {
      try {
        const att = await restStaffRequest('/api/v1/workforce/me/attendance', { skipAuthRevokedHandler: true });
        if (reminderType.startsWith('checkout_') && att?.record?.checkout_at) {
          acknowledgeOnServer(reminderId, { displayed: true, voicePlayed: false, voiceError: 'checkout_completed' });
          return;
        }
        if (reminderType === 'morning_checkin' && att?.record?.checkin_at) {
          acknowledgeOnServer(reminderId, { displayed: true, voicePlayed: false, voiceError: 'already_checked_in' });
          return;
        }
        await announceReminder({
          reminderId,
          reminderType,
          staffName: staff?.staffName,
        });
      } catch {
        // non-fatal
      }
    })();
  }, [status, isOnline, staff?.staffName, acknowledgeOnServer, announceReminder]);

  const toggleMute = useCallback(() => {}, []);

  const testVoice = useCallback(async () => {
    const res = await assistantRef.current.testVoice(staff?.staffName || 'स्टाफ़');
    setLastVoiceResult(res);
    setVoiceCaps(assistantRef.current.detectCapabilities());
    return res;
  }, [staff?.staffName]);

  const dismissActiveReminder = useCallback(() => {
    assistantRef.current.stop();
    setActiveReminder(null);
  }, []);

  const value = useMemo(
    () => ({
      voiceCaps,
      assistantStatus,
      activeReminder,
      lastVoiceResult,
      muted,
      toggleMute,
      testVoice,
      refreshAssistantStatus,
      dismissActiveReminder,
    }),
    [voiceCaps, assistantStatus, activeReminder, lastVoiceResult, muted, toggleMute, testVoice, refreshAssistantStatus, dismissActiveReminder]
  );

  return (
    <AttendanceReminderContext.Provider value={value}>
      {children}
    </AttendanceReminderContext.Provider>
  );
}

export function useAttendanceReminders() {
  const ctx = useContext(AttendanceReminderContext);
  if (!ctx) throw new Error('useAttendanceReminders must be used within AttendanceReminderProvider');
  return ctx;
}
