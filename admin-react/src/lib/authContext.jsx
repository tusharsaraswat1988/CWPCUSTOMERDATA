import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  restRequest,
  resetUnauthorizedLock,
  setMemoryCsrfToken,
  setUnauthorizedHandler,
} from './apiClient';

const LEGACY_KEYS = ['cwp_admin_token', 'cwp_admin_auth', 'adminToken', 'cwp_admin_user_meta'];

function purgeLegacyStorage() {
  try {
    [window.localStorage, window.sessionStorage].forEach((store) => {
      LEGACY_KEYS.forEach((k) => store.removeItem(k));
    });
  } catch {
    // ignore storage restrictions
  }
}

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [status, setStatus] = useState('checking'); // 'checking' | 'authenticated' | 'unauthenticated'
  const [user, setUser] = useState(null);
  const [permissions, setPermissions] = useState([]);
  const [lockReason, setLockReason] = useState('');

  const hydrateSessionScope = useCallback(async (baseUser) => {
    try {
      const v1Session = await restRequest('/api/v1/auth/session', { skipUnauthorizedHandler: true });
      setPermissions(Array.isArray(v1Session?.permissions) ? v1Session.permissions : []);
      setUser({
        ...baseUser,
        role: v1Session?.role || baseUser?.role || 'superadmin',
        isSuperadmin: Boolean(v1Session?.isSuperadmin ?? (v1Session?.role === 'superadmin')),
        scope: v1Session?.scope || null,
      });
    } catch {
      // Fallback if /api/v1/auth/session is unavailable on older setups
      setPermissions([]);
      setUser({
        ...baseUser,
        role: baseUser?.role || 'superadmin',
        isSuperadmin: (baseUser?.role || 'superadmin') === 'superadmin',
      });
    }
  }, []);

  const checkSession = useCallback(async () => {
    purgeLegacyStorage();
    setStatus('checking');
    try {
      const v1Session = await restRequest('/api/v1/auth/session', { skipUnauthorizedHandler: true });
      if (v1Session && (v1Session.valid !== false) && v1Session.actorType === 'admin') {
        if (v1Session.csrfToken) setMemoryCsrfToken(v1Session.csrfToken);
        resetUnauthorizedLock();
        setPermissions(Array.isArray(v1Session.permissions) ? v1Session.permissions : []);
        setUser({
          username: v1Session.username || 'admin',
          role: v1Session.role || 'superadmin',
          userType: 'admin',
          isSuperadmin: Boolean(v1Session.isSuperadmin ?? (v1Session.role === 'superadmin')),
          scope: v1Session.scope || null,
        });
        setLockReason('');
        setStatus('authenticated');
        return true;
      }
      setStatus('unauthenticated');
      return false;
    } catch {
      setUser(null);
      setPermissions([]);
      setStatus('unauthenticated');
      return false;
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler((reason) => {
      setUser(null);
      setPermissions([]);
      setMemoryCsrfToken('');
      setLockReason(reason || 'Your admin session has expired. Please sign in again.');
      setStatus('unauthenticated');
    });
    checkSession();
  }, [checkSession]);

  const login = useCallback(async ({ password, username = 'admin', captchaId, captchaAnswer }) => {
    const cleanPass = String(password || '').trim();
    if (!cleanPass) {
      return { success: false, error: 'Please enter your admin password.' };
    }

    const payload = { password: cleanPass, username };
    if (captchaId && captchaAnswer !== undefined) {
      payload.captchaId = captchaId;
      payload.captchaAnswer = String(captchaAnswer).trim();
    }

    try {
      const res = await fetch('/api/v1/auth/admin/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));

      if (res.ok && data?.success) {
        if (data.csrfToken) setMemoryCsrfToken(data.csrfToken);
        resetUnauthorizedLock();
        const baseUser = { username, role: 'superadmin', userType: 'admin', ...(data.user || {}) };
        await hydrateSessionScope(baseUser);
        setLockReason('');
        setStatus('authenticated');
        return { success: true };
      }

      return {
        success: false,
        error: data?.error || `Sign in failed (${res.status})`,
        requiresCaptcha: Boolean(data?.captchaRequired || data?.requiresCaptcha),
        captcha: data?.captcha || null,
        retryAfterSeconds: data?.retryAfterSeconds || null,
      };
    } catch {
      return { success: false, error: 'Network error while signing in. Please try again.' };
    }
  }, [hydrateSessionScope]);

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
    try {
      await restRequest('/api/v1/auth/admin/logout', {
        method: 'POST',
        body: {},
        skipUnauthorizedHandler: true,
      });
    } catch {
      // ignore network error on logout
    }
    purgeLegacyStorage();
    setMemoryCsrfToken('');
    setUser(null);
    setPermissions([]);
    setLockReason('');
    setStatus('unauthenticated');
  }, []);

  const hasPermission = useCallback((requiredPerm) => {
    if (!requiredPerm) return true;
    if (!user) return false;
    if (user.isSuperadmin || user.role === 'superadmin') return true;
    if (Array.isArray(requiredPerm)) {
      return requiredPerm.some((p) => permissions.includes(p));
    }
    return permissions.includes(requiredPerm);
  }, [user, permissions]);

  const value = useMemo(() => ({
    status,
    isAuthenticated: status === 'authenticated',
    user,
    permissions,
    lockReason,
    login,
    logout,
    fetchCaptcha,
    checkSession,
    hasPermission,
  }), [status, user, permissions, lockReason, login, logout, fetchCaptcha, checkSession, hasPermission]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
