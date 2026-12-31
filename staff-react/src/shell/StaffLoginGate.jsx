import BrandLogo from '../lib/BrandLogo';
import React, { useRef, useState } from 'react';
import { useStaffAuth } from '../lib/staffAuthContext';
import { useI18n } from '../lib/i18n';
import { isNativeContainer } from '../lib/platform';
import { Button } from '../components/ui';

export function StaffLoginGate() {
  const { authState, login, checkSession, lockReason, inactiveNotice } = useStaffAuth();
  const { lang, setLang, t } = useI18n();
  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const pinInputRef = useRef(null);

  function mapLoginError(res) {
    const code = res?.code;
    if (code === 'STAFF_NOT_FOUND') return t('login.errNotFound');
    if (code === 'STAFF_INACTIVE' || res?.inactive) return t('login.errInactive');
    if (code === 'PIN_NOT_SET') return t('login.errPinNotSet');
    if (code === 'RATE_LIMITED') return t('login.errRateLimited');
    if (code === 'SESSION_CONFLICT') return t('login.errSessionConflict');
    if (code === 'MISSING_CREDENTIALS') return t('login.errMissingCreds');
    if (code === 'SERVICE_UNAVAILABLE' || res?.serviceUnavailable) return t('login.serviceUnavailable');
    if (res?.isNetworkError) return t('login.networkHelp');
    if (code === 'WRONG_PIN') {
      return res?.attempts && res?.maxAttempts
        ? t('login.errWrongPin', { attempts: res.attempts, max: res.maxAttempts })
        : t('login.errWrongPinGeneric');
    }
    return t('login.unableToVerify');
  }

  async function handleRetrySession() {
    if (retrying) return;
    setError('');
    setRetrying(true);
    try {
      await checkSession();
    } finally {
      setRetrying(false);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (submitting) return;
    setError('');
    const cleanPhone = String(phone || '').replace(/\D/g, '').slice(-10);
    const cleanPin = String(pin || '').trim();
    if (navigator.onLine === false) { setError(t('login.networkHelp')); return; }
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
    <main className="cwp-staff-login min-h-dvh bg-[var(--cwp-surface)] flex flex-col">
      <header className="cwp-login-header bg-[#0E141B] text-white px-5 pt-3 pb-6 transition-[padding] duration-150">
        <div className="max-w-sm mx-auto">
          <div className="flex justify-end">
            <div className="inline-flex rounded-xl border border-slate-600 p-0.5 text-xs font-semibold">
              {[{ id: 'hinglish', label: 'Hinglish' }, { id: 'hi', label: 'हिन्दी' }, { id: 'en', label: 'EN' }].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  disabled={submitting}
                  onClick={() => { setLang(item.id); setError(''); }}
                  aria-pressed={lang === item.id}
                  className={'min-h-9 px-2.5 rounded-lg ' + (lang === item.id ? 'bg-white text-[#0E141B]' : 'text-slate-200')}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          <div className="cwp-login-brand flex items-center gap-3 mt-2">
            <BrandLogo darkSurface slot="loginLogo" alt="CWP Detailers" className="cwp-login-logo size-11 rounded-xl object-contain shrink-0 transition-all duration-150"/>
            <div><h1 className="text-lg font-bold leading-tight">{t('login.title')}</h1><p className="mt-0.5 text-xs text-slate-300">{t('login.brandLine')}</p></div>
          </div>
        </div>
      </header>
      <section className="cwp-login-form-wrap w-full max-w-sm mx-auto flex-1 px-5 py-4">
        <h2 className="text-lg font-bold text-slate-900">{t('login.welcome')}</h2>
        <p className="cwp-login-subtitle text-sm leading-snug text-slate-600 mt-1 mb-4">{t('login.subtitle')}</p>
        {authState === 'service_unavailable' ? (
          <div role="alert" className="mb-4 p-3 rounded-xl border border-amber-200 bg-amber-50 text-sm text-amber-950 space-y-2">
            <p>{error || t('login.serviceUnavailable')}</p>
            <Button type="button" size="sm" variant="secondary" loading={retrying} onClick={handleRetrySession} icon="refresh">
              {t('login.retryConnection')}
            </Button>
          </div>
        ) : (error || inactiveNotice || lockReason || authState === 'authorization_denied' || authState === 'session_expired') ? (
          <div role="alert" className="mb-4 p-3 rounded-xl border border-rose-200 bg-rose-50 text-sm text-rose-900">
            {error || (inactiveNotice ? t('login.inactiveNotice') : authState === 'authorization_denied' ? (lockReason || t('login.accessDenied')) : t('login.sessionEnded'))}
          </div>
        ) : null}
        <form noValidate onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="staff-mobile" className="block text-sm font-semibold text-slate-800 mb-1.5">{t('login.mobileLabel')}</label>
            <div className="flex items-center min-h-12 bg-slate-50 border border-slate-300 rounded-xl transition-shadow focus-within:border-[#1D65B7] focus-within:ring-2 focus-within:ring-[#1D65B7]/30">
              <span className="pl-3 pr-3 text-sm font-semibold text-slate-700 border-r border-slate-300 select-none shrink-0">+91</span>
              <input
                id="staff-mobile"
                name="phone"
                type="tel"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={10}
                enterKeyHint="next"
                autoComplete="tel-national"
                required
                disabled={submitting}
                value={phone}
                onFocus={e => setTimeout(() => e.target.scrollIntoView({ behavior: 'smooth', block: 'center' }), 150)}
                onChange={e=>{const digits=e.target.value.replace(/\D/g,'');setPhone(digits.length===12&&digits.startsWith('91')?digits.slice(2):digits.slice(0,10));setError('')}}
                onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();pinInputRef.current?.focus();}}}
                placeholder={t('login.mobilePlaceholder')}
                className="min-w-0 w-full min-h-12 px-3 bg-transparent rounded-xl text-base outline-none focus:outline-none focus-visible:outline-none"
              />
            </div>
          </div>
          <div>
            <label htmlFor="staff-pin" className="block text-sm font-semibold text-slate-800 mb-1.5">{t('login.pinLabel')}</label>
            <div className="flex items-center min-h-12 bg-slate-50 border border-slate-300 rounded-xl transition-shadow focus-within:border-[#1D65B7] focus-within:ring-2 focus-within:ring-[#1D65B7]/30">
              <input
                ref={pinInputRef}
                id="staff-pin"
                name="pin"
                type={showPin ? 'text' : 'password'}
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={6}
                enterKeyHint="done"
                autoComplete="current-password"
                required
                disabled={submitting}
                value={pin}
                onFocus={e => setTimeout(() => e.target.scrollIntoView({ behavior: 'smooth', block: 'center' }), 150)}
                onChange={e=>{setPin(e.target.value.replace(/\D/g,'').slice(0,6));setError('')}}
                placeholder={t('login.pinPlaceholder')}
                className="min-w-0 w-full min-h-12 px-3 bg-transparent rounded-xl text-base outline-none focus:outline-none focus-visible:outline-none"
              />
              <button
                type="button"
                aria-label={showPin?t('login.hidePin'):t('login.showPin')}
                aria-pressed={showPin}
                onClick={()=>setShowPin(v=>!v)}
                className="size-12 shrink-0 flex items-center justify-center text-slate-600 rounded-r-xl outline-none focus-visible:ring-2 focus-visible:ring-[#1D65B7] focus-visible:ring-inset"
              >
                <span className="material-symbols-outlined" aria-hidden="true">{showPin?'visibility_off':'visibility'}</span>
              </button>
            </div>
          </div>
          <Button type="submit" size="lg" variant="primary" loading={submitting} className="w-full" icon="login">{submitting?t('login.signingIn'):t('login.signIn')}</Button>
        </form>
        <div className="cwp-login-help mt-4 text-center text-xs text-slate-600 leading-relaxed">{t('login.helpPin')}</div>
        {!isNativeContainer() && (
          <div className="cwp-login-download mt-4 pt-3 border-t border-slate-200/80 dark:border-slate-700/80 text-center">
            <a
              href="/staff/download"
              className="inline-flex items-center justify-center gap-1.5 min-h-11 px-3 rounded-xl text-sm font-medium text-[#007A85] dark:text-[#4FD1C5] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">smartphone</span>
              <span>{t('login.downloadApp')}</span>
            </a>
            <div className="text-xs text-slate-500 dark:text-slate-400">{t('login.downloadAppMeta')}</div>
          </div>
        )}
      </section>
      <footer className="cwp-login-footer text-center text-xs text-slate-500 px-5 pb-5 pt-3">CWP Detailers &amp; Motors</footer>
    </main>
  );
}
