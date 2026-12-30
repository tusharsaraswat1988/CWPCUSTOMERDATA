import BrandLogo from '../lib/BrandLogo';
import React, { useState } from 'react';
import { useAuth } from '../lib/authContext';
import { Button, Input, AppIcon } from '../components/ui';

export function LoginGate() {
  const { login, fetchCaptcha, lockReason, authState, recheckSession } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [captcha, setCaptcha] = useState(null);
  const [captchaAnswer, setCaptchaAnswer] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [rechecking, setRechecking] = useState(false);

  const isServiceUnavailable = authState === 'service_unavailable';
  const isAuthorizationDenied = authState === 'authorization_denied';
  const isSessionExpired = authState === 'session_expired';

  const statusBannerMessage =
    error ||
    (isServiceUnavailable
      ? lockReason || 'Admin service is temporarily unavailable. Please retry.'
      : isAuthorizationDenied
        ? lockReason || 'Access denied. Administrator permissions are required.'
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

  async function handleRefreshCaptcha() {
    const res = await fetchCaptcha('admin');
    if (res?.challengeId && res?.prompt) {
      setCaptcha(res);
      setCaptchaAnswer('');
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (submitting) return;
    const cleanUsername = username.trim();
    if (!cleanUsername) {
      setError('Please enter your admin username.');
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      const result = await login({
        password,
        username: cleanUsername,
        captchaId: captcha?.challengeId,
        captchaAnswer: captcha ? captchaAnswer : undefined,
      });
      if (!result.success) {
        setError(result.error || 'Authentication failed.');
        if (result.requiresCaptcha && result.captcha) {
          setCaptcha(result.captcha);
          setCaptchaAnswer('');
        }
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="cwp-login-gate min-h-dvh bg-[#0E141B] flex items-center justify-center p-4">
      <main className="cwp-login-card w-full max-w-md bg-white rounded-3xl shadow-2xl border border-slate-200 p-6 sm:p-7">
        <div className="text-center mb-6">
          <BrandLogo
            slot="loginLogo"
            alt="CWP Detailers"
            className="w-14 h-14 mx-auto rounded-2xl object-contain p-1.5 mb-3"
          />
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">CWP Admin Portal</h1>
          <p className="text-xs text-slate-500 mt-1">Sign in with your administrator credentials</p>
        </div>

        {statusBannerMessage && (
          <div
            role="alert"
            className={`mb-4 px-3.5 py-2.5 rounded-xl border text-xs font-medium space-y-2 ${
              isServiceUnavailable
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            <div className="flex items-start gap-2">
              <AppIcon
                name={isServiceUnavailable ? 'cloud_off' : isAuthorizationDenied ? 'gpp_bad' : 'error'}
                size={16}
                className="mt-0.5 shrink-0"
              />
              <span>{statusBannerMessage}</span>
            </div>
            {isServiceUnavailable && (
              <div className="flex justify-end">
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  loading={rechecking}
                  onClick={handleRecheck}
                >
                  Retry Connection
                </Button>
              </div>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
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

          {captcha && (
            <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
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

          <Button type="submit" variant="primary" size="lg" loading={submitting} className="w-full">
            Sign In
          </Button>
        </form>

        <div className="mt-5 pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span>Need access or PIN/password reset? Ask your admin.</span>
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
