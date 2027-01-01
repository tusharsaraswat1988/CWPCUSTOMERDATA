import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { startAuthentication } from '@simplewebauthn/browser';
import {
  isServiceUnavailableError,
  restRequest,
  resetUnauthorizedLock,
  setMemoryCsrfToken,
  setUnauthorizedHandler,
} from './apiClient';

const LEGACY_KEYS = ['cwp_admin_token', 'cwp_admin_auth', 'adminToken', 'cwp_admin_user_meta'];
const AUTH_CHANNEL_NAME = 'cwp_admin_auth_sync';
const DEFAULT_IDLE_SECONDS = 15 * 60;
const DEFAULT_WARNING_SECONDS = 2 * 60;
const ACTIVITY_THROTTLE_MS = 60 * 1000;

function purgeLegacyStorage() {
  try {
    [window.localStorage, window.sessionStorage].forEach((store) => {
      LEGACY_KEYS.forEach((k) => store.removeItem(k));
    });
  } catch {
    // ignore storage restrictions
  }
}

function mapAuthStateToStatus(authState) {
  if (authState === 'initializing') return 'checking';
  if (authState === 'authenticated') return 'authenticated';
  return 'unauthenticated';
}

function extractResponseErrorMessage(data, fallbackMessage) {
  const errObj = data?.error && typeof data.error === 'object' ? data.error : null;
  const errMsg = (typeof data?.error === 'string' ? data.error : errObj?.message) || data?.message;
  return errMsg || fallbackMessage;
}

function safeBroadcast(msg) {
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(AUTH_CHANNEL_NAME);
      ch.postMessage({ ...msg, ts: Date.now() });
      ch.close();
    }
  } catch {
    // ignore browsers without BroadcastChannel
  }
}

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  // 'initializing' | 'authenticated' | 'unauthenticated' | 'session_expired' | 'authorization_denied' | 'service_unavailable' | 'locked'
  const [authState, setAuthState] = useState('initializing');
  const [user, setUser] = useState(null);
  const [permissions, setPermissions] = useState([]);
  const [lockReason, setLockReason] = useState('');
  const [logoutWarning, setLogoutWarning] = useState('');
  const [sessionPolicy, setSessionPolicy] = useState({
    idleTimeoutSeconds: DEFAULT_IDLE_SECONDS,
    idleWarningSeconds: DEFAULT_WARNING_SECONDS,
    authMethod: 'password',
    mfaVerified: false,
  });
  const [idleSecondsLeft, setIdleSecondsLeft] = useState(DEFAULT_IDLE_SECONDS);
  const [isIdleWarning, setIsIdleWarning] = useState(false);

  const authGenRef = useRef(0);
  const lastActivityMsRef = useRef(Date.now());
  const lastActivityPingMsRef = useRef(0);
  const sessionPolicyRef = useRef(sessionPolicy);
  sessionPolicyRef.current = sessionPolicy;

  const status = mapAuthStateToStatus(authState);

  const clearLocalAuthState = useCallback((nextState = 'unauthenticated', reason = '') => {
    authGenRef.current += 1;
    purgeLegacyStorage();
    setMemoryCsrfToken('');
    setUser(null);
    setPermissions([]);
    setIsIdleWarning(false);
    setLockReason(reason);
    setAuthState(nextState);
  }, []);

  const hydrateFromSessionResponse = useCallback((v1Session) => {
    // Fail-closed: NEVER default missing role to superadmin
    if (!v1Session || v1Session.valid === false || v1Session.actorType !== 'admin' || !v1Session.role) {
      return false;
    }
    if (v1Session.csrfToken) setMemoryCsrfToken(v1Session.csrfToken);
    resetUnauthorizedLock();
    const idleSec = Number(v1Session.idleTimeoutSeconds) > 0 ? Number(v1Session.idleTimeoutSeconds) : DEFAULT_IDLE_SECONDS;
    const warnSec = Number(v1Session.idleWarningSeconds) > 0 ? Number(v1Session.idleWarningSeconds) : DEFAULT_WARNING_SECONDS;
    setSessionPolicy({
      idleTimeoutSeconds: idleSec,
      idleWarningSeconds: warnSec,
      authMethod: v1Session.authMethod || 'password',
      mfaVerified: Boolean(v1Session.mfaVerified),
    });
    setPermissions(Array.isArray(v1Session.permissions) ? v1Session.permissions : []);
    setUser({
      username: v1Session.username || '',
      role: v1Session.role,
      userType: 'admin',
      isSuperadmin: Boolean(v1Session.isSuperadmin === true && String(v1Session.role).toLowerCase() === 'superadmin'),
      scope: v1Session.scope || null,
    });
    lastActivityMsRef.current = Date.now();
    setIdleSecondsLeft(idleSec);
    setIsIdleWarning(false);
    setLogoutWarning('');
    setLockReason('');
    setAuthState('authenticated');
    return true;
  }, []);

  const checkSession = useCallback(async ({ showChecking = true } = {}) => {
    const reqGen = ++authGenRef.current;
    purgeLegacyStorage();
    if (showChecking) {
      setAuthState('initializing');
    }
    try {
      const v1Session = await restRequest('/api/v1/auth/session', {
        skipUnauthorizedHandler: true,
        isBackgroundPoll: true,
      });
      if (reqGen !== authGenRef.current) return false;
      if (hydrateFromSessionResponse(v1Session)) {
        return true;
      }
      clearLocalAuthState('unauthenticated', '');
      return false;
    } catch (err) {
      if (reqGen !== authGenRef.current) return false;
      if (err?.status === 401 || err?.unauthorized) {
        clearLocalAuthState('unauthenticated', '');
      } else if (err?.status === 403 || err?.forbidden) {
        clearLocalAuthState('authorization_denied', err?.message || 'Access denied. Administrator permissions are required.');
      } else if (isServiceUnavailableError(err)) {
        clearLocalAuthState(
          'service_unavailable',
          err?.message || 'Admin authentication service is temporarily unavailable. Please retry.'
        );
      } else {
        clearLocalAuthState('unauthenticated', '');
      }
      return false;
    }
  }, [clearLocalAuthState, hydrateFromSessionResponse]);

  const recheckSession = useCallback(() => checkSession({ showChecking: false }), [checkSession]);

  const extendSession = useCallback(async ({ forcePing = false } = {}) => {
    const now = Date.now();
    lastActivityMsRef.current = now;
    setIsIdleWarning(false);
    setIdleSecondsLeft(sessionPolicyRef.current.idleTimeoutSeconds);

    if (!forcePing && now - lastActivityPingMsRef.current < ACTIVITY_THROTTLE_MS) {
      return;
    }
    lastActivityPingMsRef.current = now;
    safeBroadcast({ type: 'activity' });
    try {
      await restRequest('/api/v1/auth/admin/session/activity', {
        method: 'POST',
        body: {},
        skipUnauthorizedHandler: false,
      });
    } catch {
      // Unauthorized handler will lock session if expired on backend
    }
  }, []);

  // Cross-tab BroadcastChannel + bfcache (pageshow) guard
  useEffect(() => {
    setUnauthorizedHandler((reason) => {
      clearLocalAuthState('session_expired', reason || 'Your admin session has expired. Please sign in again.');
      safeBroadcast({ type: 'logout', reason: reason || 'Session expired.' });
    });

    let ch = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        ch = new BroadcastChannel(AUTH_CHANNEL_NAME);
        ch.onmessage = (evt) => {
          const msg = evt?.data;
          if (!msg || typeof msg !== 'object') return;
          if (msg.type === 'logout' || msg.type === 'lock') {
            clearLocalAuthState(msg.type === 'lock' ? 'locked' : 'unauthenticated', msg.reason || 'Signed out in another tab.');
          } else if (msg.type === 'login') {
            checkSession({ showChecking: false });
          } else if (msg.type === 'activity') {
            lastActivityMsRef.current = Date.now();
            setIsIdleWarning(false);
          }
        };
      }
    } catch {
      ch = null;
    }

    const onPageShow = (evt) => {
      if (evt.persisted) {
        checkSession({ showChecking: false });
      }
    };
    window.addEventListener('pageshow', onPageShow);

    checkSession({ showChecking: true });
    return () => {
      if (ch) ch.close();
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [checkSession, clearLocalAuthState]);

  // Genuine user-activity tracker & idle warning/auto-lock timer
  useEffect(() => {
    if (authState !== 'authenticated') return undefined;

    const onUserInteraction = () => {
      const now = Date.now();
      const elapsedSec = (now - lastActivityMsRef.current) / 1000;
      if (elapsedSec >= sessionPolicyRef.current.idleTimeoutSeconds) return;
      lastActivityMsRef.current = now;
      if (now - lastActivityPingMsRef.current >= ACTIVITY_THROTTLE_MS) {
        extendSession({ forcePing: true });
      }
    };

    const events = ['pointerdown', 'keydown', 'scroll'];
    events.forEach((ev) => window.addEventListener(ev, onUserInteraction, { passive: true }));

    const timer = window.setInterval(() => {
      const elapsedSec = Math.floor((Date.now() - lastActivityMsRef.current) / 1000);
      const remaining = Math.max(0, sessionPolicyRef.current.idleTimeoutSeconds - elapsedSec);
      setIdleSecondsLeft(remaining);
      if (remaining <= 0) {
        clearLocalAuthState('locked', 'Session locked after inactivity. Re-authenticate to continue.');
        safeBroadcast({ type: 'lock', reason: 'Session locked after inactivity.' });
      } else if (remaining <= sessionPolicyRef.current.idleWarningSeconds) {
        setIsIdleWarning(true);
      } else {
        setIsIdleWarning(false);
      }
    }, 1000);

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, onUserInteraction));
      window.clearInterval(timer);
    };
  }, [authState, clearLocalAuthState, extendSession]);

  const finishAuthenticatedSession = useCallback(async (csrfToken) => {
    if (csrfToken) setMemoryCsrfToken(csrfToken);
    resetUnauthorizedLock();
    const ok = await checkSession({ showChecking: false });
    if (!ok) {
      return { success: false, error: 'Session verification failed after sign-in. Please retry.' };
    }
    safeBroadcast({ type: 'login' });
    return { success: true };
  }, [checkSession]);

  const login = useCallback(async ({ password, username = 'admin', captchaId, captchaAnswer, turnstileToken }) => {
    // Do NOT trim password (NIST SP 800-63B)
    const rawPass = typeof password === 'string' ? password : '';
    if (!rawPass) {
      return { success: false, error: 'Please enter your admin password.' };
    }

    const payload = { password: rawPass, username: String(username || '').trim() };
    if (captchaId && captchaAnswer !== undefined) {
      payload.captchaId = captchaId;
      payload.captchaAnswer = String(captchaAnswer).trim();
    }
    if (turnstileToken) {
      payload.turnstileToken = turnstileToken;
    }

    try {
      const res = await fetch('/api/v1/auth/admin/login', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));

      if (res.ok && data?.mfaRequired && data?.mfaChallengeToken) {
        return {
          success: false,
          mfaRequired: true,
          mfaChallengeToken: data.mfaChallengeToken,
          methods: Array.isArray(data.methods) ? data.methods : ['totp'],
          message: data.message || 'Additional verification required.',
        };
      }

      if (res.ok && data?.success) {
        return finishAuthenticatedSession(data.csrfToken);
      }

      const errorMessage = extractResponseErrorMessage(data, `Sign in failed (${res.status})`);
      if (res.status === 403 && !data?.captchaRequired && !data?.mfaEnrollmentRequired) {
        setLockReason(errorMessage);
      } else if (res.status >= 500) {
        setLockReason(errorMessage);
        setAuthState('service_unavailable');
      }

      return {
        success: false,
        code: data?.code || null,
        error: errorMessage,
        requiresCaptcha: Boolean(data?.captchaRequired || data?.requiresCaptcha),
        captcha: data?.captcha || null,
        provider: data?.provider || null,
        siteKey: data?.siteKey || null,
        retryAfterSeconds: data?.retryAfterSeconds || data?.remainingSec || null,
        lockdownActive: Boolean(data?.lockdownActive || res.status === 423),
        sessionLimitReached: Boolean(data?.sessionLimitReached),
        activeSessions: data?.activeSessions || [],
        mfaEnrollmentRequired: Boolean(data?.mfaEnrollmentRequired),
        forbidden: res.status === 403,
        serviceUnavailable: res.status >= 500,
      };
    } catch {
      const networkMsg = 'Network error while signing in. Please check your connection and retry.';
      setLockReason(networkMsg);
      setAuthState('service_unavailable');
      return { success: false, error: networkMsg, serviceUnavailable: true };
    }
  }, [finishAuthenticatedSession]);

  const verifyMfaLogin = useCallback(async ({ mfaChallengeToken, method = 'totp', code = '', recoveryCode = '' }) => {
    try {
      const res = await fetch('/api/v1/auth/admin/mfa/verify', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mfaChallengeToken,
          method,
          code: String(code || '').trim(),
          recoveryCode: String(recoveryCode || '').trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        return finishAuthenticatedSession(data.csrfToken);
      }
      return {
        success: false,
        code: data?.code || null,
        error: extractResponseErrorMessage(data, 'Verification failed.'),
        sessionLimitReached: Boolean(data?.sessionLimitReached),
        activeSessions: data?.activeSessions || [],
      };
    } catch {
      return { success: false, error: 'Network error during MFA verification.' };
    }
  }, [finishAuthenticatedSession]);

  const loginWithPasskey = useCallback(async ({ username = '' } = {}) => {
    try {
      const optRes = await fetch('/api/v1/auth/admin/passkeys/login/options', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: String(username || '').trim() || undefined }),
      });
      const optData = await optRes.json().catch(() => ({}));
      if (!optRes.ok || !optData?.options) {
        return {
          success: false,
          code: optData?.code || null,
          lockdownActive: Boolean(optRes.status === 423),
          error: extractResponseErrorMessage(optData, 'Passkey sign-in unavailable.'),
        };
      }
      const assertion = await startAuthentication({ optionsJSON: optData.options });
      const verRes = await fetch('/api/v1/auth/admin/passkeys/login/verify', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challenge: optData.challenge, response: assertion }),
      });
      const verData = await verRes.json().catch(() => ({}));
      if (verRes.ok && verData?.success) {
        return finishAuthenticatedSession(verData.csrfToken);
      }
      return {
        success: false,
        code: verData?.code || null,
        error: extractResponseErrorMessage(verData, 'Passkey verification failed.'),
        sessionLimitReached: Boolean(verData?.sessionLimitReached),
        activeSessions: verData?.activeSessions || [],
      };
    } catch (err) {
      if (err?.name === 'NotAllowedError') {
        return { success: false, error: 'Passkey verification cancelled or timed out.' };
      }
      return { success: false, error: err?.message || 'Passkey sign-in failed on this browser.' };
    }
  }, [finishAuthenticatedSession]);

  const fetchCaptcha = useCallback(async (username = 'admin') => {
    try {
      return await restRequest('/api/v1/auth/admin/captcha', {
        method: 'POST',
        body: { username },
        skipUnauthorizedHandler: true,
      });
    } catch (err) {
      return err?.data || {};
    }
  }, []);

  const logout = useCallback(async () => {
    let confirmed = false;
    let failureMsg = '';
    try {
      const res = await restRequest('/api/v1/auth/admin/logout', {
        method: 'POST',
        body: {},
        skipUnauthorizedHandler: true,
      });
      confirmed = Boolean(res && (res.revoked === true || res.success === true));
      if (!confirmed) {
        failureMsg = 'Session lock applied locally, but server revocation could not be confirmed.';
      }
    } catch (err) {
      confirmed = false;
      failureMsg = err?.message || 'Session locked locally, but server sign-out could not be confirmed due to a network error.';
    }
    safeBroadcast({ type: 'logout', reason: confirmed ? 'Signed out.' : 'Session locked locally (server revocation pending).' });
    clearLocalAuthState(confirmed ? 'unauthenticated' : 'locked', confirmed ? '' : failureMsg);
    setLogoutWarning(confirmed ? '' : failureMsg);
    return { confirmed, error: failureMsg || null };
  }, [clearLocalAuthState]);

  const hasPermission = useCallback((requiredPerm) => {
    if (!requiredPerm) return true;
    if (!user || !user.role) return false;
    if (user.isSuperadmin === true && String(user.role).toLowerCase() === 'superadmin') return true;
    if (Array.isArray(requiredPerm)) {
      return requiredPerm.some((p) => permissions.includes(p));
    }
    return permissions.includes(requiredPerm);
  }, [user, permissions]);

  const value = useMemo(() => ({
    authState,
    status,
    isAuthenticated: authState === 'authenticated',
    isLocked: authState === 'locked',
    isIdleWarning,
    idleSecondsLeft,
    sessionPolicy,
    user,
    permissions,
    lockReason,
    logoutWarning,
    login,
    verifyMfaLogin,
    loginWithPasskey,
    logout,
    extendSession,
    fetchCaptcha,
    checkSession,
    recheckSession,
    hasPermission,
  }), [
    authState, status, isIdleWarning, idleSecondsLeft, sessionPolicy,
    user, permissions, lockReason, logoutWarning, login, verifyMfaLogin,
    loginWithPasskey, logout, extendSession, fetchCaptcha, checkSession,
    recheckSession, hasPermission,
  ]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
