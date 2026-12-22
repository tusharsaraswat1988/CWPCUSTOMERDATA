import React, { useState } from 'react';
import { useAuth } from '../lib/authContext';
import { Button, Input } from '../components/ui';

export function LoginGate() {
  const { login, fetchCaptcha, lockReason } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [captcha, setCaptcha] = useState(null);
  const [captchaAnswer, setCaptchaAnswer] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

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
    <div className="min-h-dvh bg-[#0E141B] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl border border-slate-200 p-7">
        <div className="text-center mb-6">
          <img
            src="/cwp-logo.png"
            alt="CWP Detailers"
            className="w-14 h-14 mx-auto rounded-2xl object-contain bg-[#0E141B] p-1.5 mb-3"
          />
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">CWP Admin Portal</h1>
          <p className="text-xs text-slate-500 mt-1">Sign in with your administrator credentials</p>
        </div>

        {(lockReason || error) && (
          <div
            role="alert"
            className="mb-4 px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium flex items-start gap-2"
          >
            <span className="material-symbols-outlined text-[16px] shrink-0 mt-0.5">error</span>
            <span>{error || lockReason}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <Input
            label="Username"
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="e.g. admin, test_admin, test_ops_mgr"
            required
            autoComplete="username"
            leadingIcon="person"
            autoFocus
          />
          <div className="relative">
            <Input
              label="Admin Password"
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter admin password"
              required
              autoComplete="current-password"
              leadingIcon="lock"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="absolute right-2.5 top-[30px] p-1 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]">
                {showPassword ? 'visibility_off' : 'visibility'}
              </span>
            </button>
          </div>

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

        <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
          <span>CWP Detailers &amp; Motors</span>
          <a href="/" className="text-slate-600 hover:text-slate-900 hover:underline font-medium">
            Public Website
          </a>
        </div>
      </div>
    </div>
  );
}
