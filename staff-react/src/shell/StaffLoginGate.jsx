import React, { useState } from 'react';
import { useStaffAuth } from '../lib/staffAuthContext';
import { useI18n } from '../lib/i18n';
import { Button, Input } from '../components/ui';

export function StaffLoginGate() {
  const { login, lockReason, inactiveNotice } = useStaffAuth();
  const { t } = useI18n();
  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    if (submitting) return;
    setError('');
    setSubmitting(true);
    try {
      const res = await login({ phone, pin });
      if (!res.success) {
        setError(res.error || 'Login failed.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-dvh bg-[#0E141B] flex flex-col justify-center p-4">
      <div className="w-full max-w-sm mx-auto bg-white rounded-3xl p-6 shadow-2xl border border-slate-200">
        <div className="text-center mb-5">
          <img
            src="/cwp-logo.png"
            alt="CWP Detailers"
            className="w-14 h-14 mx-auto rounded-2xl bg-[#0E141B] p-1.5 object-contain mb-3"
          />
          <h1 className="text-xl font-bold text-slate-900">{t('login.title')}</h1>
          <p className="text-xs text-slate-500 mt-1">{t('login.subtitle')}</p>
        </div>

        {(inactiveNotice || lockReason || error) && (
          <div
            role="alert"
            className={`mb-4 p-3 rounded-2xl border text-xs font-medium flex items-start gap-2 ${
              inactiveNotice
                ? 'bg-amber-50 border-amber-300 text-amber-900'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            <span className="material-symbols-outlined text-[17px] shrink-0">
              {inactiveNotice ? 'block' : 'error'}
            </span>
            <span>{error || lockReason}</span>
          </div>
        )}

        <form noValidate onSubmit={handleSubmit} className="space-y-4">
          <Input
            label={t('login.mobileLabel')}
            type="tel"
            inputMode="numeric"
            placeholder={t('login.mobilePlaceholder')}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            required
            autoComplete="tel"
          />

          <div className="relative">
            <Input
              label={t('login.pinLabel')}
              type={showPin ? 'text' : 'password'}
              inputMode="numeric"
              placeholder={t('login.pinPlaceholder')}
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              required
              autoComplete="one-time-code"
            />
            <button
              type="button"
              onClick={() => setShowPin((v) => !v)}
              aria-label={showPin ? 'Hide PIN' : 'Show PIN'}
              className="absolute right-1 top-[24px] min-w-11 min-h-11 inline-flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900"
            >
              <span className="material-symbols-outlined text-[19px]">
                {showPin ? 'visibility_off' : 'visibility'}
              </span>
            </button>
          </div>

          <Button type="submit" variant="primary" size="lg" loading={submitting} className="w-full">
            {submitting ? t('login.signingIn') : t('login.signIn')}
          </Button>
        </form>

        <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
          <span>CWP Detailers &amp; Motors</span>
          <a href="/" className="min-h-11 inline-flex items-center px-2 text-slate-600 font-medium hover:underline">
            Public Website
          </a>
        </div>
      </div>
    </div>
  );
}
