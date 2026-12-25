import React, { useState } from 'react';
import { useStaffAuth } from '../lib/staffAuthContext';
import { useI18n } from '../lib/i18n';
import { Button, Input } from '../components/ui';

export function StaffLoginGate() {
  const { login, lockReason, inactiveNotice } = useStaffAuth();
  const { lang, setLang, t } = useI18n();
  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  function mapLoginError(res) {
    const code = res?.code;
    if (code === 'STAFF_NOT_FOUND') return t('login.errNotFound');
    if (code === 'STAFF_INACTIVE' || res?.inactive) return t('login.errInactive');
    if (code === 'PIN_NOT_SET') return t('login.errPinNotSet');
    if (code === 'RATE_LIMITED') return t('login.errRateLimited');
    if (code === 'SESSION_CONFLICT') return t('login.errSessionConflict');
    if (code === 'MISSING_CREDENTIALS') return t('login.errMissingCreds');
    if (code === 'WRONG_PIN') {
      return res?.attempts && res?.maxAttempts
        ? t('login.errWrongPin', { attempts: res.attempts, max: res.maxAttempts })
        : t('login.errWrongPinGeneric');
    }
    return t('login.unableToVerify');
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (submitting) return;
    setError('');
    const cleanPhone = String(phone || '').replace(/\D/g, '').slice(-10);
    const cleanPin = String(pin || '').trim();
    if (!/^[6-9]\d{9}$/.test(cleanPhone)) {
      setError(t('login.invalidMobile'));
      return;
    }
    if (!/^\d{4,6}$/.test(cleanPin)) {
      setError(t('login.invalidPin'));
      return;
    }
    setSubmitting(true);
    try {
      const res = await login({ phone: cleanPhone, pin: cleanPin });
      if (!res.success) {
        setError(mapLoginError(res));
      }
    } catch {
      setError(t('login.networkHelp'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-dvh bg-[#0E141B] flex flex-col justify-center p-4">
      <div className="w-full max-w-sm mx-auto bg-white rounded-3xl p-6 shadow-2xl border border-slate-200">
        <div className="flex justify-end mb-2">
          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setLang('en')}
              aria-pressed={lang === 'en'}
              className={`min-h-12 px-4 rounded-lg cursor-pointer ${lang === 'en' ? 'bg-[#0E141B] text-[#05EAF5]' : 'text-slate-600'}`}
            >
              English
            </button>
            <button
              type="button"
              onClick={() => setLang('hi')}
              aria-pressed={lang === 'hi'}
              className={`min-h-12 px-4 rounded-lg cursor-pointer ${lang === 'hi' ? 'bg-[#0E141B] text-[#05EAF5]' : 'text-slate-600'}`}
            >
              हिन्दी
            </button>
          </div>
        </div>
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
            <span>{error || (inactiveNotice ? t('login.inactiveNotice') : t('login.sessionEnded'))}</span>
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
              autoComplete="current-password"
            />
            <button
              type="button"
              onClick={() => setShowPin((v) => !v)}
              aria-label={showPin ? t('login.hidePin') : t('login.showPin')}
              className="absolute right-1 bottom-0 min-w-11 min-h-11 inline-flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[19px]">
                {showPin ? 'visibility_off' : 'visibility'}
              </span>
            </button>
          </div>

          <p className="text-sm leading-relaxed text-slate-600">{t('login.helpPin')}</p>
          <Button type="submit" variant="primary" size="lg" loading={submitting} className="w-full">
            {submitting ? t('login.signingIn') : t('login.signIn')}
          </Button>
        </form>

        <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
          <span>CWP Detailers &amp; Motors</span>
          <a href="/" className="min-h-11 inline-flex items-center px-2 text-slate-600 font-medium hover:underline">
            {t('login.publicWebsite')}
          </a>
        </div>
      </div>
    </div>
  );
}
