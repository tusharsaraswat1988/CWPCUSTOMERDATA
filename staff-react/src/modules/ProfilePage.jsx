import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { restStaffRequest, getTodayIst } from '../lib/apiClient';
import { formatStaffDateDisplay, localizeWeekday } from '../lib/dateTime';
import { DatePicker } from '../components/DateTimeControls';
import { useStaffAuth } from '../lib/staffAuthContext';
import { useI18n } from '../lib/i18n';
import { useStaffNotifications } from '../lib/staffNotifications';
import { usePwa } from '../lib/pwa';
import { useSync } from '../lib/syncEngine';
import { Button, Card, Input, StatusBadge, useToast } from '../components/ui';
import { AttendanceAssistantPanel } from '../components/AttendanceAssistantPanel';

export default function ProfilePage() {
  const { staff } = useStaffAuth();
  const { lang, setLang, t } = useI18n();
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
    enabled: Boolean(staff?.staffId && isOnline),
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
      {/* Staff Identity & Operational Metadata (Admin-controlled photo, zero capabilities/payroll) */}
      <Card
        title={staff?.staffName || t('shell.fieldStaff')}
        subtitle={`${t('prof.code')}: ${staff?.staffId || '—'} · ${staff?.designationName || t('shell.fieldCrew')}`}
        actions={<StatusBadge label={t('prof.active')} tone="success" />}
      >
        <div className="flex items-center gap-3 mb-4 pb-3 border-b border-slate-100">
          {staff?.photoUrl ? (
            <img
              src={staff.photoUrl}
              alt={staff?.staffName || 'Staff'}
              className="w-16 h-16 rounded-full object-cover border-2 border-slate-200 shrink-0"
            />
          ) : (
            <div className="w-16 h-16 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center text-base font-bold text-slate-600 shrink-0">
              {String(staff?.staffName || 'S').slice(0, 2).toUpperCase()}
            </div>
          )}
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-900 truncate">{staff?.staffName}</div>
            <div className="text-xs text-slate-500 font-mono">{staff?.staffId || '—'}</div>
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-3 text-xs">
          <div>
            <dt className="text-slate-500">{t('prof.registeredPhone')}</dt>
            <dd className="font-semibold text-slate-900 mt-0.5">{staff?.staffPhone || '—'}</dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('prof.weeklyOff')}</dt>
            <dd className="font-semibold text-slate-900 mt-0.5">
              {staff?.weeklyOff ? localizeWeekday(staff.weeklyOff, lang) : t('prof.weeklyOffUnknown')}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('prof.shiftTime')}</dt>
            <dd className="font-semibold text-slate-900 mt-0.5">
              {staff?.shiftStartTime && staff?.shiftEndTime
                ? `${staff.shiftName ? `${staff.shiftName} · ` : ''}${staff.shiftStartTime} – ${staff.shiftEndTime}`
                : t('prof.shiftMissing')}
            </dd>
          </div>
          {staff?.reportsToName && (
            <div>
              <dt className="text-slate-500">{t('prof.supervisor')}</dt>
              <dd className="font-semibold text-slate-900 mt-0.5">{staff.reportsToName}</dd>
            </div>
          )}
          {(
            <div>
              <dt className="text-slate-500">{t('prof.joiningDate')}</dt>
              <dd className="font-semibold text-slate-900 mt-0.5">
                {staff?.dateOfJoining ? formatStaffDateDisplay(staff.dateOfJoining, lang, { compact: true }) : t('prof.notRecorded')}
              </dd>
            </div>
          )}
          {staff?.teamName && (
            <div>
              <dt className="text-slate-500">{t('prof.team')}</dt>
              <dd className="font-semibold text-slate-900 mt-0.5">{staff.teamName}</dd>
            </div>
          )}
        </dl>
      </Card>

      {/* Settings & App (Language + Notifications + PWA) */}
      <Card title={t('prof.settingsTitle')} subtitle={t('prof.settingsSub')}>
        <div className="space-y-3 text-xs">
          <div>
            <div className="font-semibold text-slate-700 mb-1.5">{t('prof.languageLabel')}</div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setLang('en')}
                aria-pressed={lang === 'en'}
                className={`min-h-11 px-3 py-2 rounded-xl font-semibold border cursor-pointer ${
                  lang === 'en'
                    ? 'bg-[#0E141B] text-[#05EAF5] border-[#0E141B]'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {t('prof.langEn')}
              </button>
              <button
                type="button"
                onClick={() => setLang('hi')}
                aria-pressed={lang === 'hi'}
                className={`min-h-11 px-3 py-2 rounded-xl font-semibold border cursor-pointer ${
                  lang === 'hi'
                    ? 'bg-[#0E141B] text-[#05EAF5] border-[#0E141B]'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {t('prof.langHi')}
              </button>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
            <div>
              <div className="font-semibold text-slate-700">{t('prof.pwaNotifLabel')}</div>
              <div className="text-[11px] text-slate-500">
                {notificationPermission === 'granted'
                  ? t('prof.pwaNotifGranted')
                  : notificationPermission === 'denied'
                  ? t('prof.pwaNotifDenied')
                  : notificationPermission === 'unsupported'
                  ? t('prof.pwaNotifUnsupported')
                  : t('prof.pwaNotifDefault')}
              </div>
            </div>
            {notificationPermission !== 'granted' && notificationPermission !== 'unsupported' && (
              <Button size="sm" variant="secondary" onClick={() => requestNotificationPermission()}>
                {notificationPermission === 'denied' ? t('today.retry') : t('prof.pwaEnableNotif')}
              </Button>
            )}
          </div>
          {notificationPermission === 'denied' && (
            <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2">
              {t('prof.pwaNotifBlockedHint')}
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            {canInstall && (
              <Button size="sm" variant="primary" icon="install_mobile" onClick={() => promptInstall()}>
                {t('prof.pwaInstall')}
              </Button>
            )}
            {isStandalone && (
              <StatusBadge label={t('prof.pwaInstalled')} tone="success" />
            )}
            {swUpdateAvailable && (
              <Button size="sm" variant="action" icon="system_update" onClick={applySwUpdate}>
                {t('prof.pwaUpdateApp')}
              </Button>
            )}
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-3">
            <span className="font-semibold">{lang === 'hi' ? "नए काम की आवाज़" : 'New work sound'}</span>
            <Button size="sm" variant={bookingSound ? 'primary' : 'secondary'} onClick={() => setBookingSound(!bookingSound)} aria-pressed={bookingSound}>{bookingSound ? (lang === 'hi' ? "चालू" : 'On') : (lang === 'hi' ? "बंद" : 'Off')}</Button>
          </div>
          <AttendanceAssistantPanel />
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
                min="0.5"
                step="0.5"
                placeholder={t('prof.distancePlaceholder')}
                value={distanceKm}
                onChange={(e) => setDistanceKm(e.target.value)}
              />
            </div>
            <Input
              label={t('prof.notesEvidence')}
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
