import React, { useState } from 'react';
import { Link } from 'wouter';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { restStaffRequest, getTodayIst } from '../lib/apiClient';
import { formatStaffDateDisplay, localizeWeekday } from '../lib/dateTime';
import { DatePicker } from '../components/DateTimeControls';
import { useStaffAuth } from '../lib/staffAuthContext';
import { useTheme } from '../lib/themeContext';
import { useI18n } from '../lib/i18n';
import { useStaffNotifications } from '../lib/staffNotifications';
import { usePwa } from '../lib/pwa';
import { useTracking } from '../lib/trackingEngine';
import { useSync } from '../lib/syncEngine';
import { Button, Card, Input, StatusBadge, useToast } from '../components/ui';
import { AttendanceAssistantPanel } from '../components/AttendanceAssistantPanel';
import { isNativeAlertsAvailable, openDeviceAppSettings, playNativeTestAlert } from '../lib/staffAlerts';
import { vibrateNotification } from '../lib/haptics';

export default function ProfilePage() {
  const { staff, isAuthenticated } = useStaffAuth();
  const { lang, setLang, t } = useI18n();
  const { mode: themeMode, systemTheme, setMode: setThemeMode } = useTheme();
  const { bookingSound, setBookingSound } = useStaffNotifications();
  const {
    canInstall,
    isStandalone,
    promptInstall,
    swUpdateAvailable,
    applySwUpdate,
    notificationPermission,
    requestNotificationPermission,
  } = usePwa();
  const { isOnline } = useSync();
  const tracking = useTracking();
  const queryClient = useQueryClient();
  const toast = useToast();

  // Fuel claims state (shown ONLY when D-10 policy is configured & staff is eligible)
  const [claimDate, setClaimDate] = useState(() => getTodayIst());
  const [distanceKm, setDistanceKm] = useState('');
  const [claimNotes, setClaimNotes] = useState('');
  const [submittingFuel, setSubmittingFuel] = useState(false);

  const fuelClaimsQuery = useQuery({
    queryKey: ['staff-fuel-claims', staff?.staffId],
    queryFn: () => restStaffRequest('/api/v1/payroll/fuel-claims'),
    enabled: Boolean(isAuthenticated && staff?.staffId && isOnline),
    staleTime: 30_000,
    retry: 1,
  });

  async function submitFuelClaim(payload) {
    setSubmittingFuel(true);
    try {
      await restStaffRequest('/api/v1/payroll/fuel-claims', {
        method: 'POST',
        body: payload,
      });
      toast.success(t('prof.fuelSubmitted'));
      setDistanceKm('');
      setClaimNotes('');
      await queryClient.invalidateQueries({ queryKey: ['staff-fuel-claims'] });
    } catch (/** @type {any} */ err) {
      toast.error(err?.message || t('prof.fuelSubmitError'));
    } finally {
      setSubmittingFuel(false);
    }
  }

  const fuelClaims = fuelClaimsQuery.data?.claims || [];
  const fuelPolicyStatus = fuelClaimsQuery.data?.policyStatus || null;
  const showFuelSection = Boolean(isOnline && fuelPolicyStatus?.status === 'eligible');

  return (
    <div className="space-y-4">
      <h1 className="text-lg font-bold text-slate-900">{t('nav.profile')}</h1>
      <Card>
        <div className="flex items-center gap-3 mb-3">
          {staff?.photoUrl ? <img src={staff.photoUrl} alt="" className="size-14 rounded-full object-cover shrink-0"/> : <div className="size-14 rounded-full bg-slate-100 flex items-center justify-center font-bold shrink-0">{String(staff?.staffName || 'S').slice(0,2).toUpperCase()}</div>}
          <div className="min-w-0"><h2 className="text-lg font-bold break-words">{staff?.staffName || t('shell.fieldStaff')}</h2><p className="text-sm text-slate-600">{staff?.designationName || t('shell.fieldCrew')} · {staff?.staffId || '—'}</p></div>
        </div>
        <dl className="space-y-2 border-t border-slate-100 pt-3 text-sm">
          <div className="flex justify-between gap-3"><dt className="text-slate-600">{t('prof.registeredPhone')}</dt><dd className="font-semibold">{staff?.staffPhone || '—'}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-slate-600">{t('prof.joiningDate')}</dt><dd className="font-semibold">{staff?.dateOfJoining ? formatStaffDateDisplay(staff.dateOfJoining, lang, {compact:true}) : t('prof.notRecorded')}</dd></div>
          {staff?.teamName && <div className="flex justify-between gap-3"><dt className="text-slate-600">{t('prof.team')}</dt><dd className="font-semibold text-right">{staff.teamName}</dd></div>}
        </dl>
      </Card>
      <Card title={t('prof.myDuty')}>
        <dl className="space-y-3 text-sm">
          <div className="flex justify-between gap-3"><dt className="text-slate-600">{t('prof.shiftTime')}</dt><dd className="font-semibold text-right">{staff?.shiftStartTime && staff?.shiftEndTime ? staff.shiftStartTime+' – '+staff.shiftEndTime : t('prof.notAssigned')}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-slate-600">{t('prof.weeklyOff')}</dt><dd className="font-semibold text-right">{staff?.weeklyOff ? staff.weeklyOff.split(',').map(d=>localizeWeekday(d.trim(),lang)).join(', ') : t('prof.notAvailable')}</dd></div>
          {staff?.reportsToName && <div className="flex justify-between gap-3"><dt className="text-slate-600">{t('prof.supervisor')}</dt><dd className="font-semibold text-right">{staff.reportsToName}</dd></div>}
        </dl>
        {(!staff?.shiftStartTime || !staff?.shiftEndTime || !staff?.weeklyOff) && <p className="mt-3 rounded-lg bg-amber-50 p-2 text-sm text-amber-900">{t('prof.dutyHelp')}</p>}
      </Card>
      <Card title={t('prof.myRecords')}>
        <Link href="/attendance?section=calendar" className="min-h-12 flex items-center gap-2 text-sm font-semibold"><span className="material-symbols-outlined text-slate-600" aria-hidden="true">calendar_month</span>{t('prof.attendanceHistory')}<span className="ml-auto material-symbols-outlined text-slate-500" aria-hidden="true">chevron_right</span></Link>
        <Link href="/attendance?section=leave" className="min-h-12 flex items-center gap-2 text-sm font-semibold border-t border-slate-100"><span className="material-symbols-outlined text-slate-600" aria-hidden="true">event_busy</span>{t('prof.myLeave')}<span className="ml-auto material-symbols-outlined text-slate-500" aria-hidden="true">chevron_right</span></Link>
      </Card>
      {/* Settings & App (Language + Notifications + PWA) */}
      <Card title={t('prof.settingsTitle')}>
        <div className="divide-y divide-slate-100 text-sm">
          <div className="flex items-center justify-between gap-2 min-h-12 py-2">
            <span className="font-semibold">{t('prof.languageLabel')}</span>
            <select aria-label={t('prof.languageLabel')} value={lang} onChange={e=>setLang(e.target.value)} className="h-11 py-1.5 leading-snug rounded-xl bg-slate-50 border border-slate-300 px-3 text-sm font-medium">
              <option value="hinglish">Hinglish</option>
              <option value="hi">हिन्दी</option>
              <option value="en">English</option>
            </select>
          </div>
          <div className="flex items-center justify-between gap-2 min-h-12 py-2">
            <span className="font-semibold">{lang === 'hi' ? 'थीम' : 'Theme'}</span>
            <select aria-label={lang === 'hi' ? 'थीम चुनें' : 'Color theme'} value={themeMode} onChange={e=>setThemeMode(e.target.value)} className="h-11 py-1.5 leading-snug rounded-xl bg-slate-50 border border-slate-300 px-3 text-sm font-medium">
              <option value="system">{lang === 'hi' ? `सिस्टम (${systemTheme === 'dark' ? 'डार्क' : 'लाइट'})` : `System (${systemTheme === 'dark' ? 'Dark' : 'Light'})`}</option>
              <option value="light">{lang === 'hi' ? 'लाइट' : 'Light'}</option>
              <option value="dark">{lang === 'hi' ? 'डार्क' : 'Dark'}</option>
            </select>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 min-h-12 py-2">
            <span className="font-semibold">{t('prof.pwaNotifLabel')}</span>
            <div className="flex items-center gap-2">
              {notificationPermission==='granted' ? <StatusBadge tone="success" label={t('prof.remindersOn')}/> : notificationPermission==='denied'||notificationPermission==='unsupported' ? <StatusBadge tone="warning" label={t('prof.remindersAttention')}/> : <Button size="sm" variant="secondary" onClick={()=>requestNotificationPermission()}>{t('prof.pwaEnableNotif')}</Button>}
              {isNativeAlertsAvailable() && notificationPermission==='denied' && (
                <Button size="sm" variant="secondary" onClick={()=>openDeviceAppSettings()}>
                  {lang === 'hi' ? 'सेटिंग्स' : 'Settings'}
                </Button>
              )}
            </div>
          </div>
          {notificationPermission==='denied' && <p className="py-2 text-xs text-amber-900">{t('prof.pwaNotifBlockedHint')}</p>}
          <div className="flex flex-wrap items-center justify-between gap-2 min-h-12 py-2">
            <span className="font-semibold">{t('prof.newJobSound')}</span>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                icon="volume_up"
                onClick={async () => {
                  const res = await playNativeTestAlert();
                  if (!res?.played) {
                    vibrateNotification();
                  }
                  toast.info(lang === 'hi' ? 'अलर्ट आवाज़ और वाइब्रेशन टेस्ट किया गया।' : lang === 'en' ? 'Sound & vibration alert tested.' : 'Alert aawaz aur vibration test kiya gaya.');
                }}
              >
                {lang === 'hi' ? 'टेस्ट' : lang === 'en' ? 'Test' : 'Test karein'}
              </Button>
              <button type="button" role="switch" aria-label={t('prof.newJobSound')} aria-checked={bookingSound} onClick={()=>setBookingSound(!bookingSound)} className="min-h-11 flex items-center gap-2"><span className="text-xs font-medium">{bookingSound?t('prof.remindersOn'):t('prof.soundOff')}</span><span className={'w-11 h-6 rounded-full p-0.5 '+(bookingSound?'bg-[#087C65]':'bg-slate-400')}><span className={'block size-5 rounded-full bg-white shadow-sm transition-transform '+(bookingSound?'translate-x-5':'')}/></span></button>
            </div>
          </div>
          <AttendanceAssistantPanel />
          <details className="py-2 text-sm"><summary className="min-h-12 flex items-center cursor-pointer font-medium">{t('prof.locationHelp')}</summary><p className="text-slate-600 text-sm mb-2">{t('prof.locationHelpText')}</p><div className="flex flex-wrap items-center gap-2 mb-2"><StatusBadge tone={tracking.isOnDuty ? (tracking.status === 'tracking' ? 'success' : tracking.status === 'permission_denied' ? 'danger' : 'warning') : 'neutral'} label={t(tracking.statusLabelKey || `track.status.${tracking.status}`)} />{tracking.queuedCount > 0 && <StatusBadge tone="info" label={`${tracking.queuedCount}`} />}</div>{tracking.overflowWarning && <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-2 mb-2">{t('track.overflowWarning', { count: tracking.droppedCount })}</p>}<p className="text-sm mb-2">{t('prof.lastLocation')}: {tracking.lastSentAt?formatStaffDateDisplay(tracking.lastSentAt,lang,{compact:true}):t('prof.notRecorded')}</p><Button size="sm" variant="secondary" icon="my_location" onClick={()=>tracking.sendHeartbeatNow()}>{t('prof.shareLocation')}</Button></details>
          {(canInstall || swUpdateAvailable) && <div className="flex flex-wrap gap-2 pt-3">{canInstall && <Button size="sm" variant="secondary" icon="install_mobile" onClick={promptInstall}>{t('prof.pwaInstall')}</Button>}{swUpdateAvailable && <Button size="sm" variant="action" icon="system_update" onClick={applySwUpdate}>{t('prof.pwaUpdateApp')}</Button>}</div>}
        </div>
      </Card>

      {/* Fuel Claims — Only visible when D-10 policy is active and staff is eligible */}
      {showFuelSection && (
        <Card title={t('prof.fuelTitle')} subtitle={t('prof.fuelSub')}>
          <form
            className="space-y-2.5 mb-4"
            onSubmit={(e) => {
              e.preventDefault();
              const km = Number(distanceKm);
              if (!Number.isFinite(km) || km <= 0) {
                toast.error(t('prof.fuelInvalidKm'));
                return;
              }
              if (!staff?.businessUnitId) {
                toast.error(t('prof.fuelNoBranch'));
                return;
              }
              submitFuelClaim({
                businessUnitId: staff.businessUnitId,
                claimDate,
                distanceKm: km,
                notes: claimNotes.trim() || null,
              });
            }}
          >
            <div className="grid grid-cols-2 gap-2">
              <DatePicker
                label={t('prof.claimDate')}
                compact
                value={claimDate}
                maxDate={getTodayIst()}
                onChange={(val) => setClaimDate(val || getTodayIst())}
              />
              <Input
                label={t('prof.distanceKm')}
                type="number"
                inputMode="decimal"
                enterKeyHint="next"
                min="0.5"
                step="0.5"
                placeholder={t('prof.distancePlaceholder')}
                value={distanceKm}
                onChange={(e) => setDistanceKm(e.target.value)}
              />
            </div>
            <Input
              label={t('prof.notesEvidence')}
              enterKeyHint="done"
              placeholder={t('prof.notesPlaceholder')}
              value={claimNotes}
              onChange={(e) => setClaimNotes(e.target.value)}
            />
            <p className="text-[11px] text-emerald-700 font-medium">
              {t('prof.fuelRateInfo', { rate: fuelPolicyStatus?.ratePerKm })}
            </p>
            <Button type="submit" size="md" variant="primary" className="w-full" loading={submittingFuel}>
              {t('prof.submitFuel')}
            </Button>
          </form>

          {fuelClaims.length === 0 ? (
            <p className="text-xs text-slate-500">{t('prof.noFuelClaims')}</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {fuelClaims.slice(0, 10).map((fc) => {
                const st = String(fc.status || 'pending').toLowerCase();
                const tone = st === 'approved' ? 'success' : st === 'rejected' ? 'danger' : 'warning';
                const label =
                  st === 'approved'
                    ? t('prof.statusApproved')
                    : st === 'rejected'
                    ? t('prof.statusRejected')
                    : t('prof.statusPending');
                return (
                  <div key={fc.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900">
                        {formatStaffDateDisplay(fc.claim_date, lang, { compact: true })} · {Number(fc.distance_km || 0)} km
                      </div>
                      {fc.notes && <div className="text-slate-500 truncate">{fc.notes}</div>}
                    </div>
                    <StatusBadge label={label} tone={tone} />
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
