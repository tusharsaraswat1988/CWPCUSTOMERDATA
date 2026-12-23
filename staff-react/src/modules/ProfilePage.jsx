import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { restStaffRequest, formatIstTime, getTodayIst } from '../lib/apiClient';
import { formatIstDateDisplay, getCurrentIstMonthKey } from '../lib/dateTime';
import { DatePicker } from '../components/DateTimeControls';
import { useStaffAuth } from '../lib/staffAuthContext';
import { useI18n } from '../lib/i18n';
import { usePwa } from '../lib/pwa';
import { useSync } from '../lib/syncEngine';
import { PhotoCropDialog } from '../components/PhotoCropDialog';
import { Button, Card, Input, StatusBadge, useToast } from '../components/ui';

const HISTORY_FILTERS = [
  { id: 'all', labelKey: 'prof.filterAll' },
  { id: 'dcc', labelKey: 'prof.filterDcc' },
  { id: 'car_wash', labelKey: 'prof.filterCarWash' },
  { id: 'solar', labelKey: 'prof.filterSolar' },
  { id: 'detailing', labelKey: 'prof.filterDetailing' },
];

const CAPABILITY_LABELS = {
  daily_car_cleaning: 'Daily Car Cleaning',
  car_washing: 'Car Washing',
  car_wash: 'Car Washing',
  solar_cleaning: 'Solar Cleaning',
  solar: 'Solar Cleaning',
  detailing: 'Detailing',
  car_detailing: 'Car Detailing',
  interior_detailing: 'Interior Detailing',
  exterior_detailing: 'Exterior Detailing',
};

function formatCapabilityLabel(cap) {
  const key = String(cap || '').toLowerCase();
  if (CAPABILITY_LABELS[key]) return CAPABILITY_LABELS[key];
  return String(cap || '')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export default function ProfilePage() {
  const { staff, updateStaffPhoto } = useStaffAuth();
  const { lang, setLang, t } = useI18n();
  const {
    canInstall,
    isStandalone,
    promptInstall,
    swUpdateAvailable,
    applySwUpdate,
    notificationPermission,
    requestNotificationPermission,
  } = usePwa();
  const { queue, recentConfirmed, retryItem, dismissFailedItem, flushQueue, isOnline, syncing } = useSync();
  const queryClient = useQueryClient();
  const toast = useToast();

  // Profile photo crop & upload
  const [photoCropOpen, setPhotoCropOpen] = useState(false);
  const [savingPhoto, setSavingPhoto] = useState(false);

  // Job history filters & pagination
  const [historyCategory, setHistoryCategory] = useState('all');
  const [historyFrom, setHistoryFrom] = useState(() => `${getCurrentIstMonthKey()}-01`);
  const [historyTo, setHistoryTo] = useState(() => getTodayIst());
  const [historyOffset, setHistoryOffset] = useState(0);
  const [historyItems, setHistoryItems] = useState([]);
  const HISTORY_PAGE_SIZE = 20;

  useEffect(() => {
    setHistoryOffset(0);
    setHistoryItems([]);
  }, [historyCategory, historyFrom, historyTo]);

  // Fuel claims state
  const [claimDate, setClaimDate] = useState(() => getTodayIst());
  const [distanceKm, setDistanceKm] = useState('');
  const [claimNotes, setClaimNotes] = useState('');
  const [submittingFuel, setSubmittingFuel] = useState(false);

  const fuelClaimsQuery = useQuery({
    queryKey: ['staff-fuel-claims', staff?.staffId],
    queryFn: () => restStaffRequest('/api/v1/payroll/fuel-claims'),
    enabled: Boolean(staff?.staffId),
    staleTime: 30_000,
    retry: 1,
  });

  async function handleSaveProfilePhoto({ base64, mimeType }) {
    setSavingPhoto(true);
    try {
      const res = await restStaffRequest('/api/v1/workforce/me/photo', {
        method: 'POST',
        body: { photoBase64: base64, mimeType },
      });
      if (res?.photoUrl) {
        updateStaffPhoto(res.photoUrl);
      }
      setPhotoCropOpen(false);
      toast.success(t('prof.photoUpdated'));
      queryClient.invalidateQueries({ queryKey: ['staff-data'] });
    } catch (/** @type {any} */ err) {
      toast.error(err?.message || t('prof.photoFailed'));
    } finally {
      setSavingPhoto(false);
    }
  }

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
  const fuelState = !isOnline
    ? 'offline'
    : fuelPolicyStatus?.status === 'staff_not_eligible'
    ? 'staff_not_eligible'
    : fuelPolicyStatus?.status === 'eligible'
    ? 'eligible'
    : 'policy_not_configured';

  const historyQuery = useQuery({
    queryKey: ['staff-history', staff?.staffId, historyCategory, historyFrom, historyTo, historyOffset],
    queryFn: () => {
      const qs = new URLSearchParams({
        limit: String(HISTORY_PAGE_SIZE),
        offset: String(historyOffset),
      });
      if (historyFrom) qs.set('dateFrom', historyFrom);
      if (historyTo) qs.set('dateTo', historyTo);
      if (historyCategory !== 'all') qs.set('serviceCategory', historyCategory);
      return restStaffRequest(`/api/v1/workforce/me/history?${qs.toString()}`);
    },
    enabled: Boolean(staff?.staffId),
    staleTime: 60_000,
    retry: false,
  });

  useEffect(() => {
    const pageRows = historyQuery.data?.history;
    if (!Array.isArray(pageRows)) return;
    if (historyOffset === 0) {
      setHistoryItems(pageRows);
    } else {
      setHistoryItems((prev) => {
        const seen = new Set(prev.map((x) => `${x.source}:${x.id}`));
        const next = [...prev];
        for (const r of pageRows) {
          const k = `${r.source}:${r.id}`;
          if (!seen.has(k)) next.push(r);
        }
        return next;
      });
    }
  }, [historyQuery.data, historyOffset]);

  const hasMoreHistory = Boolean(historyQuery.data?.hasMore);

  const syncTone = (s) => {
    if (s === 'server_confirmed') return 'success';
    if (s === 'sync_failed') return 'danger';
    if (s === 'waiting_sync') return 'info';
    return 'warning';
  };

  const syncLabel = (s) => {
    if (s === 'server_confirmed') return t('prof.saved');
    if (s === 'sync_failed') return t('prof.needsAttention');
    if (s === 'waiting_sync') return t('prof.pendingSend');
    return t('prof.savedOnPhone');
  };

  return (
    <div className="space-y-4">
      {/* Staff Profile + Photo */}
      <Card
        title={staff?.staffName || t('shell.fieldStaff')}
        subtitle={`${t('prof.code')}: ${staff?.staffId || '—'} · ${staff?.designationName || t('shell.fieldCrew')}`}
        actions={<StatusBadge label={t('prof.active')} tone="success" />}
      >
        <div className="flex items-center justify-between gap-3 mb-4 pb-3 border-b border-slate-100">
          <div className="flex items-center gap-3 min-w-0">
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
              <div className="text-xs font-semibold text-slate-900 truncate">{staff?.staffName}</div>
              <div className="text-[11px] text-slate-500 font-mono">{staff?.staffId || '—'}</div>
            </div>
          </div>
          <Button
            size="sm"
            variant="secondary"
            icon="photo_camera"
            disabled={!isOnline}
            onClick={() => setPhotoCropOpen(true)}
          >
            {staff?.photoUrl ? t('prof.changePhoto') : t('prof.uploadPhoto')}
          </Button>
        </div>

        <dl className="grid grid-cols-2 gap-3 text-xs">
          <div>
            <dt className="text-slate-500">{t('prof.registeredPhone')}</dt>
            <dd className="font-semibold text-slate-900 mt-0.5">{staff?.staffPhone || '—'}</dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('prof.weeklyOff')}</dt>
            <dd className="font-semibold text-slate-900 mt-0.5">{staff?.weeklyOff || t('prof.asScheduled')}</dd>
          </div>
          <div className="col-span-2">
            <dt className="text-slate-500">{t('prof.capabilities')}</dt>
            <dd className="flex flex-wrap gap-1.5 mt-1">
              {(staff?.serviceCapabilities || []).length > 0 ? (
                staff.serviceCapabilities.map((cap) => (
                  <StatusBadge key={cap} label={formatCapabilityLabel(cap)} tone="info" />
                ))
              ) : (
                <span className="text-slate-600">{staff?.isDccEligible ? 'Daily Car Cleaning' : 'Standard'}</span>
              )}
            </dd>
          </div>
        </dl>
      </Card>

      {/* Settings & App (Language + PWA) */}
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
        </div>
      </Card>

      {/* Pending Updates */}
      <Card
        title={t('prof.pendingUpdates')}
        subtitle={t('prof.pendingUpdatesSub')}
        actions={
          isOnline && queue.length > 0 ? (
            <Button size="sm" variant="action" loading={syncing} onClick={() => flushQueue()}>
              {t('shell.syncNow')}
            </Button>
          ) : null
        }
      >
        {queue.length === 0 && recentConfirmed.length === 0 ? (
          <p className="text-xs text-slate-500">{t('prof.allUpdatesSaved')}</p>
        ) : (
          <div className="space-y-2">
            {queue.map((item) => (
              <div key={item.clientMutationId} className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 truncate">{item.label}</div>
                    <div className="text-[11px] text-slate-500">
                      {formatIstTime(item.createdAt)}{item.attempts ? ` · ${item.attempts}` : ''}
                    </div>
                  </div>
                  <StatusBadge label={syncLabel(item.syncStatus)} tone={syncTone(item.syncStatus)} />
                </div>
                {item.lastError && <p className="text-xs text-rose-700 font-medium">{item.lastError}</p>}
                {item.syncStatus === 'sync_failed' && (
                  <div className="flex gap-2">
                    <Button size="sm" variant="secondary" disabled={!isOnline} onClick={() => retryItem(item.clientMutationId)}>
                      {t('att.tryAgain')}
                    </Button>
                    <Button size="sm" variant="danger" onClick={() => dismissFailedItem(item.clientMutationId)}>
                      {t('att.remove')}
                    </Button>
                  </div>
                )}
              </div>
            ))}

            {recentConfirmed.map((c) => (
              <div key={c.id} className="p-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-emerald-900">{c.label}</span>
                <StatusBadge label={t('prof.saved')} tone="success" />
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Completed Work / Job History */}
      <Card title={t('prof.completedWork')} subtitle={t('prof.completedWorkSub')}>
        <div className="flex flex-wrap gap-1.5 mb-3">
          {HISTORY_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setHistoryCategory(f.id)}
              className={`min-h-11 min-w-11 px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${
                historyCategory === f.id
                  ? 'bg-[#0E141B] text-[#05EAF5] border-[#0E141B]'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {t(f.labelKey)}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-2 mb-3">
          <DatePicker label={t('prof.fromDate')} compact value={historyFrom} onChange={(v) => setHistoryFrom(v || '')} />
          <DatePicker label={t('prof.toDate')} compact value={historyTo} minDate={historyFrom || undefined} onChange={(v) => setHistoryTo(v || '')} />
        </div>

        {historyQuery.isLoading && historyOffset === 0 ? (
          <div className="h-16 rounded-xl bg-slate-100 animate-pulse" />
        ) : historyQuery.isError ? (
          <div role="alert" className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center justify-between gap-2">
            <span>{t('prof.historyError', { msg: historyQuery.error?.message || t('shell.offline') })}</span>
            <Button size="sm" variant="secondary" onClick={() => historyQuery.refetch()}>
              {t('att.tryAgain')}
            </Button>
          </div>
        ) : historyItems.length === 0 ? (
          <p className="text-xs text-slate-500 py-2">{t('prof.noHistory')}</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {historyItems.map((h, i) => (
              <div key={`${h.source}:${h.id || i}`} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 truncate">
                    {h.customerName || 'Customer'}{h.registrationNo ? ` · ${h.registrationNo}` : ''}
                  </div>
                  <div className="text-slate-500">
                    {h.serviceName || h.serviceCategory} · {formatIstDateDisplay(h.serviceDate, { compact: true })}
                    {h.completedAt ? ` · ${formatIstTime(h.completedAt)}` : ''}
                  </div>
                </div>
                <StatusBadge label={h.status === 'verified' ? t('jobs.statusVerified') : t('jobs.statusCompleted')} tone="success" />
              </div>
            ))}
            {hasMoreHistory && (
              <div className="pt-3">
                <Button
                  size="sm"
                  variant="secondary"
                  className="w-full"
                  loading={Boolean(/** @type {any} */ (historyQuery).isFetching)}
                  onClick={() => setHistoryOffset((prev) => prev + HISTORY_PAGE_SIZE)}
                >
                  {t('prof.loadMore')}
                </Button>
              </div>
            )}
          </div>
        )}
      </Card>

      {/* Fuel Claims */}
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
          {fuelState === 'eligible' ? (
            <p className="text-[11px] text-emerald-700 font-medium">
              {t('prof.fuelRateInfo', { rate: fuelPolicyStatus?.ratePerKm })}
            </p>
          ) : fuelState === 'staff_not_eligible' ? (
            <p className="text-[11px] text-rose-700 font-medium">{t('prof.fuelStaffNotEligible')}</p>
          ) : fuelState === 'offline' ? (
            <p className="text-[11px] text-amber-800 font-medium">{t('prof.fuelOffline')}</p>
          ) : (
            <p className="text-[11px] text-amber-800 font-medium">{t('prof.fuelPolicyNotConfigured')}</p>
          )}
          <Button
            type="submit"
            size="sm"
            variant="primary"
            className="w-full"
            loading={submittingFuel}
            disabled={fuelState !== 'eligible'}
          >
            {t('prof.submitFuel')}
          </Button>
        </form>

        {fuelClaimsQuery.isLoading ? (
          <div className="h-12 rounded-xl bg-slate-100 animate-pulse" />
        ) : fuelClaimsQuery.isError ? (
          <div role="alert" className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center justify-between gap-2">
            <span>{t('prof.fuelLoadError')}</span>
            <Button size="sm" variant="secondary" onClick={() => fuelClaimsQuery.refetch()}>
              {t('att.tryAgain')}
            </Button>
          </div>
        ) : fuelClaims.length === 0 ? (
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
                      {formatIstDateDisplay(fc.claim_date, { compact: true })} · {Number(fc.distance_km || 0)} km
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

      <PhotoCropDialog
        open={photoCropOpen}
        onClose={() => setPhotoCropOpen(false)}
        saving={savingPhoto}
        title={t('prof.photoCropTitle')}
        subtitle={t('prof.photoCropSub')}
        labels={{
          camera: t('prof.camera'),
          gallery: t('prof.gallery'),
          zoom: t('prof.zoom'),
          save: t('prof.savePhoto'),
          cancel: t('prof.cancel') || t('att.cancel'),
          emptyHint: t('prof.photoEmptyHint'),
        }}
        onSave={handleSaveProfilePhoto}
      />
    </div>
  );
}
