import BrandLogo from '../lib/BrandLogo';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../lib/authContext';
import { restRequest } from '../lib/apiClient';
import { Button, Input, AppIcon } from '../components/ui';

const TURNSTILE_SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

export function LoginGate() {
  const {
    login,
    verifyMfaLogin,
    loginWithPasskey,
    fetchCaptcha,
    lockReason,
    logoutWarning,
    authState,
    recheckSession,
    logout,
  } = useAuth();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [captcha, setCaptcha] = useState(null);
  const [captchaAnswer, setCaptchaAnswer] = useState('');
  const [turnstileSiteKey, setTurnstileSiteKey] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileState, setTurnstileState] = useState('idle'); // 'idle' | 'loading' | 'ready' | 'verified' | 'expired' | 'error'
  const [mfaChallenge, setMfaChallenge] = useState(null); // { token, methods, mode: 'totp'|'recovery' }
  const [mfaCode, setMfaCode] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [rechecking, setRechecking] = useState(false);
  const [cooldownSec, setCooldownSec] = useState(0);
  const [showRecoveryPanel, setShowRecoveryPanel] = useState(false);
  const [lockdownNonce, setLockdownNonce] = useState('');
  const [lockdownTotp, setLockdownTotp] = useState('');

  const turnstileContainerRef = useRef(null);
  const turnstileWidgetIdRef = useRef(null);

  const isServiceUnavailable = authState === 'service_unavailable';
  const isAuthorizationDenied = authState === 'authorization_denied';
  const isSessionExpired = authState === 'session_expired';
  const isLocked = authState === 'locked';

  useEffect(() => {
    if (cooldownSec <= 0) return undefined;
    const t = window.setInterval(() => setCooldownSec((v) => Math.max(0, v - 1)), 1000);
    return () => window.clearInterval(t);
  }, [cooldownSec]);

  const resetTurnstileWidget = useCallback(() => {
    setTurnstileToken('');
    if (window.turnstile && turnstileWidgetIdRef.current !== null) {
      try {
        window.turnstile.reset(turnstileWidgetIdRef.current);
        setTurnstileState('ready');
      } catch {
        setTurnstileState('error');
      }
    }
  }, []);

  // Probe policy once on mount ONLY to pre-render Turnstile when server enforces ALWAYS mode.
  // In OFF and ADAPTIVE modes, no widget or Cloudflare script is loaded until challenged.
  useEffect(() => {
    let active = true;
    fetchCaptcha('admin').then((res) => {
      if (!active || !res) return;
      if (res.mode === 'always' && res.challengeRequired && res.provider === 'turnstile' && res.siteKey) {
        setTurnstileSiteKey(res.siteKey);
        setCaptcha(null);
      }
    }).catch(() => {});
    return () => { active = false; };
  }, [fetchCaptcha]);

  // Dynamically load and render Cloudflare Turnstile only when required by backend policy.
  useEffect(() => {
    if (!turnstileSiteKey || mfaChallenge || showRecoveryPanel) return undefined;
    let cancelled = false;

    const renderWidget = () => {
      if (cancelled || !window.turnstile || !turnstileContainerRef.current) return;
      if (turnstileWidgetIdRef.current !== null) {
        setTurnstileState((prev) => (prev === 'loading' ? 'ready' : prev));
        return;
      }
      try {
        turnstileWidgetIdRef.current = window.turnstile.render(turnstileContainerRef.current, {
          sitekey: turnstileSiteKey,
          action: 'admin_login',
          theme: 'light',
          size: 'flexible',
          callback: (token) => {
            if (cancelled) return;
            setTurnstileToken(token || '');
            setTurnstileState(token ? 'verified' : 'ready');
          },
          'expired-callback': () => {
            if (cancelled) return;
            setTurnstileToken('');
            setTurnstileState('expired');
          },
          'error-callback': () => {
            if (cancelled) return;
            setTurnstileToken('');
            setTurnstileState('error');
          },
          'timeout-callback': () => {
            if (cancelled) return;
            setTurnstileToken('');
            setTurnstileState('expired');
          },
        });
        setTurnstileState('ready');
      } catch {
        setTurnstileState('error');
      }
    };

    setTurnstileState('loading');
    if (window.turnstile) {
      renderWidget();
    } else {
      let script = document.querySelector('script[data-cwp-admin-turnstile]');
      if (!script) {
        script = document.createElement('script');
        script.dataset.cwpAdminTurnstile = 'true';
        script.src = TURNSTILE_SCRIPT_SRC;
        script.async = true;
        script.defer = true;
        script.onload = renderWidget;
        script.onerror = () => {
          if (!cancelled) setTurnstileState('error');
        };
        document.head.appendChild(script);
      } else {
        script.addEventListener('load', renderWidget);
      }
    }

    return () => {
      cancelled = true;
      if (window.turnstile && turnstileWidgetIdRef.current !== null) {
        try {
          window.turnstile.remove(turnstileWidgetIdRef.current);
        } catch {
          // ignore teardown errors
        }
        turnstileWidgetIdRef.current = null;
      }
    };
  }, [turnstileSiteKey, mfaChallenge, showRecoveryPanel]);

  const statusBannerMessage =
    error ||
    logoutWarning ||
    (isServiceUnavailable
      ? lockReason || 'Admin service is temporarily unavailable. Please retry.'
      : isAuthorizationDenied
        ? lockReason || 'Access denied. Administrator permissions are required.'
        : isLocked
          ? lockReason || 'Your session was locked. Re-authenticate to continue.'
          : isSessionExpired
            ? lockReason || 'Your admin session has expired. Please sign in again.'
            : lockReason);

  async function handleRecheck() {
    if (rechecking) return;
    setRechecking(true);
    setError('');
    try {
      await recheckSession();
    } finally {
      setRechecking(false);
    }
  }

  async function handleRetryLogout() {
    setError('');
    const res = await logout();
    if (res.confirmed) {
      setInfo('Server-side session revocation confirmed.');
    }
  }

  async function handleRefreshCaptcha() {
    const res = await fetchCaptcha(username.trim() || 'admin');
    if (res?.challengeId && res?.prompt) {
      setCaptcha(res);
      setCaptchaAnswer('');
    }
  }

  async function handlePasskeySignIn() {
    if (passkeyBusy || submitting) return;
    setError('');
    setInfo('');
    setPasskeyBusy(true);
    try {
      const result = await loginWithPasskey({ username: username.trim() });
      if (!result.success) {
        setError(result.error || 'Passkey sign-in failed.');
        if (result.lockdownActive) setShowRecoveryPanel(true);
      }
    } finally {
      setPasskeyBusy(false);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (submitting || cooldownSec > 0) return;

    if (mfaChallenge) {
      setError('');
      setSubmitting(true);
      try {
        const result = await verifyMfaLogin({
          mfaChallengeToken: mfaChallenge.token,
          method: mfaChallenge.mode,
          code: mfaChallenge.mode === 'totp' ? mfaCode : '',
          recoveryCode: mfaChallenge.mode === 'recovery' ? mfaCode : '',
        });
        if (!result.success) {
          setError(result.error || 'Verification failed.');
          if (result.code === 'MFA_CHALLENGE_EXPIRED') {
            setMfaChallenge(null);
            setMfaCode('');
          }
        }
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const cleanUsername = username.trim();
    if (!cleanUsername) {
      setError('Please enter your admin username.');
      return;
    }
    if (turnstileSiteKey && !turnstileToken) {
      setError('Please complete the security verification check before signing in.');
      return;
    }
    setError('');
    setInfo('');
    setSubmitting(true);
    try {
      const result = await login({
        password,
        username: cleanUsername,
        captchaId: captcha?.challengeId,
        captchaAnswer: captcha ? captchaAnswer : undefined,
        turnstileToken: turnstileSiteKey ? turnstileToken : undefined,
      });
      if (result.mfaRequired) {
        setTurnstileToken('');
        setMfaChallenge({
          token: result.mfaChallengeToken,
          methods: result.methods || ['totp'],
          mode: (result.methods || []).includes('totp') ? 'totp' : 'recovery',
        });
        setMfaCode('');
        setInfo(result.message || 'Enter your verification code.');
        return;
      }
      if (!result.success) {
        setError(result.error || 'Authentication failed.');
        if (result.retryAfterSeconds > 0) {
          setCooldownSec(Math.ceil(result.retryAfterSeconds));
        }
        if (result.lockdownActive) {
          setShowRecoveryPanel(true);
        }
        if (result.requiresCaptcha && result.provider === 'turnstile' && result.siteKey) {
          if (turnstileSiteKey === result.siteKey) {
            resetTurnstileWidget();
          } else {
            setTurnstileSiteKey(result.siteKey);
            setTurnstileToken('');
          }
          setCaptcha(null);
        } else if (result.requiresCaptcha && result.captcha) {
          setCaptcha(result.captcha);
          setCaptchaAnswer('');
        } else if (turnstileSiteKey) {
          // Turnstile tokens are single-use; always reset widget after a failed submit
          resetTurnstileWidget();
        }
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLockdownRecovery(e) {
    e.preventDefault();
    setError('');
    setInfo('');
    setSubmitting(true);
    try {
      await restRequest('/api/v1/auth/admin/lockdown/recover', {
        method: 'POST',
        body: {
          username: username.trim(),
          recoveryNonce: lockdownNonce.trim(),
          totpCode: lockdownTotp.trim() || undefined,
          password: !lockdownTotp.trim() ? password : undefined,
        },
        skipUnauthorizedHandler: true,
      });
      setShowRecoveryPanel(false);
      setLockdownNonce('');
      setLockdownTotp('');
      setInfo('Emergency lockdown lifted. You can now sign in normally.');
    } catch (err) {
      setError(err?.message || 'Lockdown recovery failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="cwp-login-gate min-h-dvh bg-[#0E141B] flex items-center justify-center p-4">
      <main className="cwp-login-card w-full max-w-md bg-white rounded-3xl shadow-2xl border border-slate-200 p-6 sm:p-7">
        <div className="text-center mb-5">
          <BrandLogo
            slot="loginLogo"
            alt="CWP Detailers"
            className="w-12 h-12 mx-auto rounded-2xl object-contain p-1.5 mb-2.5"
          />
          <h1 className="text-lg font-bold text-slate-900 tracking-tight">CWP Admin Portal</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {mfaChallenge ? 'Two-step verification required' : 'Protected administrator access'}
          </p>
        </div>

        {info && (
          <div role="status" className="mb-3 px-3 py-2 rounded-xl border bg-emerald-50 border-emerald-200 text-emerald-900 text-xs font-medium">
            {info}
          </div>
        )}

        {statusBannerMessage && (
          <div
            role="alert"
            className={`mb-3 px-3.5 py-2.5 rounded-xl border text-xs font-medium space-y-2 ${
              isServiceUnavailable || logoutWarning
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            <div className="flex items-start gap-2">
              <AppIcon
                name={isServiceUnavailable ? 'cloud_off' : isAuthorizationDenied ? 'gpp_bad' : isLocked ? 'lock' : 'error'}
                size={16}
                className="mt-0.5 shrink-0"
              />
              <span>{statusBannerMessage}</span>
            </div>
            <div className="flex justify-end gap-2">
              {logoutWarning && (
                <Button type="button" variant="secondary" size="xs" onClick={handleRetryLogout}>
                  Retry Server Sign-Out
                </Button>
              )}
              {isServiceUnavailable && (
                <Button type="button" variant="secondary" size="xs" loading={rechecking} onClick={handleRecheck}>
                  Retry Connection
                </Button>
              )}
            </div>
          </div>
        )}

        {showRecoveryPanel ? (
          <form onSubmit={handleLockdownRecovery} className="space-y-3">
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900">
              <p className="font-semibold">Emergency Lockdown Recovery</p>
              <p className="mt-0.5">Owner credentials and the single-use recovery nonce issued during lockdown are required.</p>
            </div>
            <Input
              label="Owner Username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
              autoComplete="username"
            />
            <Input
              label="Single-Use Recovery Nonce"
              value={lockdownNonce}
              onChange={(e) => setLockdownNonce(e.target.value)}
              placeholder="rec_..."
              required
              autoComplete="off"
            />
            <Input
              label="Authenticator Code (or leave blank to use password below)"
              value={lockdownTotp}
              onChange={(e) => setLockdownTotp(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="6-digit code"
              inputMode="numeric"
              autoComplete="one-time-code"
            />
            {!lockdownTotp && (
              <Input
                label="Owner Password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
              />
            )}
            <div className="flex gap-2">
              <Button type="button" variant="secondary" size="sm" onClick={() => setShowRecoveryPanel(false)}>
                Back
              </Button>
              <Button type="submit" variant="primary" size="sm" loading={submitting} className="flex-1">
                Verify &amp; Lift Lockdown
              </Button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3.5">
            {!mfaChallenge ? (
              <>
                <Input
                  label="Username"
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Enter your username"
                  required
                  autoComplete="username"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  enterKeyHint="next"
                  leadingIcon="person"
                  autoFocus
                />
                <Input
                  label="Admin Password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter admin password"
                  required
                  autoComplete="current-password"
                  enterKeyHint="done"
                  leadingIcon="lock"
                  trailingAction={(
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      aria-pressed={showPassword}
                      className="cwp-input-adornment inline-flex items-center justify-center w-9 h-full min-h-[28px] rounded-md text-slate-500 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-blue-600 cursor-pointer"
                    >
                      <AppIcon name={showPassword ? 'visibility_off' : 'visibility'} size={17} />
                    </button>
                  )}
                />

                {turnstileSiteKey && (
                  <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-2" aria-live="polite">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5">
                        <AppIcon name="verified_user" size={14} className="text-slate-600" />
                        Security Verification
                      </span>
                      <button
                        type="button"
                        onClick={resetTurnstileWidget}
                        className="text-xs font-medium text-blue-600 hover:underline cursor-pointer"
                      >
                        Retry check
                      </button>
                    </div>
                    {turnstileState === 'loading' && (
                      <p className="text-[11px] text-slate-500">Loading security verification…</p>
                    )}
                    <div ref={turnstileContainerRef} className="min-h-[65px] w-full overflow-hidden" />
                    {turnstileState === 'expired' && (
                      <p className="text-[11px] text-amber-800">
                        Verification expired. Please complete the check again.
                      </p>
                    )}
                    {turnstileState === 'error' && (
                      <p className="text-[11px] text-rose-700">
                        Security verification could not be completed. Select Retry check or try again shortly.
                      </p>
                    )}
                  </div>
                )}

                {captcha && !turnstileSiteKey && (
                  <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-700">Security Verification</span>
                      <button
                        type="button"
                        onClick={handleRefreshCaptcha}
                        className="text-xs font-medium text-blue-600 hover:underline cursor-pointer"
                      >
                        New Challenge
                      </button>
                    </div>
                    <p className="text-sm font-bold text-slate-900">{captcha.prompt}</p>
                    <Input
                      value={captchaAnswer}
                      onChange={(e) => setCaptchaAnswer(e.target.value)}
                      placeholder="Enter answer"
                      required
                      inputMode="numeric"
                      autoComplete="off"
                    />
                  </div>
                )}

                <Button
                  type="submit"
                  variant="primary"
                  size="lg"
                  loading={submitting}
                  disabled={cooldownSec > 0 || (Boolean(turnstileSiteKey) && !turnstileToken)}
                  className="w-full"
                >
                  {cooldownSec > 0 ? `Retry in ${cooldownSec}s` : 'Sign In'}
                </Button>

                <div className="relative py-1 flex items-center gap-2 text-[11px] text-slate-400">
                  <span className="flex-1 border-t border-slate-200" />
                  <span>OR</span>
                  <span className="flex-1 border-t border-slate-200" />
                </div>

                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  loading={passkeyBusy}
                  onClick={handlePasskeySignIn}
                  className="w-full"
                >
                  <AppIcon name="passkey" size={17} />
                  <span>Sign in with Passkey</span>
                </Button>
              </>
            ) : (
              <>
                <div className="flex gap-1.5">
                  {mfaChallenge.methods.includes('totp') && (
                    <Button
                      type="button"
                      size="xs"
                      variant={mfaChallenge.mode === 'totp' ? 'primary' : 'secondary'}
                      onClick={() => { setMfaChallenge((m) => ({ ...m, mode: 'totp' })); setMfaCode(''); }}
                    >
                      Authenticator Code
                    </Button>
                  )}
                  {mfaChallenge.methods.includes('recovery') && (
                    <Button
                      type="button"
                      size="xs"
                      variant={mfaChallenge.mode === 'recovery' ? 'primary' : 'secondary'}
                      onClick={() => { setMfaChallenge((m) => ({ ...m, mode: 'recovery' })); setMfaCode(''); }}
                    >
                      Recovery Code
                    </Button>
                  )}
                </div>

                <Input
                  label={mfaChallenge.mode === 'totp' ? '6-Digit Authenticator Code' : 'Emergency Recovery Code'}
                  value={mfaCode}
                  onChange={(e) => setMfaCode(
                    mfaChallenge.mode === 'totp'
                      ? e.target.value.replace(/\D/g, '').slice(0, 6)
                      : e.target.value.toUpperCase().slice(0, 16)
                  )}
                  placeholder={mfaChallenge.mode === 'totp' ? '123456' : 'XXXX-XXXX-XXXX'}
                  inputMode={mfaChallenge.mode === 'totp' ? 'numeric' : 'text'}
                  autoComplete="one-time-code"
                  required
                  autoFocus
                />

                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="md"
                    onClick={() => { setMfaChallenge(null); setMfaCode(''); setError(''); }}
                  >
                    Back
                  </Button>
                  <Button type="submit" variant="primary" size="md" loading={submitting} className="flex-1">
                    Verify &amp; Sign In
                  </Button>
                </div>
              </>
            )}
          </form>
        )}

        <div className="mt-4 pt-3.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <button
            type="button"
            onClick={() => setShowRecoveryPanel((v) => !v)}
            className="text-slate-600 hover:text-slate-900 underline underline-offset-2 cursor-pointer"
          >
            {showRecoveryPanel ? 'Standard Sign-In' : 'Lockdown Recovery'}
          </button>
          <a
            href="/"
            className="min-h-11 sm:min-h-0 inline-flex items-center gap-1 text-blue-700 hover:text-blue-800 underline underline-offset-2 font-medium"
          >
            <span>Public Website</span>
            <AppIcon name="open_in_new" size={13} />
          </a>
        </div>
      </main>
    </div>
  );
}
