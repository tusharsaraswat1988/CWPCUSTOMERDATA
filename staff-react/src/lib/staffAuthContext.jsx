import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  restStaffRequest,
  setStaffAuthRevokedHandler,
  setStaffCsrfToken,
  setMemoryBearerToken,
  getOrCreateDeviceId,
  getTodayIst,
  isNetworkOfflineError,
  isTransientServerError,
} from './apiClient';
import { isNativeContainer, getNativePlugins } from './platform';
import { clearRosterCacheOnLogout, loadAuthorizedRoster, saveAuthorizedRoster } from './offlineStore';

const NATIVE_TOKEN_KEY = 'staff_session_token';

async function loadNativeSessionToken() {
  if (!isNativeContainer()) return '';
  try {
    const store = getNativePlugins()?.secureStore;
    if (!store || typeof store.getSecret !== 'function') return '';
    const res = await store.getSecret({ key: NATIVE_TOKEN_KEY });
    return typeof res?.value === 'string' ? res.value.trim() : '';
  } catch {
    return '';
  }
}

async function persistNativeSessionToken(token) {
  if (!isNativeContainer()) return;
  try {
    const store = getNativePlugins()?.secureStore;
    if (!store || typeof store.setSecret !== 'function') return;
    await store.setSecret({ key: NATIVE_TOKEN_KEY, value: token || '' });
  } catch {
    // non-fatal; session still active in memory
  }
}

async function clearNativeSessionToken() {
  if (!isNativeContainer()) return;
  try {
    const store = getNativePlugins()?.secureStore;
    if (!store || typeof store.clearSecret !== 'function') return;
    await store.clearSecret({ key: NATIVE_TOKEN_KEY });
  } catch {
    // ignore
  }
}

const StaffAuthContext = createContext(null);
const STAFF_AUTH_AT_KEY = 'cwp_react_staff_auth_at';
const OFFLINE_AUTH_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours max offline session continuity from last SERVER authorization

function recordServerAuthTimestamp() {
  try {
    window.localStorage.setItem(STAFF_AUTH_AT_KEY, new Date().toISOString());
  } catch {
    // ignore storage quota errors
  }
}

function clearServerAuthTimestamp() {
  try {
    window.localStorage.removeItem(STAFF_AUTH_AT_KEY);
  } catch {
    // ignore
  }
}

function isOfflineServerAuthFresh() {
  try {
    const raw = window.localStorage.getItem(STAFF_AUTH_AT_KEY);
    if (!raw) return false;
    const ts = Date.parse(raw);
    if (!Number.isFinite(ts)) return false;
    const age = Date.now() - ts;
    return age >= 0 && age <= OFFLINE_AUTH_MAX_AGE_MS;
  } catch {
    return false;
  }
}

function mapAuthStateToStatus(authState) {
  if (authState === 'initializing') return 'checking';
  if (authState === 'authenticated') return 'authenticated';
  return 'unauthenticated';
}

export function StaffAuthProvider({ children }) {
  // Explicit 6-state auth machine:
  // 'initializing' | 'authenticated' | 'unauthenticated' | 'session_expired' | 'authorization_denied' | 'service_unavailable'
  const [authState, setAuthState] = useState('initializing');
  const status = mapAuthStateToStatus(authState);
  const [staff, setStaff] = useState(null);
  const [lockReason, setLockReason] = useState('');
  const [inactiveNotice, setInactiveNotice] = useState(false);

  const checkSession = useCallback(async () => {
    setAuthState('initializing');
    try {
      // Restore Keystore-backed native session token before probing /api/v1/auth/session
      if (isNativeContainer()) {
        const storedToken = await loadNativeSessionToken();
        if (storedToken) {
          setMemoryBearerToken(storedToken);
        }
      }
      // Probe canonical auth session endpoint scoped to staff actor so unauthenticated
      // launches never hit protected business-data routes (attendance/roster) pre-login,
      // and dual-cookie browsers never resolve an admin cookie as a staff session.
      const session = await restStaffRequest('/api/v1/auth/session?actor=staff', {
        skipAuthRevokedHandler: true,
      });
      if (!session || session.valid === false || session.actorType !== 'staff') {
        setStaff(null);
        setStaffCsrfToken('');
        setMemoryBearerToken('');
        clearNativeSessionToken();
        setLockReason('');
        setInactiveNotice(false);
        setAuthState('unauthenticated');
        return { ok: false };
      }
      if (session.csrfToken) {
        setStaffCsrfToken(session.csrfToken);
      }
      recordServerAuthTimestamp();
      const data = await restStaffRequest(
        `/api/v1/workforce/me/roster?date=${encodeURIComponent(getTodayIst())}`,
        { skipAuthRevokedHandler: true }
      );
      if (data && data.staffId) {
        const cleanRoster = await saveAuthorizedRoster(data.staffId, data);
        setStaff({
          staffId: data.staffId,
          staffName: data.staffName || 'Field Staff',
          staffPhone: data.staffPhone || '',
          workType: data.workType || '',
          designationName: data.designationName || 'Field Staff',
          isDccEligible: Boolean(data.isDccEligible),
          serviceCapabilities: data.serviceCapabilities || [],
          weeklyOff: data.weeklyOff || '',
          shiftStartTime: data.shiftStartTime || '',
          shiftEndTime: data.shiftEndTime || '',
          reportsToName: data.reportsToName || '',
          teamName: data.teamName || '',
          dateOfJoining: data.dateOfJoining || '',
          email: data.email || '',
          photoUrl: data.photoUrl || '',
          businessUnitId: data.businessUnitId || data.business_unit_id || null,
        });
        try {
          window.localStorage.setItem('cwp_react_staff_hint', data.staffId);
        } catch {
          // ignore
        }
        setLockReason('');
        setInactiveNotice(false);
        setAuthState('authenticated');
        return { ok: true, roster: cleanRoster };
      }
      setStaff(null);
      setLockReason('');
      setInactiveNotice(false);
      setAuthState('unauthenticated');
      return { ok: false };
    } catch (err) {
      const isNavigatorOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      if (isNavigatorOffline && isNetworkOfflineError(err)) {
        // Offline launch: verify if we have a remembered non-secret staffKey to read cached authorized roster
        const lastStaffHint = (() => {
          try {
            return (
              window.localStorage.getItem('cwp_react_staff_hint') ||
              window.sessionStorage.getItem('cwp_react_staff_hint') ||
              ''
            );
          } catch {
            return '';
          }
        })();
        if (lastStaffHint) {
          const cached = await loadAuthorizedRoster(lastStaffHint);
          if (cached && isOfflineServerAuthFresh()) {
            setStaff({
              staffId: cached.staffId,
              staffName: cached.staffName,
              staffPhone: cached.staffPhone,
              workType: cached.workType,
              designationName: cached.designationName,
              isDccEligible: cached.isDccEligible,
              serviceCapabilities: cached.serviceCapabilities,
              weeklyOff: cached.weeklyOff,
              shiftStartTime: cached.shiftStartTime || '',
              shiftEndTime: cached.shiftEndTime || '',
              reportsToName: cached.reportsToName || '',
              teamName: cached.teamName || '',
              dateOfJoining: cached.dateOfJoining || '',
              email: cached.email || '',
              photoUrl: cached.photoUrl || '',
              businessUnitId: cached.businessUnitId || null,
              offlineRestored: true,
              offlineAuthAt: (() => { try { return window.localStorage.getItem(STAFF_AUTH_AT_KEY); } catch { return null; } })(),
            });
            setLockReason('');
            setInactiveNotice(false);
            setAuthState('authenticated');
            return { ok: true, offline: true };
          }
          if (cached && !isOfflineServerAuthFresh()) {
            clearServerAuthTimestamp();
            setStaff(null);
            setStaffCsrfToken('');
            setInactiveNotice(false);
            setLockReason('Offline session expired. Please reconnect and sign in with your PIN.');
            setAuthState('session_expired');
            return { ok: false, expired: true };
          }
        }
      }

      setStaff(null);
      if (err?.inactive || err?.forbidden || err?.status === 403) {
        setInactiveNotice(Boolean(err?.inactive));
        setLockReason(err?.message || '');
        setAuthState('authorization_denied');
      } else if (err?.serviceUnavailable || isTransientServerError(err) || isNetworkOfflineError(err)) {
        setInactiveNotice(false);
        setLockReason('');
        setAuthState('service_unavailable');
      } else {
        setInactiveNotice(false);
        setLockReason('');
        setAuthState('unauthenticated');
      }
      return { ok: false };
    }
  }, []);

  useEffect(() => {
    setStaffAuthRevokedHandler(({ inactive, reason }) => {
      clearServerAuthTimestamp();
      setMemoryBearerToken('');
      clearNativeSessionToken();
      setStaff(null);
      setStaffCsrfToken('');
      if (inactive) {
        setInactiveNotice(true);
        setLockReason(reason || '');
        setAuthState('authorization_denied');
      } else {
        setInactiveNotice(false);
        setLockReason(reason || 'Session expired. Please sign in with your PIN.');
        setAuthState('session_expired');
      }
    });
    checkSession();
  }, [checkSession]);

  // Re-validate session when returning online (especially after offline restoration)
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onOnline = () => {
      if (staff?.offlineRestored) {
        checkSession();
      }
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible' && staff?.offlineRestored && navigator.onLine !== false) {
        checkSession();
      }
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [staff?.offlineRestored, checkSession]);

  const login = useCallback(async ({ phone, pin }) => {
    const cleanPhone = String(phone || '').replace(/\D/g, '').slice(-10);
    const cleanPin = String(pin || '').trim();
    if (!/^[6-9]\d{9}$/.test(cleanPhone)) {
      return { success: false, error: 'Enter a valid 10-digit registered mobile number.' };
    }
    if (!/^\d{4,6}$/.test(cleanPin)) {
      return { success: false, error: 'Enter your 4–6 digit staff PIN.' };
    }

    try {
      const res = await restStaffRequest('/api/v1/auth/staff/login', {
        method: 'POST',
        body: { phone: cleanPhone, pin: cleanPin, deviceId: getOrCreateDeviceId() },
        skipAuthRevokedHandler: true,
      });
      if (res && res.success) {
        if (res.csrfToken) setStaffCsrfToken(res.csrfToken);
        // Inside Capacitor cross-origin WebView, retain session Bearer token in memory
        // AND persist it inside Android Keystore-backed CwpSecureStore (never localStorage).
        if (isNativeContainer() && res.token) {
          setMemoryBearerToken(res.token);
          await persistNativeSessionToken(res.token);
        }
        recordServerAuthTimestamp();
        const sId = res.staffCode || res.staffId;
        // Store non-secret display identifier hint in localStorage for offline PWA relaunch continuity (never token, never PIN)
        try {
          if (sId) {
            window.localStorage.setItem('cwp_react_staff_hint', sId);
            window.sessionStorage.setItem('cwp_react_staff_hint', sId);
          }
        } catch {
          // ignore
        }
        // Persist baseline authorized staff profile immediately so offline reload works even before full roster hydration completes
        if (sId) {
          await saveAuthorizedRoster(sId, {
            staffId: sId,
            staffCode: res.staffCode || sId,
            staffName: res.staffName || 'Field Staff',
            staffPhone: res.staffPhone || res.phone || cleanPhone,
            designationName: res.designationName || 'Field Staff',
            isDccEligible: Boolean(res.isDccEligible),
            serviceCapabilities: res.serviceCapabilities || [],
            weeklyOff: res.weeklyOff || '',
            businessUnitId: res.businessUnitId || null,
          }).catch(() => {});
        }
        setStaff({
          staffId: sId,
          staffName: res.staffName || 'Field Staff',
          staffPhone: res.staffPhone || res.phone || cleanPhone,
          designationName: res.designationName || 'Field Staff',
          isDccEligible: Boolean(res.isDccEligible),
          serviceCapabilities: res.serviceCapabilities || [],
          weeklyOff: res.weeklyOff || '',
          businessUnitId: res.businessUnitId || null,
        });
        setLockReason('');
        setInactiveNotice(false);
        setAuthState('authenticated');
        // Hydrate full non-sensitive profile & offline roster cache immediately after PIN login
        try {
          const profileData = await restStaffRequest(
            `/api/v1/workforce/me/roster?date=${encodeURIComponent(getTodayIst())}`,
            { skipAuthRevokedHandler: true }
          );
          if (profileData && (profileData.staffId || sId)) {
            await saveAuthorizedRoster(sId || profileData.staffId, profileData);
            setStaff({
              staffId: sId || profileData.staffId,
              staffName: profileData.staffName || res.staffName || 'Field Staff',
              staffPhone: profileData.staffPhone || res.staffPhone || cleanPhone,
              workType: profileData.workType || '',
              designationName: profileData.designationName || 'Field Staff',
              isDccEligible: Boolean(profileData.isDccEligible),
              serviceCapabilities: profileData.serviceCapabilities || [],
              weeklyOff: profileData.weeklyOff || '',
              shiftStartTime: profileData.shiftStartTime || '',
              shiftEndTime: profileData.shiftEndTime || '',
              reportsToName: profileData.reportsToName || '',
              teamName: profileData.teamName || '',
              dateOfJoining: profileData.dateOfJoining || '',
              email: profileData.email || '',
              photoUrl: profileData.photoUrl || '',
              businessUnitId: profileData.businessUnitId || res.businessUnitId || null,
            });
          }
        } catch {
          // baseline profile already cached above
        }
        return { success: true };
      }
      const resErrMsg = typeof res?.error === 'string' ? res.error : res?.error?.message;
      return {
        success: false,
        code: res?.code || res?.error?.code || null,
        error: resErrMsg || 'Invalid mobile number or PIN.',
      };
    } catch (err) {
      const code = err?.code || err?.data?.code || err?.data?.error?.code || null;
      const inactive = Boolean(err?.inactive || err?.data?.inactive || err?.data?.error?.inactive);
      const serviceUnavailable = Boolean(err?.serviceUnavailable || isTransientServerError(err));
      if (serviceUnavailable || err?.isNetworkError) {
        setAuthState('service_unavailable');
      } else if (inactive || err?.forbidden || err?.status === 403) {
        setInactiveNotice(inactive);
        setLockReason(err?.message || '');
        setAuthState('authorization_denied');
      } else {
        setAuthState((prev) => (prev === 'service_unavailable' ? 'unauthenticated' : prev));
      }
      return {
        success: false,
        code,
        inactive,
        serviceUnavailable,
        isNetworkError: Boolean(err?.isNetworkError),
        attempts: err?.data?.attempts ?? null,
        maxAttempts: err?.data?.maxAttempts ?? null,
        error: err?.message || 'Unable to verify PIN.',
      };
    }
  }, []);

  const logout = useCallback(async () => {
    const currentId = staff?.staffId;
    try {
      await restStaffRequest('/api/v1/auth/staff/logout', {
        method: 'POST',
        body: {},
        skipAuthRevokedHandler: true,
      });
    } catch {
      // allow client logout even if offline; queue remains durable!
    }
    clearServerAuthTimestamp();
    try {
      window.localStorage.removeItem('cwp_react_staff_hint');
      window.sessionStorage.removeItem('cwp_react_staff_hint');
    } catch {
      // ignore
    }
    await clearRosterCacheOnLogout(currentId);
    setStaffCsrfToken('');
    setMemoryBearerToken('');
    await clearNativeSessionToken();
    setStaff(null);
    setLockReason('');
    setInactiveNotice(false);
    setAuthState('unauthenticated');
  }, [staff?.staffId]);

  const updateStaffPhoto = useCallback((photoUrl) => {
    setStaff((prev) => (prev ? { ...prev, photoUrl: photoUrl || '' } : prev));
  }, []);

  const value = useMemo(
    () => ({
      authState,
      status,
      isAuthenticated: authState === 'authenticated',
      staff,
      lockReason,
      inactiveNotice,
      login,
      logout,
      checkSession,
      updateStaffPhoto,
    }),
    [authState, status, staff, lockReason, inactiveNotice, login, logout, checkSession, updateStaffPhoto]
  );

  return <StaffAuthContext.Provider value={value}>{children}</StaffAuthContext.Provider>;
}

export function useStaffAuth() {
  const ctx = useContext(StaffAuthContext);
  if (!ctx) throw new Error('useStaffAuth must be used within StaffAuthProvider');
  return ctx;
}
